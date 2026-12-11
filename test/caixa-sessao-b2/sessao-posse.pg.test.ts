// @vitest-environment node
//
// B-2 (OMNI-SUPERVISOR-PIN-STRUCTURAL-SECURITY-004) — posse da sessão de caixa nas rotas FORA da Operações V3,
// contra PostgreSQL REAL, local e descartável. REAIS: rotas de produção (`/api/pdv/receber-conta`,
// `/api/pdv/receber-conta-lote`, `/api/ops/caixa/operacao`, `PATCH /api/financeiro/receber` op vincular-caixa),
// transações, travas, token de supervisor assinado e revalidado. Simulados: a SESSÃO de login (`@/auth`), o
// cookie (`next/headers`) e os gates de módulo/permissão/Caixa Seguro (fora do assunto). Ausência de banco =
// BLOQUEIO_EXPLICITO_PG. Massa sintética (`qa-b2-*`).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  process.env.PIN_AUTHORIZATION_SECRET = "qa-b2-segredo-local-somente-teste-0123456789";
  return { id: "", allowedStoreIds: [] as string[], token: "" };
});
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => (h.token ? { value: h.token } : undefined) }),
  headers: async () => new Headers(),
}));
vi.mock("@/auth", () => ({
  auth: vi.fn(async () => ({
    user: {
      id: h.id,
      name: h.id,
      role: "CAIXA",
      storeAccess: "restricted",
      accessScope: "STORE",
      platformAuthority: false,
      allowedStoreIds: [...h.allowedStoreIds],
      storeModules: Object.fromEntries(h.allowedStoreIds.map((id) => [id, ["pdv", "cash", "sales", "finance", "service"]])),
    },
  })),
}));
vi.mock("@/lib/auth/module-access", () => ({ requireModuleApi: async () => null }));
vi.mock("@/lib/auth/api-enterprise-guard", () => ({
  apiGuardEnterpriseOrOps: async () => null,
  apiGuardFinanceiroEditEnterpriseOrLegacy: async () => null,
  apiGuardFinanceiroViewEnterpriseOrLegacy: async () => null,
}));
vi.mock("@/lib/auth/store-admin-cash-guard", () => ({ storeAdminCashApprovalDenied: async () => null }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { prisma } from "@/lib/prisma";
import { ASSISTEC_LOJA_HEADER } from "@/lib/assistec-headers";
import { createPinAuthorizationToken, resolvePinAuthorizationSecret } from "@/lib/auth/pin-authorization";
import { ENV_SUPERVISOR_PIN_STORE_IDS } from "@/lib/auth/supervisor-authorization";
import { ACAO_CAIXA_SESSAO_COMPARTILHADA_V3, recursoSessaoCaixaV3 } from "@/lib/operacoes-v3/caixa-sessao-autorizacao";
import { POST as receberConta } from "@/app/api/pdv/receber-conta/route";
import { POST as receberLote } from "@/app/api/pdv/receber-conta-lote/route";
import { POST as operacaoCaixa } from "@/app/api/ops/caixa/operacao/route";
import { PATCH as financeiroReceber } from "@/app/api/financeiro/receber/route";

function exigirBancoLocal(): void {
  const urls = [process.env.CAIXA_SESSAO_B2_TEST_DATABASE_URL, process.env.DATABASE_URL, process.env.DIRECT_URL].map((v) => (v ?? "").trim());
  if (urls.some((v) => !v)) throw new Error("BLOQUEIO_EXPLICITO_PG: configure CAIXA_SESSAO_B2_TEST_DATABASE_URL + DATABASE_URL + DIRECT_URL (PG local descartável).");
  const alvos = urls.map((v) => new URL(v));
  if (alvos.some((u) => !["127.0.0.1", "localhost", "::1", "[::1]"].includes(u.hostname.toLowerCase()))) throw new Error("BLOQUEIO_EXPLICITO_PG: só loopback.");
  const chave = (u: URL) => `${u.hostname}:${u.port}${u.pathname}`;
  if (alvos.some((u) => chave(u) !== chave(alvos[0]!)) || !alvos[0]!.pathname.slice(1).startsWith("caixa_sessao_b2_qa")) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: as três URLs devem apontar ao MESMO banco descartável caixa_sessao_b2_qa*.");
  }
}
exigirBancoLocal();

const SUF = Date.now().toString(36);
let seq = 0;
const DONO = `qa-b2-${SUF}-dono`;
const OUTRO = `qa-b2-${SUF}-outro`;
let supervisorId = "";

async function loja(): Promise<string> {
  const id = `qa-b2-${SUF}-l${++seq}`;
  await prisma.store.create({ data: { id, name: `Loja QA B2 ${seq}` } });
  return id;
}
async function sessaoCaixa(storeId: string, dono: string | null, status: "ABERTA" | "FECHADA" = "ABERTA", abertaEm = new Date()): Promise<string> {
  const s = await prisma.sessaoCaixa.create({
    data: { storeId, operador: dono ?? "legado", status, abertaEm, ...(dono ? { payload: { aberturaV3: { usuarioId: dono, em: abertaEm.toISOString() } } } : {}) },
  });
  return s.id;
}
async function titulo(storeId: string, valor = 100): Promise<string> {
  const localKey = `qa-b2-${SUF}-t${++seq}`;
  await prisma.contaReceberTitulo.create({
    data: { storeId, localKey, descricao: "Título QA B2", cliente: "Cliente QA", valor, vencimento: "2026-12-31", status: "pendente", payload: { id: localKey } },
  });
  return localKey;
}
function como(usuario: string, lojas: string[]): void {
  h.id = usuario;
  h.allowedStoreIds = lojas;
  h.token = "";
}
async function tokenSupervisor(storeId: string, sessaoId: string, resource = recursoSessaoCaixaV3(storeId, sessaoId)): Promise<void> {
  h.token = await createPinAuthorizationToken(
    { userId: h.id, storeId, supervisorId, action: ACAO_CAIXA_SESSAO_COMPARTILHADA_V3, resource },
    resolvePinAuthorizationSecret()!,
  );
}
const req = (url: string, method: string, storeId: string, body: unknown) =>
  new Request(`http://localhost${url}`, { method, headers: { "content-type": "application/json", [ASSISTEC_LOJA_HEADER]: storeId }, body: JSON.stringify(body) });
const pdvReceber = async (storeId: string, sessaoId: string, localKey: string, idem: string) => {
  const r = await receberConta(req("/api/pdv/receber-conta", "POST", storeId, { op: "liquidar", localKey, sessaoId, formaPagamento: "dinheiro", idempotencyKey: idem }));
  return { status: r.status, body: await r.json() };
};
const caixaOps = (storeId: string) => prisma.caixaOperacao.count({ where: { storeId } });
const statusTitulo = async (storeId: string, localKey: string) => (await prisma.contaReceberTitulo.findFirstOrThrow({ where: { storeId, localKey } })).status;

beforeAll(async () => {
  const sup = await prisma.user.create({ data: { name: "Supervisor QA B2", role: "ADMIN", pin: `x:qa-b2-${SUF}` } });
  supervisorId = sup.id;
}, 120_000);
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(() => {
  delete process.env[ENV_SUPERVISOR_PIN_STORE_IDS];
  h.token = "";
});

describe("/api/pdv/receber-conta (F5) — dinheiro novo só na sessão própria ou compartilhada autorizada", () => {
  it("dono recebe; outro operador é recusado (403) sem escrever nada; com supervisor da sessão, recebe", async () => {
    const A = await loja();
    const sessao = await sessaoCaixa(A, DONO);
    const t1 = await titulo(A);
    como(OUTRO, [A]);
    const negado = await pdvReceber(A, sessao, t1, `qa-b2-${SUF}-n1`);
    expect(negado.status).toBe(403);
    expect(negado.body.code).toBe("sessao_caixa_nao_autorizada");
    expect(await caixaOps(A)).toBe(0);
    expect(await statusTitulo(A, t1)).toBe("pendente");
    // Token de supervisor só vale na loja LISTADA (PIN global; regra B-1) e só para ESTA sessão.
    process.env[ENV_SUPERVISOR_PIN_STORE_IDS] = A;
    await tokenSupervisor(A, sessao, recursoSessaoCaixaV3(A, "outra-sessao"));
    expect((await pdvReceber(A, sessao, t1, `qa-b2-${SUF}-n2`)).status).toBe(403);
    await tokenSupervisor(A, sessao);
    expect((await pdvReceber(A, sessao, t1, `qa-b2-${SUF}-ok-sup`)).status).toBe(200);
    expect(await caixaOps(A)).toBe(1);
    const t2 = await titulo(A);
    como(DONO, [A]);
    expect((await pdvReceber(A, sessao, t2, `qa-b2-${SUF}-ok-dono`)).status).toBe(200);
    expect(await caixaOps(A)).toBe(2);
  });

  it("sessão legada (sem autoria), fechada ou de outra loja: recusada; PIN global sem loja listada também", async () => {
    const A = await loja();
    const B = await loja();
    const legada = await sessaoCaixa(A, null);
    const fechada = await sessaoCaixa(A, DONO, "FECHADA");
    const deB = await sessaoCaixa(B, DONO);
    const t = await titulo(A);
    como(DONO, [A, B]);
    expect((await pdvReceber(A, legada, t, `qa-b2-${SUF}-leg`)).body.code).toBe("sessao_caixa_nao_autorizada");
    expect((await pdvReceber(A, fechada, t, `qa-b2-${SUF}-fec`)).body.code).toBe("caixa_fechado");
    expect((await pdvReceber(A, deB, t, `qa-b2-${SUF}-lojab`)).body.code).toBe("caixa_fechado");
    await tokenSupervisor(A, legada); // sem a env: PIN global não vale para ação de sessão compartilhada
    expect((await pdvReceber(A, legada, t, `qa-b2-${SUF}-leg2`)).status).toBe(403);
    expect(await caixaOps(A)).toBe(0);
  });

  it("replay idempotente de operação já gravada pelo dono não depende de posse (não escreve de novo)", async () => {
    const A = await loja();
    const sessao = await sessaoCaixa(A, DONO);
    const t = await titulo(A);
    como(DONO, [A]);
    const idem = `qa-b2-${SUF}-replay`;
    expect((await pdvReceber(A, sessao, t, idem)).status).toBe(200);
    como(OUTRO, [A]);
    const replay = await pdvReceber(A, sessao, t, idem);
    expect(replay.status).toBe(200);
    expect(replay.body.jaRegistrado).toBe(true);
    expect(await caixaOps(A)).toBe(1);
  });
});

describe("/api/pdv/receber-conta-lote — mesma regra", () => {
  it("outro operador: 403 e zero escritas; dono: lote gravado", async () => {
    const A = await loja();
    const sessao = await sessaoCaixa(A, DONO);
    const t1 = await titulo(A);
    const t2 = await titulo(A);
    const corpo = { sessaoId: sessao, formaPagamento: "dinheiro", idempotencyKey: `qa-b2-${SUF}-lote`, itens: [t1, t2].map((localKey) => ({ localKey, saldoEsperado: 100, valorReceber: 100 })) };
    como(OUTRO, [A]);
    const negado = await receberLote(req("/api/pdv/receber-conta-lote", "POST", A, corpo));
    expect(negado.status).toBe(403);
    expect((await negado.json()).code).toBe("sessao_caixa_nao_autorizada");
    expect(await caixaOps(A)).toBe(0);
    expect(await prisma.movimentacaoFinanceira.count({ where: { storeId: A } })).toBe(0);
    como(DONO, [A]);
    expect((await receberLote(req("/api/pdv/receber-conta-lote", "POST", A, corpo))).status).toBe(200);
    expect(await caixaOps(A)).toBe(1);
  });
});

describe("/api/ops/caixa/operacao — sangria/suprimento/devolução", () => {
  it("outro operador: 403; dono: grava; retry do mesmo localId por outro devolve a original sem escrever", async () => {
    const A = await loja();
    const sessao = await sessaoCaixa(A, DONO);
    const corpo = { sessaoId: sessao, tipo: "suprimento", valor: 50, motivo: "Troco QA", localId: `qa-b2-${SUF}-sup` };
    como(OUTRO, [A]);
    const negado = await operacaoCaixa(req("/api/ops/caixa/operacao", "POST", A, corpo));
    expect(negado.status).toBe(403);
    expect(await caixaOps(A)).toBe(0);
    como(DONO, [A]);
    expect((await operacaoCaixa(req("/api/ops/caixa/operacao", "POST", A, corpo))).status).toBe(200);
    como(OUTRO, [A]);
    const replay = await operacaoCaixa(req("/api/ops/caixa/operacao", "POST", A, corpo));
    expect(replay.status).toBe(200);
    expect((await replay.json()).deduped).toBe(true);
    expect(await caixaOps(A)).toBe(1);
  });

  it("dois suprimentos concorrentes com o mesmo localId gravam uma operação e um movimento", async () => {
    const A = await loja();
    const sessao = await sessaoCaixa(A, DONO);
    como(DONO, [A]);
    const corpo = { sessaoId: sessao, tipo: "suprimento", valor: 50, motivo: "Troco QA", localId: `qa-b2-${SUF}-sup-corrida` };
    const respostas = await Promise.all(Array.from({ length: 2 }, () => operacaoCaixa(req("/api/ops/caixa/operacao", "POST", A, corpo))));
    expect(respostas.map((r) => r.status)).toEqual([200, 200]);
    expect((await Promise.all(respostas.map((r) => r.json()))).filter((r) => r.deduped)).toHaveLength(1);
    expect(await caixaOps(A)).toBe(1);
    expect(await prisma.movimentacaoFinanceira.count({ where: { storeId: A } })).toBe(1);
  });
});

describe("Financeiro → vincular-caixa — nunca 'a sessão aberta mais recente da loja' de outra pessoa", () => {
  const vincular = async (storeId: string, extra: Record<string, unknown> = {}) => {
    const r = await financeiroReceber(
      req("/api/financeiro/receber", "PATCH", storeId, { op: "vincular-caixa", valor: 30, formaPagamento: "dinheiro", movimentoId: `qa-b2-${SUF}-m${++seq}`, localKey: "t", cliente: "Cliente QA", ...extra }),
    );
    return (await r.json()) as { vinculadoCaixa: boolean; sessaoId?: string; motivo?: string };
  };

  it("concorrência do mesmo recebimento produz um único espelho mesmo com duas sessões", async () => {
    const A = await loja();
    const sessaoId = await sessaoCaixa(A, DONO);
    const outraSessaoId = await sessaoCaixa(A, DONO);
    como(DONO, [A]);
    const movimentoId = `qa-b2-${SUF}-espelho-corrida`;
    const [a, b] = await Promise.all([vincular(A, { sessaoId, movimentoId }), vincular(A, { sessaoId: outraSessaoId, movimentoId })]);
    expect(a.vinculadoCaixa).toBe(true);
    expect(b).toMatchObject({ vinculadoCaixa: true, sessaoId: a.sessaoId });
    expect(await caixaOps(A)).toBe(1);
  });

  it("vincula ao caixa PRÓPRIO mesmo havendo um mais recente de outro operador", async () => {
    const A = await loja();
    const propria = await sessaoCaixa(A, DONO, "ABERTA", new Date(Date.now() - 3_600_000));
    await sessaoCaixa(A, OUTRO); // mais recente, de outra pessoa
    como(DONO, [A]);
    expect(await vincular(A)).toMatchObject({ vinculadoCaixa: true, sessaoId: propria });
  });

  it("só há caixa de outro operador: não vincula (caixa_de_outro_operador); sem caixa: sem_caixa_aberto", async () => {
    const A = await loja();
    const B = await loja();
    const deOutro = await sessaoCaixa(A, OUTRO);
    como(DONO, [A, B]);
    expect(await vincular(A)).toMatchObject({ vinculadoCaixa: false, motivo: "caixa_de_outro_operador" });
    expect(await vincular(B)).toMatchObject({ vinculadoCaixa: false, motivo: "sem_caixa_aberto" });
    // `sessaoId` explícito de outro operador, sem supervisor: recusado.
    expect(await vincular(A, { sessaoId: deOutro })).toMatchObject({ vinculadoCaixa: false, motivo: "sessao_nao_autorizada" });
    process.env[ENV_SUPERVISOR_PIN_STORE_IDS] = A;
    await tokenSupervisor(A, deOutro);
    expect(await vincular(A, { sessaoId: deOutro })).toMatchObject({ vinculadoCaixa: true, sessaoId: deOutro });
    expect(await caixaOps(A)).toBe(1);
  });
});
