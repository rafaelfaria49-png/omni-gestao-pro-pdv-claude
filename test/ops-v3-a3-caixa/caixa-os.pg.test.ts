// @vitest-environment node
//
// OPS-V3-PRODUCT-CLOSURE-A3-001 · D-CAIXA-1 / D-CAIXA-2 — PostgreSQL REAL, local e descartável.
// O perfil CAIXA recebe (integral/parcial) e entrega OS pelos writers OFICIAIS, só na própria
// loja e com a sessão de caixa ABERTA; continua SEM o HUB Operações, dados sensíveis, a prazo,
// estorno, dispensa de cobrança ou data retroativa. A matriz de permissão é a REAL por papel;
// só a SESSÃO (`@/auth`), `next/cache` e o evento do Omni Agent são simulados. Ausência de
// banco = BLOQUEIO_EXPLICITO_PG (nunca skip). Massa sintética (`qa-a3c-*`), sem dado produtivo.
// OPS-V3-A3-FINAL-RECONCILIATION-002: sessão AUTORIZADA (própria × compartilhada com o PIN do
// supervisor escopado à sessão) e entrega com dispensa PRÉ-autorizada pelo gerente. O token de
// supervisor é o REAL (`createPinAuthorizationToken`), lido do cookie simulado (`next/headers`).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const sessao = vi.hoisted(() => {
  // Segredo só deste processo de teste (nunca o de um ambiente real).
  process.env.PIN_AUTHORIZATION_SECRET = "qa-a3c-segredo-local-somente-teste-0123456789";
  return { id: "qa-a3c-user", name: "Caixa QA A3", role: "CAIXA", allowedStoreIds: [] as string[], token: "" };
});
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => (sessao.token ? { value: sessao.token } : undefined) }) }));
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
vi.mock("@/lib/omni-agent/domain-events", () => ({ emitOsFinalizadaOmniEvent: vi.fn(async () => undefined) }));

import type { Prisma } from "@/generated/prisma";
import { prisma } from "@/lib/prisma";
import { estornarRecebimentoOSV3, lancarOSAPrazoV3, receberOSNoCaixaV3, receberOSV3 } from "@/lib/operacoes-v3/pdv-servico-actions";
import { autorizarEntregaSemCobrancaV3, entregarOSNoCaixaV3, registrarEntregaV3 } from "@/lib/operacoes-v3/entrega-actions";
import { buscarOSNoCaixaV3, comprovanteOSNoCaixaV3, resumoOSNoCaixaV3, sessoesCaixaParaReceberOSV3 } from "@/lib/operacoes-v3/caixa-os-actions";
import {
  ACAO_CAIXA_SESSAO_COMPARTILHADA_V3,
  ACAO_ENTREGA_SEM_COBRANCA_V3,
  recursoEntregaSemCobrancaV3,
  recursoSessaoCaixaV3,
} from "@/lib/operacoes-v3/caixa-sessao-autorizacao";
import { createPinAuthorizationToken, resolvePinAuthorizationSecret } from "@/lib/auth/pin-authorization";
import { POST as abrirCaixaRota } from "@/app/api/ops/caixa/abrir/route";
import { entregarOSNoCaixaV3ComResultado, receberOSNoCaixaV3ComResultado } from "@/lib/operacoes-v3/acoes-resultado-actions";
import { gerarOperacaoIdV3, hojeLojaV3 } from "@/lib/operacoes-v3/recebimento-misto-model";
import { localKeyContaReceberOSV3 } from "@/lib/operacoes-v3/payment-model";
import { getOrdem } from "@/app/actions/ordens";

function exigirBancoLocal(): void {
  const urls = [process.env.OPS_V3_A3_CAIXA_TEST_DATABASE_URL, process.env.DATABASE_URL, process.env.DIRECT_URL].map((v) => (v ?? "").trim());
  if (urls.some((v) => !v)) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: configure OPS_V3_A3_CAIXA_TEST_DATABASE_URL + DATABASE_URL + DIRECT_URL para o PostgreSQL local descartável.");
  }
  const alvos = urls.map((v) => new URL(v));
  if (alvos.some((u) => !["127.0.0.1", "localhost", "::1", "[::1]"].includes(u.hostname.toLowerCase()))) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: integração só pode usar loopback.");
  }
  const chave = (u: URL) => `${u.hostname}:${u.port}${u.pathname}`;
  if (alvos.some((u) => chave(u) !== chave(alvos[0]!)) || !alvos[0]!.pathname.slice(1).startsWith("ops_v3_a3_caixa_qa")) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: as três URLs devem apontar ao MESMO banco descartável ops_v3_a3_caixa_qa*.");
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
const SENSIVEIS = ["senha", "senhaAcesso", "credenciais", "fotos", "fotosEntrada", "checklist", "diagnostico", "laudo", "payload", "custo", "pecas"];

