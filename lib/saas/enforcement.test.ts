import { describe, expect, it } from "vitest"
import { CLASSES_ESCRITA, decidirPorModo, mensagemRestricao, modoDoClaim, modulosDoPlano, TETO_CAIXA_APOS_LIMITE_MS } from "@/lib/saas/enforcement"
import { resolverEntitlement, type AssinaturaEntitlementInput } from "@/lib/saas/entitlement"
import {
  assertEscritaPermitida,
  CODIGO_CAIXA_ABERTO_DEPOIS,
  CODIGO_CAIXA_NOVO_BLOQUEADO,
  CODIGO_JANELA_ENCERRADA,
  CODIGO_SEM_CAIXA_ANTERIOR,
  EscritaRecusadaPorAssinatura,
  ehRecusaPorAssinatura,
  type ContextoEscrita,
  type TxEscrita,
} from "@/lib/saas/escrita-permitida"
import { montarStatusAssinatura } from "@/lib/saas/status-assinatura"
import { classifyPendingSyncFailure, pendingReasonView, PENDING_SYNC_CLASS } from "@/lib/vendas/pending-sync-classification"

const ON = { SAAS_ENTITLEMENT_ENFORCE: "on" }
const H = 60 * 60 * 1000
const LIMITE = new Date("2026-12-10T03:00:00.000Z") // fim do teste

function sub(p: Partial<AssinaturaEntitlementInput> = {}): AssinaturaEntitlementInput {
  return {
    organizationId: "org-1", planoId: "vendas-e-estoque", status: "trialing", trialEndsAt: LIMITE, currentPeriodEnd: null,
    graceEndsAt: null, suspendedMode: null, limitedSince: null, limiteUsuariosPorLoja: 2, cortesiaAte: null, ...p,
  }
}

/** TransactionClient falso: loja com/sem organização, assinatura, relógio do "banco" e sessões de caixa. */
function txFalso(o: { org?: string | null; assinatura?: AssinaturaEntitlementInput | null; agora: Date; sessoes?: { id: string; status: string; abertaEm: Date; terminalId?: string }[] }) {
  const consultas: string[] = []
  const tx: TxEscrita = {
    async $queryRaw<T>(q: { sql?: string; strings?: string[] }): Promise<T> {
      const texto = (q as { sql?: string }).sql ?? (q as { strings?: string[] }).strings?.join("?") ?? ""
      consultas.push(texto)
      if (texto.includes(`FROM "stores"`)) return [{ organizationId: o.org === undefined ? "org-1" : o.org }] as T
      if (texto.includes(`FROM "subscriptions"`)) return (o.assinatura ? [{ ...o.assinatura, agora: o.agora }] : []) as T
      return [{ agora: o.agora }] as T
    },
    sessaoCaixa: {
      async findFirst(args) {
        const w = args.where
        const lista = (o.sessoes ?? [])
          .filter((s) => (w.id ? s.id === w.id : true) && (w.status ? s.status === w.status : true) && (w.terminalId ? s.terminalId === w.terminalId : true))
          .sort((a, b) => b.abertaEm.getTime() - a.abertaEm.getTime())
        const s = lista[0]
        return s ? { id: s.id, status: s.status, abertaEm: s.abertaEm } : null
      },
    },
  }
  return { tx, consultas }
}

async function codigo(p: Promise<void>): Promise<string | null> {
  try {
    await p
    return null
  } catch (e) {
    if (ehRecusaPorAssinatura(e)) return e.codigo
    throw e
  }
}

const venda = (sessaoId?: string, aceitaSessaoFechada?: boolean): ContextoEscrita => ({ tipo: "movimento_caixa", acao: "venda", sessaoId, aceitaSessaoFechada })

