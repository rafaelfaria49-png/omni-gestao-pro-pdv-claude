/**
 * Venda retroativa — cenário D (ADR-0026): aparelho vendido ANTES da implantação, cadastrado depois.
 *
 * Regularização controlada, sem entrada fictícia nem estoque negativo:
 * - a venda comercial JÁ existe no sistema (registrada antes como item comum, ou pelos cenários A/B/C)
 *   — este fluxo NÃO cria venda, caixa, recebimento nem movimento de estoque;
 * - a unidade física nasce direto como `vendido` (propriedade da loja), marcada como preexistente,
 *   sem nunca ter passado pelo saldo comercial (o modelo não ganha nem perde estoque);
 * - o termo de garantia é emitido com a ENTREGA EFETIVA informada: legal de 90 dias (CDC art. 26, II) +
 *   contratual adicional, somadas (leitura mais favorável ao consumidor); se já venceu, fica registrado
 *   como vencido — o direito por vício oculto (art. 26, §3º) não depende deste registro.
 * Exige o modo de implantação ligado e permissão de gerente/proprietário (`alterarStatus`).
 * Idempotente por `operationId` (evento da unidade). Uma venda não recebe a mesma unidade duas vezes.
 */
import type { Prisma } from "@/generated/prisma"
import { prisma } from "@/lib/prisma"
import {
  AparelhoFailError, criarUnidadeTx, fail, parseAparelhoInput, runAparelhoTx, type AparelhoCtx,
} from "@/lib/aparelhos/service"
import { getPoliticaTx, nextSequenceTx } from "@/lib/aparelhos/policy"
import { buildGarantiaSnapshot } from "@/lib/aparelhos/snapshot"
import { sanitizeAcessorios } from "@/lib/aparelhos/checklist"
import { sha256Json } from "@/lib/aparelhos/sale-hook-shared"
import { GARANTIA_LEGAL_DIAS, calcularGarantia, dateKeyToDb, isDateKey, localDateKey, validateContratualDias } from "@/lib/aparelhos/warranty"
import { comercialInstalado } from "@/lib/comercial/instalacao"

function stop(status: number, code: string, message: string, field?: string): never {
  throw new AparelhoFailError(fail(status, code, message, field))
}

const OPERATION_ID = /^[A-Za-z0-9_-]{8,100}$/

