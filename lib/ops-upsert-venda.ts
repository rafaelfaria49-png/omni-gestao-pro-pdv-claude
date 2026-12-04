import { manualKgTaxSnapshot, taxParamsFromPrinterConfig } from "@/lib/vendas/manual-kg-tax"
import { itemQuantityWrite } from "@/lib/vendas/item-quantity"
import { MANUAL_KG_SALE, ManualKgSaleError, moneyCents, saleQuantityGrams, saleLineTotalCents, manualKgDiscountCents } from "@/lib/vendas/manual-kg-contract"
import { assertManualKgAvailable, isManualKgProduct, enterManualKgTransaction } from "@/lib/vendas/manual-kg-server"
import { toStockUnits, fromStockUnits, type StockUnit } from "@/lib/estoque/stock-quantity"
import type { Prisma } from "@/generated/prisma"
import { dadosFinanceirosEmpresa } from "@/lib/gastos/financeiro-scope"
import { upsertContaReceber } from "@/lib/financeiro/services/contas-receber-service"
import { RegularizacaoCaixaError, registrarRegularizacaoSessaoTx, vincularPagamentoExistenteTx, type RetroativaParaCaixa } from "@/lib/comercial/venda/regularizacao-caixa"
import { isVirtualSaleLine } from "@/lib/os-pdv-virtual-lines"
import { assertNoUnsupportedVariantLines, assertProductCommercialSaleSupported } from "@/lib/cadastros/product-commercial-contract"
import type { PaymentBreakdownFull } from "@/lib/operations-sale-types"
import type { PixQrKind } from "@/lib/fiscal/payment/pix-qr-kind"
import { buildFiscalPaymentHandoff, resolveCashTenderedEvidence, type FiscalPaymentHandoff } from "@/lib/vendas/fiscal-payment-handoff"
import type { SaleLineItemType } from "@/lib/sale-line-classification"
import { valorAVistaVenda } from "@/lib/financeiro/correcao-pagamento-plan"
import type { AccessorySelectionV1 } from "@/lib/acessorios/types"
import { sanitizeSaleLinesPayload } from "@/lib/vendas/sanitize-sale-line-payload"
import {
  FractionalQuantityError,
  normalizeSaleQuantity,
} from "@/lib/vendas/sale-quantity-contract"

import { stripClientSyncFlags } from "@/lib/vendas/sale-sync-flags"
import { isSerializedDeviceProduct, lineHasDeviceSale } from "@/lib/aparelhos/serialized-product"
import { buildLegacySaleFingerprint, isLegacySaleFactsComparable } from "@/lib/vendas/legacy-sale-fingerprint"
import {
  parseClientSaleId,
  type ClientSaleIdRejectionReason,
} from "@/lib/vendas/sale-identity-contracts"
import { StockIdempotency, type StockDriftFailureDetails } from "@/lib/estoque/stock-ledger-contract"
import { applyStockMutationTx, type StockLedgerTx } from "@/lib/estoque/stock-ledger-service"
import { corPadraoDesativadaNaVenda } from "@/lib/compat/venda-cores-guard"

/** Re-exportado para as rotas traduzirem o erro de negócio em HTTP 409. */
export { FractionalQuantityError }

/**
 * Lançada pela baixa de estoque do PDV quando `enforceStock` está ativo e o saldo
 * do produto não cobre a quantidade vendida (anti-negativo / anti-oversell — DT-B).
 * O caller (rota `venda-persist`) traduz para HTTP 409 explícito.
 */
export class InsufficientStockError extends Error {
  readonly code = "ESTOQUE_INSUFICIENTE"
  readonly produtoId: string
  readonly produtoNome: string
  readonly disponivel: number
  readonly solicitado: number
  constructor(produtoId: string, produtoNome: string, disponivel: number, solicitado: number) {
    super(
      `Estoque insuficiente para "${produtoNome}": disponível ${disponivel}, solicitado ${solicitado}.`,
    )
    this.name = "InsufficientStockError"
    this.produtoId = produtoId
    this.produtoNome = produtoNome
    this.disponivel = disponivel
    this.solicitado = solicitado
  }
}

/**
 * Outros códigos do boundary CAD-R2-009 que são falha de negócio (não 5xx).
 * Principalmente `STOCK_INVARIANT_DRIFT`: o PDV via V2 vinha mascarando como 500
 * e o cliente reenviava para sempre.
 */
export class StockLedgerBusinessError extends Error {
  readonly code: string
  readonly produtoId?: string
  readonly details?: StockDriftFailureDetails
  constructor(code: string, message: string, produtoId?: string, details?: StockDriftFailureDetails) {
    super(message)
    this.name = "StockLedgerBusinessError"
    this.code = code
    this.produtoId = produtoId
    this.details = details
  }
}

/**
 * Lançada no fluxo PDV ao vivo (`enforceStock`) quando uma linha de produto físico
 * referencia um `inventoryId` que não casa com nenhum `Produto` (id/sku/barcode) da
 * loja. Antes (P1 OPS-SALE-SAFETY) a venda era gravada mesmo assim e só logava
 * `estoque-nao-baixado`, deixando venda/financeiro sem baixa de estoque. Agora a
 * transação inteira é abortada — nada é gravado. Linhas virtuais (O.S./serviço/avulso) são
 * isentas via `isVirtualSaleLine`. O caller (`venda-persist`) traduz para HTTP 409.
 */
export class UnresolvedProductError extends Error {
  readonly code = "PRODUTO_NAO_RESOLVIDO"
  readonly inventoryIds: string[]
  constructor(inventoryIds: string[]) {
    super(
      "Produto não encontrado para baixa de estoque. Revise o item antes de finalizar a venda.",
    )
    this.name = "UnresolvedProductError"
    this.inventoryIds = inventoryIds
  }
}

/**
 * Lançada quando `requireCaixaSession` está ativo e a venda gera entrada no caixa
 * (valorImediato > 0) mas NÃO há `SessaoCaixa` ABERTA válida para a loja: sessão
 * inexistente, de OUTRA loja, ou (quando a venda não referencia uma sessão específica)
 * nenhuma sessão aberta no terminal. Nunca abre caixa automaticamente. O caller
 * (`venda-persist`) traduz para HTTP 409. Note: quando a venda referencia uma
 * `sessaoId` que EXISTE e é DESTA loja mas está `FECHADA`, o erro é o mais específico
 * `CaixaOriginalFechadoError` (ver abaixo) — não este.
 */
export class CaixaSessaoInvalidaError extends Error {
  readonly code = "CAIXA_FECHADO"
  constructor() {
    super("Caixa fechado ou sessão inválida. Abra o caixa antes de finalizar a venda.")
    this.name = "CaixaSessaoInvalidaError"
  }
}

/**
 * Lançada quando a venda referencia uma `sessaoId` que EXISTE e é DESTA loja, mas já
 * está `FECHADA` (fechamento diário já rodou) — típico de venda pendente de dia
 * anterior tentando reenviar depois do fechamento de caixa daquele dia. Diferente de
 * `CaixaSessaoInvalidaError` (sessão inexistente/de outra loja): aqui a sessão é
 * legítima, só que encerrada. NUNCA sincroniza automaticamente no caixa atual (a
 * movimentação usaria `sale.at` original e ficaria fora da janela `abertaEm..fechadaEm`
 * de qualquer sessão — invisível em toda conferência/fechamento). Só é contornável com
 * `allowClosedOriginalSession: true` (ação manual explícita do operador/gerente),
 * gravando na PRÓPRIA sessão original fechada. O caller (`venda-persist`) traduz para
 * HTTP 409 com `code: "CAIXA_ORIGINAL_FECHADO"`.
 */
export class CaixaOriginalFechadoError extends Error {
  readonly code = "CAIXA_ORIGINAL_FECHADO"
  constructor() {
    super(
      "Esta venda pertence a uma sessão de caixa já fechada. Para sincronizar, confirme o lançamento retroativo na sessão original.",
    )
    this.name = "CaixaOriginalFechadoError"
  }
}

/**
 * Crédito/Vale é FAIL-CLOSED (PDV-TROCAS-VALE-HARDENING-PRE-PUBLISH-002): uma venda
 * que contabiliza `creditoVale` sem o saldo ter sido efetivamente debitado NUNCA
 * conclui. Cobre saldo insuficiente, vale inexistente/esgotado, conflito concorrente
 * (outro caixa consumiu o saldo entre a leitura e o débito atômico) e titular
 * ausente (`customerCpf` vazio — não há a quem debitar). A transação inteira é
 * revertida: sem venda, itens, estoque, financeiro, títulos ou `UsoCreditoCliente`.
 *
 * Recuperável: o caller (`venda-persist`) traduz para HTTP 409 `code:
 * "CREDITO_VALE_INSUFICIENTE"`; o client mantém a venda `syncPending` com
 * `syncBlockedCode` e o operador reaplica o pagamento (saldo atualizado via lookup
 * de crédito ou outra forma) e reenvia. Vendas que NÃO usam crédito/vale nunca
 * passam por este gate.
 */
export class CreditoValeInsuficienteError extends Error {
  readonly code = "CREDITO_VALE_INSUFICIENTE"
  readonly detail: {
    pedidoId: string
    clienteDoc: string
    /** Valor de `creditoVale` contabilizado na venda. */
    solicitado: number
    /** Parte que não pôde ser debitada de nenhum crédito ativo do titular. */
    faltante: number
  }
  constructor(detail: CreditoValeInsuficienteError["detail"]) {
    super(
      "Saldo de crédito/vale insuficiente para esta venda (ou consumido por outro caixa). A venda não foi concluída — reaplique o pagamento.",
    )
    this.name = "CreditoValeInsuficienteError"
    this.detail = detail
  }
}