describe("gate: decisão por modo e classe", () => {
  it("pleno libera tudo; limitado só leitura/regularização/conta/assinatura/caixa (caixa decidido na transação)", () => {
    for (const c of CLASSES_ESCRITA) expect(decidirPorModo("pleno", c).permitido).toBe(true)
    expect(decidirPorModo("limitado", "leitura").permitido).toBe(true)
    expect(decidirPorModo("limitado", "regularizacao").permitido).toBe(true)
    expect(decidirPorModo("limitado", "conta").permitido).toBe(true)
    expect(decidirPorModo("limitado", "assinatura").permitido).toBe(true)
    expect(decidirPorModo("limitado", "operacao_caixa").permitido).toBe(true)
    const r = decidirPorModo("limitado", "escrita_operacional", "teste_vencido")
    expect(r).toMatchObject({ permitido: false, status: 403, codigo: "ASSINATURA_MODO_LIMITADO" })
    expect(!r.permitido && r.mensagem).toMatch(/7 dias terminou.*Fale com a equipe/)
  })
  it("bloqueado recusa até leitura (só suspensão administrativa/sem assinatura/inconsistência chegam aqui); plataforma e infraestrutura nunca", () => {
    expect(decidirPorModo("bloqueado", "leitura")).toMatchObject({ permitido: false, codigo: "ASSINATURA_BLOQUEADA" })
    expect(decidirPorModo("bloqueado", "conta").permitido).toBe(true)
    expect(decidirPorModo("bloqueado", "plataforma").permitido).toBe(true)
    expect(decidirPorModo("bloqueado", "infraestrutura").permitido).toBe(true)
    expect(decidirPorModo("bloqueado", "externo").permitido).toBe(true)
  })
  it("inadimplência e teste vencido NUNCA bloqueiam leitura (dados do cliente não viram tática de cobrança)", () => {
    for (const status of ["trial_expired", "pending_payment", "past_due", "canceled"]) {
      const e = resolverEntitlement({ organizationId: "org-1" }, sub({ status, trialEndsAt: LIMITE }), new Date(LIMITE.getTime() + 90 * 24 * H))
      expect(e.modo, status).toBe("limitado")
      expect(decidirPorModo(e.modo, "leitura").permitido).toBe(true)
    }
  })
  it("claim: mapa ausente = desconhecido (consulta o banco); loja fora do mapa = legada", () => {
    expect(modoDoClaim(undefined, "x")).toBeUndefined()
    expect(modoDoClaim({}, "x")).toEqual({ modo: "pleno", motivo: "legado" })
    expect(modoDoClaim({ x: { modo: "limitado", motivo: "teste_vencido" } }, "x")?.modo).toBe("limitado")
  })
  it("plano nunca concede módulo fora dele; plano desconhecido = nenhum módulo", () => {
    expect(modulosDoPlano("vendas-e-estoque", ["home", "pdv", "finance", "service", "stock"])).toEqual(["home", "pdv", "stock"])
    expect(modulosDoPlano("plano-que-nao-existe", ["home", "pdv"])).toEqual([])
    expect(modulosDoPlano(null, ["home"])).toEqual([])
  })
  it("mensagens dizem o motivo e o próximo passo, sem expor dado", () => {
    expect(mensagemRestricao("limitado", "teste_vencido")).toContain("fechamento do caixa continuam")
    expect(mensagemRestricao("bloqueado", "suspenso")).toContain("suspenso")
  })
})

