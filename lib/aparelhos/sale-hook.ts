/**
 * Venda de aparelho serializado DENTRO da transação canônica da venda
 * (`upsertVendaInTransaction`). Não é um segundo escritor: a Venda, os itens, a baixa
 * de estoque (ledger) e o financeiro continuam no motor; aqui só se vincula a unidade
 * EXATA vendida, com lock de linha, e se grava o snapshot imutável da garantia.
 *
 * Qualquer falha lança `DeviceSaleError` (subclasse de `InvalidSaleLinesError`) e a
 * transação inteira reverte — nada de venda sem vínculo, nem vínculo sem venda.
 */
import type { Prisma } from "@/generated/prisma"
// Import estático só NESTE sentido: `ops-upsert-venda` carrega este módulo por import dinâmico.
import { InvalidSaleLinesError } from "@/lib/ops-upsert-venda"
import { addDaysKey, calcularGarantia, dateKeyToDb, isDateKey, localDateKey, validateContratualDias, GARANTIA_LEGAL_DIAS } from "./warranty"
import { isVirtualSaleLine } from "@/lib/os-pdv-virtual-lines"
import { isSerializedDeviceProduct } from "./serialized-product"
import { sanitizeAcessorios } from "./checklist"
import { getPoliticaTx, nextSequenceTx } from "./policy"
import { buildGarantiaSnapshot } from "./snapshot"
import { resolveStoreModules } from "@/lib/auth/access-policy"
import { resolveBusinessResource } from "@/lib/store-business-capabilities"
import type { StoreCapabilitiesV1 } from "@/lib/capabilities-persistence-v1"
import { congelarCustoVendaTx } from "@/lib/comercial/custos/congelamento"
import { temReservaCadastroRapido } from "@/lib/comercial/cadastro-rapido-contract"
import { AparelhoFailError, liberarTx } from "./service"

import type { DeviceSaleLineV1 } from "./device-sale-line"
export type { DeviceSaleLineV1 }

export class DeviceSaleError extends InvalidSaleLinesError {
  readonly deviceCode: string
  constructor(deviceCode: string, message: string) {
    super(message)
    this.name = "DeviceSaleError"
    this.deviceCode = deviceCode
  }
}

export { isSerializedDeviceProduct } from "./serialized-product"

export function parseDeviceSaleLine(raw: unknown): DeviceSaleLineV1 | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  if (r.version !== 1 || typeof r.aparelhoId !== "string" || !r.aparelhoId.trim()) return null
  return {
    version: 1,
    aparelhoId: r.aparelhoId.trim().slice(0, 64),
    contratualDias: typeof r.contratualDias === "number" ? r.contratualDias : Number.NaN,
    ...(typeof r.dataEntrega === "string" ? { dataEntrega: r.dataEntrega } : {}),
    ...(typeof r.reservaToken === "string" && r.reservaToken.trim() ? { reservaToken: r.reservaToken.trim().slice(0, 128) } : {}),
    ...(r.cadastroRapido === true ? { cadastroRapido: true as const } : {}),
    ...(r.acessoriosEntregues && typeof r.acessoriosEntregues === "object" ? { acessoriosEntregues: sanitizeAcessorios(r.acessoriosEntregues) } : {}),
    ...(typeof r.observacoes === "string" ? { observacoes: r.observacoes.slice(0, 500) } : {}),
  }
}

export { maskDocumento, sha256Json } from "./sale-hook-shared"
import { sha256Json } from "./sale-hook-shared"

type SaleLineLike = {
  produtoId?: string
  inventoryId?: string
  quantity?: number
  unitPrice?: number
  lineTotal?: number
  name?: string
  deviceSale?: unknown
}

type LockedUnit = {
  id: string
  produtoId: string
  status: string
  propriedade: string
  restricaoStatus: string
  reservaToken: string | null
  reservadoAte: Date | null
  entradaEstoqueEm: Date | null
}

