// @vitest-environment node
//
// OPS-V3-FOUNDATION-COMPLETENESS-A2-001 — PostgreSQL REAL, local e descartável.
// Etapa 0 (N02 com usuário AUTORIZADO) e Etapa 1 (N03: guarda financeira unificada da entrega)
// contra os writers REAIS do Kanban/HUB legado (`updateOSStatus`, `applyOperacaoHubAcao`,
// `updateOSPayload`). Só a SESSÃO (`@/auth`), `next/cache` e a automação do Omni Agent (para
// CONTAR disparos) são simulados; a permissão é a matriz REAL por papel. Ausência de banco =
// BLOQUEIO_EXPLICITO_PG (nunca skip). Massa sintética (`qa-a2-*`), sem dado produtivo.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const sessao = vi.hoisted(() => ({
  id: "qa-a2-admin",
  name: "Admin QA A2",
  role: "ADMIN",
  allowedStoreIds: [] as string[],
}));
vi.mock("@/auth", () => ({
  auth: vi.fn(async () => ({
    user: {
      ...sessao,
      storeAccess: "restricted",
      accessScope: "STORE",
      platformAuthority: false,
      allowedStoreIds: [...sessao.allowedStoreIds],
      storeModules: Object.fromEntries(sessao.allowedStoreIds.map((id) => [id, ["service", "finance", "pdv", "cash", "sales"]])),
    },
  })),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
// F11c: falha da baixa de estoque simulada SÓ no adapter (o resto do caminho é real).
const estoqueQA = vi.hoisted(() => ({ falhar: false }));
vi.mock("@/lib/operacoes/adapters/os-estoque", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/operacoes/adapters/os-estoque")>();
  return {
    ...real,
    consumeEstoqueFromOS: async (params: Parameters<typeof real.consumeEstoqueFromOS>[0]) =>
      estoqueQA.falhar ? { ok: false as const, status: "error" as const, error: "QA: falha simulada no estoque", ignored: [] } : real.consumeEstoqueFromOS(params),
  };
});
const omni = vi.hoisted(() => ({ chamadas: [] as Array<{ storeId: string; osId: string }> }));
vi.mock("@/lib/omni-agent/domain-events", () => ({
  emitOsFinalizadaOmniEvent: vi.fn(async (storeId: string, osId: string) => {
    omni.chamadas.push({ storeId, osId });
  }),
}));

import type { Prisma } from "@/generated/prisma";
import { prisma } from "@/lib/prisma";
import { applyOperacaoHubAcao, updateOSPayload, updateOSStatus } from "@/app/actions/operacoes";
import { lancarOSAPrazoV3, receberOSV3 } from "@/lib/operacoes-v3/pdv-servico-actions";
import { registrarEntregaV3 } from "@/lib/operacoes-v3/entrega-actions";
import { gerarOperacaoIdV3, hojeLojaV3 } from "@/lib/operacoes-v3/recebimento-misto-model";
import { localKeyContaReceberOSV3 } from "@/lib/operacoes-v3/payment-model";
import { getOrdem, listOrdens } from "@/app/actions/ordens";
import { listOS } from "@/app/actions/operacoes";
import { consumirEstoqueOSV3ComResultado, registrarEntregaV3ComResultado } from "@/lib/operacoes-v3/acoes-resultado-actions";

function exigirBancoLocal(): void {
  const urls = [process.env.OPS_V3_A2_TEST_DATABASE_URL, process.env.DATABASE_URL, process.env.DIRECT_URL].map((v) => (v ?? "").trim());
  if (urls.some((v) => !v)) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: configure OPS_V3_A2_TEST_DATABASE_URL + DATABASE_URL + DIRECT_URL para o PostgreSQL local descartável.");
  }
  const alvos = urls.map((v) => new URL(v));
  if (alvos.some((u) => !["127.0.0.1", "localhost", "::1", "[::1]"].includes(u.hostname.toLowerCase()))) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: integração só pode usar loopback.");
  }
  const chave = (u: URL) => `${u.hostname}:${u.port}${u.pathname}`;
  if (alvos.some((u) => chave(u) !== chave(alvos[0]!)) || !alvos[0]!.pathname.slice(1).startsWith("ops_v3_a2_qa")) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: as três URLs devem apontar ao MESMO banco descartável ops_v3_a2_qa*.");
  }
}
exigirBancoLocal();

