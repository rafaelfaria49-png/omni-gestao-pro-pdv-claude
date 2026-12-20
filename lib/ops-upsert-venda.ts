import type { Prisma } from "@/generated/prisma"
import { dadosFinanceirosEmpresa } from "@/lib/gastos/financeiro-scope"
import { upsertContaReceber } from "@/lib/financeiro/services/contas-receber-service"
import { travarTitulosDaVenda } from "@/lib/vendas/titulos-da-venda"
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
import { APARELHO_PENDENTE_KEY, IMEI_PENDENTE_PEDIDO_KEY, dataVendaParaGarantia, parseImeiPendentePedido, semPendenciaDoCliente, type AparelhoPendenteV1 } from "@/lib/aparelhos/pendencia-imei"
import { saldoLivreDoModeloTx } from "@/lib/aparelhos/saldo-livre"
import { buildLegacySaleFingerprint, isLegacySaleFactsComparable } from "@/lib/vendas/legacy-sale-fingerprint"
import {
  parseClientSaleId,
  type ClientSaleIdRejectionReason,
} from "@/lib/vendas/sale-identity-contracts"
import { StockIdempotency, type StockDriftFailureDetails } from "@/lib/estoque/stock-ledger-contract"
import { AtomicStockError, commandDigest, hasAtomicCohort, openOptionalAtomicStockTx, readAtomicCommand } from "@/lib/estoque/position/atomic-stock"
import { applyStockMutationTx, type StockLedgerTx } from "@/lib/estoque/stock-ledger-service"
import { corPadraoDesativadaNaVenda } from "@/lib/compat/venda-cores-guard"
import { isLoyaltyEnabledForStore } from "@/lib/loyalty/flags"
import type { SaleLoyaltyCommittedSnapshot } from "@/lib/loyalty/contracts"
import type { ValidatedSaleLoyaltyContext } from "@/lib/loyalty/server/sale-hook"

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
   * OMNI-LOYALTY (C4 / ADR-0027) — contexto de fidelidade VALIDADO pelo servidor
   * (`lib/loyalty/server/sale-hook.ts`). O `loyalty` cru do cliente é sempre descartado.
   * Com a flag da loja desligada, é no-op absoluto (zero consultas/escritas).
   */
  loyaltyContext?: ValidatedSaleLoyaltyContext | null
  /**
   * Fluxo V2: o caller traz `clientSaleId` e um callback que aloca o número
   * comercial DENTRO desta transação. Este módulo NÃO importa o allocator.
   */
  v2?: UpsertVendaV2Options
}

