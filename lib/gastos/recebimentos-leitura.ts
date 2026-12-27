import "server-only"
import type { CarteiraFinanceira, Prisma } from "@/generated/prisma"
import { saldoCarteiraGasto } from "@/lib/financeiro/services/carteiras-service"
import { TROCA_PAYLOAD_SCHEMA } from "@/lib/pdv/trocas/troca-disponibilidade"
import {
  centavosDeReais, distribuirRecebimentos, formaRecebimento, lerConfigRecebimentos, lerVendaRecebida, parcelasDoCartao, PRAZOS_RECEBIMENTO,
  type ConfigRecebimentos, type DevolucaoLida, type MovimentoLido, type ParteConta, type ReciboTitulo, type VendaRecebida,
} from "./recebimentos-contas"
import { centavosConsulta } from "./query-calculo"
import type { FinanceiroContextoAutorizado } from "./types"

const objeto = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
/** Venda a prazo de cartão feita antes do vínculo ainda pode cair depois dele. */
const corteDasVendas = (config: ConfigRecebimentos) =>
  new Date(new Date(config.versoes[0].desde).getTime() - (Math.max(...PRAZOS_RECEBIMENTO) + 1) * 86_400_000)
const origemDe = (m: MovimentoLido) => m.origem.trim().toLowerCase()

/**
 * Busca, na mesma transação da consulta, só o que o cálculo precisa: a divisão do pagamento de cada
 * venda, a forma da devolução e a dos recebimentos. Nada de cliente, itens ou texto livre.
 */
export async function carregarRecebimentos(db: Prisma.TransactionClient, storeId: string, p: {
  config: ConfigRecebimentos
  contas: readonly { id: string; createdAt: Date }[]
  movimentos: readonly MovimentoLido[]
  titulosReceber: readonly { id: string; payload: unknown }[]
}): Promise<Map<string, ParteConta[]>> {
  const corte = corteDasVendas(p.config)
  const semConta = p.movimentos.filter(m => !m.carteiraId)
  const recentes = semConta.filter(m => m.instante >= corte && m.referenciaId)
  const devolucaoIds = [...new Set(recentes.filter(m => origemDe(m) === "devolucao_pdv").map(m => m.referenciaId!))]

  const devolucoes = new Map<string, DevolucaoLida>()
  if (devolucaoIds.length) {
    const linhas = await db.$queryRaw<Array<{ id: string; venda: string; forma: string | null }>>`
      SELECT id, "vendaLocalId" AS venda,
        CASE WHEN payload->>'schema'=${TROCA_PAYLOAD_SCHEMA} THEN payload->'resultado'->'reembolso'->>'forma' END AS forma
      FROM devolucoes_venda WHERE "storeId"=${storeId} AND id=ANY(${devolucaoIds})`
    for (const d of linhas) {
      const forma = d.forma === "dinheiro" || d.forma === "pix" || d.forma === "estorno_cartao" ? d.forma : null
      devolucoes.set(d.id, { vendaRef: d.venda.trim(), forma })
    }
  }

  const pedidos = [...new Set([
    ...recentes.filter(m => origemDe(m) === "venda" || origemDe(m) === "cancelamento_pdv").map(m => m.referenciaId!),
    ...[...devolucoes.values()].filter(d => d.forma === "estorno_cartao").map(d => d.vendaRef),
  ])]
  const vendas = new Map<string, VendaRecebida>()
  if (pedidos.length) {
    const linhas = await db.$queryRaw<Array<{ pedido: string; at: Date; total: number; formas: unknown; parcelas: unknown }>>`
      SELECT "pedidoId" AS pedido, at, total, payload->'paymentBreakdown' AS formas, payload->'cartaoCreditoParcelas' AS parcelas
      FROM vendas WHERE "storeId"=${storeId} AND "pedidoId"=ANY(${pedidos})`
    for (const v of linhas) {
      const lida = lerVendaRecebida({ at: v.at, total: v.total, breakdown: v.formas, parcelas: v.parcelas })
      if (lida) vendas.set(v.pedido, lida)
    }
  }

  const recibos = new Map<string, ReciboTitulo[]>()
  const anotar = (titulo: string, r: ReciboTitulo) => recibos.set(titulo, [...(recibos.get(titulo) ?? []), r])
  const comMovimento = new Set(semConta.flatMap(m => [m.receberTituloId, m.referenciaId].filter((id): id is string => Boolean(id))))
  for (const t of p.titulosReceber) {
    if (!comMovimento.has(t.id)) continue
    const historico = objeto(t.payload).historico
    for (const bruto of Array.isArray(historico) ? historico : []) {
      const h = objeto(bruto), valor = centavosDeReais(h.valor), em = typeof h.at === "string" ? new Date(h.at) : null
      if (!["pagamento", "liquidacao"].includes(String(h.tipo ?? "").toLowerCase()) || !valor || !em || !Number.isFinite(em.getTime())) continue
      anotar(t.id, { em, formas: [{ forma: formaRecebimento(h.formaPagamento), valor, parcelas: parcelasDoCartao(h.parcelasCartao) }] })
    }
  }
  // O.S. paga de duas formas grava um movimento só; a divisão está nas operações do caixa.
  const operacoes = comMovimento.size ? await db.$queryRaw<Array<{ at: Date; valor: number; forma: string | null; parcelas: unknown; titulo: string | null; operacao: string | null }>>`
    SELECT at, valor, payload->>'formaPagamento' AS forma, payload->'parcelasCartao' AS parcelas, payload->>'tituloId' AS titulo, payload->>'operacaoId' AS operacao
    FROM caixa_operacoes WHERE "storeId"=${storeId} AND tipo='recebimento_cr' AND at>=${corte} ORDER BY at, id` : []
  const porOperacao = new Map<string, ReciboTitulo>()
  for (const o of operacoes) {
    const valor = centavosDeReais(o.valor)
    if (!o.titulo || !valor || !comMovimento.has(o.titulo)) continue
    const linha = { forma: formaRecebimento(o.forma), valor, parcelas: parcelasDoCartao(o.parcelas) }
    const chave = o.operacao ? `${o.titulo}:${o.operacao}` : null
    const aberto = chave ? porOperacao.get(chave) : undefined
    if (aberto) { aberto.formas.push(linha); continue }
    const recibo: ReciboTitulo = { em: o.at, formas: [linha] }
    if (chave) porOperacao.set(chave, recibo)
    anotar(o.titulo, recibo)
  }

  return distribuirRecebimentos({
    config: p.config, vendas, devolucoes, recibos, movimentos: semConta,
    contas: new Map(p.contas.map(c => [c.id, { criadaEm: c.createdAt }])),
  })
}