/**
 * Lançada quando o `pedidoId` recebido JÁ EXISTE no banco pertencendo a OUTRA loja.
 *
 * `Venda.pedidoId` é `@unique` GLOBAL, mas o número `VDA-YYYY-NNNN` é gerado por um
 * contador LOCAL do navegador (`nextSaleId` em `lib/operations-store.tsx`), que reinicia
 * em `0001` em cada loja. Duas lojas chegam ao mesmo número, e o `upsert` por `pedidoId`
 * encontrava a venda da outra loja e a REESCREVIA (o `update` chegava a reatribuir
 * `storeId`): a venda da loja A trocava de dono, seus `ItemVenda` eram apagados e
 * recriados com os itens da loja B, enquanto estoque/financeiro originais ficavam órfãos
 * na loja A — e o novo lançamento entrava na loja B com a data original, fora da janela
 * de qualquer sessão de caixa (invisível em conferência/fechamento).
 *
 * Comprovado em PDV-PENDENCIAS-FANTASMAS-SERVER-PAYLOAD-AUDIT-001: a loja-2 tem
 * `VDA-2026-0001..0505` com exatamente 5 buracos (0046, 0047, 0111, 0221, 0288), todos
 * ocupados por vendas íntegras da loja-1.
 *
 * Fail-closed: nada é gravado. O caller (`venda-persist`) traduz para HTTP 409. NÃO é
 * contornável por `allowClosedOriginalSession` — o guard roda antes de qualquer outra
 * validação ou efeito. A recuperação das vendas bloqueadas exige renumeração
 * administrada (GOAL próprio), nunca reenvio.
 */
export class PedidoIdDeOutraLojaError extends Error {
  readonly code = "PEDIDO_ID_DE_OUTRA_LOJA"
  readonly pedidoId: string
  /** Loja que já é dona do `pedidoId` (para log estruturado — nunca exposto ao operador). */
  readonly ownerStoreId: string
  constructor(pedidoId: string, ownerStoreId: string) {
    super(
      "Este número de venda já pertence a outra loja. A venda não foi gravada para evitar sobrescrever dados.",
    )
    this.name = "PedidoIdDeOutraLojaError"
    this.pedidoId = pedidoId
    this.ownerStoreId = ownerStoreId
  }
}

/** Mesmo número e mesma loja, mas os fatos canônicos identificam outra venda. */
export class PedidoIdConflitoMesmaLojaError extends Error {
  readonly code = "PEDIDO_ID_CONFLITO_MESMA_LOJA"
  readonly pedidoId: string
  readonly incomingFingerprint: string
  readonly existingFingerprint: string
  constructor(pedidoId: string, incomingFingerprint: string, existingFingerprint: string) {
    super("Este número já identifica outra venda nesta loja. Nada foi alterado.")
    this.name = "PedidoIdConflitoMesmaLojaError"
    this.pedidoId = pedidoId
    this.incomingFingerprint = incomingFingerprint
    this.existingFingerprint = existingFingerprint
  }
}

/**
 * Sinal interno: o `Venda.create` perdeu uma corrida na unique global de `pedidoId`.
 * A transação já está abortada; o caller deve reler o vencedor fora dela.
 */
export class VendaCreateUniqueConflictError extends Error {
  readonly code = "P2002"
  readonly pedidoId: string
  constructor(pedidoId: string, cause: unknown) {
    super("Conflito concorrente ao criar venda.")
    this.name = "VendaCreateUniqueConflictError"
    this.pedidoId = pedidoId
    ;(this as Error & { cause?: unknown }).cause = cause
  }
}

export class InvalidClientSaleIdError extends Error {
  readonly code = "CLIENT_SALE_ID_REQUIRED"
  readonly reason: ClientSaleIdRejectionReason
  constructor(reason: ClientSaleIdRejectionReason) {
    super("clientSaleId obrigatório e válido para o writer V2.")
    this.name = "InvalidClientSaleIdError"
    this.reason = reason
  }
}

/**
 * Lançado no fluxo PDV ao vivo (`enforceStock`) quando a soma das formas de
 * pagamento recebidas diverge do total cobrado (PDV-MOTOR-INTEGRITY-N1).
 * Cobre o que o filtro silencioso client-side escondia: nenhuma cobrança pode
 * representar valor diferente do total persistido. Falha ANTES de
 * Venda/ItemVenda/estoque/caixa/financeiro/títulos. O caller traduz para HTTP 409.
 */
export class SalePaymentsMismatchError extends Error {
  readonly code = "PAGAMENTOS_TOTAL_DIVERGENTE"
  readonly detail: {
    total: number
    somaPagamentos: number
  }
  constructor(total: number, somaPagamentos: number) {
    super(
      "Soma das formas de pagamento difere do total da venda. Revise os valores antes de finalizar.",
    )
    this.name = "SalePaymentsMismatchError"
    this.detail = { total, somaPagamentos }
  }
}

/**
 * Lançado no fluxo PDV ao vivo (`enforceStock`) quando as linhas recebidas não
 * são persistíveis segundo seus tipos (PDV-MOTOR-INTEGRITY-N1): venda sem
 * itens, linha sem produto, quantidade inválida ou preço inválido. Falha ANTES
 * de qualquer efeito. Replay legado preserva o histórico (sem este gate).
 * O caller traduz para HTTP 409.
 */
export class InvalidSaleLinesError extends Error {
  readonly code = "LINHAS_VENDA_INVALIDAS"
  constructor(motivo = "Itens da venda inválidos. Revise os itens antes de finalizar.") {
    super(motivo)
    this.name = "InvalidSaleLinesError"
  }
}

/** Mesmo `clientSaleId` reutilizado com fatos canônicos diferentes. */
export class ClientSaleIdReusedError extends Error {
  readonly code = "IDEMPOTENCY_KEY_REUSED"
  readonly clientSaleId: string
  constructor(clientSaleId: string) {
    super("Esta chave de tentativa já identifica outra venda. Nada foi alterado.")
    this.name = "ClientSaleIdReusedError"
    this.clientSaleId = clientSaleId
  }
}

/**
 * Sinal interno: o `Venda.create` perdeu a unique `(storeId, clientSaleId)`.
 * A transação já está abortada; o caller relê o vencedor fora dela.
 */
export class VendaClientKeyUniqueConflictError extends Error {
  readonly code = "P2002"
  readonly clientSaleId: string
  constructor(clientSaleId: string, cause: unknown) {
    super("Conflito concorrente na chave de tentativa da venda.")
    this.name = "VendaClientKeyUniqueConflictError"
    this.clientSaleId = clientSaleId
    ;(this as Error & { cause?: unknown }).cause = cause
  }
}

/** Número comercial e metadados da série, alocados pelo caller (inversão). */
export type VendaNumberingAssignment = {
  pedidoId: string
  serieVendaId: string
  anoNumero: number
  numeroSequencial: number
  numeradaEm?: Date
}

export type UpsertVendaV2Options = {
  clientSaleId: string
  allocate: (tx: Prisma.TransactionClient) => Promise<VendaNumberingAssignment>
}

export function isPrismaUniqueConstraintError(error: unknown): boolean {
  return (
    error !== null &&
    typeof error === "object" &&
    "code" in error &&
    (error as { code?: unknown }).code === "P2002"
  )
}

/** Recusa de regularização (cenários B/C) vira falha de negócio da venda (409), nunca 500. */
async function comoLinhaInvalida<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    if (e instanceof RegularizacaoCaixaError) throw new InvalidSaleLinesError(e.message)
    throw e
  }
}

/** ADR-0026: retroativa VALIDADA pelo servidor (nunca o pedido cru do cliente). */
function retroativaComercial(options: UpsertVendaOptions | undefined): RetroativaParaCaixa | null {
  const r = (options?.comercial as { retroativa?: RetroativaParaCaixa } | null | undefined)?.retroativa
  return r && typeof r.modo === "string" ? r : null
}

export type UpsertVendaOptions = {
  /**
   * COMPAT-PROFISSIONAL-001 — a requisição é a FINALIZAÇÃO ao vivo no PDV (não reenvio da fila).
   * Só então cor padrão desativada pela loja é recusada. Ausente = reenvio/legado: aceita.
   */
  finalizacaoAoVivo?: boolean
  /**
   * OMNI-PDV-TROCAS-DEVOLUCOES-INTEGRIDADE-HISTORICO-P1-001 — troca imediata atômica.
   * Quando presente, o `creditoVale` da venda é debitado SOMENTE deste `ClienteCredito`
   * (o crédito que a própria troca acabou de gerar, na mesma transação), em vez do FIFO
   * pelos vales do titular. Dispensa o CPF do titular (troca sem vale residual não precisa
   * de conta de crédito do cliente) e mantém o débito atômico e fail-closed.
   */
  creditoValeCreditoId?: string
  /**
   * Quando `true`, a baixa de estoque bloqueia qualquer decremento que deixaria o saldo
   * negativo, falhando com `InsufficientStockError`. Usado no fluxo PDV ao vivo
   * (`/api/ops/venda-persist`). O replay legado (`/api/ops/sync-legacy-vendas`) mantém
   * o default `false` para não quebrar a importação histórica.
   *
   * Também ativa o bloqueio de produto físico não resolvido (`UnresolvedProductError`):
   * item com `inventoryId` que não casa com nenhum `Produto` da loja aborta a venda em
   * vez de gravar venda/financeiro sem baixa de estoque.
   */
  enforceStock?: boolean
  /**
   * Quando `true`, vendas que geram entrada no caixa (valorImediato > 0) exigem uma
   * `SessaoCaixa` ABERTA válida da loja — falha com `CaixaSessaoInvalidaError`. Usado no
   * fluxo PDV ao vivo (`/api/ops/venda-persist`). O replay legado mantém o default
   * `false` (não revalida caixa de vendas históricas). Nunca abre caixa automaticamente.
   */
  requireCaixaSession?: boolean
  /**
   * Autoriza explicitamente a sincronização de uma venda cuja `sessaoId` original
   * existe e é DESTA loja, mas já está `FECHADA` — ação manual do operador/gerente
   * (nunca ligado por padrão, nunca inferido automaticamente). Quando `true` e esse
   * for o caso, a venda é gravada normalmente (mesma sessão original, mesma data),
   * e o payload ganha os metadados de auditoria `retroactiveSync`/`originalSessionClosed`/
   * `syncedAt`/`reason`. Sem esse flag, o mesmo cenário falha com `CaixaOriginalFechadoError`.
   */
  allowClosedOriginalSession?: boolean
  /**
   * Recuperação HISTÓRICA de venda preservada no cliente (quarentena) — nunca o PDV ao
   * vivo. Um AJUSTE absoluto de saldo do produto (`MovimentacaoEstoque.tipo = "ajuste"`:
   * contagem/inventário) posterior a `sale.at` já refletiu a saída física, então a baixa
   * desse produto é pulada (baixar de novo contaria a mesma saída duas vezes) e o produto
   * fica registrado em `payload.recovery.stockAbsorbedByLaterAdjustment`.
   */
  historicalRecovery?: boolean
  /**
   * Com `historicalRecovery`: só uma CONTAGEM FÍSICA de inventário (`idempotencyKey`
   * `inventario:…`) posterior absorve a baixa — não ajustes administrativos/estruturais.
   * Usado pela regularização de troca (P1-003). Ausente = regra histórica (qualquer ajuste).
   */
  historicalAbsorcaoSomenteInventario?: boolean
  /**
   * OMNI-COMMERCIAL-ENTERPRISE-EVOLUTION-001 (ADR-0026) — `payload.comercial` VALIDADO pelo servidor
   * (`lib/comercial/venda/servidor.ts`). O `comercial` cru enviado pelo cliente é sempre descartado;
   * só este objeto é gravado. Ausente = venda sem dados comerciais (comportamento anterior).
   */
  comercial?: Record<string, unknown> | null
  /**
   * Fluxo V2: o caller traz `clientSaleId` e um callback que aloca o número
   * comercial DENTRO desta transação. Este módulo NÃO importa o allocator.
   */
  v2?: UpsertVendaV2Options
}