export type SalePayload = {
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
   * OMNI-LOYALTY (C4 / ADR-0027): intenção de fidelidade enviada pelo PDV (resgate/cupom/troca).
   * É ENTRADA para o validador do servidor; `Venda.payload.loyalty` é sempre construído no servidor.
   */
  loyaltyRequest?: unknown
  /** Snapshot autoritativo de fidelidade gravado pelo SERVIDOR no commit (C4). */
  loyalty?: SaleLoyaltyCommittedSnapshot | null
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
    inventoryId?: string
    /**
     * Identidade estável do `Produto` (cuid, `InventoryItem.dbId`) capturada do catálogo
     * da loja no momento da venda (PDV-SYNC-PRODUTO-NAO-RESOLVIDO-RECOVERY-001).
     * `inventoryId` do PDV é o SKU quando existe — mutável no Cadastro; sem esta chave,
     * editar o SKU entre o carregamento do catálogo e a sincronização deixava a venda
     * presa em `PRODUTO_NAO_RESOLVIDO`. Presente ⇒ resolução SOMENTE por id + loja.
     */
    produtoId?: string
    varianteId?: string
    depositoId?: string
    name?: string
    quantity?: number
    unitPrice?: number
    lineTotal?: number
    qtyReturned?: number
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
  /** Snapshot autoritativo do Omni Loyalty quando aplicado na transação (C4). */
  loyalty?: SaleLoyaltyCommittedSnapshot | null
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
  const existingFingerprint = buildLegacySaleFingerprint(existingFacts)
  if (
    !isLegacySaleFactsComparable(sale) ||
    !isLegacySaleFactsComparable(existingFacts) ||
    incomingFingerprint !== existingFingerprint
  ) {
    throw new ClientSaleIdReusedError(clientSaleId)
  }

  const existingLoyalty = asRecord(existing.payload).loyalty
  const loyaltyReplay =
    existingLoyalty && typeof existingLoyalty === "object" && (existingLoyalty as { version?: unknown }).version === 1
      ? (existingLoyalty as SaleLoyaltyCommittedSnapshot)
      : null

  return {
    replayed: true,
    fingerprint: incomingFingerprint,
    venda: vendaPersistView(existing),
    ...(loyaltyReplay ? { loyalty: loyaltyReplay } : {}),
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
  const existingFingerprint = buildLegacySaleFingerprint(existingFacts)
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

  const existingLoyalty = asRecord(existing.payload).loyalty
  const loyaltyReplay =
    existingLoyalty && typeof existingLoyalty === "object" && (existingLoyalty as { version?: unknown }).version === 1
      ? (existingLoyalty as SaleLoyaltyCommittedSnapshot)
      : null

  return {
    replayed: true,
    fingerprint: incomingFingerprint,
    venda: vendaPersistView(existing),
    ...(loyaltyReplay ? { loyalty: loyaltyReplay } : {}),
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
  const atomicScope = await openOptionalAtomicStockTx(tx, lojaId)
  if (!atomicScope) assertNoUnsupportedVariantLines(sale.lines)
  // ── GUARD FAIL-CLOSED: quantidade fracionada (FRACTIONAL-SALE-HARD-BLOCK-005) ──
  // PRIMEIRA coisa na função, ANTES de qualquer lookup (replay incluso), gate de
  // caixa, `Venda.create`, itens, estoque, financeiro ou títulos. `ItemVenda.quantidade`
  // e `Produto.stock` são inteiros: fração comercial (0.350, 1.5…) lança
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
      const normalized = normalizeSaleQuantity(raw, index)
      if (normalized !== raw) line.quantity = normalized
    })
  }

  const enforceStock = options?.enforceStock === true
  const v2 = options?.v2
  let pedidoId = ""
  let clientSaleId: string | null = null
  let numbering: VendaNumberingAssignment | null = null
  let atomicSaleKey = ""
  const atomicSaleDigest = atomicScope ? commandDigest({
    sale: buildLegacySaleFingerprint(sale),
    lines: (Array.isArray(sale.lines) ? sale.lines : []).map((line) => ({
      inventoryId: line.inventoryId ?? null, productId: line.produtoId ?? null, variantId: line.varianteId ?? null,
      warehouseId: line.depositoId ?? null, quantity: line.quantity ?? null,
      apparatusId: asRecord(line.deviceSale).aparelhoId ?? null,
    })),
  }) : ""
  const replayAtomicSale = async (key: string) => {
    if (!atomicScope) return null
    try {
      const stored = await readAtomicCommand(atomicScope, key, atomicSaleDigest)
      return stored ? { ...(stored.result as unknown as UpsertVendaResult), replayed: true } : null
    } catch (error) {
      if (!(error instanceof AtomicStockError)) throw error
      if (clientSaleId) throw new ClientSaleIdReusedError(clientSaleId)
      throw new PedidoIdConflitoMesmaLojaError(pedidoId, atomicSaleDigest, "coorte")
    }
  }

  if (v2) {
    const parsed = parseClientSaleId(v2.clientSaleId)
    if (!parsed.ok) throw new InvalidClientSaleIdError(parsed.reason)
    clientSaleId = parsed.clientSaleId
    atomicSaleKey = "atomic-sale-v2:" + clientSaleId
    const durable = await replayAtomicSale(atomicSaleKey)
    if (durable) return durable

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
    atomicSaleKey = "atomic-sale-v1:" + pedidoId
    const durable = await replayAtomicSale(atomicSaleKey)
    if (durable) return durable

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
  // PDV-APARELHO-IMEI-OPCIONAL-001: a pendência de identificação é carimbada só pelo servidor.
  const lines = (sanitizedLines as SalePayloadLine[]).map((line) => semPendenciaDoCliente(line))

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
      normalizeSaleQuantity(q, index)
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
    loyalty: _loyaltyClienteIgnorado,
    loyaltyRequest: _loyaltyRequestClienteIgnorado,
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
    serialized: boolean
  }
  const resolvedProductMap = new Map<string, ResolvedProduct>()

  for (const line of lines) {
    const rawInvId = typeof line.inventoryId === "string" ? line.inventoryId.trim() : null
    const nome = typeof line.name === "string" ? line.name : ""
    const qRaw = typeof line.quantity === "number" && Number.isFinite(line.quantity) ? line.quantity : 0
    // Já validado inteiro pelo guard FRACTIONAL-SALE-HARD-BLOCK-005 no topo —
    // sem `Math.round` aqui (arredondar quantidade externa seria validação silenciosa).
    const quantidade = Math.max(0, Math.min(2_000_000_000, qRaw))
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
        select: { id: true, stock: true, precoCusto: true, sku: true, name: true, metadata: true },
      })
      if (produto) {
        // Metadado do servidor, independente do ramo atual ou do carrinho stale.
        // Lançar aborta a transação; não muda o contrato inteiro de quantidade/estoque.
        if (!atomicScope || !(await hasAtomicCohort(atomicScope, produto.id))) assertProductCommercialSaleSupported(produto.metadata)
        resolvedProductMap.set(resolution.key, {
          dbId: produto.id,
          stock: produto.stock,
          precoCusto: produto.precoCusto,
          sku: produto.sku ?? null,
          name: produto.name,
          serialized: isSerializedDeviceProduct(produto.metadata),
        })
      }
    }

    // Usa o cuid real do banco; preserva rawInvId para linhas virtuais/serviço
    const resolvedProduct = rawInvId ? resolvedProductMap.get(resolution.key) : undefined
    const inventoryId = resolvedProduct ? resolvedProduct.dbId : rawInvId

    await tx.itemVenda.create({
      data: {
        vendaId: v.id,
        inventoryId,
        nome,
        quantidade,
        precoUnitario,
        lineTotal,
      },
    })
  }

  // ── 3. MovimentacaoEstoque (saída PDV) ──────────────────────────────────────
  // Agrega quantidade total por produto antes de criar o ledger.
  // Isso garante que 2 linhas de qty=1 para o mesmo produto gerem um único
  // decremento de qty=2, e que retry da mesma venda seja bloqueado pelo guard.
  const qtyByProdutoId = new Map<string, number>()
  const unresolvedInventoryIds: string[] = []
  const linhasSemImei: Array<{ index: number; produtoId: string; unitPrice: number; contratualDias?: number }> = []
  for (const [lineIndex, line] of lines.entries()) {
    const rawInvId = typeof line.inventoryId === "string" ? line.inventoryId.trim() : ""
    if (!rawInvId || isVirtualSaleLine(rawInvId)) continue
    const resolved = resolvedProductMap.get(productResolutionKey(line).key)
    // PDV-APARELHO-IMEI-OPCIONAL-001: modelo por IMEI vendido SEM a unidade finaliza normalmente.
    // O saldo comercial sai uma vez pela baixa canônica abaixo; nenhuma unidade é vinculada e a
    // linha fica com pendência de identificação (operador + momento carimbados aqui).
    if (resolved?.serialized && !lineHasDeviceSale(line)) {
      if (enforceStock && line.quantity !== 1) {
        const mod = deviceSaleModule ?? (await import("@/lib/aparelhos/sale-hook"))
        throw new mod.DeviceSaleError(
          "APARELHO_PENDENTE_QUANTIDADE",
          `"${resolved.name}": lance um aparelho por linha (quantidade 1) para identificar cada IMEI depois.`,
        )
      }
      linhasSemImei.push({ index: lineIndex, produtoId: resolved.dbId, unitPrice: Number(line.unitPrice) || 0, ...parseImeiPendentePedido(line) })
    }
    if (!resolved) {
      // Item vendido referencia inventoryId sem casamento por id/sku/barcode.
      // Causa típica: produto removido após cache do PDV ou SKU divergente. Sem ledger.
      unresolvedInventoryIds.push(rawInvId)
      continue
    }
    // Quantidade já inteira pelo guard do topo — sem `Math.round` silencioso.
    const qty = Math.max(0, typeof line.quantity === "number" ? line.quantity : 0)
    if (qty === 0) continue
    qtyByProdutoId.set(resolved.dbId, (qtyByProdutoId.get(resolved.dbId) ?? 0) + qty)
  }
  if (linhasSemImei.length > 0) {
    const registradoEm = new Date().toISOString()
    const operadorPendencia = (operadorLabel ?? "").trim() || operador || ""
    const linhasPersistidas = [...(salePayloadForStorage.lines ?? lines)]
    // Garantia nasce NA venda (número, prazo e datas): o termo sai na hora com o IMEI pendente.
    const mod = deviceSaleModule ?? (await import("@/lib/aparelhos/sale-hook"))
    const garantias = await mod.prepararGarantiasSemImeiTx(
      tx,
      { storeId: lojaId, pedidoId, clienteId: clienteId ?? null, operador: operadorPendencia, dataVenda: dataVendaParaGarantia(at, registradoEm), estrito: enforceStock },
      linhasSemImei,
    )
    for (const { index, produtoId } of linhasSemImei) {
      const garantia = garantias.get(index)
      const pendencia: AparelhoPendenteV1 = { version: 1, operador: operadorPendencia, registradoEm, ...(garantia ? { garantia } : {}) }
      // `produtoId` resolvido (cuid): a identificação posterior casa a unidade pelo produto real.
      const { [IMEI_PENDENTE_PEDIDO_KEY]: _pedido, ...base } = linhasPersistidas[index]! as Record<string, unknown>
      linhasPersistidas[index] = { ...base, produtoId, [APARELHO_PENDENTE_KEY]: pendencia } as unknown as SalePayloadLine
    }
    salePayloadForStorage.lines = linhasPersistidas
    await tx.venda.update({ where: { id: v.id }, data: { payload: asJsonPayload(salePayloadForStorage) } })
    console.info(
      "[upsert-venda] aparelho-sem-imei",
      JSON.stringify({ pedidoId, lojaId, linhas: linhasSemImei.map((l) => l.index), operador: operadorPendencia }),
    )
  }
  if (unresolvedInventoryIds.length > 0) {
    const protectedStore = atomicScope && await tx.stockAtomicCohort.count({ where: { storeId: lojaId } }) > 0
    if (enforceStock || protectedStore) {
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

  const protectedProducts = new Set<string>()
  if (atomicScope) {
    for (const productId of qtyByProdutoId.keys()) {
      if (await hasAtomicCohort(atomicScope, productId)) protectedProducts.add(productId)
    }
    for (const line of lines) {
      const resolved = resolvedProductMap.get(productResolutionKey(line).key)
      if (!resolved || !protectedProducts.has(resolved.dbId)) assertNoUnsupportedVariantLines([line])
    }
  }
  const saleContainsProtectedDevice = [...protectedProducts].some((id) => resolvedByDbId.get(id)?.serialized)

  // Recuperação histórica: produtos cuja saída um ajuste de saldo posterior já refletiu.
  const historicalRecovery = options?.historicalRecovery === true
  const stockAbsorbedByLaterAdjustment: Array<{ produtoId: string; nome: string; quantidade: number }> = []

  // Entrada de cadastro rápido e vínculo da unidade são feitos antes da baixa canônica.
  // Qualquer falha no estoque, caixa ou financeiro desfaz os dois efeitos da unidade.
  const applyDeviceEffects = async () => {
    if (!hasDeviceLines) return
    await deviceSaleModule!.applyDeviceSaleLinesTx(
      tx,
      { storeId: lojaId, vendaId: v.id, pedidoId, at, clienteId, operador: (operadorLabel ?? "").trim() || operador,
        permitirCadastroRapido: enforceStock && !historicalRecovery },
      lines,
      [...qtyByProdutoId.keys()],
    )
  }

  if (!saleContainsProtectedDevice) await applyDeviceEffects()

  const productQuantities = atomicScope
    ? [...qtyByProdutoId].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    : qtyByProdutoId
  for (const [produtoId, qty] of productQuantities) {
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
    const protectedProduct = protectedProducts.has(produtoId)
    if (jaExiste && !protectedProduct) continue

    // PDV-APARELHO-IMEI-OPCIONAL-001: aparelho vendido sem IMEI NUNCA vende acima do saldo livre —
    // nem no sync legado/offline (sem saldo negativo) — e não toma a unidade reservada por outro
    // atendimento. As unidades desta mesma venda (linhas com IMEI) contam como desta venda.
    const semImeiDoProduto = linhasSemImei.some((l) => l.produtoId === produtoId)
    if (semImeiDoProduto && !historicalRecovery) {
      const desta = lines
        .map((l) => (lineHasDeviceSale(l) ? (l.deviceSale as { aparelhoId?: unknown }).aparelhoId : null))
        .filter((id): id is string => typeof id === "string")
      const saldo = await saldoLivreDoModeloTx(tx, lojaId, produtoId, desta)
      if (qty > saldo.livre) {
        throw new InsufficientStockError(produtoId, resolved.name, Math.max(0, saldo.livre), qty)
      }
    }

    // Venda histórica: um AJUSTE absoluto de saldo (contagem/inventário) DEPOIS da venda
    // já refletiu esta saída física — baixar agora seria a segunda baixa da mesma venda.
    if (historicalRecovery && !protectedProduct) {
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
    let physical: Parameters<typeof applyStockMutationTx>[1]["atomicStock"]
    let depositoId: string | undefined
    if (protectedProduct) {
      const targets = new Map<string, { variantId?: string; apparatusId?: string; quantity: number }>()
      const explicitWarehouses = new Set<string>()
      for (const line of lines) {
        if (resolvedProductMap.get(productResolutionKey(line).key)?.dbId !== produtoId || !line.quantity) continue
        const variantId = typeof line.varianteId === "string" ? line.varianteId.trim() : undefined
        const apparatusId = deviceSaleModule?.parseDeviceSaleLine(line.deviceSale)?.aparelhoId
        if (typeof line.depositoId === "string" && line.depositoId.trim()) explicitWarehouses.add(line.depositoId.trim())
        const unitKey = JSON.stringify([variantId ?? null, apparatusId ?? null])
        const quantity = (targets.get(unitKey)?.quantity ?? 0) + line.quantity
        targets.set(unitKey, { variantId, apparatusId, quantity })
      }
      if (explicitWarehouses.size > 1) throw new StockLedgerBusinessError("ATOMIC_STOCK_CONFLICT", "A venda exige uma alocação explícita por depósito.", produtoId)
      depositoId = [...explicitWarehouses][0]
      physical = { allocations: [...targets.values()] }
    }
    const baixa009 = await applyStockMutationTx(
      tx as unknown as StockLedgerTx,
      { storeId: lojaId, principal: null, source: "pdv", operatorLabel: ledgerOperator, ...(physical && { atomicStock: physical }) },
      {
        kind: "saida",
        produtoId,
        depositoId,
        quantidade: qty,
        origem: "pdv",
        documento: pedidoId,
        motivo: pedidoId,
        idempotencyKey: StockIdempotency.venda(pedidoId, produtoId),
        permitirNegativo: !enforceStock && !semImeiDoProduto,
        realinharDepositoAoStock: enforceStock === true,
        // A baixa acontece no saldo AGORA (a conciliação de inventário lê
        // `createdAt` como o instante da mudança de saldo); a data real da venda
        // histórica fica registrada na observação.
        ...(historicalRecovery ? { observacao: `Recuperação histórica — venda de ${at.toISOString()}` } : {}),
      },
    )
    if (!baixa009.ok) {
      // Produto removido entre a resolução e a baixa: legado pulava (continue).
      if (baixa009.code === "NOT_FOUND") continue
      if (baixa009.code === "INSUFFICIENT_STOCK") {
        // Rollback de toda a transação da venda (atomicidade do $transaction).
        throw new InsufficientStockError(produtoId, resolved.name, baixa009.estoqueAntes ?? 0, qty)
      }
      throw new StockLedgerBusinessError(baixa009.code, baixa009.message, produtoId, baixa009.drift)
    }
  }

  if (saleContainsProtectedDevice) await applyDeviceEffects()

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
    const titulosTravados = await travarTitulosDaVenda(tx, { storeId: lojaId, pedidoId })
    // A primeira parcela ainda é o vínculo rápido para a UI e os relatórios.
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
        idExistenteEsperado: titulosTravados.find((t) => t.localKey === aprazoLocalKey)?.id ?? null,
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

  // ── 7. Omni Loyalty (C4 / ADR-0027) — somente quando a flag da loja está ativa ──
  // Ordem determinística de locks conciliada com #455:
  //   estoque/holds → Venda → ClienteCredito → LoyaltyMember → LoyaltyCampaign → LoyaltyPendingOffer.
  // Flag desligada: zero consultas, zero gravações, fluxo 100% equivalente ao anterior.
  let loyaltySnapshot: SaleLoyaltyCommittedSnapshot | null = null
  const loyaltyEnv = options?.loyaltyContext?.env
  // Executa Omni Loyalty SOMENTE em vendas reais com `enforceStock: true` e contexto preparado pelo endpoint/writer;
  // impede que `/api/ops/sync-legacy-vendas` (enforceStock: false, loyaltyContext: undefined) emita pontos/cashback indevidos (P0-2).
  if (enforceStock && options?.loyaltyContext !== undefined && isLoyaltyEnabledForStore(lojaId, loyaltyEnv)) {
    const { commitSaleLoyaltyInTx } = await import("@/lib/loyalty/server/sale-hook")
    const isOfflineSale = (sale as { registeredOffline?: unknown }).registeredOffline === true
    const resolvedLinesForLoyalty = lines.map((line, lineIndex) => {
      const rawInvId = typeof line.inventoryId === "string" ? line.inventoryId.trim() : ""
      const isVirtual = !rawInvId || isVirtualSaleLine(rawInvId)
      const resolved = !isVirtual ? resolvedProductMap.get(productResolutionKey(line).key) : undefined
      const q = typeof line.quantity === "number" && Number.isFinite(line.quantity) ? line.quantity : 0
      const unit = typeof line.unitPrice === "number" && Number.isFinite(line.unitPrice) ? line.unitPrice : 0
      const lt =
        typeof line.lineTotal === "number" && Number.isFinite(line.lineTotal)
          ? line.lineTotal
          : Math.round(unit * q * 100) / 100
      const isService = line.itemType === "servico" || Boolean(line.serviceId)
      const isOsServiceLine = Boolean(sale.linkedOsId) && (isVirtual || isService)
      return {
        lineIndex,
        produtoId: resolved?.dbId ?? null,
        quantity: q,
        unitPrice: unit,
        lineTotal: lt,
        isVirtual,
        isService,
        isOsServiceLine,
      }
    })
    loyaltySnapshot = await commitSaleLoyaltyInTx(tx, {
      storeId: lojaId,
      vendaId: v.id,
      clientSaleId: clientSaleId ?? pedidoId,
      saleClienteId: clienteId,
      linkedOsId: typeof sale.linkedOsId === "string" && sale.linkedOsId.trim() ? sale.linkedOsId.trim() : null,
      lines: resolvedLinesForLoyalty,
      totalReais: total,
      aPrazoReais: aPrazoVal,
      online: !isOfflineSale,
      enforceStock,
      loyaltyContext: options?.loyaltyContext,
      rawLoyaltyRequest: sale.loyaltyRequest,
      env: loyaltyEnv,
    })
    if (loyaltySnapshot) {
      const currentPayload =
        stockAbsorbedByLaterAdjustment.length > 0
          ? {
              ...salePayloadForStorage,
              recovery: {
                ...asRecord((salePayloadForStorage as { recovery?: unknown }).recovery),
                stockAbsorbedByLaterAdjustment,
              },
            }
          : salePayloadForStorage
      await tx.venda.update({
        where: { id: v.id },
        data: {
          payload: asJsonPayload({
            ...currentPayload,
            loyalty: loyaltySnapshot,
          } as SalePayload),
        },
      })
    }
  }

  const result: UpsertVendaResult = {
    replayed: false,
    fingerprint,
    venda: vendaPersistView(v),
    ...(loyaltySnapshot ? { loyalty: loyaltySnapshot } : {}),
  }
  const receiptProductId = [...protectedProducts].sort()[0]
  if (atomicScope && receiptProductId) {
    const receipt = await tx.stockAtomicCommand.create({ data: {
      storeId: lojaId, productId: receiptProductId, key: atomicSaleKey, intentDigest: atomicSaleDigest, kind: "SALE_RECEIPT",
      txTag: atomicScope.txTag,
    } })
    await tx.stockAtomicCommand.update({ where: { id: receipt.id }, data: { result } })
  }
  return result
}