/** A venda e a negociação travam as mesmas unidades de saída em ordem de id. */
export async function travarUnidadesDaVendaTx(tx: Prisma.TransactionClient, storeId: string, aparelhoIds: readonly string[]) {
  if (!aparelhoIds.length) return []
  const ids = JSON.stringify(aparelhoIds)
  return tx.$queryRaw<LockedUnit[]>`
    SELECT "id", "produtoId", "status", "propriedade", "restricaoStatus", "reservaToken", "reservadoAte", "entradaEstoqueEm"
    FROM "aparelhos_fisicos" WHERE "storeId" = ${storeId}
      AND "id" IN (SELECT jsonb_array_elements_text(${ids}::jsonb))
    ORDER BY "id" COLLATE "C" FOR UPDATE`
}

/**
 * Pré-validação SEM escrita (chamada antes de `Venda.create`): formato das linhas de
 * aparelho, cliente obrigatório e unicidade da unidade dentro da própria venda.
 */
export function assertDeviceSaleLinesShape(lines: SaleLineLike[], clienteId: string | null): DeviceSaleLineV1[] {
  const parsed: DeviceSaleLineV1[] = []
  const seen = new Set<string>()
  lines.forEach((line, index) => {
    if (line.deviceSale === undefined || line.deviceSale === null) return
    const ds = parseDeviceSaleLine(line.deviceSale)
    if (!ds) throw new DeviceSaleError("APARELHO_LINHA_INVALIDA", `Linha ${index + 1}: identificação do aparelho inválida.`)
    if (line.quantity !== 1) {
      throw new DeviceSaleError("APARELHO_QUANTIDADE", `Linha ${index + 1}: aparelho individualizado é vendido com quantidade 1.`)
    }
    if (!line.produtoId) {
      throw new DeviceSaleError("APARELHO_LINHA_INVALIDA", `Linha ${index + 1}: aparelho sem produto vinculado.`)
    }
    // Linha virtual (avulso/serviço/OS) não baixa estoque: nunca pode carregar uma unidade física.
    if (!line.inventoryId || isVirtualSaleLine(line.inventoryId)) {
      throw new DeviceSaleError("APARELHO_LINHA_INVALIDA", `Linha ${index + 1}: aparelho precisa ser item de produto do catálogo.`)
    }
    if (seen.has(ds.aparelhoId)) {
      throw new DeviceSaleError("APARELHO_DUPLICADO_NA_VENDA", "O mesmo aparelho aparece duas vezes nesta venda.")
    }
    seen.add(ds.aparelhoId)
    parsed.push(ds)
  })
  if (parsed.length > 0 && !clienteId) {
    throw new DeviceSaleError(
      "APARELHO_CLIENTE_OBRIGATORIO",
      "Venda de aparelho exige cliente identificado. Selecione ou cadastre o cliente antes de finalizar.",
    )
  }
  return parsed
}

export type DeviceSaleContext = {
  storeId: string
  vendaId: string
  pedidoId: string
  at: Date
  clienteId: string | null
  operador: string | null
  permitirCadastroRapido: boolean
  /**
   * PDV-APARELHO-IMEI-OPCIONAL-001: identificação posterior de um aparelho vendido sem IMEI.
   * Data da venda JÁ gravada no banco (fonte do servidor, nunca do terminal): a garantia conta
   * desde ela — entrega no dia da venda — e não do dia em que o IMEI foi vinculado.
   */
  dataVendaOriginal?: Date
  /**
   * Garantia reservada na venda sem IMEI: a identificação reusa o MESMO número e o MESMO prazo
   * contratual (a garantia original é preservada; nada é renumerado nem recalculado).
   */
  garantiaReservada?: { numeroGarantia: string; contratualDias: number }
}

/**
 * Efeito dentro da transação da venda: lock FOR UPDATE da unidade, validação de
 * estado/loja/produto, entrada das unidades de cadastro rápido, garantia e transição
 * para `vendido`. Roda antes da saída de estoque PDV, na mesma transação.
 */