const SUFIXO = Date.now().toString(36);
const ENTRADA = "2026-09-18T12:00:00.000Z";
const VENC = (() => {
  const [a, m, d] = hojeLojaV3().split("-").map(Number);
  return new Date(Date.UTC(a!, m! - 1, d! + 30)).toISOString().slice(0, 10);
})();
let seq = 0;
type Payload = Record<string, any>;

beforeAll(async () => {
  await prisma.adminUser.upsert({
    where: { id: sessao.id },
    update: { active: true, role: "ADMIN" },
    create: { id: sessao.id, email: `${sessao.id}@qa.test`, name: sessao.name, password: `nao-utilizavel-${SUFIXO}`, role: "ADMIN" },
  });
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(() => {
  sessao.role = "ADMIN";
  omni.chamadas.length = 0;
});

async function novaLoja(): Promise<string> {
  const id = `qa-a2-${SUFIXO}-${++seq}`;
  await prisma.store.create({ data: { id, name: `Loja QA A2 ${seq}` } });
  sessao.allowedStoreIds.push(id);
  return id;
}

/** OS "pronta" com orçamento aprovado, garantia operacional de 90 dias e nenhum pagamento. */
async function novaOS(storeId: string, total = 420): Promise<string> {
  const n = ++seq;
  const id = `os-qa-a2-${SUFIXO}-${n}`;
  const codigo = `OS-QA-A2-${n}`;
  await prisma.ordemServico.create({
    data: {
      id, storeId, numero: codigo, equipamento: "Motorola G84", defeito: "Conector de carga", status: "Pronto", valorTotal: total,
      payload: {
        id, codigo, storeId, criadoEm: ENTRADA,
        cliente: { nome: `Cliente QA A2 ${n}`, telefone: "11999990000" },
        equipamento: { tipo: "Smartphone", marca: "Motorola", modelo: "G84" },
        status: "pronta", operacaoStatus: "pronta", operacaoStatusV3: "pronta", valorTotal: total,
        garantiaOperacionalModo: "dias_90",
        orcamento: {
          id: `orc-${n}`, status: "aprovado", sintetizado: false, criadoEm: ENTRADA, respondidoEm: ENTRADA,
          servicos: [{ id: `srv-${n}`, descricao: "Troca de conector", valor: total }], pecas: [], desconto: 0, total,
        },
        aberturaV3: { versao: 1, recepcao: { recebidoPor: "Balcão QA", dataEntrada: ENTRADA } },
        timeline: [{ id: `ev-${n}`, tipo: "criacao", autor: "QA", autorTipo: "usuario", conteudo: "OS criada.", criadoEm: ENTRADA }],
      } as unknown as Prisma.InputJsonValue,
    },
  });
  return id;
}

async function abrirCaixa(storeId: string): Promise<string> {
  // SECURITY-CLOSURE-003: sessão aberta pelo PRÓPRIO operador (autoria que a rota oficial /api/ops/caixa/abrir grava).
  return (await prisma.sessaoCaixa.create({ data: { storeId, operador: "QA", status: "ABERTA", payload: { aberturaV3: { usuarioId: sessao.id } } } })).id;
}
async function lerOS(osId: string) {
  const r = await prisma.ordemServico.findUniqueOrThrow({ where: { id: osId }, select: { payload: true, status: true } });
  return { payload: r.payload as Payload, coluna: r.status };
}
async function titulo(storeId: string, osId: string) {
  return prisma.contaReceberTitulo.findUnique({ where: { storeId_localKey: { storeId, localKey: localKeyContaReceberOSV3(storeId, osId) } } });
}
const pagamentosDo = (t: { payload: unknown } | null) =>
  ((t?.payload as Payload | undefined)?.historico ?? []).filter((e: Payload) => ["pagamento", "liquidacao"].includes(e.tipo)).map((e: Payload) => e.valor);
/** Estado observável da loja: OS (payload + coluna), títulos, caixa, garantias e estoque. */
async function fotoLoja(storeId: string): Promise<string> {
  const [os, titulos, caixa, garantias, movs] = await Promise.all([
    prisma.ordemServico.findMany({ where: { storeId }, select: { id: true, status: true, payload: true }, orderBy: { id: "asc" } }),
    prisma.contaReceberTitulo.findMany({ where: { storeId }, select: { id: true, status: true, valor: true, payload: true }, orderBy: { id: "asc" } }),
    prisma.caixaOperacao.findMany({ where: { storeId }, select: { valor: true, tipo: true }, orderBy: { at: "asc" } }),
    prisma.garantiaOrdemServico.count({ where: { storeId } }),
    prisma.movimentacaoFinanceira.count({ where: { storeId } }),
  ]);
  return JSON.stringify({ os, titulos, caixa, garantias, movs });
}
const garantiasDaOS = (storeId: string, osId: string) => prisma.garantiaOrdemServico.count({ where: { storeId, ordemServicoId: osId } });

// ─── Etapa 0 · N02 com usuário AUTORIZADO ─────────────────────────────────────────────────
describe("N02 · patch genérico não mexe na cobrança nem com `gerarCobranca`", () => {
  it("gerente e admin: cancelar título já recebido e reescrever o valor pelo patch são recusados sem efeito", async () => {
    const sid = await novaLoja();
    const caixa = await abrirCaixa(sid);
    const paga = await novaOS(sid);
    const aberta = await novaOS(sid);
    await receberOSV3(sid, paga, { linhas: [{ forma: "pix", valor: 420 }], sessaoId: caixa, operacaoId: gerarOperacaoIdV3() });
    const antes = await fotoLoja(sid);
    for (const papel of ["GERENTE", "ADMIN"]) {
      sessao.role = papel;
      await expect(updateOSPayload(sid, paga, { faturamentoPendente: false } as never)).rejects.toThrow(/cobrança da OS não pode ser alterada/);
      await expect(updateOSPayload(sid, paga, { faturamentoStatus: "cancelado" } as never)).rejects.toThrow(/cobrança da OS não pode ser alterada/);
      await expect(updateOSPayload(sid, paga, { faturamentoTotal: 1 } as never)).rejects.toThrow(/cobrança da OS não pode ser alterada/);
      await expect(
        updateOSPayload(sid, aberta, { faturamentoPendente: true, faturamentoStatus: "pendente", faturamentoTotal: 1 } as never),
      ).rejects.toThrow(/cobrança da OS não pode ser alterada/);
    }
    expect(await fotoLoja(sid)).toBe(antes);
    const t = await titulo(sid, paga);
    expect(t?.status).toBe("pago");
    expect(Number(t?.valor)).toBe(420);
    expect(pagamentosDo(t)).toEqual([420]);
  });

  it("recusa do orçamento reenviado (HUB) com título já recebido: recusada sem efeito; sem recebido, o título cancela junto", async () => {
    const sid = await novaLoja();
    const caixa = await abrirCaixa(sid);
    // Orçamento aprovado, entrada de 150 recebida, depois revisado e reenviado ao cliente.
    const comEntrada = await novaOS(sid);
    await receberOSV3(sid, comEntrada, { linhas: [{ forma: "pix", valor: 150 }], sessaoId: caixa, operacaoId: gerarOperacaoIdV3() });
    const semEntrada = await novaOS(sid);
    await lancarOSAPrazoV3(sid, semEntrada, { vencimento: VENC, operacaoId: gerarOperacaoIdV3() });
    for (const osId of [comEntrada, semEntrada]) {
      const p = (await lerOS(osId)).payload;
      await prisma.ordemServico.update({
        where: { id: osId },
        data: {
          payload: {
            ...p,
            status: "aguardando_aprovacao",
            operacaoStatus: "aguardando_aprovacao",
            operacaoStatusV3: "aguardando_aprovacao",
            orcamento: { ...p.orcamento, status: "enviado" },
          } as Prisma.InputJsonValue,
        },
      });
    }
    sessao.role = "GERENTE";
    const antes = await fotoLoja(sid);
    await expect(applyOperacaoHubAcao(sid, comEntrada, { kind: "reprovar_orcamento" } as never)).rejects.toThrow(/Estorne o recebimento/);
    expect(await fotoLoja(sid)).toBe(antes);
    const t = await titulo(sid, comEntrada);
    expect(t?.status).not.toBe("cancelado");
    expect(pagamentosDo(t)).toEqual([150]);

    await applyOperacaoHubAcao(sid, semEntrada, { kind: "reprovar_orcamento" } as never);
    expect((await titulo(sid, semEntrada))?.status).toBe("cancelado");
    expect((await lerOS(semEntrada)).payload.faturamentoStatus).toBe("cancelado");
  });

  it("patch legítimo (observações) segue funcionando para o gerente", async () => {
    const sid = await novaLoja();
    const osId = await novaOS(sid);
    sessao.role = "GERENTE";
    await updateOSPayload(sid, osId, { observacoes: "cliente pediu capinha" } as never);
    expect((await lerOS(osId)).payload.observacoes).toBe("cliente pediu capinha");
  });
});

// ─── Etapa 1 · N03 · entrega pelo Kanban/HUB legado passa pela guarda oficial ─────────────
describe("N03 · `updateOSStatus`/HUB entregam pelo contrato oficial (guarda financeira)", () => {
  it("saldo pendente (sem cobrança): Kanban e HUB recusam; OS, coluna, títulos, caixa, garantia e estoque intactos", async () => {
    const sid = await novaLoja();
    const osId = await novaOS(sid);
    const antes = await fotoLoja(sid);
    await expect(updateOSStatus(sid, osId, "entregue")).rejects.toThrow();
    await expect(applyOperacaoHubAcao(sid, osId, { kind: "entregar_cliente" })).rejects.toThrow();
    expect(await fotoLoja(sid)).toBe(antes);
    expect(omni.chamadas).toEqual([]);
  });

  it("pagamento parcial: recusado com saldo; depois de quitar, entrega", async () => {
    const sid = await novaLoja();
    const caixa = await abrirCaixa(sid);
    const osId = await novaOS(sid);
    await receberOSV3(sid, osId, { linhas: [{ forma: "dinheiro", valor: 100 }], sessaoId: caixa, operacaoId: gerarOperacaoIdV3() });
    const antes = await fotoLoja(sid);
    await expect(updateOSStatus(sid, osId, "entregue")).rejects.toThrow(/saldo|pendente/i);
    expect(await fotoLoja(sid)).toBe(antes);
    await receberOSV3(sid, osId, { linhas: [{ forma: "pix", valor: 320 }], sessaoId: caixa, operacaoId: gerarOperacaoIdV3() });
    await updateOSStatus(sid, osId, "entregue");
    const { payload, coluna } = await lerOS(osId);
    expect(payload.operacaoStatusV3).toBe("entregue");
    expect(coluna).toBe("Entregue");
  });

  it("OS quitada: entrega oficial (entregaV3 + coluna) e efeitos legados UMA vez (garantia operacional + Omni)", async () => {
    const sid = await novaLoja();
    const caixa = await abrirCaixa(sid);
    const osId = await novaOS(sid);
    await receberOSV3(sid, osId, { linhas: [{ forma: "pix", valor: 420 }], sessaoId: caixa, operacaoId: gerarOperacaoIdV3() });
    const r = (await applyOperacaoHubAcao(sid, osId, { kind: "entregar_cliente" })) as Payload;
    expect(r.operacaoStatusV3).toBe("entregue");
    const { payload, coluna } = await lerOS(osId);
    expect(coluna).toBe("Entregue");
    expect(payload.status).toBe("entregue");
    expect(payload.entregaV3).toMatchObject({ entreguePor: sessao.name });
    expect(payload.garantia).toMatchObject({ ativa: true, prazoDias: 90 });
    expect(payload.efeitosEntregaLegadoEm).toEqual(expect.any(String));
    expect(await garantiasDaOS(sid, osId)).toBe(1);
    expect(omni.chamadas).toEqual([{ storeId: sid, osId }]);
    // Reenvio (Kanban de novo): idempotente — sem 2ª garantia nem 2º disparo.
    await updateOSStatus(sid, osId, "entregue");
    expect(await garantiasDaOS(sid, osId)).toBe(1);
    expect(omni.chamadas).toHaveLength(1);
  });

  it("a prazo autorizado: entrega liberada pela guarda", async () => {
    const sid = await novaLoja();
    const osId = await novaOS(sid);
    await lancarOSAPrazoV3(sid, osId, { vencimento: VENC, operacaoId: gerarOperacaoIdV3() });
    await updateOSStatus(sid, osId, "entregue");
    expect((await lerOS(osId)).coluna).toBe("Entregue");
  });

  it("garantia/cortesia (OS sem valor): o Kanban não libera sem autorização; a autorização vale só pelo registro de entrega", async () => {
    const sid = await novaLoja();
    const osId = await novaOS(sid, 0);
    const antes = await fotoLoja(sid);
    await expect(updateOSStatus(sid, osId, "entregue")).rejects.toThrow(/justifique a entrega sem cobrança/);
    expect(await fotoLoja(sid)).toBe(antes);
    await registrarEntregaV3(sid, osId, { recebidoPor: "Cliente", semCobranca: { categoria: "garantia", motivo: "Retorno em garantia QA" } });
    expect((await lerOS(osId)).payload.entregaSemCobrancaV3).toMatchObject({ categoria: "garantia", autorizadoPorId: sessao.id });
    // Kanban depois da entrega oficial: no-op, sem efeitos legados retroativos.
    await updateOSStatus(sid, osId, "entregue");
    expect(omni.chamadas).toEqual([]);
  });

  it("duplo clique concorrente no Kanban (OS quitada): uma entrega, uma garantia, um disparo", async () => {
    const sid = await novaLoja();
    const caixa = await abrirCaixa(sid);
    const osId = await novaOS(sid);
    await receberOSV3(sid, osId, { linhas: [{ forma: "pix", valor: 420 }], sessaoId: caixa, operacaoId: gerarOperacaoIdV3() });
    const rs = await Promise.allSettled([updateOSStatus(sid, osId, "entregue"), updateOSStatus(sid, osId, "entregue")]);
    expect(rs.filter((r) => r.status === "fulfilled").length).toBeGreaterThanOrEqual(1);
    const eventos = ((await lerOS(osId)).payload.timeline as Payload[]).filter((e) => e.tipo === "entrega_cliente");
    expect(eventos).toHaveLength(1);
    expect(await garantiasDaOS(sid, osId)).toBe(1);
    expect(omni.chamadas).toHaveLength(1);
  });

  it("patch genérico não entrega — nem para o admin", async () => {
    const sid = await novaLoja();
    const caixa = await abrirCaixa(sid);
    const osId = await novaOS(sid);
    await receberOSV3(sid, osId, { linhas: [{ forma: "pix", valor: 420 }], sessaoId: caixa, operacaoId: gerarOperacaoIdV3() });
    const antes = await fotoLoja(sid);
    await expect(updateOSPayload(sid, osId, { status: "entregue" } as never)).rejects.toThrow(/registro de entrega/);
    await expect(updateOSPayload(sid, osId, { operacaoStatus: "entregue" } as never)).rejects.toThrow(/registro de entrega/);
    expect(await fotoLoja(sid)).toBe(antes);
  });

  it("técnico sem `entregarOs`? A matriz real (técnico TEM entregarOs) é respeitada; caixa/vendedor são negados", async () => {
    const sid = await novaLoja();
    const caixa = await abrirCaixa(sid);
    const osId = await novaOS(sid);
    await receberOSV3(sid, osId, { linhas: [{ forma: "pix", valor: 420 }], sessaoId: caixa, operacaoId: gerarOperacaoIdV3() });
    const antes = await fotoLoja(sid);
    for (const papel of ["CAIXA", "VENDEDOR"]) {
      sessao.role = papel;
      await expect(updateOSStatus(sid, osId, "entregue")).rejects.toThrow();
    }
    expect(await fotoLoja(sid)).toBe(antes);
    sessao.role = "TECNICO";
    await updateOSStatus(sid, osId, "entregue");
    expect((await lerOS(osId)).coluna).toBe("Entregue");
  });

  it("isolamento: a loja B não entrega a OS da loja A", async () => {
    const a = await novaLoja();
    const b = await novaLoja();
    const caixa = await abrirCaixa(a);
    const osId = await novaOS(a);
    await receberOSV3(a, osId, { linhas: [{ forma: "pix", valor: 420 }], sessaoId: caixa, operacaoId: gerarOperacaoIdV3() });
    const antesA = await fotoLoja(a);
    await expect(updateOSStatus(b, osId, "entregue")).rejects.toThrow(/não encontrada/i);
    expect(await fotoLoja(a)).toBe(antesA);
  });
});

// ─── Cancelamento pelo caminho legado segue o contrato da V3 ───────────────────────────────
describe("Cancelamento legado · nunca OS cancelada com dinheiro no caixa", () => {
  it("com recebimento: recusado sem efeito; depois do estorno seria permitido (contrato V3)", async () => {
    const sid = await novaLoja();
    const caixa = await abrirCaixa(sid);
    const osId = await novaOS(sid);
    await receberOSV3(sid, osId, { linhas: [{ forma: "pix", valor: 150 }], sessaoId: caixa, operacaoId: gerarOperacaoIdV3() });
    const antes = await fotoLoja(sid);
    await expect(updateOSStatus(sid, osId, "cancelada")).rejects.toThrow(/Estorne o recebimento antes de cancelar/);
    await expect(applyOperacaoHubAcao(sid, osId, { kind: "cancelar", motivo: "desistência" })).rejects.toThrow(/Estorne o recebimento/);
    expect(await fotoLoja(sid)).toBe(antes);
  });

  it("sem recebimento: OS cancelada e o título pendente (a prazo) cancelado junto, na mesma transação", async () => {
    const sid = await novaLoja();
    const osId = await novaOS(sid);
    await lancarOSAPrazoV3(sid, osId, { vencimento: VENC, operacaoId: gerarOperacaoIdV3() });
    await updateOSStatus(sid, osId, "cancelada");
    expect((await lerOS(osId)).payload.status).toBe("cancelada");
    expect((await titulo(sid, osId))?.status).toBe("cancelado");
  });

  it("sem título (OS nunca cobrada): cancela normalmente", async () => {
    const sid = await novaLoja();
    const osId = await novaOS(sid);
    await updateOSStatus(sid, osId, "cancelada");
    expect((await lerOS(osId)).payload.status).toBe("cancelada");
    expect(await titulo(sid, osId)).toBeNull();
  });
});

// ─── Etapa 2 · F12 · listagem sem dados sensíveis; detalhe autorizado ───────────────────────
describe("F12 · listagem sem senha/credenciais/imagens; detalhe só para quem opera OS na loja", () => {
  const FOTO = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD";
  async function osComSensiveis(storeId: string): Promise<string> {
    const osId = await novaOS(storeId);
    const atual = (await lerOS(osId)).payload;
    await prisma.ordemServico.update({
      where: { id: osId },
      data: {
        payload: {
          ...atual,
          senhaEquipamento: "7391",
          senhaEquipamentoTipo: "numerica",
          provaEntradaV3: {
            versao: 1, criadoEm: ENTRADA, identificacao: {}, estadoFisico: [], avarias: [], acessorios: [],
            fotos: [{ id: "f1", categoria: "frontal", dataUrl: FOTO, tamanho: 30, criadoEm: ENTRADA }],
            credenciais: { senha: "7391", senhaTipo: "numerica", contaGoogle: "qa-a2@exemplo.test" },
            assinaturaCliente: { dataUrl: FOTO, criadoEm: ENTRADA },
          },
          anexos: [{ id: "a1", nome: "laudo.png", url: FOTO }],
        } as unknown as Prisma.InputJsonValue,
      },
    });
    return osId;
  }

  it("listOrdens e listOS (HUB legado) não devolvem senha, credenciais nem imagens; anexos preservados; banco intacto", async () => {
    const sid = await novaLoja();
    const osId = await osComSensiveis(sid);
    sessao.role = "TECNICO";
    for (const lista of [await listOrdens(sid), await listOS(sid)]) {
      const os = (lista as Payload[]).find((o) => o.id === osId)!;
      expect(os).toBeDefined();
      expect(os).not.toHaveProperty("senhaEquipamento");
      expect(os.senhaEquipamentoTipo).toBe("numerica");
      expect(os.provaEntradaV3.fotos).toHaveLength(1);
      expect(os.provaEntradaV3.fotos[0].dataUrl).toBe("");
      expect(os.provaEntradaV3.credenciais).toEqual({ senhaTipo: "numerica" });
      expect(os.anexos).toEqual([{ id: "a1", nome: "laudo.png", url: FOTO }]);
      expect(JSON.stringify({ ...os, anexos: [] })).not.toMatch(/7391|qa-a2@|base64/);
    }
    const banco = (await lerOS(osId)).payload;
    expect(banco.senhaEquipamento).toBe("7391");
    expect(banco.provaEntradaV3.fotos[0].dataUrl).toBe(FOTO);
  });

  it("getOrdem: técnico/gerente leem o detalhe completo; caixa e vendedor são negados; outra loja não vê", async () => {
    const a = await novaLoja();
    const b = await novaLoja();
    const osId = await osComSensiveis(a);
    for (const papel of ["TECNICO", "GERENTE"]) {
      sessao.role = papel;
      const d = (await getOrdem(a, osId)) as Payload;
      expect(d.senhaEquipamento).toBe("7391");
      expect(d.provaEntradaV3.fotos[0].dataUrl).toBe(FOTO);
    }
    for (const papel of ["CAIXA", "VENDEDOR"]) {
      sessao.role = papel;
      await expect(getOrdem(a, osId)).rejects.toThrow();
    }
    sessao.role = "ADMIN";
    expect(await getOrdem(b, osId)).toBeNull();
  });
});

// ─── Etapa 4 · F11c · baixa best-effort da entrega: falha visível + retry legível ─────────
describe("F11c · baixa de estoque da entrega: falha não fica escondida; retry baixa uma vez", () => {
  it("entrega vale, operador é avisado da baixa pendente; o retry baixa o estoque real uma única vez", async () => {
    const sid = await novaLoja();
    const caixa = await abrirCaixa(sid);
    const produto = await prisma.produto.create({ data: { storeId: sid, name: "Conector QA A2", price: 60, stock: 10 } });
    const osId = await novaOS(sid);
    const p = (await lerOS(osId)).payload;
    await prisma.ordemServico.update({
      where: { id: osId },
      data: {
        payload: {
          ...p,
          orcamento: { ...p.orcamento, pecas: [{ id: "peca-qa-a2", produtoId: produto.id, nome: "Conector QA A2", quantidade: 1, valorUnitario: 0 }] },
        } as Prisma.InputJsonValue,
      },
    });
    await receberOSV3(sid, osId, { linhas: [{ forma: "pix", valor: 420 }], sessaoId: caixa, operacaoId: gerarOperacaoIdV3() });

    estoqueQA.falhar = true;
    const r = await registrarEntregaV3ComResultado(sid, osId);
    estoqueQA.falhar = false;
    expect(r.ok).toBe(true);
    expect(r.ok && r.aviso).toMatch(/baixa das peças no estoque falhou/);
    const depois = (await lerOS(osId)).payload;
    expect(depois.status).toBe("entregue");
    expect(depois.estoqueConsumido).not.toBe(true);
    expect((depois.timeline as Payload[]).some((e) => e.tipo === "estoque_sync_erro")).toBe(true);
    expect((await prisma.produto.findUniqueOrThrow({ where: { id: produto.id } })).stock).toBe(10);

    // Reenvio idempotente da entrega continua avisando enquanto a baixa estiver pendente.
    const replay = await registrarEntregaV3ComResultado(sid, osId);
    expect(replay.ok && replay.aviso).toMatch(/baixa das peças no estoque falhou/);

    const retry = await consumirEstoqueOSV3ComResultado(sid, osId);
    expect(retry).toMatchObject({ ok: true, valor: { status: "consumed" } });
    expect((await prisma.produto.findUniqueOrThrow({ where: { id: produto.id } })).stock).toBe(9);
    expect(await consumirEstoqueOSV3ComResultado(sid, osId)).toMatchObject({ ok: true, valor: { status: "already_consumed" } });
    expect((await prisma.produto.findUniqueOrThrow({ where: { id: produto.id } })).stock).toBe(9);
    const fim = await registrarEntregaV3ComResultado(sid, osId);
    expect(fim.ok && fim.aviso).toBeFalsy();
  });

  it("retry sem peça vinculada e sem permissão: motivo real devolvido (não texto genérico)", async () => {
    const sid = await novaLoja();
    const osId = await novaOS(sid);
    expect(await consumirEstoqueOSV3ComResultado(sid, osId)).toEqual({
      ok: false,
      mensagem: "Nenhuma peça desta OS está vinculada ao catálogo de produtos. Vincule a peça no orçamento para baixar o estoque.",
    });
    sessao.role = "CAIXA";
    expect(await consumirEstoqueOSV3ComResultado(sid, osId)).toEqual({ ok: false, mensagem: "Sem permissão para alterar esta OS." });
  });
});