let supervisorId = "";
beforeAll(async () => {
  supervisorId = (await prisma.user.create({ data: { name: "Gerente QA A3C", role: "ADMIN", pin: `opaque:qa-a3c:${SUFIXO}` } })).id;
  await prisma.adminUser.upsert({
    where: { id: sessao.id },
    update: { active: true, role: "CAIXA" },
    create: { id: sessao.id, email: `${sessao.id}@qa.test`, name: sessao.name, password: `nao-utilizavel-${SUFIXO}`, role: "CAIXA" },
  });
});
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(() => {
  sessao.role = "CAIXA";
  sessao.token = "";
});

/** Token REAL de supervisor, assinado para este usuário + loja + ação + recurso. */
async function tokenSupervisor(p: { storeId: string; action: string; resource: string; userId?: string; supervisor?: string }): Promise<string> {
  return createPinAuthorizationToken(
    { userId: p.userId ?? sessao.id, storeId: p.storeId, supervisorId: p.supervisor ?? supervisorId, action: p.action, resource: p.resource },
    resolvePinAuthorizationSecret()!,
  );
}

async function novaLoja(): Promise<string> {
  const id = `qa-a3c-${SUFIXO}-${++seq}`;
  await prisma.store.create({ data: { id, name: `Loja QA A3C ${seq}` } });
  sessao.allowedStoreIds.push(id);
  return id;
}
/** Sessão com a autoria que a rota oficial grava (`payload.aberturaV3`). Default: o usuário da sessão. */
async function abrirCaixa(storeId: string, usuarioId: string | null = sessao.id, status: "ABERTA" | "FECHADA" = "ABERTA"): Promise<string> {
  return (
    await prisma.sessaoCaixa.create({
      data: {
        storeId, operador: "Caixa QA", status, ...(status === "FECHADA" ? { fechadaEm: new Date() } : {}),
        ...(usuarioId ? { payload: { aberturaV3: { usuarioId, em: new Date().toISOString() } } } : {}),
      },
    })
  ).id;
}
/** OS com orçamento aprovado (420), garantia de 90 dias e dado sensível no payload. */
async function novaOS(storeId: string, status: "pronta" | "em_execucao" = "pronta", total = 420): Promise<string> {
  const n = ++seq;
  const id = `os-qa-a3c-${SUFIXO}-${n}`;
  await prisma.ordemServico.create({
    data: {
      id, storeId, numero: `OS-QA-A3C-${n}`, equipamento: "Motorola G84", defeito: "Conector", status: status === "pronta" ? "Pronto" : "EmAnalise", valorTotal: total,
      payload: {
        id, codigo: `OS-QA-A3C-${n}`, storeId, criadoEm: ENTRADA,
        cliente: { nome: `Cliente Caixa ${n}`, telefone: "11999990000" },
        equipamento: { tipo: "Smartphone", marca: "Motorola", modelo: "G84" },
        senha: "1234", senhaTipo: "numerica", credenciais: { conta: "qa@segredo.test" },
        status, operacaoStatus: status, operacaoStatusV3: status, valorTotal: total, garantiaOperacionalModo: "dias_90",
        orcamento: {
          id: `orc-${n}`, status: "aprovado", sintetizado: false, criadoEm: ENTRADA, respondidoEm: ENTRADA,
          servicos: [{ id: `srv-${n}`, descricao: "Troca de conector", valor: total }], pecas: [], desconto: 0, total,
        },
        aberturaV3: { versao: 1, recepcao: { recebidoPor: "Balcão QA", dataEntrada: ENTRADA } },
        timeline: [],
      } as unknown as Prisma.InputJsonValue,
    },
  });
  return id;
}
async function titulo(storeId: string, osId: string) {
  return prisma.contaReceberTitulo.findUnique({ where: { storeId_localKey: { storeId, localKey: localKeyContaReceberOSV3(storeId, osId) } } });
}
const lerOS = async (osId: string) => (await prisma.ordemServico.findUniqueOrThrow({ where: { id: osId }, select: { payload: true } })).payload as Payload;
const pagamentosDo = (t: { payload: unknown } | null) =>
  ((t?.payload as Payload | undefined)?.historico ?? []).filter((e: Payload) => ["pagamento", "liquidacao"].includes(e.tipo)).map((e: Payload) => e.valor);
