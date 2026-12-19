/**
 * Identificação POSTERIOR do aparelho vendido sem IMEI (PDV-APARELHO-IMEI-OPCIONAL-001).
 *
 * A venda já existe com a linha marcada `aparelhoPendente` e o saldo comercial do modelo já saiu
 * na baixa do PDV. Aqui, numa transação só:
 * - a venda é travada (`FOR UPDATE`): duas identificações da mesma linha nunca passam juntas;
 * - a unidade EXATA é validada e vinculada pelo mesmo efeito da venda com IMEI
 *   (`applyDeviceSaleLinesTx`: lock da unidade, garantia, `vendido`, evento, custo congelado);
 * - a linha ganha `deviceSale` (cancelamento/troca passam a enxergar o aparelho) e a pendência
 *   vira trilha (`identificadoEm/Por`, `aparelhoId`);
 * - NENHUMA movimentação de estoque (o saldo já saiu na venda — sem duplicidade).
 */
import type { Prisma } from "@/generated/prisma"
import { prisma } from "@/lib/prisma"
import { AparelhoFailError, fail, runAparelhoTx, type AparelhoCtx, type Fail } from "./service"
import { APARELHO_PENDENTE_KEY, linhaAguardandoIdentificacao, linhasPendentesDoPayload, parseAparelhoPendente } from "./pendencia-imei"

type Db = typeof prisma

function stop(status: number, code: string, message: string, field?: string): never {
  throw new AparelhoFailError(fail(status, code, message, field))
}

const VENDA_INATIVA = new Set(["cancelada", "devolvida"])

export type VendaComPendencia = {
  vendaId: string
  pedidoId: string
  at: string
  clienteId: string | null
  clienteNome: string | null
  linhas: Array<{
    index: number; produtoId: string; name: string; unitPrice: number; operador: string; registradoEm: string
    /** Garantia reservada na venda (preservada na identificação); null = nasce na identificação. */
    garantia: { numeroGarantia: string; contratualDias: number; dataVenda: string; coberturaFim: string } | null
  }>
}

/** Vendas ativas da loja com linha de aparelho aguardando IMEI (mais recentes primeiro). */
export async function listarVendasSemImei(ctx: AparelhoCtx, db: Db = prisma): Promise<{ ok: true; vendas: VendaComPendencia[] } | Fail> {
  if (!ctx.perms.vender) return fail(403, "SEM_PERMISSAO", "Sem permissão para identificar aparelhos vendidos.")
  const rows = await db.venda.findMany({
    where: {
      storeId: ctx.storeId,
      status: { notIn: [...VENDA_INATIVA] },
      payload: { path: ["lines"], array_contains: [{ [APARELHO_PENDENTE_KEY]: { version: 1 } }] },
    },
    orderBy: { at: "desc" },
    take: 100,
    select: { id: true, pedidoId: true, at: true, clienteId: true, clienteNome: true, payload: true },
  })
  const vendas: VendaComPendencia[] = []
  for (const r of rows) {
    const linhas = linhasPendentesDoPayload(r.payload)
    if (linhas.length === 0) continue
    vendas.push({
      vendaId: r.id, pedidoId: r.pedidoId, at: r.at.toISOString(), clienteId: r.clienteId, clienteNome: r.clienteNome,
      linhas: linhas.map((l) => ({ index: l.index, produtoId: l.produtoId, name: l.name, unitPrice: l.unitPrice, operador: l.pendencia.operador, registradoEm: l.pendencia.registradoEm,
        garantia: l.pendencia.garantia ? { numeroGarantia: l.pendencia.garantia.numeroGarantia, contratualDias: l.pendencia.garantia.contratualDias, dataVenda: l.pendencia.garantia.dataVenda, coberturaFim: l.pendencia.garantia.coberturaFim } : null })),
    })
  }
  return { ok: true, vendas }
}

type VendaTravada = { id: string; pedidoId: string; status: string; clienteId: string | null; at: Date; payload: unknown }

import { dataVendaParaGarantia } from "./pendencia-imei"
export { dataVendaParaGarantia }

/** Meio-dia em São Paulo da data YYYY-MM-DD (instante seguro para `localDateKey`). */
const meioDiaSp = (key: string) => new Date(`${key}T12:00:00-03:00`)