export type SalePayload = {
  manualKgTax?: import("@/lib/vendas/manual-kg-tax").ManualKgTaxSnapshot
  manualKgRevision?: number
  manualKgCorrections?: unknown[]
  manualKgOriginalFingerprint?: string
  manualKgSale?: typeof MANUAL_KG_SALE
  discountTotal?: number
  discountReais?: number
  discountPercent?: number
  id?: string
  /** Identidade técnica da tentativa. Obrigatória no fluxo V2; ignorada no V1. */
  clientSaleId?: string
  at?: string
  total?: number
  customerName?: string
  /** CPF/CNPJ somente dígitos — usado para debitar ClienteCredito quando creditoVale > 0. */
  customerCpf?: string
  /** FK real para Cliente (cuid). Nulo em consumidor final. */
  clienteId?: string
  /** Operador/caixa que realizou a venda (extraído de SaleRecord.cashierId). */
  cashierId?: string
  /**
   * Sessão de caixa ativa no momento da venda (servidor-confirmada — `caixaSessaoId`
   * do PDV). Usada para validar `SessaoCaixa` ABERTA quando `requireCaixaSession`.
   */
  sessaoId?: string | null
  /**
   * Terminal PDV (PDV1, PDV2...) em que a venda foi feita. Fase 1: persiste apenas no
   * `Venda.payload` (este campo) — a coluna `Venda.terminalId` é preparada no schema
   * para a Fase 2 (filtros/relatórios por terminal via SQL).
   */
  terminalId?: string | null
  /** Vínculo operacional da venda com uma O.S., quando existente. */
  linkedOsId?: string | null
  /** Formas de pagamento — usado para gerar MovimentacaoFinanceira por forma. */
  paymentBreakdown?: Partial<PaymentBreakdownFull>
  /**
   * Discriminador fiscal observado do PIX (GOAL 077). O cliente informa só o
   * `pixQrKind`; o servidor deriva tPag. Ausente com PIX > 0 → handoff bloqueado.
   */
  pixQrKind?: PixQrKind | string
  /**
   * Dinheiro fisicamente entregue (GOAL 083). Evidência fiscal; não infla o Caixa.
   * O cliente NÃO envia vTroco — o servidor deriva.
   */
  cashTendered?: number
  /**
   * Handoff fiscal versionado (GOAL 075). Gravado pelo SERVIDOR no create.
   * Cliente que enviar este campo é ignorado — o motor reconstrói a partir do breakdown.
   */
  fiscalPaymentHandoff?: FiscalPaymentHandoff
  /**
   * ADR-0026: pedido comercial do cliente (retroativa, brindes). É ENTRADA para o validador do
   * servidor; o motor grava somente `UpsertVendaOptions.comercial`, nunca este valor cru.
   */
  comercial?: unknown
  /**
   * Metadados de auditoria gravados pelo SERVIDOR (nunca enviados pelo cliente) quando
   * `allowClosedOriginalSession` é usado para sincronizar uma venda pendente cuja sessão
   * de caixa original já está fechada — ver `CaixaOriginalFechadoError`.
   */
  retroactiveSync?: boolean
  originalSessionClosed?: boolean
  syncedAt?: string
  reason?: string
  /** Configuração de parcelamento para venda à prazo. */
  aPrazoConfig?: {
    parcelas?: number
    primeiroVencimento?: string // DD/MM/YYYY
    intervalDias?: number
    /** Observação opcional do operador (espelhada no payload do título). */
    observacao?: string
  }
  lines?: Array<{
    itemId?: string
    inventoryId?: string
    /**
     * Identidade estável do `Produto` (cuid, `InventoryItem.dbId`) capturada do catálogo
     * da loja no momento da venda (PDV-SYNC-PRODUTO-NAO-RESOLVIDO-RECOVERY-001).
     * `inventoryId` do PDV é o SKU quando existe — mutável no Cadastro; sem esta chave,
     * editar o SKU entre o carregamento do catálogo e a sincronização deixava a venda
     * presa em `PRODUTO_NAO_RESOLVIDO`. Presente ⇒ resolução SOMENTE por id + loja.
     */
    produtoId?: string
    name?: string
    quantity?: number
    unitPrice?: number
    lineTotal?: number
    qtyReturned?: number
    quantityUnit?: "KG"
    weightSource?: "manual"
    itemType?: SaleLineItemType
    /** Item avulso (Venda Avulsa via INSERT no PDV) — não baixa estoque. */
    isAvulso?: boolean
    /** Custo unitário opcional informado no balcão para relatórios de margem. */
    custoUnitario?: number | null
    /**
     * Seleção de modelo/cor do acessório (PDV-ACESSORIOS-SELETOR-MODELO-COR-003).
     * Dado passivo/complementar — nunca participa de resolução de produto, baixa de
     * estoque, financeiro ou fiscal. Sempre resaneada por `sanitizeSaleLinesPayload`
     * (via `sanitizeAccessorySelection`) antes de ser gravada em `Venda.payload`.
     */
    accessorySelection?: AccessorySelectionV1
    serviceId?: string
    serviceCategory?: string
    warrantyDays?: number
    serviceTerms?: string
    /**
     * Venda de aparelho individualizado (OMNI-APARELHOS-ENDTOEND-001): unidade física exata
     * (`aparelhoId`) + garantia contratual escolhida. O servidor revalida tudo (lock da
     * unidade, cliente obrigatório, legal de 90 dias) em `lib/aparelhos/sale-hook.ts`.
     */
    deviceSale?: unknown
  }>
}

type SalePayloadLine = NonNullable<SalePayload["lines"]>[number]

/**
 * Chave de resolução de produto da linha. Com `produtoId` a identidade é o cuid —
 * nunca o SKU/código (que pode ter sido reatribuído a OUTRO produto depois da venda).
 * Sem `produtoId` (payload legado / vendas pendentes antigas) mantém o OR id|sku|barcode.
 */
export function productResolutionKey(
  line: Pick<SalePayloadLine, "inventoryId" | "produtoId">,
): { key: string; produtoId: string | null } {
  const produtoId = typeof line.produtoId === "string" && line.produtoId.trim() ? line.produtoId.trim() : null
  const rawInvId = typeof line.inventoryId === "string" ? line.inventoryId.trim() : ""
  return produtoId ? { key: `id:${produtoId}`, produtoId } : { key: `ref:${rawInvId}`, produtoId: null }
}

export const VENDA_REPLAY_SELECT = {
  id: true,
  storeId: true,
  pedidoId: true,
  clientSaleId: true,
  payload: true,
  total: true,
  at: true,
  clienteNome: true,
  clienteId: true,
  terminalId: true,
  status: true,
} satisfies Prisma.VendaSelect

export type VendaReplayRecord = Prisma.VendaGetPayload<{ select: typeof VENDA_REPLAY_SELECT }>

export type VendaPersistView = {
  id: string
  storeId: string
  pedidoId: string
  clientSaleId: string | null
  total: number
  at: string
  clienteNome: string | null
  clienteId: string | null
  terminalId: string | null
  status: string
}

