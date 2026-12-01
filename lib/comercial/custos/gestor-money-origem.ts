/**
 * Vínculo de custo comercial com um GASTO do Gestor Money (PR 2 dependente da #405 · ADR-0025).
 *
 * O Gestor Money e o Financeiro do OmniGestão consomem o MESMO motor financeiro canônico: este adaptador
 * não cria gasto, título, pagamento nem movimento — só LÊ o gasto já registrado para servir de origem de
 * apropriação (rateio por quantidade e valor, com a mesma trava de capacidade de `comercial_custos_origens`).
 *
 * Identidade única da origem: um gasto pode ter títulos em Contas a Pagar (`ContaPagarTitulo.gastoId`).
 * O GASTO é a origem; o título dele não pode virar uma segunda origem (nem o contrário) — senão o mesmo
 * dinheiro seria apropriado duas vezes. Fail-closed com o módulo desligado (`GESTOR_MONEY_ENABLED`).
 */
import type { Prisma } from "@/generated/prisma"
import { normalizePagarStatus } from "@/lib/financeiro/contracts/status"
import { gestorMoneyAtivoParaLoja } from "@/lib/gastos/ativacao"
import { asCentavos, reaisLegadoParaCentavos } from "./money"

export class GestorMoneyOrigemError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
    this.name = "GestorMoneyOrigemError"
  }
}

export type GastoComoOrigem = {
  gastoId: string
  valorTotalCentavos: number
  descricao: string
  fornecedorNome: string
  dataReferencia: Date
  tituloIds: string[]
}

/** As mesmas linhas que o Financeiro atualiza ao cancelar uma parcela ou compensar a alocação original. */
export async function travarGastoComoOrigemTx(tx: Prisma.TransactionClient, storeId: string, gastoId: string) {
  if (!gestorMoneyAtivoParaLoja(storeId)) return
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT g."id" FROM "gastos" g
    JOIN "financeiro_perfis" p ON p."id" = g."perfilId" AND p."storeId" = g."storeId" AND p."tipo" = 'EMPRESA'
    WHERE g."id" = ${gastoId} AND g."storeId" = ${storeId} FOR SHARE OF g`
  if (rows.length === 0) return
  await tx.$queryRaw`SELECT "id" FROM "contas_pagar_titulos" WHERE "gastoId" = ${gastoId} AND "storeId" = ${storeId}
    ORDER BY "id" COLLATE "C" FOR SHARE`
  await tx.$queryRaw`SELECT "id" FROM "alocacoes_pagamento" WHERE "gastoId" = ${gastoId} AND "storeId" = ${storeId} AND "compensaAlocacaoId" IS NULL
    ORDER BY "id" COLLATE "C" FOR SHARE`
}

/** Lê e valida o gasto da loja (perfil EMPRESA da loja). Nunca escreve no Gestor Money. */
export async function lerGastoComoOrigemTx(
  tx: Prisma.TransactionClient,
  args: { storeId: string; gastoId: string; env?: Record<string, string | undefined>; incluirSemSaldo?: boolean },
): Promise<GastoComoOrigem> {
  if (!gestorMoneyAtivoParaLoja(args.storeId, args.env)) {
    throw new GestorMoneyOrigemError(409, "GESTOR_MONEY_NAO_DISPONIVEL", "O Gestor Money está desligado nesta implantação. Vincule pelo título em Contas a Pagar.")
  }
  const gasto = await tx.gasto.findFirst({
    where: { id: args.gastoId, storeId: args.storeId, perfil: { storeId: args.storeId, tipo: "EMPRESA" } },
    select: {
      id: true, descricao: true, valorCentavos: true, dataGasto: true, contraparteTexto: true,
      fornecedor: { select: { name: true, storeId: true } },
      titulos: { where: { storeId: args.storeId }, select: { id: true, status: true, valor: true, valorCentavos: true, ativo: true } },
      alocacoes: { where: { storeId: args.storeId }, select: { valorCentavos: true, estornadoCentavos: true, compensaAlocacaoId: true } },
    },
  })
  if (!gasto) throw new GestorMoneyOrigemError(404, "GASTO_NAO_ENCONTRADO", "Gasto não encontrado no Gestor Money desta loja.")
  const valor = asCentavos(Number(gasto.valorCentavos))
  if (valor === null || (valor === 0 && !args.incluirSemSaldo)) throw new GestorMoneyOrigemError(409, "GASTO_SEM_VALOR", "Gasto sem valor válido não pode ser rateado.")
  const titulosVigentes = gasto.titulos.filter((t) => {
    const status = normalizePagarStatus(t.status)
    return t.ativo && status !== "cancelado" && status !== "estornado"
  })
  if (!args.incluirSemSaldo && gasto.titulos.length > 0 && titulosVigentes.length === 0) {
    throw new GestorMoneyOrigemError(409, "GASTO_CANCELADO", "Todos os títulos deste gasto estão cancelados/estornados.")
  }
  // Revisão final P2-C: a capacidade é o valor LÍQUIDO do gasto — com títulos, só os vivos (parcelas
  // canceladas saem); sem título (pago direto), o pago menos os estornos. Nunca acima do valor do gasto.
  let capacidade = valor
  // Revisão final P2-7: gasto pago direto (sem título) e depois estornado por inteiro não é origem.
  if (gasto.titulos.length === 0 && gasto.alocacoes.length > 0) {
    // Na #405 o estorno é uma alocação COMPENSATÓRIA (compensaAlocacaoId) — líquido = originais − compensações.
    const originais = gasto.alocacoes.filter((a) => !a.compensaAlocacaoId)
    const pago = originais.reduce((s, a) => s + BigInt(a.valorCentavos.toString()), BigInt(0))
    const compensado = gasto.alocacoes.filter((a) => a.compensaAlocacaoId).reduce((s, a) => s + BigInt(a.valorCentavos.toString()), BigInt(0))
    const estornadoMarcado = originais.reduce((s, a) => s + BigInt(a.estornadoCentavos.toString()), BigInt(0))
    const liquido = pago - (compensado > estornadoMarcado ? compensado : estornadoMarcado)
    if (liquido <= BigInt(0) && !args.incluirSemSaldo) throw new GestorMoneyOrigemError(409, "GASTO_ESTORNADO", "O pagamento deste gasto foi estornado: não pode ser apropriado.")
    capacidade = liquido <= BigInt(0) ? 0 : liquido < BigInt(capacidade) ? Number(liquido) : capacidade
  }
  if (gasto.titulos.length > 0) {
    capacidade = Math.min(capacidade, titulosVigentes.reduce((s, t) => {
      const valorLegado = reaisLegadoParaCentavos(t.valor)
      const valorCanonico = t.valorCentavos == null ? valorLegado : Number(t.valorCentavos)
      return s + Math.max(0, Math.min(valorLegado, valorCanonico))
    }, 0))
  }
  return {
    gastoId: gasto.id,
    valorTotalCentavos: capacidade,
    descricao: gasto.descricao.slice(0, 200),
    fornecedorNome: ((gasto.fornecedor?.storeId === args.storeId ? gasto.fornecedor.name : null) ?? gasto.contraparteTexto ?? "").trim(),
    dataReferencia: gasto.dataGasto,
    tituloIds: gasto.titulos.map((t) => t.id),
  }
}

/** O título pertence a um gasto do Gestor Money? Então a origem é o GASTO (identidade única). */
export function tituloPertenceAGasto(titulo: unknown): string | null {
  const g = (titulo as { gastoId?: unknown } | null)?.gastoId
  return typeof g === "string" && g.length > 0 ? g : null
}
