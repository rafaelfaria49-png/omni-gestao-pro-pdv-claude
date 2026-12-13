import type { AparelhoFisico, ComercialCustoLancamento, Prisma } from "@/generated/prisma"
import { AparelhoFailError, eventoTx, fail, type AparelhoCtx, type Fail } from "@/lib/aparelhos/service"
import { sha256Json } from "@/lib/aparelhos/sale-hook-shared"
import { saldoDaApropriacao } from "./apropriacao-financeira"

const ACAO = "comercial_custo_excedente_regularizado"

export type RegularizacaoExcedenteInput = {
  operationId: string
  motivo: string
  valorLiquidoCentavos: number
  valorApropriadoCentavos: number
}

export function solicitouRegularizacaoExcedente(raw: unknown): boolean {
  return raw !== null && typeof raw === "object" && "regularizacaoExcedente" in raw
}

export function parseRegularizacaoExcedente(raw: unknown): { ok: true; input: RegularizacaoExcedenteInput } | Fail {
  const r = (raw ?? {}) as Record<string, unknown>
  const operationId = typeof r.operationId === "string" ? r.operationId.trim() : ""
  if (!/^[A-Za-z0-9_-]{8,100}$/.test(operationId)) return fail(400, "OPERACAO_INVALIDA", "Identificador de regularização inválido.", "operationId")
  const motivo = typeof r.motivo === "string" ? r.motivo.trim() : ""
  if (motivo.length < 5 || motivo.length > 300) return fail(400, "MOTIVO_OBRIGATORIO", "Informe um motivo entre 5 e 300 caracteres.", "motivo")
  const previa = r.regularizacaoExcedente as Partial<RegularizacaoExcedenteInput> | null
  const valorLiquidoCentavos = previa?.valorLiquidoCentavos
  const valorApropriadoCentavos = previa?.valorApropriadoCentavos
  if (typeof valorLiquidoCentavos !== "number" || !Number.isSafeInteger(valorLiquidoCentavos) || valorLiquidoCentavos < 0
      || typeof valorApropriadoCentavos !== "number" || !Number.isSafeInteger(valorApropriadoCentavos) || valorApropriadoCentavos <= valorLiquidoCentavos) {
    return fail(400, "PREVIA_REGULARIZACAO_INVALIDA", "Recarregue o excedente da apropriação para regularizá-lo.")
  }
  return { ok: true, input: { operationId, motivo, valorLiquidoCentavos, valorApropriadoCentavos } }
}

function stop(status: number, code: string, message: string): never {
  throw new AparelhoFailError(fail(status, code, message))
}

type AjusteRegistrado = { reduzidoCentavos: number; substitutoId: string | null }

/** Alvo e lançamento já travados. O histórico da venda é independente do razão da apropriação. */
export async function regularizarExcedenteTx(
  tx: Prisma.TransactionClient,
  ctx: AparelhoCtx,
  lancamento: ComercialCustoLancamento,
  unit: AparelhoFisico | null,
  input: RegularizacaoExcedenteInput,
) {
  const auditId = `apropriacao-${sha256Json([ctx.storeId, lancamento.id, input.operationId])}`
  const hash = sha256Json([ctx.storeId, lancamento.id, input])
  const registro = await tx.logsAuditoria.findUnique({ where: { id: auditId }, select: { action: true, metadata: true } })
  if (registro) {
    const dados = JSON.parse(registro.metadata ?? "null") as ({ hash: string; ajuste: AjusteRegistrado } | null)
    if (registro.action !== ACAO || dados?.hash !== hash) stop(409, "OPERACAO_REUTILIZADA", "Esta regularização já foi registrada com outro conteúdo.")
    return { ok: true as const, replay: true, lancamento, regularizacao: dados.ajuste }
  }
  if (lancamento.status !== "ativo") stop(409, "LANCAMENTO_JA_ESTORNADO", "O custo já foi estornado. Recarregue a composição.")
  const valorOriginalCentavos = lancamento.valorCentavos
  if (!valorOriginalCentavos || (!lancamento.origemFinanceiraId && !lancamento.contaPagarTituloId)) {
    stop(409, "SEM_APROPRIACAO_FINANCEIRA", "Este lançamento precisa ter uma origem financeira e um valor apropriado para ser regularizado.")
  }
  const saldo = await saldoDaApropriacao(tx, ctx.storeId, lancamento, true)
  if (!saldo) stop(409, "ORIGEM_INDISPONIVEL", "Consulte a origem financeira antes de regularizar este custo.")
  if (!saldo.excedenteCentavos || saldo.valorLiquidoCentavos !== input.valorLiquidoCentavos || saldo.valorApropriadoCentavos !== input.valorApropriadoCentavos) {
    stop(409, "APROPRIACAO_DESATUALIZADA", "O saldo da origem mudou. Recarregue o custo e confirme o excedente atualizado.")
  }

  const reduzidoCentavos = Math.min(valorOriginalCentavos, saldo.excedenteCentavos)
  const valorRegularizadoCentavos = valorOriginalCentavos - reduzidoCentavos
  const original = await tx.comercialCustoLancamento.update({
    where: { id: lancamento.id, storeId: ctx.storeId, status: "ativo" },
    data: { status: "estornado", estornadoEm: new Date(), estornadoPor: ctx.actorLabel, motivoEstorno: input.motivo },
  })
  const substituto = valorRegularizadoCentavos > 0 ? await tx.comercialCustoLancamento.create({
    data: {
      storeId: ctx.storeId,
      aparelhoId: lancamento.aparelhoId,
      ordemServicoId: lancamento.ordemServicoId,
      origem: lancamento.origem,
      categoria: lancamento.categoria,
      descricao: lancamento.descricao,
      quantidade: lancamento.quantidade,
      valorCentavos: valorRegularizadoCentavos,
      custoStatus: lancamento.custoStatus,
      produtoId: lancamento.produtoId,
      origemFinanceiraId: lancamento.origemFinanceiraId,
      contaPagarTituloId: lancamento.contaPagarTituloId,
      justificativa: input.motivo,
      operador: ctx.actorLabel,
      idempotencyKey: `regularizacao:${lancamento.id}:${input.operationId}`,
      payloadHash: hash,
    },
    select: { id: true },
  }) : null
  const ajuste = { reduzidoCentavos, substitutoId: substituto?.id ?? null }
  const metadata = {
    ...saldo, storeId: ctx.storeId, hash, actorId: ctx.actorId, lancamentoId: lancamento.id, origemFinanceiraId: lancamento.origemFinanceiraId,
    aparelhoId: lancamento.aparelhoId, ordemServicoId: lancamento.ordemServicoId, motivo: input.motivo,
    valorOriginalCentavos, valorRegularizadoCentavos, ajuste,
  }
  await tx.logsAuditoria.create({ data: {
    id: auditId, action: ACAO, userLabel: ctx.actorLabel, detail: `Regularização de excedente de apropriação ${lancamento.id}`,
    metadata: JSON.stringify(metadata), source: "api",
  } })
  if (unit) {
    await eventoTx(tx, ctx, unit.id, "custo_excedente_regularizado", unit.status, unit.status, {
      lancamentoId: lancamento.id,
      substitutoId: ajuste.substitutoId,
      reduzidoCentavos,
      motivo: input.motivo,
    })
  }
  return { ok: true as const, replay: false, lancamento: original, regularizacao: ajuste }
}