export async function identificarAparelhoPendente(ctx: AparelhoCtx, raw: unknown, db: Db = prisma) {
  if (!ctx.perms.vender) return fail(403, "SEM_PERMISSAO", "Sem permissão para identificar aparelhos vendidos.")
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>
  const pedidoId = typeof r.pedidoId === "string" ? r.pedidoId.trim().slice(0, 64) : ""
  if (!pedidoId) return fail(400, "VENDA_OBRIGATORIA", "Informe a venda.", "pedidoId")
  const lineIndex = typeof r.lineIndex === "number" && Number.isInteger(r.lineIndex) && r.lineIndex >= 0 ? r.lineIndex : -1
  if (lineIndex < 0) return fail(400, "LINHA_INVALIDA", "Linha da venda inválida.", "lineIndex")
  const aparelhoId = typeof r.aparelhoId === "string" ? r.aparelhoId.trim().slice(0, 64) : ""
  if (!aparelhoId) return fail(400, "APARELHO_OBRIGATORIO", "Selecione o aparelho pelo IMEI.", "aparelhoId")
  const contratualDias = typeof r.contratualDias === "number" ? r.contratualDias : 0
  const reservaToken = typeof r.reservaToken === "string" && r.reservaToken.trim() ? r.reservaToken.trim().slice(0, 128) : undefined
  const clienteInformado = typeof r.clienteId === "string" && r.clienteId.trim() ? r.clienteId.trim().slice(0, 64) : null

  // Import dinâmico no mesmo sentido do motor (evita ciclo com ops-upsert-venda).
  const hook = await import("./sale-hook")

  return runAparelhoTx(async (tx: Prisma.TransactionClient) => {
    const rows = await tx.$queryRaw<VendaTravada[]>`
      SELECT "id", "pedidoId", "status", "clienteId", "at", "payload" FROM "vendas"
      WHERE "pedidoId" = ${pedidoId} AND "storeId" = ${ctx.storeId} FOR UPDATE`
    const venda = rows[0]
    if (!venda) stop(404, "VENDA_NAO_ENCONTRADA", "Venda não encontrada nesta loja.", "pedidoId")
    if (VENDA_INATIVA.has(venda.status)) stop(409, "VENDA_INATIVA", "Venda cancelada ou devolvida não recebe aparelho.")
    const payload = (venda.payload && typeof venda.payload === "object" ? venda.payload : {}) as Record<string, unknown>
    const lines = Array.isArray(payload.lines) ? [...(payload.lines as unknown[])] : []
    const line = lines[lineIndex] as Record<string, unknown> | undefined
    if (!line || !linhaAguardandoIdentificacao(line)) {
      stop(409, "LINHA_SEM_PENDENCIA", "Esta linha não está aguardando identificação (já identificada ou não é aparelho).")
    }
    const produtoId = typeof line.produtoId === "string" && line.produtoId ? line.produtoId : String(line.inventoryId ?? "")
    const clienteId = venda.clienteId ?? clienteInformado
    const pendencia = parseAparelhoPendente(line[APARELHO_PENDENTE_KEY])!
    const deviceSale = { version: 1 as const, aparelhoId, contratualDias: pendencia.garantia?.contratualDias ?? contratualDias, ...(reservaToken ? { reservaToken } : {}) }
    // Garantia reservada na venda: mesmo número, prazo e datas. Sem reserva (pendência antiga ou
    // venda sem cliente): a garantia nasce agora, contada da data original da venda.
    const reservada = pendencia.garantia
    const dataVendaOriginal = reservada ? meioDiaSp(reservada.dataVenda) : dataVendaParaGarantia(new Date(venda.at), pendencia.registradoEm)

    let vinculo: Awaited<ReturnType<typeof hook.applyDeviceSaleLinesTx>>
    try {
      vinculo = await hook.applyDeviceSaleLinesTx(
        tx,
        // Garantia desde a data ORIGINAL da venda (entrega no ato), não do dia da identificação.
        { storeId: ctx.storeId, vendaId: venda.id, pedidoId: venda.pedidoId, at: dataVendaOriginal, dataVendaOriginal, clienteId,
          ...(reservada ? { garantiaReservada: { numeroGarantia: reservada.numeroGarantia, contratualDias: reservada.contratualDias } } : {}), operador: ctx.actorLabel, permitirCadastroRapido: false },
        [{ produtoId, inventoryId: String(line.inventoryId ?? produtoId), quantity: 1, unitPrice: Number(line.unitPrice), name: String(line.name ?? ""), deviceSale }],
        [produtoId],
      )
    } catch (e) {
      if (e instanceof hook.DeviceSaleError) stop(409, e.deviceCode, e.message)
      throw e
    }

    lines[lineIndex] = {
      ...line,
      produtoId,
      deviceSale,
      [APARELHO_PENDENTE_KEY]: { ...pendencia, identificadoEm: new Date().toISOString(), identificadoPor: ctx.actorLabel, aparelhoId },
    }
    await tx.venda.update({ where: { id: venda.id }, data: { payload: { ...payload, lines } as Prisma.InputJsonValue } })
    return { ok: true as const, pedidoId: venda.pedidoId, aparelhoId, numeroGarantia: vinculo[0]?.numeroGarantia ?? null }
  }, db)
}