/** Saldo de verdade da conta: os lançamentos dela mais as vendas da loja que já caíram. */
export async function saldoContaComVendas(tx: Prisma.TransactionClient, ctx: FinanceiroContextoAutorizado, conta: CarteiraFinanceira, agora: Date): Promise<bigint> {
  const lancado = await saldoCarteiraGasto(tx, ctx, conta)
  return ctx.tipo === "EMPRESA" ? lancado + ((await vendasNasContas(tx, ctx, agora)).get(conta.id) ?? BigInt(0)) : lancado
}

/**
 * Quanto das vendas já caiu em cada conta, para quem confere saldo antes de gravar.
 * O saldo guardado na conta soma só os lançamentos dela; esta parte é calculada.
 */
export async function vendasNasContas(db: Prisma.TransactionClient, escopo: { storeId: string; perfilId: string }, agora: Date): Promise<Map<string, bigint>> {
  const { storeId, perfilId } = escopo, where = { storeId, OR: [{ perfilId }, { perfilId: null }] }
  const total = new Map<string, bigint>()
  const ajustes = await db.storeSettings.findUnique({ where: { storeId }, select: { cardFees: true } })
  const config = lerConfigRecebimentos(ajustes?.cardFees)
  if (!config) return total
  const corte = corteDasVendas(config)
  const [contas, linhas] = await Promise.all([
    db.carteiraFinanceira.findMany({ where, select: { id: true, createdAt: true } }),
    db.movimentacaoFinanceira.findMany({ where: { ...where, carteiraId: null, AND: [{ OR: [{ ocorridoEm: { gte: corte } }, { ocorridoEm: null, createdAt: { gte: corte } }] }] },
      select: { id: true, tipo: true, origem: true, referenciaId: true, receberTituloId: true, formaPagamento: true, valor: true, valorCentavos: true, ocorridoEm: true, createdAt: true } }),
  ])
  const movimentos = linhas.map((m): MovimentoLido => ({ id: m.id, tipo: m.tipo, origem: m.origem, referenciaId: m.referenciaId, receberTituloId: m.receberTituloId,
    carteiraId: null, formaPagamento: m.formaPagamento, instante: m.ocorridoEm ?? m.createdAt, valor: centavosConsulta(m.valor, m.valorCentavos) }))
  const titulos = [...new Set(movimentos.flatMap(m => [m.receberTituloId, m.referenciaId].filter((id): id is string => Boolean(id))))]
  const titulosReceber = titulos.length ? await db.contaReceberTitulo.findMany({ where: { ...where, id: { in: titulos } }, select: { id: true, payload: true } }) : []
  const partes = await carregarRecebimentos(db, storeId, { config, contas, movimentos, titulosReceber })
  for (const m of movimentos) {
    if (m.instante > agora) continue
    for (const p of partes.get(m.id) ?? []) {
      if (!p.carteiraId || p.caiEm > agora) continue
      const liquido = p.valor - p.taxa
      total.set(p.carteiraId, (total.get(p.carteiraId) ?? BigInt(0)) + (m.tipo === "entrada" ? liquido : -liquido))
    }
  }
  return total
}
