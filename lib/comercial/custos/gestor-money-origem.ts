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
import { gestorMoneyAtivo } from "@/lib/gastos/ativacao"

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

/** Lê e valida o gasto da loja (perfil EMPRESA da loja). Nunca escreve no Gestor Money. */
export async function lerGastoComoOrigemTx(
  tx: Prisma.TransactionClient,
  args: { storeId: string; gastoId: string; env?: Record<string, string | undefined> },
): Promise<GastoComoOrigem> {
  if (!gestorMoneyAtivo(args.env)) {
    throw new GestorMoneyOrigemError(409, "GESTOR_MONEY_NAO_DISPONIVEL", "O Gestor Money está desligado nesta implantação. Vincule pelo título em Contas a Pagar.")
  }
  const gasto = await tx.gasto.findFirst({
    where: { id: args.gastoId, perfil: { storeId: args.storeId } },
    select: {
      id: true, descricao: true, valorCentavos: true, dataGasto: true, contraparteTexto: true,
      fornecedor: { select: { name: true } }, titulos: { select: { id: true, status: true } },
      alocacoes: { select: { id: true, valorCentavos: true, estornadoCentavos: true, compensaAlocacaoId: true } },
    },
  })
  if (!gasto) throw new GestorMoneyOrigemError(404, "GASTO_NAO_ENCONTRADO", "Gasto não encontrado no Gestor Money desta loja.")
  const valor = Number(gasto.valorCentavos)
  if (!Number.isSafeInteger(valor) || valor <= 0) throw new GestorMoneyOrigemError(409, "GASTO_SEM_VALOR", "Gasto sem valor não pode ser rateado.")
  if (gasto.titulos.length > 0 && gasto.titulos.every((t) => ["cancelado", "estornado"].includes(String(t.status).toLowerCase()))) {
    throw new GestorMoneyOrigemError(409, "GASTO_CANCELADO", "Todos os títulos deste gasto estão cancelados/estornados.")
  }
  // Revisão final P2-7: gasto pago direto (sem título) e depois estornado por inteiro não é origem.
  if (gasto.titulos.length === 0 && gasto.alocacoes.length > 0) {
    // Na #405 o estorno é uma alocação COMPENSATÓRIA (compensaAlocacaoId) — líquido = originais − compensações.
    const originais = gasto.alocacoes.filter((a) => !a.compensaAlocacaoId).reduce((s, a) => s + Number(a.valorCentavos), 0)
    const compensado = gasto.alocacoes.filter((a) => a.compensaAlocacaoId).reduce((s, a) => s + Math.abs(Number(a.valorCentavos)), 0)
    const estornadoMarcado = gasto.alocacoes.filter((a) => !a.compensaAlocacaoId).reduce((s, a) => s + Number(a.estornadoCentavos ?? 0), 0)
    const liquido = originais - Math.max(compensado, estornadoMarcado)
    if (!(liquido > 0)) throw new GestorMoneyOrigemError(409, "GASTO_ESTORNADO", "O pagamento deste gasto foi estornado: não pode ser apropriado.")
  }
  return {
    gastoId: gasto.id,
    valorTotalCentavos: valor,
    descricao: gasto.descricao.slice(0, 200),
    fornecedorNome: (gasto.fornecedor?.name ?? gasto.contraparteTexto ?? "").trim(),
    dataReferencia: gasto.dataGasto,
    tituloIds: gasto.titulos.map((t) => t.id),
  }
}

/** O título pertence a um gasto do Gestor Money? Então a origem é o GASTO (identidade única). */
export function tituloPertenceAGasto(titulo: unknown): string | null {
  const g = (titulo as { gastoId?: unknown } | null)?.gastoId
  return typeof g === "string" && g.length > 0 ? g : null
}