describe("transação: assertEscritaPermitida (§6.3, relógio do banco)", () => {
  const antes = new Date(LIMITE.getTime() - 2 * H)
  const sessoes = [{ id: "s-antes", status: "ABERTA", abertaEm: antes, terminalId: "PDV1" }]

  it("flag desligada: nenhuma consulta, nada recusado", async () => {
    const { tx, consultas } = txFalso({ assinatura: sub({ status: "trial_expired" }), agora: new Date(LIMITE.getTime() + H) })
    await assertEscritaPermitida(tx, "loja", { tipo: "abrir_caixa" }, {})
    expect(consultas).toEqual([])
  })
  it("loja legada: uma consulta (a da loja) e libera", async () => {
    const { tx, consultas } = txFalso({ org: null, agora: new Date() })
    await assertEscritaPermitida(tx, "loja", { tipo: "abrir_caixa" }, ON)
    expect(consultas).toHaveLength(1)
  })
  it("dia 6 do teste: tudo liberado", async () => {
    const { tx } = txFalso({ assinatura: sub(), agora: new Date(LIMITE.getTime() - 24 * H) })
    expect(await codigo(assertEscritaPermitida(tx, "loja", { tipo: "abrir_caixa" }, ON))).toBeNull()
    expect(await codigo(assertEscritaPermitida(tx, "loja", { tipo: "operacional", acao: "produto" }, ON))).toBeNull()
  })
  it("instante EXATO do vencimento (sem cron): caixa novo e escrita operacional recusados", async () => {
    const { tx } = txFalso({ assinatura: sub(), agora: LIMITE, sessoes })
    expect(await codigo(assertEscritaPermitida(tx, "loja", { tipo: "abrir_caixa" }, ON))).toBe(CODIGO_CAIXA_NOVO_BLOQUEADO)
    expect(await codigo(assertEscritaPermitida(tx, "loja", { tipo: "operacional", acao: "ajuste_estoque" }, ON))).toBe("ASSINATURA_MODO_LIMITADO")
  })
  it("caixa aberto ANTES do vencimento: venda/recebimento/sangria/suprimento/devolução dentro de 24 h", async () => {
    const { tx } = txFalso({ assinatura: sub(), agora: new Date(LIMITE.getTime() + 23 * H), sessoes })
    for (const acao of ["venda", "recebimento", "sangria", "suprimento", "devolucao", "troca"] as const) {
      expect(await codigo(assertEscritaPermitida(tx, "loja", { tipo: "movimento_caixa", acao, sessaoId: "s-antes" }, ON)), acao).toBeNull()
    }
    // sem sessaoId: a aberta mais recente do terminal
    expect(await codigo(assertEscritaPermitida(tx, "loja", { tipo: "movimento_caixa", acao: "venda", terminalId: "PDV1" }, ON))).toBeNull()
  })
  it("teto de 24 h: exatamente no teto já recusa (regularizável); fechamento continua liberado depois", async () => {
    const { tx } = txFalso({ assinatura: sub(), agora: new Date(LIMITE.getTime() + TETO_CAIXA_APOS_LIMITE_MS), sessoes })
    let erro: unknown
    try {
      await assertEscritaPermitida(tx, "loja", venda("s-antes"), ON)
    } catch (e) {
      erro = e
    }
    expect(erro).toBeInstanceOf(EscritaRecusadaPorAssinatura)
    expect((erro as EscritaRecusadaPorAssinatura).codigo).toBe(CODIGO_JANELA_ENCERRADA)
    expect((erro as EscritaRecusadaPorAssinatura).regularizavel).toBe(true)
    expect((erro as Error).message).toMatch(/continuam guardadas neste aparelho/)
    expect(await codigo(assertEscritaPermitida(tx, "loja", { tipo: "fechar_caixa" }, ON))).toBeNull()
  })
  it("caixa aberto DEPOIS do vencimento (ex.: corrida na abertura) nunca recebe venda", async () => {
    const { tx } = txFalso({ assinatura: sub(), agora: new Date(LIMITE.getTime() + H), sessoes: [{ id: "s-depois", status: "ABERTA", abertaEm: LIMITE }] })
    expect(await codigo(assertEscritaPermitida(tx, "loja", venda("s-depois"), ON))).toBe(CODIGO_CAIXA_ABERTO_DEPOIS)
  })
  it("sem caixa anterior: recusa com código próprio", async () => {
    const { tx } = txFalso({ assinatura: sub(), agora: new Date(LIMITE.getTime() + H), sessoes: [] })
    expect(await codigo(assertEscritaPermitida(tx, "loja", venda(), ON))).toBe(CODIGO_SEM_CAIXA_ANTERIOR)
  })
  it("venda pendente da sessão antiga JÁ FECHADA: só pelo caminho explícito de regularização (sessão é a prova, não a hora do navegador)", async () => {
    const { tx } = txFalso({ assinatura: sub(), agora: new Date(LIMITE.getTime() + 2 * H), sessoes: [{ id: "s-antes", status: "FECHADA", abertaEm: antes }] })
    expect(await codigo(assertEscritaPermitida(tx, "loja", venda("s-antes", true), ON))).toBeNull()
    // P2-03: sessaoId de caixa fechado sem regularização explícita não abre a janela.
    expect(await codigo(assertEscritaPermitida(tx, "loja", venda("s-antes"), ON))).toBe(CODIGO_SEM_CAIXA_ANTERIOR)
    expect(await codigo(assertEscritaPermitida(tx, "loja", { tipo: "movimento_caixa", acao: "devolucao", sessaoId: "s-antes" }, ON))).toBe(CODIGO_SEM_CAIXA_ANTERIOR)
  })
  it("bloqueado: até venda na sessão antiga é recusada; fechar continua", async () => {
    const { tx } = txFalso({ assinatura: sub({ status: "suspended", suspendedMode: "bloqueado", limitedSince: LIMITE }), agora: new Date(LIMITE.getTime() + H), sessoes })
    expect(await codigo(assertEscritaPermitida(tx, "loja", venda("s-antes"), ON))).toBe("ASSINATURA_BLOQUEADA")
    expect(await codigo(assertEscritaPermitida(tx, "loja", { tipo: "fechar_caixa" }, ON))).toBeNull()
  })
  it("cortesia vigente libera; suspensão prevalece sobre cortesia", async () => {
    const depois = new Date(LIMITE.getTime() + 5 * H)
    const cortesia = txFalso({ assinatura: sub({ status: "trial_expired", cortesiaAte: new Date(depois.getTime() + H) }), agora: depois })
    expect(await codigo(assertEscritaPermitida(cortesia.tx, "loja", { tipo: "abrir_caixa" }, ON))).toBeNull()
    const suspensa = txFalso({ assinatura: sub({ status: "suspended", cortesiaAte: new Date(depois.getTime() + H), limitedSince: LIMITE }), agora: depois })
    expect(await codigo(assertEscritaPermitida(suspensa.tx, "loja", { tipo: "abrir_caixa" }, ON))).toBe(CODIGO_CAIXA_NOVO_BLOQUEADO)
  })
  it("organização sem assinatura (inconsistente): bloqueado", async () => {
    const { tx } = txFalso({ assinatura: null, agora: new Date() })
    expect(await codigo(assertEscritaPermitida(tx, "loja", { tipo: "operacional", acao: "x" }, ON))).toBe("ASSINATURA_BLOQUEADA")
  })
})