function semSensiveis(obj: unknown): void {
  const json = JSON.stringify(obj);
  expect(json).not.toContain("1234\"");
  expect(json).not.toContain("qa@segredo.test");
  for (const k of SENSIVEIS) expect(json).not.toContain(`"${k}":`);
}

describe("D-CAIXA-1 · Caixa recebe OS (integral e parcial) pelo writer oficial", () => {
  it("parcial e depois quitação na própria loja com caixa aberto; resultado sem payload; replay não cobra de novo", async () => {
    const sid = await novaLoja();
    const caixa = await abrirCaixa(sid);
    const osId = await novaOS(sid);

    // O caminho da bancada continua fechado para o Caixa.
    await expect(receberOSV3(sid, osId, { linhas: [{ forma: "pix", valor: 100 }], sessaoId: caixa })).rejects.toThrow(/Sem permissão para receber/);

    const op1 = gerarOperacaoIdV3();
    const parcial = await receberOSNoCaixaV3(sid, osId, { linhas: [{ forma: "pix", valor: 150 }], sessaoId: caixa, operacaoId: op1, saldoEsperado: 420 });
    expect(parcial).toMatchObject({ osId, valorRecebido: 150, op: "parcial" });
    expect(parcial).not.toHaveProperty("os");
    semSensiveis(parcial);
    expect(parcial.recibo).toMatchObject({ valorPago: 150, saldoRestante: 270 });

    const replay = await receberOSNoCaixaV3(sid, osId, { linhas: [{ forma: "pix", valor: 150 }], sessaoId: caixa, operacaoId: op1, saldoEsperado: 420 });
    expect(replay).toMatchObject({ jaRegistrado: true, valorRecebido: 150 });

    const quita = await receberOSNoCaixaV3(sid, osId, { linhas: [{ forma: "dinheiro", valor: 270 }], sessaoId: caixa, operacaoId: gerarOperacaoIdV3(), saldoEsperado: 270 });
    expect(quita).toMatchObject({ valorRecebido: 270, op: "liquidar" });
    const t = await titulo(sid, osId);
    expect(t?.status).toBe("pago");
    expect(pagamentosDo(t)).toEqual([150, 270]);
    expect(await prisma.caixaOperacao.count({ where: { storeId: sid, sessaoId: caixa, tipo: "recebimento_cr" } })).toBe(2);
  });

  it("sem sessão, com caixa fechado ou com a sessão de OUTRA loja: recusado sem efeito", async () => {
    const sid = await novaLoja();
    const outra = await novaLoja();
    const caixaOutra = await abrirCaixa(outra);
    const fechada = await abrirCaixa(sid, sessao.id, "FECHADA");
    const osId = await novaOS(sid);
    await expect(receberOSNoCaixaV3(sid, osId, { linhas: [{ forma: "pix", valor: 10 }], sessaoId: "" })).rejects.toThrow(/Caixa fechado/);
    await expect(receberOSNoCaixaV3(sid, osId, { linhas: [{ forma: "pix", valor: 10 }], sessaoId: fechada })).rejects.toThrow(/Caixa fechado/);
    await expect(receberOSNoCaixaV3(sid, osId, { linhas: [{ forma: "pix", valor: 10 }], sessaoId: caixaOutra })).rejects.toThrow(/Caixa fechado/);
    expect(await titulo(sid, osId)).toBeNull();
    expect(await prisma.caixaOperacao.count({ where: { storeId: { in: [sid, outra] } } })).toBe(0);
  });

  it("loja fora do acesso do Caixa: recusado; Vendedor e Técnico não recebem no caixa", async () => {
    const sid = await novaLoja();
    const caixa = await abrirCaixa(sid);
    const osId = await novaOS(sid);
    sessao.allowedStoreIds.splice(sessao.allowedStoreIds.indexOf(sid), 1);
    await expect(receberOSNoCaixaV3(sid, osId, { linhas: [{ forma: "pix", valor: 10 }], sessaoId: caixa })).rejects.toThrow();
    sessao.allowedStoreIds.push(sid);
    for (const papel of ["VENDEDOR", "TECNICO"]) {
      sessao.role = papel;
      await expect(receberOSNoCaixaV3(sid, osId, { linhas: [{ forma: "pix", valor: 10 }], sessaoId: caixa })).rejects.toThrow(/não pode receber OS no caixa/);
      await expect(entregarOSNoCaixaV3(sid, osId)).rejects.toThrow(/não pode entregar OS no caixa/);
    }
    expect(await titulo(sid, osId)).toBeNull();
  });

  it("o Caixa continua sem a prazo, estorno, entrega pela bancada e detalhe sensível da OS", async () => {
    const sid = await novaLoja();
    const caixa = await abrirCaixa(sid);
    const osId = await novaOS(sid);
    const r = await receberOSNoCaixaV3(sid, osId, { linhas: [{ forma: "pix", valor: 100 }], sessaoId: caixa, operacaoId: gerarOperacaoIdV3() });
    await expect(lancarOSAPrazoV3(sid, osId, { vencimento: VENC, operacaoId: gerarOperacaoIdV3() })).rejects.toThrow(/Sem permissão/);
    await expect(estornarRecebimentoOSV3(sid, osId, { operacaoId: r.operacaoId, motivo: "QA" } as never)).rejects.toThrow(/Sem permissão/);
    await expect(registrarEntregaV3(sid, osId)).rejects.toThrow(/Sem permissão para entregar/);
    await expect(getOrdem(sid, osId)).rejects.toThrow();
    expect(pagamentosDo(await titulo(sid, osId))).toEqual([100]);
  });
});