export async function applyDeviceSaleLinesTx(
  tx: Prisma.TransactionClient,
  ctx: DeviceSaleContext,
  lines: SaleLineLike[],
  produtoIdsDaBaixa: readonly string[],
): Promise<Array<{ aparelhoId: string; aparelhoVendaId: string; numeroGarantia: string }>> {
  const deviceLines = lines.filter((l) => l.deviceSale !== undefined && l.deviceSale !== null)
  if (deviceLines.length === 0) return []
  assertDeviceSaleLinesShape(lines, ctx.clienteId)

  const politica = await getPoliticaTx(tx, ctx.storeId)
  const store = await tx.store.findUnique({ where: { id: ctx.storeId }, select: { name: true, cnpj: true, phone: true, address: true, moduleAccess: true } })
  const settings = await tx.storeSettings.findUnique({ where: { storeId: ctx.storeId }, select: { contactEmail: true, contactWhatsapp: true, printerConfig: true } })
  if (!store || !resolveStoreModules(store.moduleAccess).includes("deviceCatalog")) {
    throw new DeviceSaleError("APARELHO_MODULO_NAO_LIBERADO", "Venda de aparelhos não contratada nesta unidade.")
  }
  const config = settings?.printerConfig as { capabilities?: StoreCapabilitiesV1 } | null
  if (!resolveBusinessResource(config?.capabilities ?? null, "catalog.serializedDevices").requested) {
    throw new DeviceSaleError("APARELHO_RECURSO_DESATIVADO", "Aparelhos por IMEI está desligado nesta unidade. Confira Configurações → Ramo e recursos.")
  }
  const cliente = ctx.clienteId
    ? await tx.cliente.findFirst({ where: { id: ctx.clienteId, storeId: ctx.storeId }, select: { id: true, name: true, document: true, phone: true } })
    : null
  if (!cliente) {
    throw new DeviceSaleError("APARELHO_CLIENTE_OBRIGATORIO", "Venda de aparelho exige cliente cadastrado nesta loja.")
  }
  // Relógio do servidor é a autoridade da garantia: terminal adiantado/atrasado não muda o prazo.
  const agora = new Date()
  const original = ctx.dataVendaOriginal && ctx.dataVendaOriginal.getTime() < agora.getTime() ? ctx.dataVendaOriginal : ctx.dataVendaOriginal ? agora : null
  if (!original && Math.abs(ctx.at.getTime() - agora.getTime()) > 36 * 3_600_000) {
    throw new DeviceSaleError("APARELHO_DATA_VENDA", "Data/hora do terminal fora do padrão. Acerte o relógio antes de vender aparelho.")
  }
  const dataVendaKey = localDateKey(original ?? agora)
  const entregaMax = addDaysKey(dataVendaKey, 30)
  const results: Array<{ aparelhoId: string; aparelhoVendaId: string; numeroGarantia: string }> = []

  const unidades = deviceLines.map((line) => ({ line, ds: parseDeviceSaleLine(line.deviceSale)! }))
  const lockedRows = await travarUnidadesDaVendaTx(tx, ctx.storeId, unidades.map(({ ds }) => ds.aparelhoId))
  // A regularização histórica referencia o produto antes de numerar a garantia.
  // Adquira as travas dos produtos na mesma ordem, antes de liberar ou vender as unidades.
  const produtos = JSON.stringify(produtoIdsDaBaixa)
  await tx.$queryRaw`
    SELECT "id" FROM "estoque_produtos" WHERE "storeId" = ${ctx.storeId}
      AND "id" IN (SELECT jsonb_array_elements_text(${produtos}::jsonb))
    ORDER BY "id" COLLATE "C" FOR UPDATE`
  const lockedById = new Map(lockedRows.map((row) => [row.id, row]))
  for (const { line, ds } of unidades) {
    const locked = lockedById.get(ds.aparelhoId)
    if (!locked) throw new DeviceSaleError("APARELHO_NAO_ENCONTRADO", "Aparelho não encontrado nesta loja.")
    if (locked.produtoId !== line.produtoId) {
      throw new DeviceSaleError("APARELHO_PRODUTO_DIVERGENTE", "O aparelho selecionado não pertence ao produto da linha.")
    }
    if (locked.propriedade !== "loja") {
      throw new DeviceSaleError("APARELHO_ORIGEM_PENDENTE", "Aquisição deste aparelho ainda não foi confirmada.")
    }
    if (locked.restricaoStatus === "restricao_conhecida") {
      throw new DeviceSaleError("APARELHO_BLOQUEADO", "Aparelho com restrição registrada. Venda bloqueada.")
    }
    const reservaCadastro = temReservaCadastroRapido(locked)
    const reservaValida = !!locked.reservadoAte && locked.reservadoAte.getTime() > Date.now()
    const reservaMinha = reservaValida && !!ds.reservaToken && locked.reservaToken === ds.reservaToken
    if (reservaCadastro || ds.cadastroRapido) {
      if (!reservaCadastro || !ds.cadastroRapido || !reservaMinha) {
        throw new DeviceSaleError("CADASTRO_RAPIDO_RESERVA_INVALIDA", "A reserva do cadastro rápido venceu ou foi encerrada. Consulte o aparelho em Cadastros HUB → Aparelhos.")
      }
      if (!ctx.permitirCadastroRapido || !resolveBusinessResource(config?.capabilities ?? null, "sales.quickDeviceRegistration").operational) {
        throw new DeviceSaleError("CADASTRO_RAPIDO_INDISPONIVEL", "A finalização de um cadastro rápido precisa do recurso habilitado e de uma venda ao vivo com controle de estoque.")
      }
    }
    if (locked.status === "reservado" && reservaValida && !reservaMinha) {
      throw new DeviceSaleError("APARELHO_RESERVADO", "Aparelho reservado por outro atendimento.")
    }
    if (!reservaCadastro && locked.status !== "disponivel" && locked.status !== "reservado") {
      throw new DeviceSaleError(
        locked.status === "vendido" ? "APARELHO_JA_VENDIDO" : "APARELHO_INDISPONIVEL",
        locked.status === "vendido" ? "Este aparelho já foi vendido." : "Aparelho indisponível para venda.",
      )
    }

    const contratual = ctx.garantiaReservada
      ? { ok: true as const, dias: ctx.garantiaReservada.contratualDias }
      : validateContratualDias(ds.contratualDias, politica.contratualMaxDias)
    if (!contratual.ok) throw new DeviceSaleError(contratual.code, contratual.message)
    const dataVendaClienteKey = localDateKey(ctx.at)
    // Identificação posterior: o aparelho foi entregue na venda original.
    let dataEntrega = original ? dataVendaKey : ds.dataEntrega ?? dataVendaKey
    if (isDateKey(dataEntrega) && dataEntrega < dataVendaKey && dataEntrega >= dataVendaClienteKey) dataEntrega = dataVendaKey
    if (!isDateKey(dataEntrega) || dataEntrega < dataVendaKey || dataEntrega > entregaMax) {
      throw new DeviceSaleError("APARELHO_DATA_ENTREGA", "Data de entrega inválida (entre hoje e 30 dias).")
    }
    const garantia = calcularGarantia(dataEntrega, contratual.dias)

    const unit = await tx.aparelhoFisico.findUniqueOrThrow({ where: { id: locked.id } })
    const produto = await tx.produto.findFirst({ where: { id: unit.produtoId, storeId: ctx.storeId }, select: { metadata: true } })
    if (!produto || !isSerializedDeviceProduct(produto.metadata)) {
      throw new DeviceSaleError("APARELHO_PRODUTO_DIVERGENTE", "Produto do aparelho não é um modelo por IMEI.")
    }
    const ano = Number(dataVendaKey.slice(0, 4))
    const numeroGarantia = ctx.garantiaReservada?.numeroGarantia
      ?? `GAR-${ano}-${String(await nextSequenceTx(tx, ctx.storeId, "GAR", ano)).padStart(5, "0")}`
    let statusAntesVenda = locked.status
    if (reservaCadastro) {
      try {
        const liberada = await liberarTx(
          tx, { storeId: ctx.storeId, actorLabel: ctx.operador ?? "" }, unit,
          { origem: "cadastro_rapido_venda", vendaId: ctx.vendaId, pedidoId: ctx.pedidoId },
        )
        statusAntesVenda = liberada.status
      } catch (error) {
        if (error instanceof AparelhoFailError) throw new DeviceSaleError(error.fail.code, error.fail.message)
        throw error
      }
    }
    const acessoriosEntregues = sanitizeAcessorios(ds.acessoriosEntregues ?? unit.acessorios)
    const preco = typeof line.unitPrice === "number" && Number.isFinite(line.unitPrice) ? line.unitPrice : unit.precoVenda

    const snapshot = buildGarantiaSnapshot({
      numeroGarantia, store, settings, cliente, unit, pedidoId: ctx.pedidoId, dataVendaKey, preco,
      operador: ctx.operador ?? "", garantia, politica, acessoriosEntregues, observacoes: ds.observacoes ?? "",
    })
    const snapshotHash = sha256Json(snapshot)

    // Índice parcial único (storeId, aparelhoId) WHERE status='ativa' é a última barreira.
    const av = await tx.aparelhoVenda.create({
      data: {
        storeId: ctx.storeId,
        aparelhoId: unit.id,
        vendaId: ctx.vendaId,
        pedidoId: ctx.pedidoId,
        clienteId: cliente.id,
        numeroGarantia,
        precoVenda: preco,
        dataVenda: dateKeyToDb(dataVendaKey),
        dataEntrega: dateKeyToDb(garantia.dataEntrega),
        legalDias: GARANTIA_LEGAL_DIAS,
        legalFim: dateKeyToDb(garantia.legalFim),
        contratualDias: garantia.contratualDias,
        contratualFim: garantia.contratualFim ? dateKeyToDb(garantia.contratualFim) : null,
        coberturaFim: dateKeyToDb(garantia.coberturaFim),
        politicaVersao: politica.versao,
        snapshot: snapshot as unknown as Prisma.InputJsonValue,
        snapshotHash,
        operador: ctx.operador ?? "",
      },
      select: { id: true },
    })

    await tx.aparelhoFisico.update({
      where: { id: unit.id },
      data: { status: "vendido", reservaToken: null, reservadoAte: null, reservadoPor: null, version: { increment: 1 } },
    })
    await tx.aparelhoEvento.create({
      data: {
        storeId: ctx.storeId,
        aparelhoId: unit.id,
        tipo: "venda",
        deStatus: statusAntesVenda,
        paraStatus: "vendido",
        operador: ctx.operador ?? "",
        idempotencyKey: `venda:${ctx.vendaId}:${unit.id}`,
        dados: {
          pedidoId: ctx.pedidoId,
          vendaId: ctx.vendaId,
          numeroGarantia,
          contratualDias: garantia.contratualDias,
          coberturaFim: garantia.coberturaFim,
          dataEntrega: garantia.dataEntrega,
        },
      },
    })
    // OMNI-COMMERCIAL-ENTERPRISE-EVOLUTION-001: custo histórico congelado (recurso explícito +
    // migration comercial instalada); caso contrário não faz nada.
    await congelarCustoVendaTx(tx, {
      storeId: ctx.storeId, capabilities: config?.capabilities ?? null, aparelhoVendaId: av.id, vendaId: ctx.vendaId,
      aparelho: unit, precoVenda: preco,
    })
    results.push({ aparelhoId: unit.id, aparelhoVendaId: av.id, numeroGarantia })
  }
  return results
}