export type UpsertVendaResult = {
  replayed: boolean
  fingerprint: string
  venda: VendaPersistView
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function factsFromExistingVenda(existing: VendaReplayRecord): Record<string, unknown> {
  const payload = asRecord(existing.payload)
  return {
    ...payload,
    id: existing.pedidoId,
    at: "at" in payload ? payload.at : null,
    total: "total" in payload ? payload.total : existing.total,
    customerName: payload.customerName ?? existing.clienteNome,
    clienteId: payload.clienteId ?? existing.clienteId,
    terminalId: payload.terminalId ?? existing.terminalId,
  }
}

function vendaPersistView(existing: VendaReplayRecord): VendaPersistView {
  return {
    id: existing.id,
    storeId: existing.storeId,
    pedidoId: existing.pedidoId,
    clientSaleId: existing.clientSaleId ?? null,
    total: existing.total,
    at: existing.at.toISOString(),
    clienteNome: existing.clienteNome,
    clienteId: existing.clienteId,
    terminalId: existing.terminalId,
    status: existing.status,
  }
}

function prismaUniqueTargetIncludes(error: unknown, field: string): boolean {
  if (!error || typeof error !== "object" || !("meta" in error)) return false
  const target = (error as { meta?: { target?: unknown } }).meta?.target
  if (Array.isArray(target)) return target.some((item) => String(item).includes(field))
  if (typeof target === "string") return target.includes(field)
  return false
}

export function classifyExistingVendaReplayByClientSaleId(
  lojaId: string,
  sale: SalePayload,
  existing: VendaReplayRecord,
  clientSaleId: string,
): UpsertVendaResult {
  if (existing.storeId !== lojaId) {
    throw new PedidoIdDeOutraLojaError(existing.pedidoId, existing.storeId)
  }
  if (existing.clientSaleId !== clientSaleId) {
    throw new ClientSaleIdReusedError(clientSaleId)
  }

  const incomingFingerprint = buildLegacySaleFingerprint(sale)
  const existingFacts = factsFromExistingVenda(existing)
  const originalFingerprint = asRecord(existing.payload).manualKgOriginalFingerprint
  const existingFingerprint = existingFacts.manualKgSale === MANUAL_KG_SALE && typeof originalFingerprint === "string" ? originalFingerprint : buildLegacySaleFingerprint(existingFacts)
  if (
    !isLegacySaleFactsComparable(sale) ||
    !isLegacySaleFactsComparable(existingFacts) ||
    incomingFingerprint !== existingFingerprint
  ) {
    throw new ClientSaleIdReusedError(clientSaleId)
  }

  return {
    replayed: true,
    fingerprint: incomingFingerprint,
    venda: vendaPersistView(existing),
  }
}

/**
 * Classifica uma venda já existente sem executar I/O ou mutações.
 * Usado tanto no lookup inicial quanto após a transação perdedora de um P2002.
 */
export function classifyExistingVendaReplay(
  lojaId: string,
  sale: SalePayload,
  existing: VendaReplayRecord,
): UpsertVendaResult {
  if (existing.storeId !== lojaId) {
    throw new PedidoIdDeOutraLojaError(existing.pedidoId, existing.storeId)
  }

  const incomingFingerprint = buildLegacySaleFingerprint(sale)
  const existingFacts = factsFromExistingVenda(existing)
  const originalFingerprint = asRecord(existing.payload).manualKgOriginalFingerprint
  const existingFingerprint = existingFacts.manualKgSale === MANUAL_KG_SALE && typeof originalFingerprint === "string" ? originalFingerprint : buildLegacySaleFingerprint(existingFacts)
  if (
    !isLegacySaleFactsComparable(sale) ||
    !isLegacySaleFactsComparable(existingFacts) ||
    incomingFingerprint !== existingFingerprint
  ) {
    throw new PedidoIdConflitoMesmaLojaError(
      existing.pedidoId,
      incomingFingerprint,
      existingFingerprint,
    )
  }

  return {
    replayed: true,
    fingerprint: incomingFingerprint,
    venda: vendaPersistView(existing),
  }
}

function asJsonPayload(sale: SalePayload): Prisma.InputJsonValue {
  return sale as unknown as Prisma.InputJsonValue
}

function arredonda2(n: number): number {
  return Math.round((Number.isFinite(n) ? n : 0) * 100) / 100
}

/** Valida FK de Cliente — evita P2003 quando o PDV envia id stale/outra loja. */
async function resolveClienteIdForStore(
  tx: Prisma.TransactionClient,
  lojaId: string,
  rawClienteId: string | null,
  pedidoId: string,
): Promise<string | null> {
  if (!rawClienteId) return null
  const found = await tx.cliente.findFirst({
    where: { id: rawClienteId, storeId: lojaId },
    select: { id: true },
  })
  if (!found) {
    console.warn(
      "[upsert-venda] clienteId-ignorado",
      JSON.stringify({ pedidoId, lojaId, clienteId: rawClienteId }),
    )
    return null
  }
  return found.id
}

/** Create-only de venda PDV, com replay fail-closed + efeitos na mesma transação. */
export async function upsertVendaInTransaction(
  tx: Prisma.TransactionClient,
  lojaId: string,
  sale: SalePayload,
  operadorLabel?: string,
  options?: UpsertVendaOptions
): Promise<UpsertVendaResult> {
  const manualKg = sale.manualKgSale === MANUAL_KG_SALE
  if (manualKg) {
    const monetaryValues = [sale.total, ...Object.values(sale.paymentBreakdown ?? {}), sale.discountTotal ?? 0, sale.discountReais ?? 0, ...(sale.lines ?? []).flatMap((line) => [line.unitPrice, line.lineTotal])]
    if (monetaryValues.some((value) => moneyCents(value) === null)) throw new ManualKgSaleError("Valores monetários inválidos: use centavos exatos antes de reenviar a venda.")
  }
  // Nenhum writer V1/V2/histórico pode tratar uma identidade futura como produto simples.
  assertNoUnsupportedVariantLines(sale.lines)
  // ── GUARD FAIL-CLOSED: quantidade fracionada (FRACTIONAL-SALE-HARD-BLOCK-005) ──
  // PRIMEIRA coisa na função, ANTES de qualquer lookup (replay incluso), gate de
  // caixa, `Venda.create`, itens, estoque, financeiro ou títulos. `ItemVenda.quantidade`
  // Float de armazenamento não autoriza fração. Sem o protocolo KG validado,
  // uma fração comercial (0.350, 1.5…) lança
  // `FractionalQuantityError` — nunca `Math.round` silencioso (0.35 virava 0 no
  // estoque com o total refletindo o decimal). Inteiros passam; ruído
  // insignificante de floating point é normalizado in-place para que ItemVenda,
  // estoque, payload e fingerprint usem o inteiro. Roda antes do replay porque o
  // fingerprint normaliza quantidade — sem isto, 1.5 poderia "replaysar" uma venda
  // inteira de quantidade 2. Não-finito preserva o fallback legado (→ 0) abaixo.
  if (Array.isArray(sale.lines)) {
    sale.lines.forEach((line, index) => {
      const raw = line?.quantity
      if (typeof raw !== "number" || !Number.isFinite(raw)) return
      if (manualKg) {
        if (saleQuantityGrams(raw) === null) throw new ManualKgSaleError("Peso inválido: use um valor positivo com até 3 casas decimais.")
        return
      }
      const normalized = normalizeSaleQuantity(raw, index)
      if (normalized !== raw) line.quantity = normalized
    })
  }

  const enforceStock = options?.enforceStock === true
  const v2 = options?.v2
  let pedidoId = ""
  let clientSaleId: string | null = null
  let numbering: VendaNumberingAssignment | null = null

  if (v2) {
    const parsed = parseClientSaleId(v2.clientSaleId)
    if (!parsed.ok) throw new InvalidClientSaleIdError(parsed.reason)
    clientSaleId = parsed.clientSaleId

    const existingByClientSaleId = await tx.venda.findFirst({
      where: { storeId: lojaId, clientSaleId },
      select: VENDA_REPLAY_SELECT,
    })
    if (existingByClientSaleId) {
      return classifyExistingVendaReplayByClientSaleId(
        lojaId,
        sale,
        existingByClientSaleId,
        clientSaleId,
      )
    }

    numbering = await v2.allocate(tx)
    pedidoId = typeof numbering.pedidoId === "string" ? numbering.pedidoId.trim() : ""
    if (!pedidoId) throw new Error("allocate() não devolveu pedidoId")
  } else {
    pedidoId = typeof sale.id === "string" && sale.id.trim() ? sale.id.trim() : ""
    if (!pedidoId) throw new Error("sale.id inválido")

    // ── GUARD FAIL-CLOSED: `pedidoId` já pertence a OUTRA loja ──────────────────
    // PRIMEIRA coisa depois de validar o id, ANTES de qualquer leitura de negócio,
    // validação de caixa, `Venda.create`, criação de itens, baixa de estoque, movimentação
    // financeira ou título a receber — nada foi escrito quando isto dispara. Rodar antes
    // do gate de caixa também garante que `allowClosedOriginalSession` (ação manual de
    // "Sincronizar retroativo") NUNCA contorne a colisão: o erro de colisão tem
    // precedência sobre `CAIXA_ORIGINAL_FECHADO`.
    const vendaExistente = await tx.venda.findUnique({
      where: { pedidoId },
      select: VENDA_REPLAY_SELECT,
    })
    if (vendaExistente) {
      // Replay legítimo retorna antes de caixa, itens, estoque, financeiro, crédito e
      // títulos. Fatos diferentes ou outra loja falham antes de qualquer escrita.
      return classifyExistingVendaReplay(lojaId, sale, vendaExistente)
    }
  }

  if (manualKg) {
    await assertManualKgAvailable(tx, lojaId)
    await enterManualKgTransaction(tx)
    // Inclui a identidade estável `produtoId` (#325): com SKU antigo no inventoryId, só ela alcança o produto resolvido.
    const physicalIds = [...new Set((sale.lines ?? []).flatMap((line) => [line.inventoryId, line.produtoId]).filter((id): id is string => typeof id === "string" && id.trim() !== "" && !isVirtualSaleLine(id)).map((id) => id.trim()))].sort()
    // Lock all products in a stable order before reading unit/price; alias resolution is store-scoped.
    await tx.$queryRaw`SELECT id FROM estoque_produtos WHERE "storeId" = ${lojaId} AND
      (id = ANY(${physicalIds}::text[]) OR sku = ANY(${physicalIds}::text[]) OR barcode = ANY(${physicalIds}::text[])) ORDER BY id FOR UPDATE`
    if (options?.historicalRecovery || !enforceStock) throw new ManualKgSaleError("Recuperação histórica em KG bloqueada; use o reenvio da mesma venda no PDV.")
  }

  const total = typeof sale.total === "number" && Number.isFinite(sale.total) ? sale.total : 0
  let at: Date
  try {
    at = sale.at ? new Date(sale.at) : new Date()
    if (Number.isNaN(at.getTime())) at = new Date()
  } catch {
    at = new Date()
  }

  const clienteNome =
    typeof sale.customerName === "string" && sale.customerName.trim() ? sale.customerName.trim() : null

  const rawClienteId =
    typeof sale.clienteId === "string" && sale.clienteId.trim() ? sale.clienteId.trim() : null
  const clienteId = await resolveClienteIdForStore(tx, lojaId, rawClienteId, pedidoId)

  const operador =
    operadorLabel?.trim() ||
    (typeof sale.cashierId === "string" && sale.cashierId.trim() ? sale.cashierId.trim() : null)

  const terminalId =
    typeof sale.terminalId === "string" && sale.terminalId.trim() ? sale.terminalId.trim() : null

  // Saneamento server-side (004B): nunca confiar em `accessorySelection` bruta do
  // client (sempre resaneada) nem persistir `cartLineKey` (derivável, só serve ao
  // carrinho). Seleção inválida é descartada com warning — nunca bloqueia a venda.
  const { lines: sanitizedLines, warnings: accessoryWarnings } = sanitizeSaleLinesPayload(sale.lines)
  for (const warning of accessoryWarnings) {
    console.warn(
      "[upsert-venda] accessory-selection-invalida",
      JSON.stringify({ code: warning.code, pedidoId, lojaId, index: warning.index }),
    )
  }
  const lines = sanitizedLines as SalePayloadLine[]

  // ── Aparelho serializado (OMNI-APARELHOS-ENDTOEND-001) — pré-validação SEM escrita ──
  // Import dinâmico: o módulo de aparelhos só carrega quando a venda tem unidade física
  // (vendas comuns não tocam as tabelas novas). Cliente obrigatório e quantidade 1.
  const hasDeviceLines = lines.some(lineHasDeviceSale)
  const deviceSaleModule = hasDeviceLines || enforceStock ? await import("@/lib/aparelhos/sale-hook") : null
  if (hasDeviceLines) deviceSaleModule!.assertDeviceSaleLinesShape(lines, clienteId)

  // REGRA OFICIAL ÚNICA (GOAL_FATURAMENTO_VALE_ALINHAMENTO): receita à vista =
  // total − aPrazo − creditoVale (ver `valorAVistaVenda`). > 0 ⇒ a venda move a
  // gaveta (MovimentacaoFinanceira no passo 4) e, portanto, exige caixa aberto.
  const pb = sale.paymentBreakdown
  const valorImediato = valorAVistaVenda(total, pb)

  // ── Invariante linhas × total (PDV-MOTOR-INTEGRITY-N1) ─────────────────────
  // Fluxo PDV ao vivo (`enforceStock`, V1 e V2): a request precisa ser coerente
  // ANTES de qualquer efeito (Venda/ItemVenda/estoque/caixa/financeiro/
  // títulos). Cobre o que o filtro silencioso client-side escondia: o total
  // cobrado precisa ser explicado pelas linhas + pagamentos recebidos, e toda
  // linha recebida precisa ser persistível segundo seu tipo. Replay legado
  // (`enforceStock` ausente) preserva o histórico sem revalidar.
  if (enforceStock) {
    if (!Array.isArray(sale.lines) || sale.lines.length === 0) {
      throw new InvalidSaleLinesError("Venda sem itens. Adicione ao menos um item antes de finalizar.")
    }
    sale.lines.forEach((line, index) => {
      const rawInvId = typeof line?.inventoryId === "string" ? line.inventoryId.trim() : ""
      if (!rawInvId) {
        throw new InvalidSaleLinesError(`Linha ${index + 1} sem produto. Revise os itens antes de finalizar.`)
      }
      const q = line?.quantity
      if (typeof q !== "number" || !Number.isFinite(q) || q <= 0) {
        throw new InvalidSaleLinesError(`Quantidade inválida na linha ${index + 1}.`)
      }
      // Fração significativa já lançaria `FractionalQuantityError` no topo; aqui
      // só reafirma o inteiro no fluxo ao vivo (ruído já normalizado in-place).
      if (!manualKg) normalizeSaleQuantity(q, index)
      const unit = line?.unitPrice
      if (typeof unit !== "number" || !Number.isFinite(unit) || unit < 0) {
        throw new InvalidSaleLinesError(`Preço inválido na linha ${index + 1}.`)
      }
    })
    const rawTotal = sale.total
    if (typeof rawTotal !== "number" || !Number.isFinite(rawTotal) || rawTotal < 0) {
      throw new InvalidSaleLinesError("Total da venda inválido.")
    }
    const somaPagamentos =
      Number(pb?.dinheiro ?? 0) +
      Number(pb?.pix ?? 0) +
      Number(pb?.cartaoDebito ?? 0) +
      Number(pb?.cartaoCredito ?? 0) +
      Number(pb?.carne ?? 0) +
      Number(pb?.aPrazo ?? 0) +
      Number(pb?.creditoVale ?? 0)
    if (!Number.isFinite(somaPagamentos) || Math.abs(somaPagamentos - rawTotal) > 0.02) {
      throw new SalePaymentsMismatchError(rawTotal, somaPagamentos)
    }
    // COMPAT-PROFISSIONAL-001: cor padrão desativada pela loja não entra em venda NOVA finalizada
    // ao vivo. Venda registrada offline / sincronizada da fila segue aceita. Antes de qualquer
    // efeito; replay nunca chega aqui.
    const corRecusada = await corPadraoDesativadaNaVenda(
      tx as unknown as Parameters<typeof corPadraoDesativadaNaVenda>[0],
      lojaId,
      {
        lines,
        registeredOffline: (sale as { registeredOffline?: unknown }).registeredOffline,
        finalizacaoAoVivo: options?.finalizacaoAoVivo === true,
      },
    )
    if (corRecusada) {
      throw new InvalidSaleLinesError(
        `A cor "${corRecusada}" está desativada nesta loja. Escolha outra cor no item e finalize de novo.`,
      )
    }
  }

  // ── 0. Caixa servidor obrigatório (P1 — OPS-SALE-SAFETY-P1-001) ─────────────
  // Vendas que geram entrada no caixa (valorImediato > 0) exigem uma `SessaoCaixa`
  // ABERTA da loja. Vendas 100% à prazo / 100% crédito-vale não movimentam a gaveta
  // e não exigem caixa. NUNCA abre caixa automaticamente; NUNCA usa fallback `loja-1`
  // (a loja vem do gate da rota). A resolução espelha de forma mínima
  // `lib/caixa/recebimento-cr-caixa.ts#resolveSessaoCaixaAberta` — duplicada aqui via
  // `tx` para manter este módulo livre de `@/lib/prisma` (testado em ambiente node com
  // TransactionClient fake) e a validação atômica dentro da própria transação da venda.
  // `true` quando a venda foi liberada via `allowClosedOriginalSession` numa sessão
  // original EXISTENTE-porém-FECHADA — usado abaixo para carimbar o payload (§1) com
  // metadados de auditoria. Nunca fica `true` no caminho "sem sessaoId" (sessão atual).
  let isRetroactiveSync = false
  // ADR-0026 cenário C: pagamento JÁ registrado (validado e travado no passo 4) — a venda não gera
  // nova entrada de caixa, então não exige o caixa aberto de hoje.
  const pagamentoExistente = retroativaComercial(options)?.modo === "pagamento_existente"
  if (options?.requireCaixaSession === true && valorImediato > 0 && !pagamentoExistente) {
    const sessaoIdSale =
      typeof sale.sessaoId === "string" && sale.sessaoId.trim() ? sale.sessaoId.trim() : null
    if (sessaoIdSale) {
      // Com sessaoId: a sessão precisa existir e ser DESTA loja (qualquer status —
      // o status é avaliado a seguir para distinguir "fechada" de "inexistente").
      const sessao = await tx.sessaoCaixa.findFirst({
        where: { id: sessaoIdSale, storeId: lojaId },
        select: { id: true, status: true },
      })
      if (!sessao) {
        // Sessão inexistente ou de OUTRA loja — nunca aceitar, nunca fallback.
        throw new CaixaSessaoInvalidaError()
      }
      if (sessao.status !== "ABERTA") {
        // Sessão original existe e é desta loja, mas já foi fechada (fechamento diário
        // já rodou). Só prossegue com autorização explícita — nunca fallback silencioso
        // para a sessão atual (a movimentação usaria `sale.at` original e ficaria fora
        // da janela `abertaEm..fechadaEm` de qualquer sessão, invisível em toda
        // conferência — ver GOAL PDV-VENDA-PENDENTE-DIA-ANTERIOR-SYNC-AUDIT-001).
        if (options?.allowClosedOriginalSession !== true) {
          throw new CaixaOriginalFechadoError()
        }
        isRetroactiveSync = true
      }
    } else {
      // Sem sessaoId: aceita a sessão aberta mais recente da loja (do terminal, se houver).
      const sessao = await tx.sessaoCaixa.findFirst({
        where: { storeId: lojaId, status: "ABERTA", ...(terminalId ? { terminalId } : {}) },
        orderBy: { abertaEm: "desc" },
        select: { id: true },
      })
      if (!sessao) throw new CaixaSessaoInvalidaError()
    }
  }

  // Payload gravado em `Venda.payload`: primeiro removemos os marcadores de sincronização
  // que só existem no cliente (`syncPending`/`syncBlockedCode` — ver
  // `lib/vendas/sale-sync-flags.ts`). O PDV envia o `SaleRecord` inteiro, e gravar
  // `syncPending: true` fazia a venda voltar do servidor já classificada como pendente
  // em qualquer outro navegador (pendência fantasma). Blacklist, não whitelist: campos
  // legítimos ainda não tipados continuam sendo persistidos.
  const salePersistivel = stripClientSyncFlags(sale)
  // tPag, vTroco, fiscalPaymentHandoff e evidência YA04 do cliente nunca são autoridade.
  const {
    tPag: _tPagClienteIgnorado,
    fiscalPaymentHandoff: _handoffClienteIgnorado,
    vTroco: _vTrocoClienteIgnorado,
    cashTendered: cashTenderedCliente,
    tpIntegra: _tpIntegraClienteIgnorado,
    tBand: _tBandClienteIgnorado,
    cAut: _cAutClienteIgnorado,
    CNPJ: _cnpjClienteIgnorado,
    CNPJReceb: _cnpjRecebClienteIgnorado,
    idTermPag: _idTermPagClienteIgnorado,
    card: _cardClienteIgnorado,
    NSU: _nsuClienteIgnorado,
    ...saleSemTPagCliente
  } = salePersistivel as SalePayload & {
    tPag?: unknown
    vTroco?: unknown
    tpIntegra?: unknown
    tBand?: unknown
    cAut?: unknown
    CNPJ?: unknown
    CNPJReceb?: unknown
    idTermPag?: unknown
    card?: unknown
    NSU?: unknown
  }

  const dinheiroAplicado =
    typeof saleSemTPagCliente.paymentBreakdown?.dinheiro === "number"
      ? saleSemTPagCliente.paymentBreakdown.dinheiro
      : Number(saleSemTPagCliente.paymentBreakdown?.dinheiro ?? 0)
  const cashTendered = resolveCashTenderedEvidence(cashTenderedCliente, dinheiroAplicado)

  // `lines` são as linhas já resaneadas por `sanitizeSaleLinesPayload` (acessórios) —
  // sobrescrevem as linhas cruas do cliente. Quando o sync foi retroativo (sessão original
  // fechada, autorizado explicitamente), carimba metadados de auditoria — nunca enviados
  // pelo cliente, calculados aqui no servidor no momento da gravação.
  const salePayloadForStorage: SalePayload = {
    ...saleSemTPagCliente,
    id: pedidoId,
    ...(clientSaleId ? { clientSaleId } : {}),
    lines,
    ...(cashTendered != null ? { cashTendered } : {}),
    ...(isRetroactiveSync
      ? {
          retroactiveSync: true,
          originalSessionClosed: true,
          syncedAt: new Date().toISOString(),
          // ADR-0026: regularização retroativa validada tem motivo PRÓPRIO (não é reenvio de venda pendente).
          reason: (options?.comercial as { retroativa?: { modo?: string } } | null | undefined)?.retroativa?.modo === "regularizacao"
            ? "regularizacao_retroativa"
            : "pending_sale_closed_original_session",
        }
      : {}),
    // ADR-0026: o cliente nunca é autoridade de `comercial` — só o objeto validado no servidor.
    comercial: options?.comercial ?? undefined,
    // Sempre por último: o cliente nunca é autoridade deste contrato.
    fiscalPaymentHandoff: buildFiscalPaymentHandoff(
      saleSemTPagCliente.paymentBreakdown,
      total,
      { pixQrKind: saleSemTPagCliente.pixQrKind, cashTendered },
    ),
  }

  const fingerprint = buildLegacySaleFingerprint(sale)

  // ── 1. Create Venda ─────────────────────────────────────────────────────────
  // Multi-Terminais Fase 3: também popula a coluna `Venda.terminalId` (além do payload)
  // para permitir filtros SQL por terminal nos relatórios. Tudo nullable —
  // vendas sem terminal selecionado ou anteriores à feature continuam funcionando.
  // `at` continua sendo a data ORIGINAL da venda (nunca "agora") — inclusive no
  // caminho retroativo, para preservar a janela de conferência da sessão original.
  let v: VendaReplayRecord
  try {
    v = await tx.venda.create({
      data: {
        storeId: lojaId,
        pedidoId,
        payload: asJsonPayload(salePayloadForStorage),
        total,
        at,
        clienteNome,
        clienteId,
        operador,
        ...(terminalId ? { terminalId } : {}),
        ...(clientSaleId ? { clientSaleId } : {}),
        ...(numbering
          ? {
              serieVendaId: numbering.serieVendaId,
              anoNumero: numbering.anoNumero,
              numeroSequencial: numbering.numeroSequencial,
              numeradaEm: numbering.numeradaEm ?? new Date(),
              numeracaoOrigem: "SERVER_V1" as const,
            }
          : {}),
      },
      select: VENDA_REPLAY_SELECT,
    })
  } catch (error) {
    if (isPrismaUniqueConstraintError(error)) {
      if (clientSaleId && prismaUniqueTargetIncludes(error, "clientSaleId")) {
        throw new VendaClientKeyUniqueConflictError(clientSaleId, error)
      }
      // Não consultar nada nesta transação: Postgres/Prisma a considera abortada.
      throw new VendaCreateUniqueConflictError(pedidoId, error)
    }
    throw error
  }

  // ── 2. ItemVenda (somente o criador) + resolução de produto ─────────────────
  // inventoryId vindo do PDV pode ser SKU ou cuid; resolvemos via OR lookup e
  // armazenamos o cuid real em ItemVenda.inventoryId e no cache para o Step 3.
  type ResolvedProduct = {
    dbId: string
    stock: number
    precoCusto: number
    sku: string | null
    name: string
    unit: StockUnit
    price: number
    serialized: boolean
  }
  const resolvedProductMap = new Map<string, ResolvedProduct>()

  let manualKgSubtotalCents = 0
  for (const line of lines) {
    const rawInvId = typeof line.inventoryId === "string" ? line.inventoryId.trim() : null
    const nome = typeof line.name === "string" ? line.name : ""
    const qRaw = typeof line.quantity === "number" && Number.isFinite(line.quantity) ? line.quantity : 0
    // KG preserva milésimos; o contrato legado mantém o domínio inteiro.
    const quantidade = manualKg ? qRaw : Math.max(0, Math.min(2_000_000_000, qRaw))
    const precoUnitario =
      typeof line.unitPrice === "number" && Number.isFinite(line.unitPrice) ? line.unitPrice : 0
    const lineTotal =
      typeof line.lineTotal === "number" && Number.isFinite(line.lineTotal)
        ? line.lineTotal
        : Math.round(precoUnitario * quantidade * 100) / 100

    // Resolve produto real: por `produtoId` (cuid da loja) quando a linha traz a identidade
    // estável; senão via OR (id | sku | barcode). Evita busca duplicada por linha.
    const resolution = productResolutionKey(line)
    if (rawInvId && !isVirtualSaleLine(rawInvId) && !resolvedProductMap.has(resolution.key)) {
      const produto = await tx.produto.findFirst({
        where: resolution.produtoId
          ? { storeId: lojaId, id: resolution.produtoId }
          : {
              storeId: lojaId,
              OR: [{ id: rawInvId }, { sku: rawInvId }, { barcode: rawInvId }],
            },
        select: { id: true, stock: true, price: true, precoCusto: true, sku: true, name: true, metadata: true },
      })
      if (produto) {
        // Metadado do servidor, independente do ramo atual ou do carrinho stale.
        // Lançar aborta a transação; não muda o contrato inteiro de quantidade/estoque.
        const kgProduct = isManualKgProduct(produto.metadata)
        if (!manualKg || !kgProduct) assertProductCommercialSaleSupported(produto.metadata)
        if (manualKg && kgProduct) {
          if (line.isAvulso || (line.itemType && line.itemType !== "produto")) throw new ManualKgSaleError("Produto KG deve ser vendido pelo cadastro de estoque.")
          if (moneyCents(produto.price) === null || produto.price <= 0 || moneyCents(line.unitPrice) !== moneyCents(produto.price)) {
            throw new ManualKgSaleError("Preço por KG divergente do cadastro. Atualize o catálogo e revise o item.")
          }
        }
        resolvedProductMap.set(resolution.key, {
          dbId: produto.id,
          stock: produto.stock,
          precoCusto: produto.precoCusto,
          sku: produto.sku ?? null,
          name: produto.name,
          unit: isManualKgProduct(produto.metadata) ? "KG" : "UN",
          price: produto.price,
          serialized: isSerializedDeviceProduct(produto.metadata),
        })
      }
    }

    // Usa o cuid real do banco; preserva rawInvId para linhas virtuais/serviço
    const resolvedProduct = rawInvId ? resolvedProductMap.get(resolution.key) : undefined
    const inventoryId = resolvedProduct ? resolvedProduct.dbId : rawInvId

    if (manualKg) {
      if (resolvedProduct?.unit === "KG" && (line.isAvulso || (line.itemType && line.itemType !== "produto") || moneyCents(precoUnitario) !== moneyCents(resolvedProduct.price) || precoUnitario <= 0)) {
        throw new ManualKgSaleError("Produto KG exige preço cadastrado e vínculo de estoque em todas as linhas.")
      }
      if (!resolvedProduct || resolvedProduct.unit !== "KG") {
        // Linha física fracionada cujo produto sumiu (ex.: excluído durante a venda): erro de
        // identidade, não de quantidade — nada é gravado.
        if (!resolvedProduct && enforceStock && rawInvId && !isVirtualSaleLine(rawInvId) && !Number.isInteger(quantidade)) throw new UnresolvedProductError([rawInvId])
        normalizeSaleQuantity(quantidade)
      } else if (saleQuantityGrams(quantidade) === null) throw new ManualKgSaleError("Peso inválido: informe um peso maior que zero, com até 3 casas decimais.")
      const cents = saleLineTotalCents(quantidade, precoUnitario)
      if (cents === null || moneyCents(lineTotal) !== cents) throw new ManualKgSaleError("Total do item divergente do peso e preço. Revise o carrinho.")
      manualKgSubtotalCents += cents
      if (!Number.isSafeInteger(manualKgSubtotalCents)) throw new ManualKgSaleError("Total fora do limite permitido.")
      if (resolvedProduct?.unit === "KG") {
        line.quantityUnit = "KG"
        line.weightSource = "manual"
      } else {
        delete line.quantityUnit
        delete line.weightSource
      }
    }

    const itemRow = await tx.itemVenda.create({
      data: {
        vendaId: v.id,
        inventoryId,
        nome,
        ...itemQuantityWrite(quantidade, resolvedProduct?.unit === "KG"),
        precoUnitario,
        lineTotal,
      },
    })
    if (manualKg) line.itemId = itemRow.id
  }

  if (manualKg) {
    const discount = manualKgDiscountCents(manualKgSubtotalCents, sale.discountPercent ?? 0, sale.discountReais ?? 0)
    const settings = await tx.storeSettings.findUnique({ where: { storeId: lojaId }, select: { printerConfig: true } })
    const tax = manualKgTaxSnapshot(manualKgSubtotalCents, taxParamsFromPrinterConfig(settings?.printerConfig))
    // Configuration is authoritative; never trust a browser supplied surcharge.
    if (discount === null || (sale.discountTotal !== undefined && moneyCents(sale.discountTotal) !== discount) || discount > manualKgSubtotalCents || moneyCents(total) !== manualKgSubtotalCents + tax.taxCents - discount) {
      throw new ManualKgSaleError("Total da venda divergente dos itens e desconto. Revise o pagamento.")
    }
    const payments = [pb?.dinheiro, pb?.pix, pb?.cartaoDebito, pb?.cartaoCredito, pb?.carne, pb?.aPrazo, pb?.creditoVale]
    const cents = payments.map((p) => moneyCents(p ?? 0))
    if (cents.some((p) => p === null) || cents.reduce<number>((sum, p) => sum + (p ?? 0), 0) !== moneyCents(total)) {
      throw new SalePaymentsMismatchError(total, somaPagamentosParaKg(pb))
    }
    // Store the server-derived unit snapshot, independent of browser line flags.
    await tx.venda.update({ where: { id: v.id }, data: { payload: asJsonPayload({ ...salePayloadForStorage, lines, manualKgTax: tax, manualKgRevision: 0, manualKgCorrections: [], manualKgOriginalFingerprint: buildLegacySaleFingerprint(sale) }) } })
  }

  // ── 3. MovimentacaoEstoque (saída PDV) ──────────────────────────────────────
  // Agrega quantidade total por produto antes de criar o ledger.
  // Isso garante que 2 linhas de qty=1 para o mesmo produto gerem um único
  // decremento de qty=2, e que retry da mesma venda seja bloqueado pelo guard.
  const qtyByProdutoId = new Map<string, number>()
  const unresolvedInventoryIds: string[] = []
  for (const line of lines) {
    const rawInvId = typeof line.inventoryId === "string" ? line.inventoryId.trim() : ""
    if (!rawInvId || isVirtualSaleLine(rawInvId)) continue
    const resolved = resolvedProductMap.get(productResolutionKey(line).key)
    // Modelo serializado nunca sai sem a unidade (IMEI) — em QUALQUER escritor (ao vivo ou sync
    // legado), senão Produto.stock deixa de casar com as unidades disponíveis. Fail-closed.
    if (resolved?.serialized && !lineHasDeviceSale(line)) {
      const mod = deviceSaleModule ?? (await import("@/lib/aparelhos/sale-hook"))
      throw new mod.DeviceSaleError(
        "APARELHO_IMEI_OBRIGATORIO",
        `"${resolved.name}" é aparelho individualizado: selecione a unidade pelo IMEI antes de finalizar.`,
      )
    }
    if (!resolved) {
      // Item vendido referencia inventoryId sem casamento por id/sku/barcode.
      // Causa típica: produto removido após cache do PDV ou SKU divergente. Sem ledger.
      unresolvedInventoryIds.push(rawInvId)
      continue
    }
    // Soma em unidades mínimas inteiras; nunca soma doubles de quantidades KG.
    const qty = Math.max(0, typeof line.quantity === "number" ? line.quantity : 0)
    if (qty === 0) continue
    const units = toStockUnits(qty, resolved.unit)
    if (units === null || units <= 0) throw new ManualKgSaleError("Quantidade incompatível com a unidade do produto.")
    const previousUnits = toStockUnits(qtyByProdutoId.get(resolved.dbId) ?? 0, resolved.unit)
    if (previousUnits === null || !Number.isSafeInteger(previousUnits + units)) throw new ManualKgSaleError("Quantidade fora do limite permitido.")
    qtyByProdutoId.set(resolved.dbId, fromStockUnits(previousUnits + units, resolved.unit))
  }
  if (unresolvedInventoryIds.length > 0) {
    if (enforceStock) {
      // P1 (OPS-SALE-SAFETY-P1-001): no fluxo PDV ao vivo, item de produto FÍSICO que
      // não casa com nenhum `Produto` (id/sku/barcode) da loja NÃO pode gerar
      // venda/financeiro sem baixa. Aborta a transação inteira — nada é gravado.
      // Linhas virtuais (O.S./serviço/avulso) já foram excluídas acima por `isVirtualSaleLine`.
      throw new UnresolvedProductError(unresolvedInventoryIds)
    }
    // Replay legado (`enforceStock` default false): preserva o histórico — apenas registra.
    console.warn(
      "[upsert-venda] estoque-nao-baixado",
      JSON.stringify({ pedidoId, lojaId, unresolvedInventoryIds }),
    )
  }

  // Mapa reverso dbId → resolved (para acessar sku/nome)
  const resolvedByDbId = new Map<string, ResolvedProduct>()
  for (const resolved of resolvedProductMap.values()) {
    resolvedByDbId.set(resolved.dbId, resolved)
  }

  // Recuperação histórica: produtos cuja saída um ajuste de saldo posterior já refletiu.
  const historicalRecovery = options?.historicalRecovery === true
  const stockAbsorbedByLaterAdjustment: Array<{ produtoId: string; nome: string; quantidade: number }> = []

  // Entrada de cadastro rápido e vínculo da unidade são feitos antes da baixa canônica.
  // Qualquer falha no estoque, caixa ou financeiro desfaz os dois efeitos da unidade.
  if (hasDeviceLines) {
    await deviceSaleModule!.applyDeviceSaleLinesTx(
      tx,
      { storeId: lojaId, vendaId: v.id, pedidoId, at, clienteId, operador: (operadorLabel ?? "").trim() || operador,
        permitirCadastroRapido: enforceStock && !historicalRecovery },
      lines,
      [...qtyByProdutoId.keys()],
    )
  }

  for (const [produtoId, qty] of qtyByProdutoId) {
    const resolved = resolvedByDbId.get(produtoId)
    if (!resolved) continue

    // Idempotência era dupla (CAD-R2-009):
    // (a) guarda legado por (documento, produto, origem) — cobre linhas pré-009
    //     gravadas sem idempotencyKey (NULL histórico);
    // (b) boundary canônico com @@unique([storeId, idempotencyKey]) — retry da
    //     mesma venda/produto retorna a movimentação existente sem reaplicar saldo.
    const jaExiste = await tx.movimentacaoEstoque.findFirst({
      where: { storeId: lojaId, documento: pedidoId, produtoId, origem: "pdv" },
      select: { id: true },
    })
    if (jaExiste) continue

    // Venda histórica: um AJUSTE absoluto de saldo (contagem/inventário) DEPOIS da venda
    // já refletiu esta saída física — baixar agora seria a segunda baixa da mesma venda.
    if (historicalRecovery) {
      if (options?.historicalAbsorcaoSomenteInventario === true) {
        // Trava o produto antes de procurar a contagem: uma contagem de inventário que comite
        // entre a busca e a baixa seria ignorada e a baixa somaria por cima dela (P1-003).
        await tx.$queryRaw`SELECT "id" FROM "estoque_produtos" WHERE "id" = ${produtoId} AND "storeId" = ${lojaId} FOR UPDATE`
      }
      const ajustePosterior = await tx.movimentacaoEstoque.findFirst({
        where: {
          storeId: lojaId,
          produtoId,
          tipo: "ajuste",
          createdAt: { gt: at },
          ...(options?.historicalAbsorcaoSomenteInventario === true ? { idempotencyKey: { startsWith: "inventario:" } } : {}),
        },
        select: { id: true },
      })
      if (ajustePosterior) {
        stockAbsorbedByLaterAdjustment.push({ produtoId, nome: resolved.name, quantidade: qty })
        continue
      }
    }

    // CAD-R2-009: baixa pelo boundary canônico (lock FOR UPDATE + ownership +
    // depósito principal + ledger append-only na MESMA transação da venda).
    // - Agregação por produto já feita acima (qtyByProdutoId);
    // - `permitirNegativo` SÓ no replay histórico (`enforceStock=false`), que
    //   preserva fatos passados; PDV ao vivo nunca permite negativo;
    // - operador: SOMENTE `operadorLabel` server-derived (sessão). `sale.cashierId`
    //   é input do client e NÃO entra no contexto confiável (anti-spoof §5) —
    //   permanece apenas no payload da venda, fora da autoridade de estoque.
    const ledgerOperator = (operadorLabel ?? "").trim() || null
    const baixa009 = await applyStockMutationTx(
      tx as unknown as StockLedgerTx,
      { storeId: lojaId, principal: null, source: "pdv", operatorLabel: ledgerOperator },
      {
        kind: "saida",
        produtoId,
        quantidade: qty,
        origem: "pdv",
        documento: pedidoId,
        motivo: pedidoId,
        idempotencyKey: StockIdempotency.venda(pedidoId, produtoId),
        permitirNegativo: !enforceStock,
        realinharDepositoAoStock: enforceStock === true,
        // A baixa acontece no saldo AGORA (a conciliação de inventário lê
        // `createdAt` como o instante da mudança de saldo); a data real da venda
        // histórica fica registrada na observação.
        ...(historicalRecovery ? { observacao: `Recuperação histórica — venda de ${at.toISOString()}` } : {}),
      },
    )
    if (!baixa009.ok) {
      // Produto removido entre a resolução e a baixa: o replay legado pula (preserva o fato
      // histórico); o PDV ao vivo aborta — venda/financeiro sem baixa nunca é gravada.
      if (baixa009.code === "NOT_FOUND") {
        if (enforceStock) throw new UnresolvedProductError([produtoId])
        continue
      }
      if (baixa009.code === "INSUFFICIENT_STOCK") {
        // Rollback de toda a transação da venda (atomicidade do $transaction).
        throw new InsufficientStockError(produtoId, resolved.name, baixa009.estoqueAntes ?? 0, qty)
      }
      throw new StockLedgerBusinessError(baixa009.code, baixa009.message, produtoId, baixa009.drift)
    }
  }

  if (stockAbsorbedByLaterAdjustment.length > 0) {
    const recovery = asRecord((salePayloadForStorage as { recovery?: unknown }).recovery)
    await tx.venda.update({
      where: { id: v.id },
      data: {
        payload: asJsonPayload({
          ...salePayloadForStorage,
          recovery: { ...recovery, stockAbsorbedByLaterAdjustment },
        } as SalePayload),
      },
    })
  }

  // ── 4. MovimentacaoFinanceira (receita à vista PDV) ─────────────────────────
  // `pb` e `valorImediato` já calculados no topo (regra única `valorAVistaVenda`):
  // aPrazo vira ContaReceberTitulo (passo 6); creditoVale abate ClienteCredito
  // (passo 5) — nenhum dos dois é dinheiro novo no caixa.
  const aPrazoVal = typeof pb?.aPrazo === "number" && pb.aPrazo > 0 ? pb.aPrazo : 0

  if (valorImediato > 0 && pagamentoExistente) {
    // Cenário C: liga a entrada existente (FOR UPDATE + vínculo único); NUNCA cria outra.
    await comoLinhaInvalida(() => vincularPagamentoExistenteTx(tx, { storeId: lojaId, vendaId: v.id, pedidoId, valorImediato, retroativa: retroativaComercial(options)! }))
  } else if (valorImediato > 0) {
    const dupFinanceiro = await tx.movimentacaoFinanceira.findFirst({
      where: { storeId: lojaId, referenciaId: pedidoId, origem: "venda", tipo: "entrada" },
      select: { id: true },
    })
    if (!dupFinanceiro) {
      const sufixoCliente =
        typeof sale.customerName === "string" && sale.customerName.trim()
          ? ` — ${sale.customerName.trim().slice(0, 80)}`
          : ""
      // createdAt = at (data real da venda no cliente). Sem isso, vendas offline
      // sincronizadas tardiamente cairiam na sessão de caixa errada — a query de
      // sessao-detalhe/fechamento filtra MovimentacaoFinanceira por createdAt entre
      // SessaoCaixa.abertaEm e fechadaEm.
      await tx.movimentacaoFinanceira.create({
        data: {
          storeId: lojaId,
          ...await dadosFinanceirosEmpresa(tx, lojaId, valorImediato),
          tipo: "entrada",
          valor: valorImediato,
          descricao: `Venda PDV ${pedidoId}${sufixoCliente}`,
          origem: "venda",
          referenciaId: pedidoId,
          createdAt: at,
        },
      })
    }
  }

  // Cenário B: evento auditado de ajuste na sessão ORIGINAL fechada (fechamento intacto).
  if (isRetroactiveSync && retroativaComercial(options)?.modo === "regularizacao" && typeof sale.sessaoId === "string") {
    await comoLinhaInvalida(() => registrarRegularizacaoSessaoTx(tx, {
      storeId: lojaId, vendaId: v.id, pedidoId, sessaoId: (sale.sessaoId as string).trim(),
      paymentBreakdown: pb as Record<string, unknown> | null, retroativa: retroativaComercial(options)!,
    }))
  }

  // ── 5. Debitar ClienteCredito (quando creditoVale foi usado na venda) ─────────
  // Dentro da mesma transação: se falhar, a venda inteira reverte — sem crédito perdido.
  // Débito ATÔMICO: `updateMany` com predicado `saldoAtual >= débito` reavalia a
  // condição no banco após a espera por lock (READ COMMITTED), então duas vendas
  // concorrentes nunca conseguem gastar o mesmo saldo duas vezes — a segunda
  // recebe count 0 e passa para o próximo crédito (FIFO).
  // FAIL-CLOSED (PDV-TROCAS-VALE-HARDENING-PRE-PUBLISH-002): se ao final restou
  // crédito sem lastro (saldo insuficiente, vale esgotado ou consumido por outro
  // caixa na janela da corrida), a venda NÃO conclui — lança
  // `CreditoValeInsuficienteError` e reverte tudo. Nunca fica venda paga com
  // crédito não debitado nem saldo negativo.
  const creditoValeUsado = arredonda2(pb?.creditoVale ?? 0)
  const cpfNorm = typeof sale.customerCpf === "string" ? sale.customerCpf.replace(/\D/g, "") : ""
  const creditoAlvoId = options?.creditoValeCreditoId?.trim() || ""
  if (creditoValeUsado > 0 && creditoAlvoId) {
    // Troca imediata: débito exclusivo do crédito gerado pela própria troca (mesma tx).
    const alvo = await tx.clienteCredito.findFirst({
      where: { id: creditoAlvoId, storeId: lojaId, status: "ativo" },
      select: { id: true, clienteDoc: true },
    })
    const upd = alvo
      ? await tx.clienteCredito.updateMany({
          where: { id: alvo.id, storeId: lojaId, status: "ativo", saldoAtual: { gte: creditoValeUsado } },
          data: { saldoAtual: { decrement: creditoValeUsado } },
        })
      : { count: 0 }
    if (!alvo || upd.count === 0) {
      throw new CreditoValeInsuficienteError({
        pedidoId,
        clienteDoc: alvo?.clienteDoc ?? cpfNorm,
        solicitado: creditoValeUsado,
        faltante: creditoValeUsado,
      })
    }
    const atual = await tx.clienteCredito.findUnique({ where: { id: alvo.id }, select: { saldoAtual: true } })
    const saldoDepois = arredonda2(atual?.saldoAtual ?? 0)
    if (saldoDepois <= 0.001) {
      await tx.clienteCredito.update({ where: { id: alvo.id }, data: { status: "zerado" } })
    }
    await tx.usoCreditoCliente.create({
      data: {
        creditoId: alvo.id,
        storeId: lojaId,
        vendaId: pedidoId,
        valor: creditoValeUsado,
        saldoAntes: arredonda2(saldoDepois + creditoValeUsado),
        saldoDepois,
        operador: operadorLabel ?? "",
      },
    })
  } else if (creditoValeUsado > 0) {
    if (!cpfNorm) {
      // Sem titular não há a quem debitar — concluir seria contabilizar crédito inexistente.
      throw new CreditoValeInsuficienteError({
        pedidoId,
        clienteDoc: "",
        solicitado: creditoValeUsado,
        faltante: creditoValeUsado,
      })
    }
    const creditos = await tx.clienteCredito.findMany({
      where: { storeId: lojaId, clienteDoc: cpfNorm, status: "ativo", saldoAtual: { gt: 0 } },
      orderBy: { createdAt: "asc" },
    })
    let restante = creditoValeUsado
    for (const c of creditos) {
      if (restante <= 0.001) break
      const debit = arredonda2(Math.min(c.saldoAtual, restante))
      if (debit <= 0) continue
      const upd = await tx.clienteCredito.updateMany({
        where: { id: c.id, saldoAtual: { gte: debit } },
        data: { saldoAtual: { decrement: debit } },
      })
      if (upd.count === 0) {
        // O saldo deste crédito foi consumido por outra transação entre o findMany
        // e o débito — nunca sobrescrever: tenta o próximo crédito do FIFO.
        console.warn("[upsert-venda] credito-saldo-concorrente", {
          pedidoId,
          creditoId: c.id,
          snapshotSaldo: c.saldoAtual,
          debit,
        })
        continue
      }
      // Releitura dentro da tx reflete o débito real — audit trail fiel.
      const atual = await tx.clienteCredito.findUnique({
        where: { id: c.id },
        select: { saldoAtual: true },
      })
      const saldoDepois = arredonda2(atual?.saldoAtual ?? arredonda2(c.saldoAtual - debit))
      const saldoAntes = arredonda2(saldoDepois + debit)
      if (saldoDepois <= 0.001) {
        await tx.clienteCredito.update({
          where: { id: c.id },
          data: { status: "zerado" },
        })
      }
      await tx.usoCreditoCliente.create({
        data: {
          creditoId: c.id,
          storeId: lojaId,
          vendaId: pedidoId,
          valor: debit,
          saldoAntes,
          saldoDepois,
          operador: operadorLabel ?? "",
        },
      })
      restante = arredonda2(restante - debit)
    }
    if (restante > 0.001) {
      // Fail-closed: a venda inteira reverte (transação aborta). A pendência fica
      // no client com `syncBlockedCode: CREDITO_VALE_INSUFICIENTE` — recuperável.
      console.warn("[upsert-venda] credito-sub-debitado-fail-closed", {
        pedidoId,
        cpfNorm,
        creditoValeUsado,
        restante,
      })
      throw new CreditoValeInsuficienteError({
        pedidoId,
        clienteDoc: cpfNorm,
        solicitado: creditoValeUsado,
        faltante: restante,
      })
    }
  }

  // ── 6. Título(s) à prazo (Contas a Receber) — DENTRO da transação ───────────
  // Cria um ContaReceberTitulo por parcela. Se não há config de parcelamento,
  // cria título único com vencimento em 30 dias (comportamento anterior).
  // localKey por parcela (`pdv-aprazo-{pedidoId}` ou `pdv-aprazo-{pedidoId}-{n}`)
  // garante idempotência em retries.
  if (aPrazoVal > 0) {
    const cfg = sale.aPrazoConfig
    const parcelas = Math.max(1, Math.min(24, Number(cfg?.parcelas) || 1))
    const intervalDias = Math.max(1, Number(cfg?.intervalDias) || 30)
    const aprazoCliente = clienteNome || "Cliente"
    const aprazoObs =
      typeof cfg?.observacao === "string" && cfg.observacao.trim()
        ? cfg.observacao.trim().slice(0, 500)
        : null

    // Resolve primeiro vencimento (DD/MM/YYYY → Date)
    let primeiroVenc: Date
    if (cfg?.primeiroVencimento) {
      const parts = cfg.primeiroVencimento.split("/")
      if (parts.length === 3) {
        const d = new Date(Number(parts[2]), Number(parts[1]) - 1, Number(parts[0]))
        primeiroVenc = isNaN(d.getTime()) ? new Date(at.getTime() + intervalDias * 86_400_000) : d
      } else {
        primeiroVenc = new Date(at.getTime() + intervalDias * 86_400_000)
      }
    } else {
      primeiroVenc = new Date(at.getTime() + intervalDias * 86_400_000)
    }

    const valorBase = arredonda2(aPrazoVal / parcelas)
    // Captura o id do primeiro título (n=1) para vincular em Venda.contaReceberTituloId.
    // O cancelamento da venda varre TODOS os títulos via `localKey startsWith pdv-aprazo-${pedidoId}`,
    // então o vínculo singular aqui é apenas indicação rápida para UI/relatórios.
    let firstTituloId: string | null = null
    for (let n = 1; n <= parcelas; n++) {
      // Última parcela absorve arredondamento
      const valorParcela = n === parcelas ? arredonda2(aPrazoVal - valorBase * (parcelas - 1)) : valorBase
      const aprazoLocalKey = parcelas === 1 ? `pdv-aprazo-${pedidoId}` : `pdv-aprazo-${pedidoId}-${n}`
      const vencDate = new Date(primeiroVenc)
      vencDate.setDate(vencDate.getDate() + (n - 1) * intervalDias)
      const vencStr = vencDate.toLocaleDateString("pt-BR")
      const aprazoDesc =
        parcelas === 1
          ? `Venda PDV ${pedidoId} — À prazo`
          : `Venda PDV ${pedidoId} — À prazo ${n}/${parcelas}`

      const aprazoPayload = {
        id: aprazoLocalKey,
        descricao: aprazoDesc,
        cliente: aprazoCliente,
        valor: valorParcela,
        vencimento: vencStr,
        status: "pendente",
        tipo: "pdv_aprazo",
        total_value: aPrazoVal,
        numeroParcela: n,
        totalParcelas: parcelas,
        ...(clienteId ? { clienteId } : {}),
        ...(aprazoObs ? { observacao: aprazoObs } : {}),
        vendas: [{ saleId: pedidoId, total: aPrazoVal }],
      } as unknown as Prisma.InputJsonValue

      // Mesmo writer canônico com trava/ledger: re-sync não perde baixa já feita.
      const upserted = await upsertContaReceber({
        storeId: lojaId, localKey: aprazoLocalKey, descricao: aprazoDesc,
        cliente: aprazoCliente, valor: valorParcela, vencimento: vencStr,
        status: "pendente", payloadPatch: aprazoPayload as Record<string, unknown>,
        replacePayload: true, db: tx,
      })
      if (n === 1) firstTituloId = upserted.id
    }

    // Vincula a FK na venda (idempotente — re-sync aponta para o mesmo id pelo localKey único).
    if (firstTituloId) {
      await tx.venda.update({
        where: { id: v.id },
        data: { contaReceberTituloId: firstTituloId },
      })
    }
  }

  return {
    replayed: false,
    fingerprint,
    venda: vendaPersistView(v),
  }
}

function somaPagamentosParaKg(pb: SalePayload["paymentBreakdown"]): number {
  return Object.values(pb ?? {}).reduce((sum, n) => sum + Number(n ?? 0), 0)
}