describe("D-CAIXA-2 · Caixa entrega só OS liberada e aprovada pela guarda financeira oficial", () => {
  it("bloqueia com saldo; após quitar entrega uma vez (garantia iniciada); replay é idempotente", async () => {
    const sid = await novaLoja();
    const caixa = await abrirCaixa(sid);
    const osId = await novaOS(sid);
    await expect(entregarOSNoCaixaV3(sid, osId)).rejects.toThrow();
    expect((await lerOS(osId)).operacaoStatusV3).toBe("pronta");

    await receberOSNoCaixaV3(sid, osId, { linhas: [{ forma: "pix", valor: 420 }], sessaoId: caixa, operacaoId: gerarOperacaoIdV3() });
    const e1 = await entregarOSNoCaixaV3(sid, osId, { recebidoPor: "Cliente" });
    expect(e1).toMatchObject({ osId, entregue: true });
    expect(e1).not.toHaveProperty("os");
    const p = await lerOS(osId);
    expect(p.operacaoStatusV3).toBe("entregue");
    // Garantia iniciada pela entrega oficial (termo versionado "Entrega confirmada").
    const termos = (p.termosGarantiaV3 ?? []).length;
    expect(termos).toBeGreaterThan(0);
    expect(p.entregaV3).toBeTruthy();

    await entregarOSNoCaixaV3(sid, osId);
    const depois = await lerOS(osId);
    expect((depois.termosGarantiaV3 ?? []).length).toBe(termos);
    expect(depois.entregaV3).toEqual(p.entregaV3);
  });

  it("OS ainda na bancada não é entregue; dispensa de cobrança e data retroativa não passam pelo caixa", async () => {
    const sid = await novaLoja();
    const emExecucao = await novaOS(sid, "em_execucao", 0);
    await expect(entregarOSNoCaixaV3(sid, emExecucao)).rejects.toThrow(/Pronta ou Recebida/);
    const pronta = await novaOS(sid);
    await expect(
      entregarOSNoCaixaV3(sid, pronta, { semCobranca: { categoria: "cortesia", motivo: "QA" } } as never),
    ).rejects.toThrow(/situação financeira desta OS. Revise a cobrança antes de entregar/);
    // A forma do caixa descarta a dispensa: quem recusa é a guarda financeira OFICIAL (não a dispensa).
    expect((await lerOS(pronta)).operacaoStatusV3).toBe("pronta");
    expect((await lerOS(pronta)).entregaSemCobrancaV3).toBeUndefined();
  });
});