describe("cortesia encerrada preserva a janela do caixa", () => {
  it("limitedSince passa a ser o fim da cortesia (não o vencimento antigo do teste)", () => {
    const fimCortesia = new Date(LIMITE.getTime() + 10 * 24 * H)
    const e = resolverEntitlement({ organizationId: "org-1" }, sub({ status: "trial_expired", limitedSince: LIMITE, cortesiaAte: fimCortesia }), new Date(fimCortesia.getTime() + H))
    expect(e.modo).toBe("limitado")
    expect(e.limitedSince).toBe(fimCortesia.toISOString())
  })
  it("suspensão não herda a cortesia", () => {
    const e = resolverEntitlement({ organizationId: "org-1" }, sub({ status: "suspended", limitedSince: LIMITE, cortesiaAte: new Date(LIMITE.getTime() + H) }), new Date(LIMITE.getTime() + 2 * H))
    expect(e.limitedSince).toBe(LIMITE.toISOString())
  })
})

describe("faixa do topo (status)", () => {
  const ent = (agora: Date, p: Partial<AssinaturaEntitlementInput> = {}) => resolverEntitlement({ organizationId: "org-1" }, sub(p), agora)
  it("dia 1: dias restantes, data de fim, usuários", () => {
    const agora = new Date(LIMITE.getTime() - 6.5 * 24 * H)
    const s = montarStatusAssinatura(ent(agora), agora, 1)
    expect(s).toMatchObject({ comercial: true, aviso: "teste", diasRestantes: 7, usuarios: { usados: 1, limite: 2 }, trialEndsAt: LIMITE.toISOString() })
  })
  it("48 h antes vira aviso urgente em horas; vencido vira modo limitado com próximo passo", () => {
    const a = new Date(LIMITE.getTime() - 47 * H)
    expect(montarStatusAssinatura(ent(a), a, 2)).toMatchObject({ aviso: "teste_48h", horasRestantes: 47 })
    const b = new Date(LIMITE.getTime() + H)
    const s = montarStatusAssinatura(ent(b), b, 2)
    expect(s).toMatchObject({ aviso: "limitado", titulo: "Modo limitado", contato: { href: "/gestao-lojas" } })
  })
  it("assinatura ativa ou loja legada: sem faixa", () => {
    const agora = new Date()
    expect(montarStatusAssinatura(ent(agora, { status: "active" }), agora, 1)).toMatchObject({ comercial: true, aviso: null })
    expect(montarStatusAssinatura(resolverEntitlement({ organizationId: null }, null, agora), agora, 9)).toEqual({ comercial: false })
  })
})

describe("PDV: recusa por assinatura mantém a venda pendente no aparelho", () => {
  it("códigos de assinatura → ACTION_REQUIRED (nunca descartada, nunca retry infinito); indisponível → retry", () => {
    for (const code of ["ASSINATURA_MODO_LIMITADO", "ASSINATURA_JANELA_CAIXA_ENCERRADA", "ASSINATURA_CAIXA_ABERTO_APOS_LIMITE", "ASSINATURA_SEM_CAIXA_ANTERIOR", "ASSINATURA_BLOQUEADA"]) {
      expect(classifyPendingSyncFailure({ httpStatus: 403, code }), code).toBe(PENDING_SYNC_CLASS.ACTION_REQUIRED)
      expect(pendingReasonView({ httpStatus: 403, code }).title).toMatch(/guardada neste aparelho/)
    }
    expect(classifyPendingSyncFailure({ httpStatus: 503, code: "ASSINATURA_NAO_VERIFICADA" })).toBe(PENDING_SYNC_CLASS.AUTO_RETRY)
  })
})