export async function regularizarAparelhoVendidoAntes(ctx: AparelhoCtx, raw: unknown, db: typeof prisma = prisma) {
  if (!ctx.perms.alterarStatus) return fail(403, "SEGREGACAO_FUNCOES", "Somente gerente ou proprietário regulariza venda anterior à implantação.")
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>
  const operationId = typeof r.operationId === "string" ? r.operationId.trim() : ""
  if (!OPERATION_ID.test(operationId)) return fail(400, "OPERACAO_INVALIDA", "operationId inválido.", "operationId")
  const pedidoId = typeof r.pedidoId === "string" ? r.pedidoId.trim().slice(0, 64) : ""
  if (!pedidoId) return fail(400, "VENDA_OBRIGATORIA", "Informe a venda já registrada a que o aparelho pertence.", "pedidoId")
  const hoje = localDateKey(new Date())
  const dataVenda = typeof r.dataVenda === "string" ? r.dataVenda.trim() : ""
  const dataEntrega = typeof r.dataEntrega === "string" && r.dataEntrega.trim() ? r.dataEntrega.trim() : dataVenda
  if (!isDateKey(dataVenda) || dataVenda > hoje) return fail(400, "DATA_VENDA_INVALIDA", "Data efetiva da venda inválida (não pode ser futura).", "dataVenda")
  if (!isDateKey(dataEntrega) || dataEntrega < dataVenda || dataEntrega > hoje) return fail(400, "DATA_ENTREGA_INVALIDA", "A entrega efetiva deve estar entre a venda e hoje.", "dataEntrega")
  const justificativa = typeof r.justificativa === "string" ? r.justificativa.trim().slice(0, 300) : ""
  if (justificativa.length < 10) return fail(400, "JUSTIFICATIVA_OBRIGATORIA", "Justifique a regularização (mínimo 10 caracteres).", "justificativa")
  const preco = typeof r.precoVenda === "number" && Number.isFinite(r.precoVenda) && r.precoVenda > 0 ? Math.round(r.precoVenda * 100) / 100 : NaN
  if (!Number.isFinite(preco)) return fail(400, "PRECO_OBRIGATORIO", "Informe o preço pelo qual o aparelho foi vendido.", "precoVenda")
  // Termo de garantia exige a unidade identificada (IMEI/série): nunca pendente aqui.
  const ap = parseAparelhoInput({ ...((r.aparelho && typeof r.aparelho === "object") ? r.aparelho : {}), identificacaoPendente: false }, { exigeIdentificador: true })
  if (!ap.ok) return ap
  const chave = `regularizacao-venda:${operationId}`

  return runAparelhoTx(async (tx) => {
    const ja = await tx.aparelhoEvento.findUnique({ where: { storeId_idempotencyKey: { storeId: ctx.storeId, idempotencyKey: chave } } })
    if (ja) return { ok: true as const, replay: true, aparelhoId: ja.aparelhoId }
    const vendas = await tx.$queryRaw<Array<{ id: string; status: string; clienteId: string | null; total: number }>>`
      SELECT "id", "status", "clienteId", "total" FROM "vendas" WHERE "pedidoId" = ${pedidoId} AND "storeId" = ${ctx.storeId} FOR UPDATE`
    const venda = vendas[0]
    if (!venda) stop(404, "VENDA_NAO_ENCONTRADA", "Venda não encontrada nesta loja.", "pedidoId")
    if (venda.status === "cancelada" || venda.status === "devolvida") stop(409, "VENDA_INATIVA", "Venda cancelada ou devolvida não recebe aparelho.")
    if (preco > venda.total + 0.009) stop(422, "PRECO_ACIMA_DA_VENDA", "O preço do aparelho não pode superar o total da venda registrada.", "precoVenda")
    const clienteId = (typeof r.clienteId === "string" && r.clienteId.trim()) || venda.clienteId
    const cliente = clienteId
      ? await tx.cliente.findFirst({ where: { id: clienteId, storeId: ctx.storeId }, select: { id: true, name: true, document: true, phone: true } })
      : null
    if (!cliente) stop(422, "CLIENTE_OBRIGATORIO", "Vincule o cliente da venda para emitir o termo de garantia.", "clienteId")
    const contratual = validateContratualDias(Number(r.contratualDias ?? 0), (await getPoliticaTx(tx, ctx.storeId)).contratualMaxDias)
    if (!contratual.ok) stop(400, contratual.code, contratual.message, "contratualDias")

    // Unidade nasce VENDIDA: nunca passa pelo saldo comercial (sem entrada fictícia, sem saída).
    const unit = await criarUnidadeTx(tx, ctx, ap.input, { origem: "cadastro_manual", propriedade: "loja", status: "vendido" })
    if (await comercialInstalado(tx)) {
      await tx.comercialPerfilUnidade.create({ data: { storeId: ctx.storeId, aparelhoId: unit.id, preexistente: true, updatedBy: ctx.actorLabel } })
    }
    const politica = await getPoliticaTx(tx, ctx.storeId)
    const store = await tx.store.findUnique({ where: { id: ctx.storeId }, select: { name: true, cnpj: true, phone: true, address: true } })
    const settings = await tx.storeSettings.findUnique({ where: { storeId: ctx.storeId }, select: { contactEmail: true, contactWhatsapp: true } })
    const ano = Number(hoje.slice(0, 4))
    const numeroGarantia = `GAR-${ano}-${String(await nextSequenceTx(tx, ctx.storeId, "GAR", ano)).padStart(5, "0")}`
    const garantia = calcularGarantia(dataEntrega, contratual.dias)
    const snapshot = {
      ...buildGarantiaSnapshot({
        numeroGarantia, store, settings, cliente: { name: cliente.name, document: cliente.document ?? "", phone: cliente.phone },
        unit, pedidoId, dataVendaKey: dataVenda, preco, operador: ctx.actorLabel, garantia, politica,
        acessoriosEntregues: sanitizeAcessorios(unit.acessorios), observacoes: unit.observacoes,
      }),
      regularizacaoHistorica: { motivo: justificativa, registradaEm: new Date().toISOString(), operador: ctx.actorLabel },
    }
    await tx.aparelhoVenda.create({
      data: {
        storeId: ctx.storeId, aparelhoId: unit.id, vendaId: venda.id, pedidoId, clienteId: cliente.id, numeroGarantia,
        precoVenda: preco, dataVenda: dateKeyToDb(dataVenda), dataEntrega: dateKeyToDb(garantia.dataEntrega),
        legalDias: GARANTIA_LEGAL_DIAS, legalFim: dateKeyToDb(garantia.legalFim), contratualDias: garantia.contratualDias,
        contratualFim: garantia.contratualFim ? dateKeyToDb(garantia.contratualFim) : null, coberturaFim: dateKeyToDb(garantia.coberturaFim),
        politicaVersao: politica.versao, snapshot: snapshot as unknown as Prisma.InputJsonValue, snapshotHash: sha256Json(snapshot), operador: ctx.actorLabel,
      },
    })
    await tx.aparelhoEvento.create({
      data: {
        storeId: ctx.storeId, aparelhoId: unit.id, tipo: "venda_historica_regularizada", deStatus: null, paraStatus: "vendido",
        operador: ctx.actorLabel, idempotencyKey: chave,
        dados: { pedidoId, vendaId: venda.id, dataVenda, dataEntrega, numeroGarantia, justificativa, coberturaFim: garantia.coberturaFim } as Prisma.InputJsonValue,
      },
    })
    return { ok: true as const, replay: false, aparelhoId: unit.id, numeroGarantia, coberturaFim: garantia.coberturaFim, garantiaVencida: garantia.coberturaFim < hoje }
  }, db)
}

/**
 * Venda que recebeu aparelho pela regularização (cenário D) não tem `deviceSale` no payload: os
 * fluxos genéricos de cancelamento/troca ignorariam a unidade e deixariam a garantia ativa.
 * Retorna true quando há garantia ATIVA fora do payload — o chamador recusa (fail-closed).
 * Sem a migration comercial (onde o cenário D nasce), não consulta nada.
 */
export async function vendaTemAparelhoForaDoPayloadTx(
  tx: Prisma.TransactionClient,
  args: { storeId: string; vendaId: string; aparelhoIdsNoPayload: readonly string[] },
): Promise<boolean> {
  if (!(await comercialInstalado(tx))) return false
  const n = await tx.aparelhoVenda.count({
    where: { storeId: args.storeId, vendaId: args.vendaId, status: "ativa", aparelhoId: { notIn: [...args.aparelhoIdsNoPayload] } },
  })
  return n > 0
}