describe("D-CAIXA · busca, resumo e comprovante sem dados sensíveis, só da própria loja", () => {
  it("encontra por número/cliente, mostra valores e entregabilidade; nunca devolve senha, credenciais ou payload", async () => {
    const sid = await novaLoja();
    const outra = await novaLoja();
    const caixa = await abrirCaixa(sid);
    const osId = await novaOS(sid);
    const daOutra = await novaOS(outra);
    const numero = (await prisma.ordemServico.findUniqueOrThrow({ where: { id: osId } })).numero!;

    const achadas = await buscarOSNoCaixaV3(sid, numero);
    expect(achadas.map((o) => o.osId)).toEqual([osId]);
    expect(achadas[0]).toMatchObject({ total: 420, recebido: 0, saldo: 420, entregavel: false, status: "pronta" });
    semSensiveis(achadas);
    const porCliente = await buscarOSNoCaixaV3(sid, "Cliente Caixa");
    expect(porCliente.map((o) => o.osId)).not.toContain(daOutra);
    await expect(resumoOSNoCaixaV3(sid, daOutra)).rejects.toThrow(/não encontrada/);

    expect(await comprovanteOSNoCaixaV3(sid, osId)).toMatchObject({ disponivel: false });
    await receberOSNoCaixaV3(sid, osId, { linhas: [{ forma: "pix", valor: 420 }], sessaoId: caixa, operacaoId: gerarOperacaoIdV3() });
    const resumo = await resumoOSNoCaixaV3(sid, osId);
    expect(resumo).toMatchObject({ recebido: 420, saldo: 0, entregavel: true });
    semSensiveis(resumo);
    const comp = await comprovanteOSNoCaixaV3(sid, osId);
    expect(comp).toMatchObject({ disponivel: true, recibo: { valorPago: 420, saldoRestante: 0 } });
    semSensiveis(comp);
  });
});