// ─── PDV-APARELHO-IMEI-OPCIONAL-001: garantia da venda sem IMEI ──────────────────────────────

export type LinhaSemImeiGarantia = { index: number; produtoId: string; unitPrice: number; contratualDias?: number }

/**
 * Reserva, NA venda, a garantia de cada aparelho vendido sem IMEI: número GAR, prazo contratual
 * (escolhido no PDV ou o padrão da política) e datas contadas da venda. Devolve o termo provisório
 * (snapshot sem IMEI) por linha. Sem cliente cadastrado ou com o recurso desligado não reserva nada
 * — a garantia nasce na identificação. Prazo inválido: recusa no PDV ao vivo; no sync legado usa o padrão.
 */
export async function prepararGarantiasSemImeiTx(
  tx: Prisma.TransactionClient,
  ctx: { storeId: string; pedidoId: string; clienteId: string | null; operador: string; dataVenda: Date; estrito: boolean },
  linhas: readonly LinhaSemImeiGarantia[],
): Promise<Map<number, import("./pendencia-imei").GarantiaPendenteV1>> {
  const out = new Map<number, import("./pendencia-imei").GarantiaPendenteV1>()
  if (linhas.length === 0 || !ctx.clienteId) return out
  const store = await tx.store.findUnique({ where: { id: ctx.storeId }, select: { name: true, cnpj: true, phone: true, address: true, moduleAccess: true } })
  const settings = await tx.storeSettings.findUnique({ where: { storeId: ctx.storeId }, select: { contactEmail: true, contactWhatsapp: true, printerConfig: true } })
  const config = settings?.printerConfig as { capabilities?: StoreCapabilitiesV1 } | null
  if (!store || !resolveStoreModules(store.moduleAccess).includes("deviceCatalog")) return out
  if (!resolveBusinessResource(config?.capabilities ?? null, "catalog.serializedDevices").requested) return out
  const cliente = await tx.cliente.findFirst({ where: { id: ctx.clienteId, storeId: ctx.storeId }, select: { name: true, document: true, phone: true } })
  if (!cliente) return out
  const politica = await getPoliticaTx(tx, ctx.storeId)
  const dataVendaKey = localDateKey(ctx.dataVenda)
  for (const l of linhas) {
    let dias = politica.contratualPadraoDias
    if (l.contratualDias !== undefined) {
      const v = validateContratualDias(l.contratualDias, politica.contratualMaxDias)
      if (v.ok) dias = v.dias
      else if (ctx.estrito) throw new DeviceSaleError(v.code, v.message)
    }
    const produto = await tx.produto.findFirst({ where: { id: l.produtoId, storeId: ctx.storeId }, select: { name: true, brand: true, metadata: true } })
    if (!produto || !isSerializedDeviceProduct(produto.metadata)) continue
    const grupo = ((produto.metadata as { serializedDevice?: { grupo?: unknown } }).serializedDevice?.grupo) === "novo" ? "novo" : "usado"
    const garantia = calcularGarantia(dataVendaKey, dias)
    const ano = Number(dataVendaKey.slice(0, 4))
    const numeroGarantia = `GAR-${ano}-${String(await nextSequenceTx(tx, ctx.storeId, "GAR", ano)).padStart(5, "0")}`
    const snapshot = buildGarantiaSnapshot({
      numeroGarantia, store, settings, cliente,
      unit: {
        codigoInterno: "A identificar",
        // O nome do produto já traz a marca ("Motorola Moto E22…"): não repetir no termo.
        marca: produto.brand && !produto.name.toLowerCase().startsWith(produto.brand.toLowerCase()) ? produto.brand : "", modelo: produto.name, variante: "", armazenamento: "", memoriaRam: "", cor: "",
        condicao: grupo, imei1: null, imei2: null, serial: null, estadoFisico: "", bateriaSaude: null,
      },
      pedidoId: ctx.pedidoId, dataVendaKey, preco: l.unitPrice, operador: ctx.operador, garantia, politica,
      acessoriosEntregues: {}, observacoes: "",
    })
    out.set(l.index, {
      numeroGarantia, contratualDias: garantia.contratualDias, dataVenda: dataVendaKey, dataEntrega: garantia.dataEntrega,
      contratualFim: garantia.contratualFim, legalFim: garantia.legalFim, coberturaFim: garantia.coberturaFim,
      politicaVersao: politica.versao, snapshot,
    })
  }
  return out
}