describe("D-CAIXA-1 · sessão AUTORIZADA: própria, compartilhada com supervisor, nunca escolhida pelo servidor", () => {
  const receber = (sid: string, osId: string, sessaoId: string, valor = 10) =>
    receberOSNoCaixaV3(sid, osId, { linhas: [{ forma: "pix", valor }], sessaoId, operacaoId: gerarOperacaoIdV3() });

  it("a rota oficial grava a autoria; o Caixa recebe na PRÓPRIA sessão com operador e sessão rastreados", async () => {
    const sid = await novaLoja();
    const res = await abrirCaixaRota(
      new Request("http://localhost/api/ops/caixa/abrir", {
        method: "POST",
        headers: { "content-type": "application/json", "x-assistec-loja-id": sid },
        body: JSON.stringify({ saldoInicial: 0, terminalId: "PDV1", operador: "Rótulo livre do cliente" }),
      }),
    );
    expect(res.status).toBe(200);
    const caixa = ((await res.json()) as { sessaoId: string }).sessaoId;
    const gravada = await prisma.sessaoCaixa.findUniqueOrThrow({ where: { id: caixa } });
    // A autoria é o id da sessão autenticada — nunca o rótulo enviado pelo navegador.
    expect((gravada.payload as Payload).aberturaV3.usuarioId).toBe(sessao.id);

    const outraSessao = await abrirCaixa(sid, "qa-a3c-outro-operador");
    const lista = await sessoesCaixaParaReceberOSV3(sid);
    expect(Object.fromEntries(lista.map((s) => [s.sessaoId, s.propria]))).toEqual({ [caixa]: true, [outraSessao]: false });
    for (const s of lista) expect(Object.keys(s).sort()).toEqual(["abertaEm", "operador", "propria", "sessaoId", "terminalId"]);

    const osId = await novaOS(sid);
    const r = await receber(sid, osId, caixa, 100);
    expect(r).toMatchObject({ valorRecebido: 100 });
    const ops = await prisma.caixaOperacao.findMany({ where: { storeId: sid, tipo: "recebimento_cr" } });
    expect(ops.map((o) => o.sessaoId)).toEqual([caixa]);
    expect(ops[0]!.payload).toMatchObject({ operadorId: sessao.id, autorizacaoSessaoV3: { tipo: "propria", sessaoId: caixa } });
    const evento = ((await lerOS(osId)).timeline as Payload[]).find((e) => e.metadata?.operacaoId === r.operacaoId);
    expect(evento?.metadata).toMatchObject({ sessaoId: caixa, operadorId: sessao.id, autorizacaoSessaoV3: { tipo: "propria" } });
  });

  it("sessão de OUTRO operador: recusada sem o supervisor; token de outra sessão, ação, usuário ou loja não serve", async () => {
    const sid = await novaLoja();
    const outraLoja = await novaLoja();
    const alheia = await abrirCaixa(sid, "qa-a3c-outro-operador");
    const propria = await abrirCaixa(sid);
    const osId = await novaOS(sid);
    await expect(receber(sid, osId, alheia)).rejects.toThrow(/outro operador/);

    const tentativas = [
      { storeId: sid, action: ACAO_CAIXA_SESSAO_COMPARTILHADA_V3, resource: recursoSessaoCaixaV3(sid, propria) },
      { storeId: sid, action: ACAO_ENTREGA_SEM_COBRANCA_V3, resource: recursoSessaoCaixaV3(sid, alheia) },
      { storeId: sid, action: ACAO_CAIXA_SESSAO_COMPARTILHADA_V3, resource: recursoSessaoCaixaV3(sid, alheia), userId: "qa-a3c-outro-operador" },
      { storeId: outraLoja, action: ACAO_CAIXA_SESSAO_COMPARTILHADA_V3, resource: recursoSessaoCaixaV3(sid, alheia) },
    ];
    for (const t of tentativas) {
      sessao.token = await tokenSupervisor(t);
      await expect(receber(sid, osId, alheia)).rejects.toThrow(/outro operador/);
    }
    // Supervisor que perdeu o papel não autoriza mais (revalidado na transação).
    const rebaixado = (await prisma.user.create({ data: { name: "Ex-gerente QA", role: "CAIXA", pin: `opaque:qa-a3c-rebaixado:${SUFIXO}` } })).id;
    sessao.token = await tokenSupervisor({ storeId: sid, action: ACAO_CAIXA_SESSAO_COMPARTILHADA_V3, resource: recursoSessaoCaixaV3(sid, alheia), supervisor: rebaixado });
    await expect(receber(sid, osId, alheia)).rejects.toThrow(/outro operador/);
    expect(await titulo(sid, osId)).toBeNull();
    expect(await prisma.caixaOperacao.count({ where: { storeId: sid } })).toBe(0);

    sessao.token = await tokenSupervisor({ storeId: sid, action: ACAO_CAIXA_SESSAO_COMPARTILHADA_V3, resource: recursoSessaoCaixaV3(sid, alheia) });
    await receber(sid, osId, alheia, 50);
    const op = await prisma.caixaOperacao.findFirstOrThrow({ where: { storeId: sid, tipo: "recebimento_cr" } });
    expect(op.sessaoId).toBe(alheia);
    expect(op.payload).toMatchObject({ operadorId: sessao.id, autorizacaoSessaoV3: { tipo: "compartilhada", sessaoId: alheia, supervisorId, supervisorNome: "Gerente QA A3C" } });
  });

  it("versões com resultado (F13): a recusa de regra chega ao operador como texto, não como erro genérico", async () => {
    const sid = await novaLoja();
    const alheia = await abrirCaixa(sid, "qa-a3c-outro-operador");
    const propria = await abrirCaixa(sid);
    const osId = await novaOS(sid);
    const r1 = await receberOSNoCaixaV3ComResultado(sid, osId, { linhas: [{ forma: "pix", valor: 10 }], sessaoId: alheia, operacaoId: gerarOperacaoIdV3() });
    expect(r1).toEqual({ ok: false, mensagem: expect.stringMatching(/outro operador/) });
    const r2 = await receberOSNoCaixaV3ComResultado(sid, osId, { linhas: [{ forma: "pix", valor: 10 }], sessaoId: propria, operacaoId: gerarOperacaoIdV3(), saldoEsperado: 999 });
    expect(r2).toEqual({ ok: false, mensagem: expect.stringMatching(/saldo desta OS mudou/) });
    const r3 = await receberOSNoCaixaV3ComResultado(sid, osId, { linhas: [{ forma: "pix", valor: 420 }], sessaoId: propria, operacaoId: gerarOperacaoIdV3() });
    expect(r3).toMatchObject({ ok: true, valor: { valorRecebido: 420 } });
    expect(await entregarOSNoCaixaV3ComResultado(sid, osId)).toMatchObject({ ok: true, valor: { entregue: true } });
  });

  it("sessão legada (sem autoria) exige supervisor; várias sessões abertas: só a informada recebe", async () => {
    const sid = await novaLoja();
    const legada = await abrirCaixa(sid, null);
    const propria1 = await abrirCaixa(sid);
    const propria2 = await abrirCaixa(sid);
    const osId = await novaOS(sid);
    await expect(receber(sid, osId, legada)).rejects.toThrow(/não tem operador registrado/);
    await expect(receberOSNoCaixaV3(sid, osId, { linhas: [{ forma: "pix", valor: 10 }], operacaoId: gerarOperacaoIdV3() } as never)).rejects.toThrow(/Caixa fechado/);
    await receber(sid, osId, propria2, 20);
    const ops = await prisma.caixaOperacao.findMany({ where: { storeId: sid } });
    expect(ops.map((o) => o.sessaoId)).toEqual([propria2]);
    expect(ops.some((o) => o.sessaoId === propria1 || o.sessaoId === legada)).toBe(false);
  });
});

describe("D-CAIXA-2 · entrega com dispensa PRÉ-autorizada pelo gerente", () => {
  it("Caixa não entrega OS sem valor sem a dispensa do gerente; Caixa não autoriza; gerente autoriza com PIN; Caixa entrega", async () => {
    const sid = await novaLoja();
    const osId = await novaOS(sid, "pronta", 0);
    await expect(entregarOSNoCaixaV3(sid, osId)).rejects.toThrow();
    expect((await resumoOSNoCaixaV3(sid, osId)).entregavel).toBe(false);

    // O Caixa não dispensa cobrança, nem com um token válido.
    sessao.token = await tokenSupervisor({ storeId: sid, action: ACAO_ENTREGA_SEM_COBRANCA_V3, resource: recursoEntregaSemCobrancaV3(sid, osId) });
    await expect(autorizarEntregaSemCobrancaV3(sid, osId, { categoria: "cortesia", motivo: "Cliente fidelidade" })).rejects.toThrow(/Sem permissão/);

    sessao.role = "GERENTE";
    sessao.token = "";
    await expect(autorizarEntregaSemCobrancaV3(sid, osId, { categoria: "cortesia", motivo: "Cliente fidelidade" })).rejects.toThrow(/PIN de supervisor/);
    sessao.token = await tokenSupervisor({ storeId: sid, action: ACAO_ENTREGA_SEM_COBRANCA_V3, resource: recursoEntregaSemCobrancaV3(sid, "outra-os") });
    await expect(autorizarEntregaSemCobrancaV3(sid, osId, { categoria: "cortesia", motivo: "Cliente fidelidade" })).rejects.toThrow(/PIN de supervisor/);
    expect((await lerOS(osId)).entregaSemCobrancaV3).toBeUndefined();

    sessao.token = await tokenSupervisor({ storeId: sid, action: ACAO_ENTREGA_SEM_COBRANCA_V3, resource: recursoEntregaSemCobrancaV3(sid, osId) });
    const a = await autorizarEntregaSemCobrancaV3(sid, osId, { categoria: "cortesia", motivo: "Cliente fidelidade" });
    expect(a).toMatchObject({ jaAutorizada: false, autorizacao: { origem: "pre_autorizacao_supervisor", supervisorId, autorizadoPorId: supervisorId, solicitadoPorId: sessao.id, status: "ativo" } });
    expect((await autorizarEntregaSemCobrancaV3(sid, osId, { categoria: "cortesia", motivo: "Cliente fidelidade" })).jaAutorizada).toBe(true);
    await expect(autorizarEntregaSemCobrancaV3(sid, osId, { categoria: "garantia", motivo: "Outro motivo" })).rejects.toThrow(/já tem uma dispensa/);
    expect((await lerOS(osId)).operacaoStatusV3).toBe("pronta");

    sessao.role = "CAIXA";
    sessao.token = "";
    expect(await resumoOSNoCaixaV3(sid, osId)).toMatchObject({ entregavel: true });
    await entregarOSNoCaixaV3(sid, osId, { recebidoPor: "Cliente" });
    const p = await lerOS(osId);
    expect(p.operacaoStatusV3).toBe("entregue");
    expect(p.entregaSemCobrancaV3).toMatchObject({ origem: "pre_autorizacao_supervisor", supervisorId, snapshotFinanceiro: { decisao: "ALLOW_AUTHORIZED_NO_CHARGE" } });
    expect((p.termosGarantiaV3 ?? []).length).toBeGreaterThan(0);
    expect((p.timeline as Payload[]).some((e) => e.metadata?.evento === "entrega_sem_cobranca_pre_autorizada" && e.metadata?.supervisorId === supervisorId)).toBe(true);
  });

  it("dispensa cujo gerente perdeu o papel não serve mais no caixa", async () => {
    const sid = await novaLoja();
    const osId = await novaOS(sid, "pronta", 0);
    const gerente = (await prisma.user.create({ data: { name: "Gerente temporário QA", role: "ADMIN", pin: `opaque:qa-a3c-temp:${SUFIXO}:${seq}` } })).id;
    sessao.role = "GERENTE";
    sessao.token = await tokenSupervisor({ storeId: sid, action: ACAO_ENTREGA_SEM_COBRANCA_V3, resource: recursoEntregaSemCobrancaV3(sid, osId), supervisor: gerente });
    await autorizarEntregaSemCobrancaV3(sid, osId, { categoria: "cortesia", motivo: "Autorizada antes do rebaixamento" });
    await prisma.user.update({ where: { id: gerente }, data: { role: "CAIXA" } });
    sessao.role = "CAIXA";
    sessao.token = "";
    await expect(entregarOSNoCaixaV3(sid, osId)).rejects.toThrow(/não tem mais um gerente autorizado/);
    expect((await lerOS(osId)).operacaoStatusV3).toBe("pronta");
  });

  it("dispensa sem a autorização do gerente (outra origem) não serve no caixa", async () => {
    const sid = await novaLoja();
    const osId = await novaOS(sid, "pronta", 0);
    const p = await lerOS(osId);
    const semGerente = { versao: 1, categoria: "cortesia", motivo: "Sem gerente", autorizadoPorId: sessao.id, autorizadoPorNome: "Caixa", autorizadoEm: new Date().toISOString(), storeId: sid, status: "ativo" };
    await prisma.ordemServico.update({ where: { id: osId }, data: { payload: { ...p, entregaSemCobrancaV3: semGerente } as unknown as Prisma.InputJsonValue } });
    await expect(entregarOSNoCaixaV3(sid, osId)).rejects.toThrow(/autorizada pelo gerente/);
    expect(await resumoOSNoCaixaV3(sid, osId)).toMatchObject({ entregavel: false, motivoBloqueioEntrega: expect.stringMatching(/autorizada pelo gerente/) });
    expect((await lerOS(osId)).operacaoStatusV3).toBe("pronta");
  });

  it("a dispensa não perdoa saldo: OS com valor a cobrar não recebe pré-autorização", async () => {
    const sid = await novaLoja();
    const caixa = await abrirCaixa(sid);
    const osId = await novaOS(sid);
    await receberOSNoCaixaV3(sid, osId, { linhas: [{ forma: "pix", valor: 100 }], sessaoId: caixa, operacaoId: gerarOperacaoIdV3() });
    sessao.role = "GERENTE";
    sessao.token = await tokenSupervisor({ storeId: sid, action: ACAO_ENTREGA_SEM_COBRANCA_V3, resource: recursoEntregaSemCobrancaV3(sid, osId) });
    await expect(autorizarEntregaSemCobrancaV3(sid, osId, { categoria: "cortesia", motivo: "Tentar perdoar saldo" })).rejects.toThrow(/tem valor a cobrar/);
    expect((await lerOS(osId)).entregaSemCobrancaV3).toBeUndefined();
    sessao.role = "CAIXA";
    sessao.token = "";
    await expect(entregarOSNoCaixaV3(sid, osId)).rejects.toThrow();
    expect((await lerOS(osId)).operacaoStatusV3).toBe("pronta");
  });
});
