"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  ArrowLeft,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronUp,
  CreditCard,
  FileText,
  Gift,
  HelpCircle,
  Loader2,
  MapPin,
  PackageSearch,
  PauseCircle,
  PlusCircle,
  Receipt,
  Repeat,
  Search,
  ShieldCheck,
  Trash2,
  User,
  X,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"
import { consumePdvShortcut, hasPdvShortcutOverlay, isPdvRepeatedOrHandled } from "@/lib/pdv-keymap"
import { useToast } from "@/hooks/use-toast"
import { Toaster as SonnerToaster } from "@/components/ui/sonner"
import { useLojaAtiva } from "@/lib/loja-ativa"
import { configPadrao } from "@/lib/config-empresa"
import { computePdvCartTotals } from "@/lib/pdv-cart-totals"
import { useStoreSettings } from "@/lib/store-settings-provider"
import { useOperationsStore } from "@/lib/operations-store"
import { getOrCreatePdvOperatorId } from "@/lib/pdv-operator-id"
import { useSession } from "next-auth/react"
import { operatorDisplayName } from "@/lib/pdv-operator-label"
import { usePdvOperadorNome } from "@/lib/pdv-operador-nome"
import { newPdvLineId, type PdvCatalogProduct } from "@/lib/pdv-catalog"
import { filterPdvCatalogBySearch } from "@/lib/pdv-product-search"
import { findPdvProductByScan } from "@/lib/pdv-scan-product"
import { parsePdvScanPrefix } from "@/lib/pdv-scan-prefix"
import { lookupPdvScanRemote } from "@/lib/pdv-scan-lookup"
import { canAutoFocusPdvBipe, isPdvScanLikeQuery } from "@/lib/pdv-scan-input"
import { hasBlockingPdvDialog, resolvePdvScanUnregisteredPolicy } from "@/lib/pdv-scan-unregistered-action"
import { usePdvScanNotFoundFeedback } from "./use-pdv-scan-feedback"
import { PdvScanInlineNotFound } from "./pdv-scan-inline-feedback"
import { appendContaReceberTituloPdvAprazo } from "@/lib/pdv-append-conta-receber"
import { displaySaleNumber } from "@/lib/vendas/local-sale-identity"
import {
  claimSaleFinalizeLock,
  isSaleFinalizeBusy,
  releaseSaleFinalizeLock,
} from "@/lib/vendas/sale-finalize-busy"
import { PaymentModal, type ParcelasCredito, type PaymentMethod } from "./payment-modal"
import { createPendingSaleIdentityGuard, FINALIZE_IN_FLIGHT_FEEDBACK, PENDING_RETRY_GUIDANCE, type PendingSaleIdentity } from "@/lib/pdv/finalize-modal-contract"
import { resolveCreditAttribution } from "@/lib/pdv/credit-doc-resolution"
import {
  CAPABILITY_BLOCKED_COPY,
  createCapabilityBlockedFeedback,
} from "@/lib/pdv/capability-blocked-feedback"
import type { APrazoConfig } from "@/lib/operations-sale-types"
import { appendAuditLog, getAuditLogs } from "@/lib/audit-log"
import { useClienteSearch } from "@/lib/hooks/use-cliente-search"
import { enrichVendaEnterprise } from "@/app/actions/vendas-enterprise"
import { CupomNaoFiscal, type CupomData } from "./cupom-nao-fiscal"
import { ItemAvulsoModal, type ItemAvulsoPayload } from "./item-avulso-modal"
import { VendaEsperaModal } from "./venda-espera-modal"
import { avulsoInventoryId, isAvulsoSaleLine } from "@/lib/os-pdv-virtual-lines"
import {
  PENDING_SALE_DESCRIPTION,
  PENDING_SALE_TITLE,
  findUnresolvedSaleLines,
  unresolvedSaleLinesDescription,
} from "@/lib/pdv-finalize-integrity"
import { SelecionarAcessorioDialog } from "./acessorios/selecionar-acessorio-dialog"
import {
  accessoryConfigRequiresSelection,
  type AccessoryCartLineSnapshot,
  type AccessorySelectionV1,
} from "@/lib/acessorios/cart-line"
import { readSelectedTerminal } from "@/lib/pdv-terminal"
import { CaixaStatusBar } from "../caixa/caixa-status-bar"
import { useCaixa } from "../caixa/caixa-provider"
import { useGarantirSessaoCaixa } from "../caixa/use-atualizar-caixa"
import { isCaixaProntoParaFinalizar } from "@/lib/pdv-caixa-session"
import {
  getHeldSales,
  saveHeldSale,
  removeHeldSale,
  newHoldId,
  nextHoldLabel,
  withHoldCapabilitiesSnapshot,
  type HeldSale,
} from "@/lib/pdv-hold"
import { usePdvCapabilities } from "@/lib/pdv/use-pdv-capabilities"
import { VendaAparelhoDialog, DocumentosAparelhoDialog, liberarReservaAparelho, nomeLinhaAparelho, type LinhaAparelho } from "@/components/aparelhos/VendaAparelhoDialog"
import { CentralDocumentosVenda } from "./documentos-venda/central-documentos-venda"
import { useDestinoCadastroRapido } from "@/components/aparelhos/DestinoCadastroRapidoDialog"
import { useAparelhosVendaHabilitado } from "@/components/aparelhos/use-aparelhos-venda"
import { AVISO_VENDA_SEM_IMEI, normalizarImeiPendente, type ImeiPendentePedido } from "@/lib/aparelhos/pendencia-imei"
import { CoberturaRegua } from "@/components/aparelhos/parts"
import { Smartphone } from "lucide-react"
import {
  applyDiscountIfEnabled,
  combineHoldSnapshotWithRuntime,
  operationalLineDiscountPct,
  resumeDiscountFields,
} from "@/lib/pdv/resolve-capability"
import {
  construirProdutosACadastrar,
  enfileirarProdutosACadastrar,
  acharProdutoPorCodigoExato,
} from "@/lib/pdv-produtos-a-cadastrar"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { useStoreBusiness } from "@/lib/use-store-business"
import {
  BRINDE_MOTIVO_MAX,
  JUSTIFICATIVA_MAX,
  JUSTIFICATIVA_MIN,
  RETROATIVA_FORM_VAZIA,
  aplicarBrinde,
  buildComercialPayload,
  modoRetroativa,
  pagamentoDoVinculo,
  derivarCaracteristicas,
  diaBr,
  limiteDiasDoOverride,
  limitesRetroativa,
  linhaPodeSerBrinde,
  removerBrinde,
  retroativaFormDoRascunho,
  rotuloTipoCupom,
  rotulosCaracteristicas,
  tipoVendaLegado,
  validarRetroativa,
  type BrindeLinha,
  type ComercialCartLine,
  type RetroativaForm,
} from "./venda-completa-comercial"
import { RetroativaModos } from "./comercial/retroativa-modos"
import { GarantiasItensEditor } from "./comercial/GarantiasItensEditor"
import {
  garantiaInicialDaLinha,
  inicioGarantiaPrevia,
  previaGarantias,
  textoGarantiasCupom,
  liquidacaoUsadoPrevia,
  textosLiquidacaoUsado,
  type GarantiaLinha,
} from "./venda-completa-comercial"
import { NegociacaoUsadoDialog, type NegociacaoConcluida } from "./comercial/negociacao-usado-dialog"
import { saleLineRecordFromFinalizeInput } from "@/lib/operations-sale-line"
import type { SaleLineRecord } from "@/lib/operations-sale-types"

// ── Types ──────────────────────────────────────────────────────────────────────

type ClienteResult = {
  id: string
  name: string
  phone?: string | null
  email?: string | null
  document?: string | null
}

/**
 * Seletor exclusivo legado (nunca chegou ao motor). Mantido só para ler rascunhos antigos: as
 * características da venda agora são derivadas (não excludentes) — ver `venda-completa-comercial.ts`.
 */
type TipoVenda = "comum" | "garantia" | "a_prazo" | "orcamento"

type EnderecoEntrega = {
  logradouro: string
  numero: string
  bairro: string
  cidade: string
  uf: string
  cep: string
}

const EMPTY_ENDERECO: EnderecoEntrega = {
  logradouro: "", numero: "", bairro: "", cidade: "", uf: "", cep: "",
}

type LineDetail = {
  imei?: string
  serial?: string
  garantiaDias?: number
  observacao?: string
}

type CartLine = {
  lineId: string
  inventoryId: string
  codigo: string
  name: string
  unid: string
  price: number
  qty: number
  discountPct: number
  detail?: LineDetail
  /** Item avulso (INSERT): não baixa estoque; alimenta a fila "Produtos a cadastrar". */
  isAvulso?: boolean
  custoUnitario?: number | null
  codigoAvulso?: string | null
  /**
   * Snapshot da seleção de acessório (modelo/cor) — mesmo contrato das demais
   * superfícies (PDV-MOTOR-INTEGRITY-N1). Dado passivo: nunca variação de estoque.
   */
  accessorySelection?: AccessorySelectionV1
  /** Chave determinística produto+modelo+cor (agrupamento visual). */
  cartLineKey?: string
  /** Aparelho individualizado (IMEI + garantia). Quantidade fixa em 1. */
  device?: LinhaAparelho
  /** Modelo por IMEI vendido SEM a unidade: identificação pendente (quantidade fixa em 1) + prazo contratual escolhido. */
  imeiPendente?: ImeiPendentePedido
  /** Brinde (recurso `sales.gifts`): preço 0 nesta venda; original guardado para desfazer. */
  brinde?: BrindeLinha
  /** Garantia detalhada (recurso `sales.detailedWarranty`); nunca em aparelho por IMEI. */
  garantia?: GarantiaLinha
}

type DraftData = {
  cliente: ClienteResult | null
  cart: CartLine[]
  discountReais: number
  /** Legado (rascunhos antigos): só "orcamento" é aproveitado, como `origemOrcamento`. */
  tipoVenda?: TipoVenda
  origemOrcamento?: boolean
  retroativa?: RetroativaForm
  observacaoGeral?: string
  enderecoEntrega?: EnderecoEntrega
  /**
   * N5-B1 GOAL 002 (R3): identidade PENDING que sobrevive ao reload — o
   * restore re-registra no guard da superfície, mantendo a reconfirmação
   * bloqueada enquanto a pendência original (syncPending) não resolver.
   */
  pendingIdentity?: PendingSaleIdentity
}

// ── Constants ──────────────────────────────────────────────────────────────────

const DRAFT_KEY = (storeId: string) => `omnigestao:venda-completa-ent-v2:${storeId}`

// ── Helpers ────────────────────────────────────────────────────────────────────

const brl = (n: number) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(n)

/** Rótulo legível de uma forma de pagamento do modal compartilhado (cupom/auditoria). */
function pagamentoLabelMethod(p: PaymentMethod): string {
  switch (p.type) {
    case "dinheiro": return "Dinheiro"
    case "pix": return "PIX"
    case "cartao_debito": return "Cartão débito"
    case "cartao_credito": return p.installments && p.installments > 1 ? `Cartão crédito ${p.installments}x` : "Cartão crédito"
    case "carne": return "Carnê"
    case "a_prazo": return p.aPrazoConfig && p.aPrazoConfig.parcelas > 1 ? `À prazo ${p.aPrazoConfig.parcelas}x` : "À prazo"
    case "credito_vale": return "Crédito/Vale"
    default: return p.type
  }
}

// ── Component ──────────────────────────────────────────────────────────────────

export function VendaCompletaEnterprise({ onBack }: { onBack: () => void }) {
  const { inventory, setInventory, caixa, finalizeSaleTransaction, getSaldoCreditoCliente, sincronizarCreditoLocal, sales, releaseSaleAttempt, refreshSalesFromServer, refreshCatalogFromServer } = useOperationsStore()
  // Mesma porta de pré-pagamento dos demais PDVs: caixa aberto E sessão do
  // terminal atual. Sem isso a venda saía daqui e voltava recusada por
  // `CAIXA_FECHADO`, virando pendência local (F-02 da readiness 002A).
  const { sessaoId } = useCaixa()
  const { garantirSessao } = useGarantirSessaoCaixa()
  const { empresaDocumentos, lojaAtivaId, getEnderecoDocumentos } = useLojaAtiva()
  const { pdvParams, impressaoConfig, pdvScanUnregisteredAction } = useStoreSettings()
  const pdvCapabilities = usePdvCapabilities("venda-completa")
  const heldSalesEnabled = pdvCapabilities.isEnabled("pdv.heldSales")
  const discountsEnabled = pdvCapabilities.isEnabled("pdv.discounts")
  const storeCreditEnabled = pdvCapabilities.isEnabled("pdv.customerStoreCredit")
  const customerSearchEnabled = pdvCapabilities.isEnabled("pdv.customerSearch")
  const accessoryModelColorEnabled = pdvCapabilities.isEnabled("pdv.accessoryModelColor")
  const multiplePaymentsEnabled = pdvCapabilities.isEnabled("pdv.multiplePayments")
  const payMethodsEnabled = pdvCapabilities.isEnabled("sales.paymentMethods")
  const { toast } = useToast()
  const cashierId = useMemo(() => getOrCreatePdvOperatorId(), [])
  const { data: session } = useSession()
  const operadorNomeAbertura = usePdvOperadorNome((lojaAtivaId ?? "").trim())
  const operatorLabel = operatorDisplayName({ aberturaNome: operadorNomeAbertura, session })

  const storeId = useMemo(
    () => (lojaAtivaId ?? "").trim(),
    [lojaAtivaId],
  )

  // ── Cliente ───────────────────────────────────────────────────────────────
  const [clienteQuery, setClienteQuery] = useState("")
  const { clientes: clienteResultados, isLoading: clienteLoading } = useClienteSearch(clienteQuery, storeId)
  const [selectedCliente, setSelectedCliente] = useState<ClienteResult | null>(null)
  const [showClienteDropdown, setShowClienteDropdown] = useState(false)
  const [showEnderecoForm, setShowEnderecoForm] = useState(false)
  const [enderecoEntrega, setEnderecoEntrega] = useState<EnderecoEntrega>(EMPTY_ENDERECO)
  const clienteInputRef = useRef<HTMLInputElement>(null)

  // ── Produtos ──────────────────────────────────────────────────────────────
  const [productQuery, setProductQuery] = useState("")
  /** Aviso transitório de código não encontrado (um único aviso vivo). */
  const scanFeedback = usePdvScanNotFoundFeedback()
  // GOAL 007 — política por loja "quando bipar um produto não cadastrado" (server-first).
  const scanUnregisteredPolicy = useMemo(
    () => resolvePdvScanUnregisteredPolicy(pdvScanUnregisteredAction),
    [pdvScanUnregisteredAction],
  )
  /** Código do último miss scan-like — contexto do Item Avulso nos modos B/C. */
  const missedScanCodeRef = useRef<string | null>(null)
  const [showProductDropdown, setShowProductDropdown] = useState(false)
  const productInputRef = useRef<HTMLInputElement>(null)

  // ── Carrinho ──────────────────────────────────────────────────────────────
  const [cart, setCart] = useState<CartLine[]>([])
  const destinoCadastro = useDestinoCadastroRapido(storeId)
  // OMNI-APARELHOS-ENDTOEND-001: venda de aparelho individualizado (unidade + garantia).
  const aparelhosHabilitado = useAparelhosVendaHabilitado()
  const [aparelhoDialog, setAparelhoDialog] = useState<{ open: boolean; produtoId: string | null }>({ open: false, produtoId: null })
  const [docsAparelhoPedido, setDocsAparelhoPedido] = useState<string | null>(null)
  // OMNI-PDV-DOCUMENTOS-WHATSAPP-001: central de documentos (PDF/WhatsApp) a partir do cupom.
  const [cupomPedidoId, setCupomPedidoId] = useState<string | null>(null)
  const [docsVendaPedido, setDocsVendaPedido] = useState<string | null>(null)
  const [expandedLineId, setExpandedLineId] = useState<string | null>(null)

  // ── Desconto global ───────────────────────────────────────────────────────
  const [discountReais, setDiscountReais] = useState(0)

  // ── Pagamento (modal compartilhado: à vista / múltiplo / à prazo + entrada) ──
  const [isPaymentOpen, setIsPaymentOpen] = useState(false)
  const [isProcessing, setIsProcessing] = useState(false)
  const isProcessingRef = useRef(false)
  // N5-B1 R2 (P2-06): identidade PENDING já criada pelo motor N1 — enquanto
  // registrada, o modal de pagamento não pode reconfirmar (nova identidade
  // geraria segunda venda). Orientação: Reenviar sync com a MESMA identidade.
  const pendingSaleIdentityRef = useRef<ReturnType<typeof createPendingSaleIdentityGuard> | null>(null)
  if (!pendingSaleIdentityRef.current) pendingSaleIdentityRef.current = createPendingSaleIdentityGuard()
  // A identidade nasce neste handler; o marcador por loja permite observar o
  // retry após remount sem auditar vendas de outras origens em sales.
  const [finalizeAuditScope, setFinalizeAuditScope] = useState<{
    storeId: string
    identities: PendingSaleIdentity[]
  } | null>(null)
  useEffect(() => {
    const restore = () => {
      let identities: PendingSaleIdentity[] = []
      try {
        const saved: unknown = JSON.parse(localStorage.getItem(`omnigestao:venda-completa-finalize-audit:${storeId}`) ?? "[]")
        if (Array.isArray(saved)) identities = saved.filter((row): row is PendingSaleIdentity =>
          row && typeof row.id === "string" && (row.clientSaleId === undefined || typeof row.clientSaleId === "string"),
        )
      } catch { /* sem marcador local restaurável */ }
      setFinalizeAuditScope({ storeId, identities })
    }
    restore()
    const eventKey = "omnigestao:venda-completa-finalize-audit:" + storeId
    window.addEventListener(eventKey, restore)
    return () => window.removeEventListener(eventKey, restore)
  }, [storeId])
  const finalizeAuditStoreRef = useRef(storeId)
  finalizeAuditStoreRef.current = storeId
  const trackFinalizeAudit = (identity: PendingSaleIdentity) => {
    // A continuação pode ocorrer depois do unmount: persistir antes do state.
    try {
      const saved: unknown = JSON.parse(localStorage.getItem("omnigestao:venda-completa-finalize-audit:" + storeId) ?? "[]")
      const identities: PendingSaleIdentity[] = Array.isArray(saved)
        ? saved.filter((row): row is PendingSaleIdentity =>
          !!row && typeof row.id === "string" && row.id.length > 0 &&
          (row.clientSaleId === undefined || typeof row.clientSaleId === "string"))
        : []
      const identityKey = identity.clientSaleId ?? identity.id
      if (!identities.some((row) => (row.clientSaleId ?? row.id) === identityKey)) identities.push(identity)
      localStorage.setItem("omnigestao:venda-completa-finalize-audit:" + storeId, JSON.stringify(identities))
      // storage não dispara nesta janela; notificar também uma nova montagem.
      window.dispatchEvent(new Event("omnigestao:venda-completa-finalize-audit:" + storeId))
    } catch { /* Sem storage, conserva a garantia em memória da montagem atual. */ }
    if (finalizeAuditStoreRef.current !== storeId) return
    setFinalizeAuditScope((previous) => {
      const identities = previous?.storeId === storeId ? previous.identities : []
      const key = identity.clientSaleId ?? identity.id
      if (identities.some((row) => (row.clientSaleId ?? row.id) === key)) return previous
      return { storeId, identities: [...identities, identity] }
    })
  }
  useEffect(() => {
    if (finalizeAuditScope?.storeId !== storeId) return
    const remaining = finalizeAuditScope.identities.filter((identity) => {
      const sale = sales.find((row) => row.syncPending === false &&
        (identity.clientSaleId ? row.clientSaleId === identity.clientSaleId : row.id === identity.id))
      if (!sale) return true
      const prefix = `Venda ${sale.id} | Loja ${storeId} | Total `
      if (!getAuditLogs().some((entry) => entry.action === "sale_finalized" && entry.detail.startsWith(prefix))) {
        const money = (value: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value)
        const p = sale.paymentBreakdown
        appendAuditLog({
          action: "sale_finalized",
          userLabel: (empresaDocumentos.nomeFantasia || "Loja").trim(),
          detail: `${prefix}${money(sale.total)} | Din ${money(p.dinheiro)} Pix ${money(p.pix)} Déb ${money(p.cartaoDebito)} Créd ${money(p.cartaoCredito)} Carnê ${money(p.carne)} Prazo ${money(p.aPrazo)} Vale ${money(p.creditoVale)}`,
        })
      }
      return false
    })
    // Um efeito antigo só remove identidades que ele próprio observou.
    const observed = new Set(finalizeAuditScope.identities.map((row) => row.clientSaleId ?? row.id))
    let persistedRemaining = remaining
    try {
      const saved: unknown = JSON.parse(localStorage.getItem("omnigestao:venda-completa-finalize-audit:" + storeId) ?? "[]")
      const current: PendingSaleIdentity[] = Array.isArray(saved)
        ? saved.filter((row): row is PendingSaleIdentity =>
          !!row && typeof row.id === "string" && row.id.length > 0 &&
          (row.clientSaleId === undefined || typeof row.clientSaleId === "string"))
        : []
      const remainingKeys = new Set(remaining.map((row) => row.clientSaleId ?? row.id))
      const unseen = current.filter((row) => {
        const identityKey = row.clientSaleId ?? row.id
        if (observed.has(identityKey) || remainingKeys.has(identityKey)) return false
        remainingKeys.add(identityKey)
        return true
      })
      persistedRemaining = [...remaining, ...unseen]
      localStorage.setItem("omnigestao:venda-completa-finalize-audit:" + storeId, JSON.stringify(persistedRemaining))
    } catch { /* Mantém o contrato em memória quando storage está indisponível. */ }
    if (persistedRemaining.length !== finalizeAuditScope.identities.length ||
        persistedRemaining.some((row, index) => (row.clientSaleId ?? row.id) !==
          (finalizeAuditScope.identities[index]?.clientSaleId ?? finalizeAuditScope.identities[index]?.id))) {
      const scope = { storeId, identities: persistedRemaining }
      setFinalizeAuditScope((previous) => previous === finalizeAuditScope ? scope : previous)
    }
  }, [finalizeAuditScope, sales, storeId, empresaDocumentos.nomeFantasia])
  // N5-B1 R2 (P2-03): feedback fail-closed audível com cooldown (sem spam).
  const paymentBlockedFeedback = useMemo(() => createCapabilityBlockedFeedback(toast), [toast])

  // ── Cupom ─────────────────────────────────────────────────────────────────
  const [cupomOpen, setCupomOpen] = useState(false)
  const [cupomData, setCupomData] = useState<CupomData | null>(null)

  // ── Dados da venda ────────────────────────────────────────────────────────
  // Características não excludentes (OMNI-COMMERCIAL-ENTERPRISE-EVOLUTION-001): só "originada de
  // orçamento" é escolha do operador; crediário/cartão/misto/garantia/brinde são derivados.
  const [origemOrcamento, setOrigemOrcamento] = useState(false)
  // Venda retroativa — cenário A (pagamento hoje, caixa de hoje). Regularização em caixa antigo é só via API.
  const [retroativa, setRetroativa] = useState<RetroativaForm>(RETROATIVA_FORM_VAZIA)
  const [showRetroativa, setShowRetroativa] = useState(false)
  const storeBusiness = useStoreBusiness()
  const brindesOperacional = storeBusiness.resource("sales.gifts").operational
  const retroativaOperacional = storeBusiness.resource("sales.retroactive").operational
  const podeRetroativa = storeBusiness.permissions?.pdv.cancelarVenda === true
  const retroativaDisponivel = retroativaOperacional && podeRetroativa
  const limiteDiasRetroativa = limiteDiasDoOverride(storeBusiness.capabilities?.overrides?.["sales.retroactive"])
  const podeVerFinanceiro = storeBusiness.permissions?.financeiro.view === true
  // Usado como parte do pagamento (recurso `sales.tradeIn`): venda + aquisição numa transação do servidor.
  const tradeInOperacional = storeBusiness.resource("sales.tradeIn").operational
  // Garantias detalhadas por item (recurso `sales.detailedWarranty`).
  const garantiasOperacional = storeBusiness.resource("sales.detailedWarranty").operational
  // Cenário C (pagamento já registrado): nada entra na gaveta de hoje — não exige caixa aberto.
  const modoPagamentoExistente = retroativa.ativa && modoRetroativa(retroativa) === "pagamento_existente"
  const [negociacaoOpen, setNegociacaoOpen] = useState(false)
  const [observacaoGeral, setObservacaoGeral] = useState("")
  const [helpOpen, setHelpOpen] = useState(false)

  // ── Item avulso + venda em espera (paridade com Clássico/Assistência) ──────
  const [showItemAvulsoModal, setShowItemAvulsoModal] = useState(false)
  /** Contexto transitório (GOAL 007): código bipado não cadastrado semeado no modal. */
  const [avulsoSeedCodigo, setAvulsoSeedCodigo] = useState<string | null>(null)
  /** Único caminho de abertura do Item Avulso: TODO abrir é explícito sobre o contexto. */
  const openItemAvulso = useCallback((seedCodigo: string | null) => {
    setAvulsoSeedCodigo(seedCodigo)
    setShowItemAvulsoModal(true)
  }, [])
  const [showVendaEsperaModal, setShowVendaEsperaModal] = useState(false)
  // ── Acessório modelo/cor (mesmo contrato do Clássico/Assistência/Super) ───
  const [accessoryProduct, setAccessoryProduct] = useState<PdvCatalogProduct | null>(null)
  const [heldRefresh, setHeldRefresh] = useState(0)
  const terminalIdForHold = useMemo(
    () => readSelectedTerminal(storeId)?.id ?? "default",
    [storeId],
  )
  const heldSales = useMemo(
    () => getHeldSales(storeId, terminalIdForHold),
    // heldRefresh força releitura do localStorage após guardar/retomar/descartar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [storeId, terminalIdForHold, heldRefresh],
  )

  // ── Catálogo ──────────────────────────────────────────────────────────────
  const products = useMemo((): PdvCatalogProduct[] => {
    if (!Array.isArray(inventory) || inventory.length === 0) return []
    return inventory.map((inv) => {
      const unit = inv.vendaPorPeso ? (inv.precoPorKg ?? inv.price) : inv.price
      return {
        id: inv.id,
        name: inv.name,
        barcode: inv.barcode,
        dbId: inv.dbId,
        sku: inv.sku,
        codigo: inv.codigo ?? inv.sku ?? "",
        codigoBarras: inv.codigoBarras ?? inv.barcode,
        price: unit,
        stock: inv.stock,
        category: inv.category ?? "Outros",
        vendaPorPeso: inv.vendaPorPeso,
        precoPorKg: inv.precoPorKg,
        atributos: inv.atributos,
        // Mesmo contrato das demais superfícies (PDV-MOTOR-INTEGRITY-N1): sem
        // isto, o acessório nunca chega à seleção nem à persistência.
        ...(inv.accessoryConfig ? { accessoryConfig: inv.accessoryConfig } : {}),
        // Modelo de aparelho por IMEI: sem este marcador o carrinho aceita o modelo como item genérico
        // e o servidor recusa na finalização (APARELHO_IMEI_OBRIGATORIO / LINHAS_VENDA_INVALIDAS).
        ...(inv.serializedDevice ? { serializedDevice: true } : {}),
      }
    })
  }, [inventory])

  const filteredProducts = useMemo(() => {
    const q = productQuery.trim()
    if (!q) return []
    return filterPdvCatalogBySearch(products, q).slice(0, 10)
  }, [products, productQuery])

  // ── Totais ────────────────────────────────────────────────────────────────
  const subtotal = cart.reduce((s, l) => s + l.price * l.qty * (1 - l.discountPct / 100), 0)
  const totalPerLineDiscount = cart.reduce((s, l) => s + l.price * l.qty * (l.discountPct / 100), 0)
  const { impostoEstimado, total } = useMemo(
    () => computePdvCartTotals(subtotal, discountReais, pdvParams),
    [subtotal, discountReais, pdvParams.incluirImpostoEstimadoNoPdv, pdvParams.aliquotaImpostoEstimadoPdv],
  )
  const customerStoreCredit = useMemo(
    () =>
      storeCreditEnabled && selectedCliente?.document
        ? getSaldoCreditoCliente(selectedCliente.document)
        : 0,
    [selectedCliente, getSaldoCreditoCliente, storeCreditEnabled],
  )

  // ── Draft restore ─────────────────────────────────────────────────────────
  const hasDraftRestored = useRef(false)
  useEffect(() => {
    if (hasDraftRestored.current) return
    if (!Array.isArray(inventory) || inventory.length === 0) return
    hasDraftRestored.current = true
    try {
      const raw = localStorage.getItem(DRAFT_KEY(storeId))
      if (!raw) return
      const draft = JSON.parse(raw) as DraftData
      const validCart = (draft.cart ?? []).filter((l) =>
        l.device?.cadastroRapido || isAvulsoSaleLine(l.inventoryId) || inventory.some((i) => i.id === l.inventoryId),
      )
      if (validCart.length > 0) {
        setCart(validCart)
        if ((draft.discountReais ?? 0) > 0) setDiscountReais(draft.discountReais)
        if (draft.cliente) setSelectedCliente(draft.cliente)
        if (draft.origemOrcamento === true || draft.tipoVenda === "orcamento") setOrigemOrcamento(true)
        const retroDraft = retroativaFormDoRascunho(draft.retroativa)
        if (retroDraft?.ativa) { setRetroativa(retroDraft); setShowRetroativa(true) }
        if (draft.observacaoGeral) setObservacaoGeral(draft.observacaoGeral)
        if (draft.enderecoEntrega) setEnderecoEntrega(draft.enderecoEntrega)
        // N5-B1 GOAL 002 (R3): draft com identidade PENDING restaura a
        // proteção — após reload, reconfirmar fica bloqueado enquanto a
        // pendência original (syncPending) não resolver.
        if (draft.pendingIdentity) pendingSaleIdentityRef.current?.register(draft.pendingIdentity)
        toast({
          title: "Rascunho restaurado",
          description: `${validCart.length} ite${validCart.length === 1 ? "m" : "ns"} recuperado${validCart.length === 1 ? "" : "s"}.`,
        })
      }
    } catch { /* ignore */ }
  }, [inventory, storeId, toast])

  // ── Linha de aparelho com produto recém-criado (cadastro rápido, modelo novo) ─────
  // A linha entra com o id do banco; quando o catálogo recarrega, passa a apontar para o item do
  // catálogo (mesmo `dbId`) — sem isso a finalização recusaria "Sem cadastro no estoque desta loja".
  useEffect(() => {
    if (!Array.isArray(inventory) || inventory.length === 0) return
    setCart((prev) => {
      let mudou = false
      const next = prev.map((l) => {
        if (!l.device || inventory.some((i) => i.id === l.inventoryId)) return l
        const item = inventory.find((i) => i.dbId === l.device!.produtoId)
        if (!item) return l
        mudou = true
        return { ...l, inventoryId: item.id }
      })
      return mudou ? next : prev
    })
  }, [inventory])

  // ── Draft save ────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!hasDraftRestored.current) return
    try {
      if (cart.length > 0 || selectedCliente) {
        const draft: DraftData = {
          cliente: selectedCliente,
          cart,
          discountReais,
          origemOrcamento,
          ...(retroativa.ativa ? { retroativa } : {}),
          observacaoGeral,
          enderecoEntrega,
          // N5-B1 GOAL 002: identidade PENDING acompanha o draft (reload-safe).
          pendingIdentity: pendingSaleIdentityRef.current?.getIdentity() ?? undefined,
        }
        localStorage.setItem(DRAFT_KEY(storeId), JSON.stringify(draft))
      } else {
        localStorage.removeItem(DRAFT_KEY(storeId))
      }
    } catch { /* ignore */ }
  }, [selectedCliente, cart, discountReais, origemOrcamento, retroativa, observacaoGeral, enderecoEntrega, storeId])

  // ── Mount focus ───────────────────────────────────────────────────────────
  // Autofocus operacional (GOAL 006): ao entrar/retornar, o Código/Bipe é o campo operacional
  // preferencial — o leitor bipa sem clique (antes focava o Cliente; F2 continua focando-o).
  // O guard evita roubar foco de outro campo ou de modal aberto.
  useEffect(() => {
    const t = setTimeout(() => {
      if (canAutoFocusPdvBipe()) productInputRef.current?.focus()
    }, 80)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ── Keyboard shortcuts ────────────────────────────────────────────────────
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Deixa qualquer combo Alt+_ passar (ex.: Alt+L → Alta Legibilidade global),
      // mesmo padrão do Supermercado/Assistência — atalho global nunca é engolido.
      if (isPdvRepeatedOrHandled(e) || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || isSaleFinalizeBusy(isProcessingRef)) return
      if (e.key === "Escape" && helpOpen) { consumePdvShortcut(e); setHelpOpen(false); return }
      if (e.key === "End" && helpOpen) { consumePdvShortcut(e); setHelpOpen(false); return }
      const anyModalOpen =
        isPaymentOpen || cupomOpen || helpOpen || showItemAvulsoModal || showVendaEsperaModal || accessoryProduct !== null
      if (hasPdvShortcutOverlay(anyModalOpen)) return
      if (e.key === "Escape" && (showClienteDropdown || showProductDropdown)) {
        consumePdvShortcut(e)
        setShowClienteDropdown(false)
        setShowProductDropdown(false)
        setClienteQuery("")
        setProductQuery("")
        scanFeedback.dismiss()
        return
      }
      const dropdownVisible = (showClienteDropdown && (clienteResultados.length > 0 || clienteLoading)) ||
        (showProductDropdown && (filteredProducts.length > 0 || (productQuery.trim() && products.length > 0)))
      if (dropdownVisible) return
      switch (e.key) {
        case "F1":
          e.preventDefault()
          if (isSaleFinalizeBusy(isProcessingRef)) break
          if (!anyModalOpen) handleClickFinalize()
          break
        case "F2":
          e.preventDefault()
          if (anyModalOpen) break
          if (!customerSearchEnabled && !selectedCliente) break
          if (selectedCliente) {
            setSelectedCliente(null)
            setClienteQuery("")
            setEnderecoEntrega(EMPTY_ENDERECO)
            setShowEnderecoForm(false)
            setTimeout(() => clienteInputRef.current?.focus(), 50)
          } else {
            clienteInputRef.current?.focus()
          }
          break
        case "F3":
          e.preventDefault()
          if (!anyModalOpen) productInputRef.current?.focus()
          break
        case "Insert":
          // Item Avulso — venda de balcão sem cadastro (igual Clássico/Assistência).
          e.preventDefault()
          if (!anyModalOpen) {
            // GOAL 007 (modos B/C): contexto do último código não cadastrado, seguro
            // apenas se o campo segue vazio. Modo A abre limpo, como sempre.
            const stash = missedScanCodeRef.current
            missedScanCodeRef.current = null
            const campoVazio = (productInputRef.current?.value ?? "").trim() === ""
            openItemAvulso(scanUnregisteredPolicy.offersAvulsoContext && campoVazio ? stash : null)
          }
          break
        case "F7":
          e.preventDefault()
          if (heldSalesEnabled && !anyModalOpen) {
            setShowVendaEsperaModal(true)
          }
          break
        case "End":
          e.preventDefault()
          if (!isPaymentOpen && !cupomOpen) setHelpOpen((o) => !o)
          break
        case "Escape":
          if (helpOpen) { e.preventDefault(); setHelpOpen(false) }
          break
      }
      if (e.defaultPrevented) consumePdvShortcut(e)
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  // Reinstala após cada render: F1 e clique consultam o mesmo handler e sales atuais.
  })

  // ── Cart helpers ──────────────────────────────────────────────────────────
  const addToCart = useCallback(
    (product: PdvCatalogProduct, opts?: { semImei?: boolean; contratualDias?: number }) => {
      // Modelo de aparelho por IMEI: oferece escolher a unidade física; o IMEI é OPCIONAL
      // (PDV-APARELHO-IMEI-OPCIONAL-001) — sem ele, a linha entra com identificação pendente.
      if (product.serializedDevice && !opts?.semImei && aparelhosHabilitado) {
        setAparelhoDialog({ open: true, produtoId: product.dbId ?? null })
        setProductQuery("")
        setShowProductDropdown(false)
        return
      }
      const isService = product.category === "Servicos"
      if (!isService && product.stock <= 0) {
        toast({ title: "Sem estoque", description: `${product.name} está sem estoque.`, variant: "destructive" })
        return
      }
      if (product.serializedDevice) {
        // Uma linha por aparelho (quantidade 1): cada um é identificado depois pelo seu IMEI.
        const emCarrinho = cart.filter((l) => l.inventoryId === product.id).reduce((n, l) => n + l.qty, 0)
        if (emCarrinho + 1 > product.stock) {
          toast({ title: "Sem estoque", description: `${product.name}: disponível ${product.stock}.`, variant: "destructive" })
          return
        }
        setCart((prev) => [
          ...prev,
          {
            lineId: newPdvLineId(product.id),
            inventoryId: product.id,
            codigo: product.codigo ?? product.sku ?? "",
            name: product.name,
            unid: "UN",
            price: product.price,
            qty: 1,
            discountPct: 0,
            imeiPendente: opts?.contratualDias !== undefined ? { contratualDias: opts.contratualDias } : {},
          },
        ])
        setProductQuery("")
        setShowProductDropdown(false)
        toast({ title: AVISO_VENDA_SEM_IMEI.title, description: AVISO_VENDA_SEM_IMEI.description, duration: 6000 })
        return
      }
      // Acessório configurado (modelo/cor): intercepta ANTES da mutação do
      // carrinho — mesmo contrato do Clássico (PDV-MOTOR-INTEGRITY-N1).
      if (
        accessoryModelColorEnabled &&
        accessoryConfigRequiresSelection(product.accessoryConfig)
      ) {
        setAccessoryProduct(product)
        return
      }
      setCart((prev) => {
        // Linha marcada como brinde não absorve unidade nova (a nova é cobrada).
        const existing = prev.find((l) => l.inventoryId === product.id && !l.brinde && !l.imeiPendente && !l.device)
        if (existing) {
          return prev.map((l) => l.lineId === existing.lineId ? { ...l, qty: l.qty + 1 } : l)
        }
        const garantiaDias = pdvParams.garantiaPadraoDias ?? 0
        return [
          ...prev,
          {
            lineId: newPdvLineId(product.id),
            inventoryId: product.id,
            codigo: product.codigo ?? product.sku ?? "",
            name: product.name,
            unid: product.vendaPorPeso ? "KG" : "UN",
            price: product.price,
            qty: 1,
            discountPct: 0,
            detail: garantiaDias > 0 ? { garantiaDias } : undefined,
          },
        ]
      })
      setProductQuery("")
      setShowProductDropdown(false)
    },
    [pdvParams.garantiaPadraoDias, toast, accessoryModelColorEnabled, aparelhosHabilitado, cart],
  )

  function updateQtyDirect(lineId: string, rawQty: number) {
    let qty = rawQty
    if (qty <= 0) { removeFromCart(lineId); return }
    const line = cart.find((l) => l.lineId === lineId)
    if (line?.device || line?.imeiPendente) return // aparelho individualizado: sempre 1 unidade
    if (line) {
      const invItem = inventory.find((i) => i.id === line.inventoryId)
      const isService = invItem?.category === "Servicos"
      if (!isService && invItem && qty > invItem.stock) {
        toast({
          title: "Estoque insuficiente",
          description: `${line.name}: apenas ${invItem.stock} un disponíve${invItem.stock === 1 ? "l" : "is"}.`,
          variant: "destructive",
        })
        qty = invItem.stock
      }
    }
    setCart((prev) => prev.map((l) => l.lineId === lineId ? { ...l, qty } : l))
  }

  function removeFromCart(lineId: string) {
    const removida = cart.find((l) => l.lineId === lineId)
    const remover = () => setCart((prev) => prev.filter((l) => l.lineId !== lineId))
    if (removida?.device && destinoCadastro.pedirDestino([removida.device], remover)) return
    if (removida?.device) liberarReservaAparelho(storeId, removida.device)
    remover()
    if (expandedLineId === lineId) setExpandedLineId(null)
  }

  function updateLineDetail(lineId: string, patch: Partial<LineDetail>) {
    setCart((prev) =>
      prev.map((l) => l.lineId === lineId ? { ...l, detail: { ...l.detail, ...patch } } : l),
    )
  }

  function updateLineDiscountPct(lineId: string, pct: number) {
    if (!discountsEnabled) return
    const clamped = Math.min(100, Math.max(0, isNaN(pct) ? 0 : pct))
    // Brinde já é preço zero: desconto não se aplica.
    setCart((prev) => prev.map((l) => l.lineId === lineId && !l.brinde ? { ...l, discountPct: clamped } : l))
  }

  // ── Brindes (recurso `sales.gifts`) ───────────────────────────────────────
  /** Recorte comercial da linha (produto do estoque × avulso × serviço × aparelho). */
  function comercialLine(l: CartLine): ComercialCartLine {
    return {
      lineId: l.lineId,
      isAvulso: l.isAvulso,
      isAparelho: !!l.device,
      isServico: inventory.find((i) => i.id === l.inventoryId)?.category === "Servicos",
      garantiaDias: l.detail?.garantiaDias,
      brinde: l.brinde,
      ...(l.garantia && !l.device ? { garantia: l.garantia } : {}),
    }
  }

  function toggleBrinde(lineId: string) {
    setCart((prev) => prev.map((l) => {
      if (l.lineId !== lineId) return l
      if (l.brinde) return removerBrinde(l)
      if (!brindesOperacional || !linhaPodeSerBrinde(comercialLine(l))) return l
      // Cortesia nasce vinculada ao aparelho quando a venda tem um só (o operador pode trocar).
      const aparelhos = prev.filter((x) => x.device || x.imeiPendente)
      const comBrinde = aplicarBrinde(l)
      return aparelhos.length === 1 && comBrinde.brinde ? { ...comBrinde, brinde: { ...comBrinde.brinde, aparelhoLineId: aparelhos[0]!.lineId } } : comBrinde
    }))
  }

  function updateBrindeAparelho(lineId: string, aparelhoLineId: string) {
    setCart((prev) => prev.map((l) =>
      l.lineId === lineId && l.brinde ? { ...l, brinde: { ...l.brinde, ...(aparelhoLineId ? { aparelhoLineId } : { aparelhoLineId: undefined }) } } : l,
    ))
  }

  function updateBrindeMotivo(lineId: string, motivo: string) {
    setCart((prev) => prev.map((l) =>
      l.lineId === lineId && l.brinde ? { ...l, brinde: { ...l.brinde, motivo: motivo.slice(0, BRINDE_MOTIVO_MAX) } } : l,
    ))
  }

  /**
   * `sale.comercial` da venda atual. `saleLines` é montado 1:1 a partir do carrinho (o guard de
   * integridade bloqueia em vez de filtrar), então o índice enviado é o do carrinho — mesmo assim o
   * mapeamento é por `lineId` sobre a lista realmente enviada.
   */
  function buildComercialAtual(sent: { lineIds: readonly string[]; unitPrices: readonly number[] }) {
    return buildComercialPayload({
      cart: cart.map(comercialLine),
      sentLineIds: sent.lineIds,
      sentUnitPrices: sent.unitPrices,
      retroativa,
      recursos: { retroativa: retroativaOperacional, brindes: brindesOperacional, garantias: garantiasOperacional },
      podeRetroativa,
      agora: new Date(),
      limiteDias: limiteDiasRetroativa,
      totalVenda: total,
    })
  }

  /**
   * Linhas da venda EXATAMENTE como `finalizeSaleTransaction` as grava (SaleLineRecord + produtoId do
   * catálogo) — usadas pela negociação de usado, que envia a venda direto ao servidor.
   */
  function linhasParaServidor(): { ok: true; lines: SaleLineRecord[] } | { ok: false; error: string } {
    const unresolved = findUnresolvedSaleLines(
      cart.map((l) => ({
        inventoryId: l.inventoryId, name: l.name, isAvulso: l.isAvulso,
        produtoId: l.device?.produtoId, deviceSale: l.device?.deviceSale,
      })),
      inventory.map((i) => i.id),
    )
    if (unresolved.length > 0) return { ok: false, error: unresolvedSaleLinesDescription(unresolved) }
    if (cart.some((l) => !Number.isInteger(l.qty) || l.qty <= 0)) return { ok: false, error: "Quantidade inválida em um dos itens." }
    const lines = cart.map((l) => {
      const input = {
        inventoryId: l.inventoryId,
        quantity: l.qty,
        unitPrice: l.price * (1 - l.discountPct / 100),
        name: l.name,
        ...(l.isAvulso ? { isAvulso: true as const } : {}),
        ...(l.custoUnitario !== undefined ? { custoUnitario: l.custoUnitario } : {}),
        ...(l.accessorySelection ? { accessorySelection: l.accessorySelection } : {}),
        ...(l.device ? { produtoId: l.device.produtoId, deviceSale: l.device.deviceSale } : {}),
        ...(l.imeiPendente ? { imeiPendente: l.imeiPendente } : {}),
      }
      const item = l.isAvulso ? undefined : inventory.find((i) => i.id === l.inventoryId)
      const record = saleLineRecordFromFinalizeInput(input, item ? { name: item.name, price: item.price } : undefined)
      const produtoId = (typeof input.produtoId === "string" ? input.produtoId.trim() : "") || (typeof item?.dbId === "string" ? item.dbId.trim() : "")
      return record.itemType === "produto" && produtoId ? { ...record, produtoId } : record
    })
    return { ok: true, lines }
  }

  /**
   * Motivo que impede a negociação de usado neste carrinho (o servidor grava o próprio `comercial`).
   * Venda PENDING deste carrinho: negociar criaria uma 2ª venda. Leitura PURA (`getIdentity`) —
   * `isUnresolved` libera o guard e não pode rodar no render.
   */
  const identidadePendente = pendingSaleIdentityRef.current?.getIdentity() ?? null
  const vendaPendenteDoCarrinho = !!identidadePendente && !sales.some((s) =>
    s.syncPending === false &&
    ((identidadePendente.clientSaleId ? s.clientSaleId === identidadePendente.clientSaleId : false) || s.id === identidadePendente.id))
  const bloqueioNegociacao = retroativa.ativa
    ? "Usado como parte do pagamento não combina com data efetiva retroativa. Remova a data efetiva."
    : cart.some((l) => l.brinde)
      ? "Usado como parte do pagamento não combina com brinde nesta venda. Remova a marcação de brinde."
      : cart.some((l) => l.garantia)
        ? "Usado como parte do pagamento não combina com garantia detalhada por item nesta versão. Remova as garantias detalhadas."
      : vendaPendenteDoCarrinho
        ? PENDING_RETRY_GUIDANCE.description
        : null

  /**
   * Confirmação do modal "Configurar acessório": mesma combinação
   * produto+modelo+cor vira linha própria com `accessorySelection` — o motor e
   * o servidor persistem pelo mesmo contrato das demais superfícies.
   * Retorna `false` para manter o modal aberto quando a inclusão falha.
   */
  const confirmAccessorySelection = (line: AccessoryCartLineSnapshot): boolean => {
    const product = accessoryProduct
    if (!product) return false
    const invItem = inventory.find((i) => i.id === product.id)
    if (invItem && invItem.category !== "Servicos" && invItem.stock <= 0) {
      toast({ title: "Sem estoque", description: `${product.name} está sem estoque.`, variant: "destructive" })
      return false
    }
    setCart((prev) => [
      ...prev,
      {
        lineId: newPdvLineId(product.id),
        inventoryId: product.id,
        codigo: product.codigo ?? product.sku ?? "",
        name: line.lineDescription,
        unid: "UN",
        price: product.price,
        qty: 1,
        discountPct: 0,
        accessorySelection: line.selection,
        cartLineKey: line.cartLineKey,
      },
    ])
    setProductQuery("")
    setShowProductDropdown(false)
    setAccessoryProduct(null)
    return true
  }

  // ── Item avulso (INSERT) ──────────────────────────────────────────────────
  // Cria uma linha com `inventoryId` virtual (`__avulso__…`) — `isVirtualSaleLine`
  // faz o motor da venda pular a baixa de estoque. Descrição/valor/qtd/custo/código
  // vêm do modal compartilhado (mesma implementação do Clássico/Assistência).
  const addItemAvulso = useCallback((payload: ItemAvulsoPayload) => {
    const lineId = newPdvLineId("avulso")
    const quantity = Math.max(1, Math.round(payload.quantity))
    const price = Math.max(0, Math.round(payload.unitPrice * 100) / 100)
    const custoUnitario =
      payload.custoUnitario !== null && payload.custoUnitario >= 0
        ? Math.round(payload.custoUnitario * 100) / 100
        : null
    setCart((prev) => [
      ...prev,
      {
        lineId,
        inventoryId: avulsoInventoryId(lineId),
        codigo: payload.codigo ?? "",
        name: payload.description,
        unid: "UN",
        price,
        qty: quantity,
        discountPct: 0,
        isAvulso: true,
        custoUnitario,
        codigoAvulso: payload.codigo,
      },
    ])
    setShowItemAvulsoModal(false)
    // Item Avulso concluído: nenhum código/busca antiga fica no campo.
    setProductQuery("")
    scanFeedback.dismiss()
    appendAuditLog({
      action: "pdv_item_avulso_adicionado",
      userLabel: (empresaDocumentos.nomeFantasia || "Loja").trim(),
      detail: `${payload.description} · ${quantity}x ${brl(price)}${custoUnitario !== null ? ` · custo ${brl(custoUnitario)}` : " · custo n/i"}`,
    })
    setTimeout(() => productInputRef.current?.focus(), 50)
  }, [empresaDocumentos.nomeFantasia, scanFeedback])

  // ── Venda em espera (F7) ──────────────────────────────────────────────────
  function handleHoldSale() {
    if (!heldSalesEnabled) return
    if (cart.length === 0) return
    const held: HeldSale = {
      id: newHoldId(),
      label: nextHoldLabel(heldSales),
      savedAt: new Date().toISOString(),
      items: cart.map((l) => ({
        lineId: l.lineId,
        inventoryId: l.inventoryId,
        name: l.name,
        // Venda em espera não carrega a marcação de brinde: volta com o preço original.
        price: l.brinde ? l.brinde.precoOriginal : l.price,
        quantity: l.qty,
        isAvulso: l.isAvulso,
        custoUnitario: l.custoUnitario,
        codigoAvulso: l.codigoAvulso,
        discountPct: l.brinde ? l.brinde.descontoOriginal : l.discountPct,
        detail: l.detail,
        accessorySelection: l.accessorySelection,
        cartLineKey: l.cartLineKey,
        // PDV-APARELHO-IMEI-OPCIONAL-001: o vínculo do IMEI (e a pendência) atravessa a espera.
        ...(l.device ? { device: l.device } : {}),
        ...(l.imeiPendente ? { imeiPendente: l.imeiPendente } : {}),
      })),
      customer: selectedCliente
        ? {
            id: selectedCliente.id,
            name: selectedCliente.name,
            cpf: selectedCliente.document ?? undefined,
            phone: selectedCliente.phone ?? undefined,
          }
        : null,
      discountReais,
      pdvType: "venda-completa",
      // N5-B1 GOAL 002: identidade PENDING viaja com o hold — o resume
      // re-registra no guard (holds legados sem este campo seguem válidos).
      pendingIdentity: pendingSaleIdentityRef.current?.getIdentity() ?? undefined,
    }
    saveHeldSale(
      storeId,
      terminalIdForHold,
      withHoldCapabilitiesSnapshot(held, pdvCapabilities.snapshot),
    )
    setCart([])
    setSelectedCliente(null)
    setClienteQuery("")
    setDiscountReais(0)
    setEnderecoEntrega(EMPTY_ENDERECO)
    setShowEnderecoForm(false)
    setOrigemOrcamento(false)

    setRetroativa(RETROATIVA_FORM_VAZIA)

    setShowRetroativa(false)
    setObservacaoGeral("")
    setExpandedLineId(null)
    // N5-B1 R2 (P2-06): o rascunho saiu da superfície — guard de sessão
    // liberado; a identidade PENDING continua preservada no próprio hold
    // (re-registrada no resume) e a venda pendente segue syncing independente.
    pendingSaleIdentityRef.current?.clear()
    setHeldRefresh((n) => n + 1)
    toast({ title: "Venda em espera", description: `${held.label} guardada.` })
  }

  function handleResumeSale(sale: HeldSale) {
    if (!heldSalesEnabled) return
    const resumeCaps = combineHoldSnapshotWithRuntime({
      surfaceId: "venda-completa",
      overrides: pdvCapabilities.overrides,
      snapshot: sale.capabilitiesSnapshot,
    })
    const discountRestore = resumeDiscountFields(sale, resumeCaps.isEnabled("pdv.discounts"))
    setCart(
      sale.items.map((i) => {
        const inv = inventory.find((x) => x.id === i.inventoryId)
        return {
          lineId: i.lineId,
          inventoryId: i.inventoryId,
          codigo: i.codigoAvulso ?? inv?.codigo ?? inv?.sku ?? "",
          name: i.name,
          unid: i.vendaPorPeso ? "KG" : "UN",
          price: i.price,
          qty: i.quantity,
          discountPct: operationalLineDiscountPct(
            i.discountPct,
            resumeCaps.isEnabled("pdv.discounts"),
          ),
          detail: i.detail,
          isAvulso: i.isAvulso,
          custoUnitario: i.custoUnitario,
          codigoAvulso: i.codigoAvulso,
          accessorySelection: i.accessorySelection,
          cartLineKey: i.cartLineKey,
          ...(i.device ? { device: i.device } : {}),
          ...(i.imeiPendente ? { imeiPendente: normalizarImeiPendente(i.imeiPendente) } : {}),
        }
      }),
    )
    if (sale.customer) {
      setSelectedCliente({
        id: sale.customer.id,
        name: sale.customer.name,
        phone: sale.customer.phone ?? null,
        document: sale.customer.cpf ?? null,
      })
    }
    setDiscountReais(discountRestore.discountReais)
    // N5-B1 GOAL 002: hold com identidade PENDING restaura a proteção —
    // reconfirmar após o resume ficaria bloqueado (nova identidade = 2ª venda).
    if (sale.pendingIdentity) pendingSaleIdentityRef.current?.register(sale.pendingIdentity)
    removeHeldSale(storeId, terminalIdForHold, sale.id)
    setHeldRefresh((n) => n + 1)
    toast({ title: "Venda retomada", description: `${sale.label} carregada no carrinho.` })
  }

  function handleDiscardHold(id: string) {
    const held = heldSales.find((sale) => sale.id === id)
    const descartar = () => {
      removeHeldSale(storeId, terminalIdForHold, id)
      setHeldRefresh((n) => n + 1)
    }
    function remover(aparelhoId: string) {
      if (!held) return
      held.items = held.items.filter((i) => i.device?.aparelho.id !== aparelhoId)
      saveHeldSale(storeId, terminalIdForHold, held)
      setHeldRefresh((n) => n + 1)
    }
    // Unidade escolhida (sem cadastro rápido) guardada na espera: descartar solta a reserva.
    if (held) for (const i of held.items) if (i.device && !i.device.cadastroRapido) liberarReservaAparelho(storeId, i.device)
    if (held && destinoCadastro.pedirDestino(held.items.flatMap((i) => i.device ? [i.device] : []), remover, descartar)) {
      setShowVendaEsperaModal(false)
      return
    }
    descartar()
  }

  // ── Validações e abertura do modal ────────────────────────────────────────
  function handleClickFinalize() {
    if (isSaleFinalizeBusy(isProcessingRef)) return
    if (!selectedCliente) {
      toast({ title: "Cliente obrigatório", description: "Selecione o cliente antes de finalizar [F2].", variant: "destructive" })
      clienteInputRef.current?.focus()
      return
    }
    if (cart.length === 0) {
      toast({ title: "Carrinho vazio", description: "Adicione produtos ao pedido antes de finalizar.", variant: "destructive" })
      productInputRef.current?.focus()
      return
    }
    if (total <= 0) {
      toast({ title: "Total inválido", description: "O valor total precisa ser maior que zero.", variant: "destructive" })
      return
    }
    // Brinde/retroativa incompletos: corrige ANTES de digitar o pagamento (o servidor revalida).
    const comercialPrevio = buildComercialAtual({
      lineIds: cart.map((l) => l.lineId),
      unitPrices: cart.map((l) => l.price * (1 - l.discountPct / 100)),
    })
    if (!comercialPrevio.ok) {
      toast({ title: "Revise os dados comerciais", description: comercialPrevio.error, variant: "destructive" })
      if (comercialPrevio.field && comercialPrevio.field !== "brindes") setShowRetroativa(true)
      return
    }
    // Caixa fechado na tela ou sem referência de sessão utilizável: reconsulta a
    // sessão do terminal atual antes de recusar. O carrinho é mantido e a venda
    // NÃO é enviada — recuperada a sessão, quem finaliza de novo é o operador
    // (uma resposta inconclusiva nunca vira venda duplicada).
    if (!modoPagamentoExistente && !isCaixaProntoParaFinalizar({ isOpen: caixa.isOpen, sessaoId })) {
      void garantirSessao()
      return
    }
    // N5-B1 R2 (P2-06): venda PENDING com identidade própria — reconfirmar pelo
    // modal criaria novo clientSaleId (segunda venda). Orienta para o retry.
    if (pendingSaleIdentityRef.current?.isUnresolved(sales)) {
      toast({ title: PENDING_RETRY_GUIDANCE.title, description: PENDING_RETRY_GUIDANCE.description, duration: 6000 })
      return
    }
    // N5-B1 R2 (P2-03): capability off = feedback claro, nunca retorno silencioso.
    if (!payMethodsEnabled) {
      paymentBlockedFeedback.notifyBlocked("sales.paymentMethods", CAPABILITY_BLOCKED_COPY["sales.paymentMethods"])
      return
    }
    // Cenário C: a venda já está paga pela entrada financeira escolhida (valor = total, validado
    // acima) — sem modal de pagamento; uma forma à vista com o total e o servidor VINCULA a entrada.
    if (retroativa.ativa && modoRetroativa(retroativa) === "pagamento_existente") {
      const p = pagamentoDoVinculo(retroativa.formaPagamentoExistente, total)
      // Mesma porta (lock, guard PENDING, caixa) da confirmação do modal; falhas viram toast lá dentro.
      handleConfirmPayment([{ id: "pagamento-existente", type: p.type, value: p.value }]).catch(() => false)
      return
    }
    setIsPaymentOpen(true)
  }

  // ── N5-B1 R2 (GAP-P1-01): "Limpar tudo" inicia uma venda NOVA de verdade ───
  // Reseta TODO o estado operacional da venda atual (carrinho, cliente,
  // desconto global, tipo, observação, endereço/entrega, busca/dropdowns,
  // acessório e transientes) + o rascunho persistido. Preserva StoreSettings,
  // preferências permanentes, holds já salvos e dados persistidos do cliente.
  function handleClearAllSale() {
    if (isSaleFinalizeBusy(isProcessingRef)) {
      paymentBlockedFeedback.notifyBlocked(FINALIZE_IN_FLIGHT_FEEDBACK.title, FINALIZE_IN_FLIGHT_FEEDBACK)
      return
    }
    const hadItems = cart.length > 0
    const hadLineCount = cart.length
    function limpar() {
      setCart([])
      setExpandedLineId(null)
      setProductQuery("")
      setShowProductDropdown(false)
      scanFeedback.dismiss()
      setSelectedCliente(null)
      setClienteQuery("")
      setShowClienteDropdown(false)
      setDiscountReais(0)
      setOrigemOrcamento(false)
      setRetroativa(RETROATIVA_FORM_VAZIA)
      setShowRetroativa(false)
      setObservacaoGeral("")
      setEnderecoEntrega(EMPTY_ENDERECO)
      setShowEnderecoForm(false)
      setAccessoryProduct(null)
      releaseSaleAttempt?.(pendingSaleIdentityRef.current?.getIdentity())
      pendingSaleIdentityRef.current?.clear()
      try { localStorage.removeItem(DRAFT_KEY(storeId)) } catch { /* ignore */ }
      if (hadItems) {
        appendAuditLog({
          action: "pdv_carrinho_limpo",
          userLabel: operatorLabel,
          detail: `Venda Completa — limpeza total da venda (${hadLineCount} linha(s), descontos e dados zerados)`,
        })
      }
      toast({ title: "Venda limpa", description: "Sistema pronto para uma venda nova." })
      productInputRef.current?.focus()
    }
    if (!destinoCadastro.pedirDestino(cart.flatMap((l) => l.device ? [l.device] : []),
      (aparelhoId) => setCart((prev) => prev.filter((l) => l.device?.aparelho.id !== aparelhoId)), limpar)) limpar()
  }

  function handleBack() {
    if (isSaleFinalizeBusy(isProcessingRef)) {
      paymentBlockedFeedback.notifyBlocked(FINALIZE_IN_FLIGHT_FEEDBACK.title, FINALIZE_IN_FLIGHT_FEEDBACK)
      return
    }
    function remover(aparelhoId: string) {
      setCart((prev) => prev.filter((line) => line.device?.aparelho.id !== aparelhoId))
      // A navegação após a última decisão pode desmontar antes do efeito de gravação.
      try {
        const key = DRAFT_KEY(storeId)
        const raw = localStorage.getItem(key)
        if (raw) {
          const draft = JSON.parse(raw) as DraftData
          draft.cart = draft.cart.filter((line) => line.device?.aparelho.id !== aparelhoId)
          localStorage.setItem(key, JSON.stringify(draft))
        }
      } catch { /* ignore */ }
    }
    if (!destinoCadastro.pedirDestino(cart.flatMap((line) => line.device ? [line.device] : []), remover, onBack)) onBack()
  }

  // ── Confirmação e finalização ─────────────────────────────────────────────
  async function handleConfirmPayment(
    payments: PaymentMethod[],
    meta?: {
      cashierId?: string
      discountAuthorizedByAdminId?: string
      discountReais?: number
      discountPercent?: number
      pixQrKind?: string
      cashTendered?: number
      cartaoCreditoParcelas?: ParcelasCredito[]
      creditDoc?: string
      creditNome?: string
      creditSaldo?: number
    },
  ): Promise<boolean> {
    if (!selectedCliente || cart.length === 0 || total <= 0) return false
    if (payments.length === 0) {
      toast({ title: "Selecione a forma de pagamento", variant: "destructive" })
      return false
    }
    // N5-B1 R2 (P2-06): defesa em profundidade — com venda PENDING de
    // identidade própria registrada, uma nova confirmação não pode nascer.
    if (pendingSaleIdentityRef.current?.isUnresolved(sales)) {
      toast({ title: PENDING_RETRY_GUIDANCE.title, description: PENDING_RETRY_GUIDANCE.description, duration: 6000 })
      return false
    }
    // Segunda porta: a sessão pode ter fechado (ou sido reconciliada para
    // "sem caixa") com o modal de pagamento já aberto. Bloqueia ANTES de
    // `finalizeSaleTransaction` — nenhuma venda é criada, nenhuma pendência
    // nasce, e o carrinho e as formas digitadas continuam montados.
    if (!modoPagamentoExistente && !isCaixaProntoParaFinalizar({ isOpen: caixa.isOpen, sessaoId })) {
      void garantirSessao()
      return false
    }
    if (!claimSaleFinalizeLock(isProcessingRef)) return false

    setIsProcessing(true)
    try {
      // Guard fail-closed pré-motor (PDV-MOTOR-INTEGRITY-N1, padrão Black):
      // linha de produto sem cadastro BLOQUEIA com os nomes — nunca filtrada
      // em silêncio enquanto o total cheio segue para cobrança. Carrinho intacto.
      const unresolvedCompleta = findUnresolvedSaleLines(
        cart.map((l) => ({
          inventoryId: l.inventoryId,
          name: l.name,
          isAvulso: l.isAvulso,
          produtoId: l.device?.produtoId,
          deviceSale: l.device?.deviceSale,
        })),
        inventory.map((i) => i.id),
      )
      if (unresolvedCompleta.length > 0) {
        toast({
          title: "Item não pode ser vendido",
          description: unresolvedSaleLinesDescription(unresolvedCompleta),
          variant: "destructive",
        })
        return false
      }
      // Todas as linhas resolvem (garantido pelo guard) — nada é descartado.
      // `accessorySelection` segue no mesmo contrato das demais superfícies.
      const saleLines = cart
        .map((l) => ({
          inventoryId: l.inventoryId,
          quantity: l.qty,
          unitPrice: l.price * (1 - l.discountPct / 100),
          name: l.name,
          ...(l.isAvulso ? { isAvulso: true as const } : {}),
          ...(l.custoUnitario !== undefined ? { custoUnitario: l.custoUnitario } : {}),
          ...(l.accessorySelection ? { accessorySelection: l.accessorySelection } : {}),
          ...(l.device ? { produtoId: l.device.produtoId, deviceSale: l.device.deviceSale } : {}),
          ...(l.imeiPendente ? { imeiPendente: l.imeiPendente } : {}),
        }))
      // `comercial.brindes[].lineIndex` = índice em `saleLines` (mesma ordem do carrinho acima).
      const comercialBuild = buildComercialAtual({
        lineIds: cart.map((l) => l.lineId),
        unitPrices: saleLines.map((l) => l.unitPrice),
      })
      if (!comercialBuild.ok) {
        toast({ title: "Revise os dados comerciais", description: comercialBuild.error, variant: "destructive" })
        return false
      }
      // Cenário C: pagamento ÚNICO à vista igual ao total (a entrada existente é vinculada, não recriada).
      if (
        comercialBuild.comercial?.retroativa?.modo === "pagamento_existente" &&
        (payments.length !== 1 || !["dinheiro", "pix", "cartao_debito", "cartao_credito"].includes(payments[0]!.type) ||
          Math.abs(payments[0]!.value - total) > 0.009)
      ) {
        toast({ title: "Revise o pagamento", description: "Venda vinculada a pagamento já registrado é paga inteira por ele (sem a prazo, carnê ou vale).", variant: "destructive" })
        return false
      }

      let dinheiro = 0, pix = 0, cartaoDebito = 0, cartaoCredito = 0, carne = 0, aPrazo = 0, creditoVale = 0
      let aPrazoConfig: APrazoConfig | undefined
      for (const p of payments) {
        if (p.type === "dinheiro") dinheiro += p.value
        else if (p.type === "pix") pix += p.value
        else if (p.type === "cartao_debito") cartaoDebito += p.value
        else if (p.type === "cartao_credito") cartaoCredito += p.value
        else if (p.type === "carne") carne += p.value
        else if (p.type === "a_prazo") { aPrazo += p.value; if (p.aPrazoConfig) aPrazoConfig = p.aPrazoConfig }
        else if (p.type === "credito_vale") creditoVale += p.value
      }
      const paymentBreakdown = { dinheiro, pix, cartaoDebito, cartaoCredito, aPrazo, carne, creditoVale }

      // N5-B1 R2 (P2-02): crédito/vale consome meta.creditDoc — o servidor
      // debita ClienteCredito pelo customerCpf da venda, então o doc da venda
      // é o doc do débito. Cliente selecionado tem precedência quando o
      // titular é ele mesmo; crédito de terceiro nunca herda o clienteId.
      const attribution = resolveCreditAttribution({
        usedCredit: creditoVale > 0.009,
        meta,
        selectedCustomer: {
          id: selectedCliente.id,
          name: selectedCliente.name,
          cpf: selectedCliente.document ?? "",
        },
      })
      if (attribution.seedLocalCredit) {
        sincronizarCreditoLocal(
          attribution.seedLocalCredit.doc,
          attribution.seedLocalCredit.nome,
          attribution.seedLocalCredit.saldo,
        )
      }
      // Aparelho: a garantia é do cliente da venda — crédito de terceiro não pode trocar o titular.
      if (cart.some((l) => l.device) && !attribution.belongsToSelectedCustomer) {
        toast({ title: "Cliente do aparelho", description: "Venda de aparelho precisa ficar no nome do cliente selecionado. Use outra forma de pagamento.", variant: "destructive" })
        return false
      }
      const clienteVendaNome = attribution.saleName ?? selectedCliente.name
      const clienteVendaDoc = attribution.saleDoc ?? selectedCliente.document ?? undefined

      const result = await finalizeSaleTransaction({
        lines: saleLines,
        total,
        paymentBreakdown,
        auditMeta: {
          cashierId,
          discountReais,
          discountPercent: subtotal > 0 ? (discountReais / (subtotal + totalPerLineDiscount)) * 100 : 0,
        },
        customerCpf: clienteVendaDoc,
        customerName: clienteVendaNome,
        clienteId: attribution.belongsToSelectedCustomer ? selectedCliente.id || undefined : undefined,
        aPrazoConfig,
        pixQrKind: meta?.pixQrKind,
        cashTendered: meta?.cashTendered,
        cartaoCreditoParcelas: meta?.cartaoCreditoParcelas,
        // Propriedades explícitas (sem spread): nada sobrescreve linhas/total/pagamentos em silêncio.
        comercial: comercialBuild.comercial ?? undefined,
        // Cenário B: instante e sessão ORIGINAIS (fechada) — fora dele a venda é de agora, no caixa de hoje.
        regularizacao: comercialBuild.regularizacao ?? undefined,
      })

      if (!result.ok) {
        toast({ title: "Falha ao registrar venda", description: result.reason, variant: "destructive" })
        return false
      }
      trackFinalizeAudit({ id: result.saleId, clientSaleId: result.clientSaleId })

      // PENDING (CORREÇÃO-01): sai ANTES de qualquer efeito definitivo — sem
      // cupom, sem impressão, sem audit sale_finalizado, sem fila de produtos,
      // sem limpar rascunho/carrinho/cliente. Só informa o estado honesto,
      // preserva tudo e permite retry da MESMA venda (Vendas → Reenviar sync).
      // N5-B1 R2 (P2-06): a identidade criada é REGISTRADA — o modal não pode
      // reconfirmar (clientSaleId novo = segunda venda); retry mantém esta
      // identidade. Tudo abaixo é CONFIRMED.
      if (result.pending) {
        pendingSaleIdentityRef.current?.register({
          id: result.saleId,
          ...(result.clientSaleId ? { clientSaleId: result.clientSaleId } : {}),
        })
        // N5-B1 GOAL 002 (R3): persiste o draft COM a identidade registrada —
        // o carrinho não mudou, então o efeito de draft-save não re-dispararia;
        // sem isto o reload perderia a referência PENDING (segunda venda).
        try {
          const draft: DraftData = {
            cliente: selectedCliente,
            cart,
            discountReais,
            origemOrcamento,
            ...(retroativa.ativa ? { retroativa } : {}),
            observacaoGeral,
            enderecoEntrega,
            pendingIdentity: pendingSaleIdentityRef.current?.getIdentity() ?? undefined,
          }
          localStorage.setItem(DRAFT_KEY(storeId), JSON.stringify(draft))
        } catch { /* ignore */ }
        setIsPaymentOpen(false)
        toast({
          title: PENDING_SALE_TITLE,
          description: PENDING_SALE_DESCRIPTION,
          duration: 6000,
        })
        return true
      }

      // Fila "Produtos a cadastrar": itens avulsos vendidos → revisão posterior.
      // Não toca estoque/venda/caixa e nunca lança (venda já concluída).
      try {
        const avulsosVendidos = cart.filter((l) => l.isAvulso)
        if (avulsosVendidos.length > 0) {
          enfileirarProdutosACadastrar(
            storeId,
            construirProdutosACadastrar({
              storeId,
              vendaId: result.saleId,
              operador: operatorLabel,
              itens: avulsosVendidos.map((l) => ({
                lineId: l.lineId,
                nome: l.name,
                codigo: l.codigoAvulso,
                precoVenda: l.price,
                custo: l.custoUnitario,
                quantidade: l.qty,
              })),
            }),
          )
        }
      } catch {
        /* fila é auxiliar — não interrompe o pós-venda */
      }

      if (aPrazo > 0.02 && !result.pending) {
        appendContaReceberTituloPdvAprazo({
          lojaId: storeId,
          saleId: result.saleId,
          clienteNome: selectedCliente.name,
          valor: aPrazo,
          aPrazoConfig,
        })
      }

      const linhasDetalhe = cart
        .filter((l) => l.detail && Object.values(l.detail).some(Boolean))
        .map((l) => ({
          inventoryId: l.inventoryId,
          nome: l.name,
          imei: l.detail?.imei,
          serial: l.detail?.serial,
          garantiaDias: l.detail?.garantiaDias,
          observacao: l.detail?.observacao,
        }))

      // Características não excludentes desta venda (cupom + enriquecimento). `tipoVenda` legado
      // segue no enriquecimento por compatibilidade de leitura.
      const caracteristicas = derivarCaracteristicas({
        cart: cart.map(comercialLine),
        payments,
        retroativa: !!comercialBuild.comercial?.retroativa,
        origemOrcamento,
      })

      // enrichVendaEnterprise awaited — persiste dados completos no DB
      // (CONFIRMED: PENDING já retornou acima).
      const enrichResult = await enrichVendaEnterprise({
        pedidoId: result.saleId,
        storeId,
        clienteId: attribution.belongsToSelectedCustomer ? selectedCliente.id : undefined,
        clienteNome: clienteVendaNome,
        clienteDocument: clienteVendaDoc,
        clienteTelefone: selectedCliente.phone ?? undefined,
        clienteEmail: selectedCliente.email ?? undefined,
        observacoesVenda: observacaoGeral || undefined,
        tipoVenda: tipoVendaLegado(caracteristicas),
        caracteristicas,
        enderecoEntrega: Object.values(enderecoEntrega).some((v) => v.trim() !== "")
          ? enderecoEntrega
          : undefined,
        linhasDetalhe,
      })

      if (!enrichResult.ok) {
        // Venda confirmada mas sem os dados detalhados — avisa sem bloquear.
        toast({
          title: "Aviso de sincronização",
          description: "Venda registrada. Os dados detalhados serão sincronizados em breve.",
        })
      }

      const storeDisplayName =
        (empresaDocumentos.nomeFantasia || configPadrao.empresa.nomeFantasia || "Loja").trim() || "Loja"

      const tipoVendaLabel = rotuloTipoCupom(caracteristicas, comercialBuild.comercial?.retroativa?.dataEfetivaVenda)
      const dinheiroPago = payments
        .filter((payment) => payment.type === "dinheiro")
        .reduce((sum, payment) => sum + payment.value, 0)
      const cashTendered = typeof meta?.cashTendered === "number" ? meta.cashTendered : undefined
      const cupom: CupomData = {
        numeroPedido: displaySaleNumber(result.saleId, result.pending),
        at: comercialBuild.regularizacao?.at ?? new Date().toISOString(),
        lojaNome: storeDisplayName,
        lojaCnpj: empresaDocumentos.cnpj || undefined,
        lojaEndereco: getEnderecoDocumentos() || undefined,
        clienteNome: clienteVendaNome,
        clienteCpf: clienteVendaDoc ?? null,
        operador: operatorLabel,
        tipoVenda: tipoVendaLabel,
        observacaoGeral: [
          observacaoGeral,
          comercialBuild.comercial?.garantias?.length
            ? `Garantias (estimadas; o registro do servidor prevalece): ${textoGarantiasCupom(previaGarantias(
              cart.map((l) => ({ ...comercialLine(l), descricao: l.name })),
              inicioGarantiaPrevia(retroativa, new Date()),
            ))}`
            : "",
        ].filter(Boolean).join(" · ") || undefined,
        itens: cart.map((l) => ({
          nome: l.brinde ? `${l.name} (brinde)` : l.name,
          quantidade: l.qty,
          precoUnitario: l.price,
          lineTotal: Math.round(l.price * l.qty * (1 - l.discountPct / 100) * 100) / 100,
        })),
        pagamentos: payments.map((p) => ({ label: pagamentoLabelMethod(p), valor: p.value })),
        total,
        subtotal: subtotal + totalPerLineDiscount,
        taxes: impostoEstimado,
        desconto: totalPerLineDiscount + discountReais > 0 ? totalPerLineDiscount + discountReais : undefined,
        cashTendered,
        troco: cashTendered != null && cashTendered >= dinheiroPago
          ? Math.max(0, Math.round((cashTendered - dinheiroPago) * 100) / 100)
          : undefined,
      }

      // CONFIRMED: cupom definitivo, limpeza de rascunho/carrinho e pós-venda.
      // (PENDING já retornou acima — nunca abre cupom pendente.)
      setCupomData(cupom)
      if (cart.some((l) => l.device || l.imeiPendente)) setDocsAparelhoPedido(result.saleId)
      setCupomPedidoId(result.saleId)
      setIsPaymentOpen(false)
      setCupomOpen(true)

      try { localStorage.removeItem(DRAFT_KEY(storeId)) } catch {}

      setCart([])
      setProductQuery("") // limpa termo + resultados de busca após finalizar (GOAL limpeza pós-ação)
      setShowProductDropdown(false)
      setDiscountReais(0)
      setSelectedCliente(null)
      setClienteQuery("")
      setExpandedLineId(null)
      setOrigemOrcamento(false)

      setRetroativa(RETROATIVA_FORM_VAZIA)

      setShowRetroativa(false)
      setObservacaoGeral("")
      setEnderecoEntrega(EMPTY_ENDERECO)
      setShowEnderecoForm(false)
      return true
    } finally {
      releaseSaleFinalizeLock(isProcessingRef)
      setIsProcessing(false)
    }
  }

  /**
   * Negociação confirmada pelo servidor (venda JÁ gravada lá): mesmo pós-venda da finalização —
   * cupom, documentos do aparelho vendido, recarga de vendas/catálogo (como Trocas) e venda nova.
   * `finalizeSaleTransaction` NUNCA é chamado para este carrinho.
   */
  function concluirNegociacao(r: NegociacaoConcluida) {
    const pedidoId = r.resultado.venda?.pedidoId ?? r.resultado.dados.pedidoId
    const d = r.resultado.dados
    void refreshSalesFromServer()
    void refreshCatalogFromServer()
    if (selectedCliente) {
      void enrichVendaEnterprise({
        pedidoId,
        storeId,
        clienteId: selectedCliente.id,
        clienteNome: selectedCliente.name,
        clienteDocument: selectedCliente.document ?? undefined,
        clienteTelefone: selectedCliente.phone ?? undefined,
        clienteEmail: selectedCliente.email ?? undefined,
        observacoesVenda: observacaoGeral || undefined,
        tipoVenda: "comum",
        enderecoEntrega: Object.values(enderecoEntrega).some((v) => v.trim() !== "") ? enderecoEntrega : undefined,
      }).catch(() => { /* venda já gravada; enriquecimento é auxiliar */ })
    }
    const storeDisplayName = (empresaDocumentos.nomeFantasia || configPadrao.empresa.nomeFantasia || "Loja").trim() || "Loja"
    const usadoNome = [r.usado.marca, r.usado.modelo, r.usado.armazenamento].filter(Boolean).join(" ")
    // Situação por lado (servidor): venda quitada × diferença a pagar ao cliente pendente em Contas a Pagar.
    const liquidacao = textosLiquidacaoUsado(d.liquidacao ?? liquidacaoUsadoPrevia(d, r.destinoDiferenca))
    setCupomData({
      numeroPedido: pedidoId,
      at: new Date().toISOString(),
      lojaNome: storeDisplayName,
      lojaCnpj: empresaDocumentos.cnpj || undefined,
      lojaEndereco: getEnderecoDocumentos() || undefined,
      clienteNome: selectedCliente?.name ?? "",
      clienteCpf: selectedCliente?.document ?? null,
      operador: operatorLabel,
      tipoVenda: `Usado como parte do pagamento (${d.protocolo})`,
      observacaoGeral: [
        `Usado recebido: ${usadoNome} — avaliado em ${brl(d.valorUsadoCentavos / 100)}.`,
        liquidacao.cliente,
        liquidacao.loja ?? "",
        observacaoGeral,
      ].filter(Boolean).join(" "),
      itens: cart.map((l) => ({
        nome: l.name,
        quantidade: l.qty,
        precoUnitario: l.price,
        lineTotal: Math.round(l.price * l.qty * (1 - l.discountPct / 100) * 100) / 100,
      })),
      pagamentos: [
        { label: `Usado (${d.protocolo})`, valor: d.creditoAplicadoCentavos / 100 },
        ...r.formas.map((f) => ({ label: f.label, valor: f.valor })),
      ],
      total,
      subtotal: subtotal + totalPerLineDiscount,
      taxes: impostoEstimado,
      desconto: totalPerLineDiscount + discountReais > 0 ? totalPerLineDiscount + discountReais : undefined,
    })
    if (cart.some((l) => l.device || l.imeiPendente)) setDocsAparelhoPedido(pedidoId)
    setCupomPedidoId(pedidoId)
    setCupomOpen(true)
    toast({
      title: r.resultado.replay ? "Negociação já estava registrada" : "Negociação registrada",
      description: `Venda ${pedidoId} · usado ${d.protocolo} em avaliação (fora do estoque vendável).`,
    })
    try { localStorage.removeItem(DRAFT_KEY(storeId)) } catch { /* ignore */ }
    setCart([])
    setProductQuery("")
    setShowProductDropdown(false)
    setDiscountReais(0)
    setSelectedCliente(null)
    setClienteQuery("")
    setExpandedLineId(null)
    setOrigemOrcamento(false)
    setRetroativa(RETROATIVA_FORM_VAZIA)
    setShowRetroativa(false)
    setObservacaoGeral("")
    setEnderecoEntrega(EMPTY_ENDERECO)
    setShowEnderecoForm(false)
  }

  const canFinalize = selectedCliente !== null && cart.length > 0 && total > 0 && (caixa.isOpen || modoPagamentoExistente)

  // Garantias por item: linhas do editor = índice do carrinho (saleLines é 1:1 com o carrinho; o
  // `lineIndex` ENVIADO é remapeado por `lineId` em `buildComercialPayload`).
  const inicioGarantia = inicioGarantiaPrevia(retroativa, new Date())
  const garantiasPrevias = previaGarantias(
    cart.map((l) => ({ ...comercialLine(l), descricao: l.name })),
    inicioGarantia,
  )
  const garantiasValor = cart.flatMap((l, i) => (l.garantia && !l.device ? [{ lineIndex: i, ...l.garantia }] : []))
  function alterarGarantias(next: ReadonlyArray<GarantiaLinha & { lineIndex: number }>) {
    setCart((prev) => prev.map((l, i) => {
      if (l.device) return l.garantia ? { ...l, garantia: undefined } : l
      const item = next.find((g) => g.lineIndex === i)
      if (!item) return l.garantia ? { ...l, garantia: undefined } : l
      const { lineIndex: _idx, ...garantia } = item
      // Item recém-ligado: a garantia contratual legada da linha (`detail.garantiaDias`) vira o padrão.
      if (!l.garantia && garantia.contratualDias === 0) {
        return { ...l, garantia: { ...garantia, contratualDias: garantiaInicialDaLinha(l.detail?.garantiaDias).contratualDias } }
      }
      return { ...l, garantia }
    }))
  }

  // Chips da tela (antes do pagamento): crediário/cartão/misto só se definem no modal de pagamento.
  const rotulosTela = rotulosCaracteristicas(derivarCaracteristicas({
    cart: cart.map(comercialLine),
    payments: [],
    retroativa: retroativa.ativa,
    origemOrcamento,
  }))
  const brindesNoCarrinho = cart.filter((l) => l.brinde).length
  const retroLimites = limitesRetroativa(new Date(), limiteDiasRetroativa)
  const retroValidacao = retroativa.ativa
    ? validarRetroativa(retroativa, new Date(), limiteDiasRetroativa, { temAparelho: cart.some((l) => !!l.device), totalVenda: total })
    : null

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden">

      {/* ── Header ── */}
      <div className="shrink-0 border-b border-border bg-background">
        <div className="flex items-center gap-2 px-4 py-2.5">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={handleBack}
            aria-label="Voltar"
            className="h-9 w-9 shrink-0 text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-5 w-5" />
          </Button>

          <div className="flex min-w-0 flex-1 items-center gap-2">
            <ShieldCheck className="h-5 w-5 shrink-0 text-primary" />
            <div className="min-w-0">
              <p className="text-sm font-bold leading-tight text-foreground">
                Venda Completa Enterprise
              </p>
              <p className="truncate text-[11px] text-muted-foreground">
                {selectedCliente
                  ? `${selectedCliente.name} · Op: ${operatorLabel}`
                  : `Op: ${operatorLabel} — Identifique o cliente`}
              </p>
            </div>
          </div>

          {cart.length > 0 && (
            <Badge variant="secondary" className="shrink-0 tabular-nums">
              {cart.reduce((s, l) => s + l.qty, 0)}{" "}
              {cart.reduce((s, l) => s + l.qty, 0) === 1 ? "item" : "itens"}
            </Badge>
          )}

          {!caixa.isOpen && (
            <Badge variant="destructive" className="shrink-0 text-[10px]">
              Caixa fechado
            </Badge>
          )}

          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => setHelpOpen(true)}
            className="h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground"
            title="Atalhos de teclado [END]"
          >
            <HelpCircle className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {/* Barra de caixa compartilhada: abertura/fechamento/sangria/suprimento +
          status visual + badge de pendências (paridade com Clássico/Assistência). */}
      <CaixaStatusBar variant="pdv" />

      {/* ── Body: esquerda scrollável + sidebar direita fixa ── */}
      <div className="flex min-h-0 flex-1 overflow-hidden">

        {/* ── Coluna esquerda ── */}
        <div className="min-w-0 flex-1 overflow-y-auto">
          <div className="divide-y divide-border">

            {/* ── CLIENTE ── */}
            <section className="bg-background px-4 py-4">
              <div className="mb-2 flex items-center gap-1.5">
                <User className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Cliente <span className="text-destructive">*</span>
                </span>
              </div>

              {selectedCliente ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between rounded-xl border border-primary/30 bg-primary/5 px-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-foreground">
                        {selectedCliente.name}
                      </p>
                      <p className="truncate text-xs text-muted-foreground">
                        {[selectedCliente.phone?.trim() || null, selectedCliente.email?.trim() || null]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => {
                        setSelectedCliente(null)
                        setClienteQuery("")
                        setEnderecoEntrega(EMPTY_ENDERECO)
                        setShowEnderecoForm(false)
                        setTimeout(() => clienteInputRef.current?.focus(), 50)
                      }}
                      className="ml-2 h-7 w-7 shrink-0 text-muted-foreground hover:text-destructive"
                    >
                      <X className="h-4 w-4" />
                    </Button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowEnderecoForm((o) => !o)}
                    className="flex w-full items-center justify-between rounded-lg border border-border bg-secondary px-2.5 py-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted/70"
                  >
                    <span className="flex items-center gap-1.5">
                      <MapPin className="h-3.5 w-3.5" />
                      Endereço de entrega
                      {Object.values(enderecoEntrega).some((v) => v.trim() !== "") && (
                        <span className="h-1.5 w-1.5 rounded-full bg-primary" />
                      )}
                    </span>
                    {showEnderecoForm ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                  </button>

                  {showEnderecoForm && (
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                      {(
                        [
                          { key: "cep",        label: "CEP",        placeholder: "00000-000", maxLength: 9,         colSpan: "" },
                          { key: "numero",     label: "Número",     placeholder: "Nº",        maxLength: undefined, colSpan: "" },
                          { key: "logradouro", label: "Logradouro", placeholder: "Rua, Av…",  maxLength: undefined, colSpan: "col-span-2 sm:col-span-3" },
                          { key: "bairro",     label: "Bairro",     placeholder: "Bairro",    maxLength: undefined, colSpan: "" },
                          { key: "cidade",     label: "Cidade",     placeholder: "Cidade",    maxLength: undefined, colSpan: "" },
                          { key: "uf",         label: "UF",         placeholder: "SP",        maxLength: 2,         colSpan: "" },
                        ] as { key: keyof EnderecoEntrega; label: string; placeholder: string; maxLength?: number; colSpan: string }[]
                      ).map(({ key, label, placeholder, maxLength, colSpan }) => (
                        <div key={key} className={cn("space-y-1", colSpan)}>
                          <Label className="text-[11px] text-muted-foreground">{label}</Label>
                          <Input
                            placeholder={placeholder}
                            value={enderecoEntrega[key]}
                            maxLength={maxLength}
                            onChange={(e) =>
                              setEnderecoEntrega((prev) => ({
                                ...prev,
                                [key]: key === "uf" ? e.target.value.toUpperCase().slice(0, 2) : e.target.value,
                              }))
                            }
                            className="h-8 border-border bg-background text-xs"
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="relative">
                  <div className="relative">
                    <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    {clienteLoading && (
                      <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" />
                    )}
                    <Input
                      ref={clienteInputRef}
                      placeholder="Nome, CPF ou telefone… [F2]"
                      value={clienteQuery}
                      disabled={!customerSearchEnabled}
                      onChange={(e) => {
                        if (!customerSearchEnabled) return
                        setClienteQuery(e.target.value)
                        setShowClienteDropdown(true)
                      }}
                      onFocus={() => { if (clienteQuery.trim()) setShowClienteDropdown(true) }}
                      onBlur={() => setTimeout(() => setShowClienteDropdown(false), 200)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") { setShowClienteDropdown(false); setClienteQuery("") }
                        if (e.key === "Enter" && clienteResultados.length > 0) {
                          e.preventDefault()
                          const c = clienteResultados[0]!
                          setSelectedCliente(c)
                          setClienteQuery("")
                          setShowClienteDropdown(false)
                          setTimeout(() => productInputRef.current?.focus(), 80)
                        }
                      }}
                      className="h-10 border-border bg-secondary pl-9 pr-9 text-sm"
                    />
                  </div>
                  {showClienteDropdown && (clienteResultados.length > 0 || clienteLoading) && (
                    <div className="absolute z-50 mt-1 w-full overflow-hidden rounded-md border border-border bg-card shadow-lg">
                      {clienteLoading && clienteResultados.length === 0 ? (
                        <div className="flex items-center gap-2 px-4 py-3 text-sm text-muted-foreground">
                          <Loader2 className="h-4 w-4 animate-spin" /> Buscando…
                        </div>
                      ) : (
                        clienteResultados.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            className="flex w-full items-center gap-3 border-b border-border px-4 py-2.5 text-left last:border-0 hover:bg-secondary"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              setSelectedCliente(c)
                              setClienteQuery("")
                              setShowClienteDropdown(false)
                              setTimeout(() => productInputRef.current?.focus(), 80)
                            }}
                          >
                            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                              <User className="h-3.5 w-3.5" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-medium text-foreground">{c.name}</p>
                              <p className="truncate text-xs text-muted-foreground">{c.phone ?? ""}</p>
                            </div>
                          </button>
                        ))
                      )}
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* ── ITENS: busca + tabela ERP ── */}
            <section className="bg-background px-4 py-4">
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <Receipt className="h-3.5 w-3.5 text-muted-foreground" />
                  <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Itens
                  </span>
                  {cart.length > 0 && (
                    <Badge variant="secondary" className="text-[10px] tabular-nums">
                      {cart.length} linha{cart.length !== 1 ? "s" : ""}
                    </Badge>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  {aparelhosHabilitado && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 gap-1 px-2 text-xs"
                      onClick={() => setAparelhoDialog({ open: true, produtoId: null })}
                      title="Adicionar aparelho pelo IMEI, com garantia"
                    >
                      <Smartphone className="h-3.5 w-3.5" />
                      Adicionar aparelho
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1 px-2 text-xs"
                    onClick={() => openItemAvulso(null)}
                    title="Item avulso — venda de balcão sem cadastro [INS]"
                  >
                    <PlusCircle className="h-3.5 w-3.5" />
                    Item avulso
                    <kbd className="ml-0.5 rounded border border-border bg-muted px-1 py-0.5 font-mono text-[9px] text-muted-foreground">INS</kbd>
                  </Button>
                  {heldSalesEnabled ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 gap-1 px-2 text-xs"
                    onClick={() => setShowVendaEsperaModal(true)}
                    title="Vendas em espera — suspender/retomar [F7]"
                  >
                    <PauseCircle className="h-3.5 w-3.5" />
                    Em espera
                    {heldSales.length > 0 && (
                      <Badge variant="secondary" className="ml-0.5 h-4 px-1 text-[9px] tabular-nums">
                        {heldSales.length}
                      </Badge>
                    )}
                  </Button>
                  ) : null}
                  {cart.length > 0 && (
                    <button
                      type="button"
                      className="ml-1 text-xs text-muted-foreground transition-colors hover:text-destructive"
                      onClick={() => handleClearAllSale()}
                    >
                      Limpar tudo
                    </button>
                  )}
                </div>
              </div>

              {/* Busca de produto */}
              <div className="relative mb-3">
                <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  ref={productInputRef}
                  placeholder="Adicionar: nome, SKU ou código de barras… [F3]"
                  value={productQuery}
                  onChange={(e) => {
                    // Digitação nova (scan ou busca manual) encerra na hora o aviso inline anterior.
                    scanFeedback.dismiss()
                    setProductQuery(e.target.value)
                    setShowProductDropdown(true)
                  }}
                  aria-invalid={!!scanFeedback.inline.code || undefined}
                  onFocus={() => { if (productQuery.trim()) setShowProductDropdown(true) }}
                  onBlur={() => setTimeout(() => setShowProductDropdown(false), 200)}
                  onKeyDown={async (e) => {
                    if (e.key === "Enter") {
                      e.preventDefault()
                      const raw = productQuery.trim()
                      if (!raw) return
                      // Novo Enter encerra na hora o aviso do bipe anterior.
                      scanFeedback.dismiss()
                      const parsed = parsePdvScanPrefix(raw)
                      const exact = findPdvProductByScan(parsed.query, products)
                      if (exact) {
                        addToCart(exact)
                        setShowProductDropdown(false)
                        setProductQuery("")
                        return
                      }
                      if (filteredProducts.length === 1) {
                        addToCart(filteredProducts[0]!)
                        setShowProductDropdown(false)
                        setProductQuery("")
                        return
                      }
                      if (filteredProducts.length > 1) {
                        setShowProductDropdown(true)
                        toast({ title: "Vários produtos", description: `Mais de um item para "${parsed.query}". Selecione na lista abaixo.` })
                        return
                      }
                      // Miss local → catálogo INTEIRO da loja (snapshot pode estar defasado),
                      // igual ao PDV Assistência/Clássico. Isolamento multi-loja no servidor.
                      // Código: consome o campo ANTES do await — um 2º Enter (CR+LF, tecla repetida)
                      // encontra o campo vazio e não repete a busca nem duplica o item.
                      // Pesquisa manual (com espaço / só letras) nunca é apagada sozinha.
                      const scanLike = isPdvScanLikeQuery(parsed.query)
                      if (scanLike) setProductQuery("")
                      const remote = await lookupPdvScanRemote({ code: parsed.query, storeId, setInventory })
                      if (remote.kind === "single") {
                        addToCart(remote.product)
                        setShowProductDropdown(false)
                        setProductQuery("")
                        return
                      }
                      if (remote.kind === "multiple") {
                        if (scanLike) setProductQuery(raw)
                        setShowProductDropdown(true)
                        toast({ title: "Vários produtos", description: `Mais de um item para "${parsed.query}". Refine a busca.` })
                        return
                      }
                      scanFeedback.notify(parsed.query, {
                        suggestAvulso: scanLike && scanUnregisteredPolicy.showInsertHint,
                      })
                      // GOAL 007 — política por loja só age APÓS o fluxo determinar PRODUTO
                      // NÃO ENCONTRADO (match exato, parciais e busca textual nunca chegam aqui).
                      // Miss de busca textual invalida o contexto do último código SCAN-like.
                      missedScanCodeRef.current = scanLike ? parsed.query : null
                      // Autoabertura (modo C) SÓ para scan-like; miss de busca textual nunca abre modal.
                      if (scanLike && scanUnregisteredPolicy.autoOpenAvulso && !hasBlockingPdvDialog()) {
                        // Modo C: Item Avulso UMA vez por scan, código como contexto.
                        setShowProductDropdown(false)
                        openItemAvulso(parsed.query)
                        return
                      }
                      queueMicrotask(() => productInputRef.current?.focus())
                    }
                    if (e.key === "Escape") { setShowProductDropdown(false); setProductQuery(""); scanFeedback.dismiss() }
                  }}
                  className={`h-10 border bg-secondary pl-9 text-sm ${
                    scanFeedback.inline.code
                      ? "border-destructive/70 focus:border-destructive/70 focus:ring-destructive/25"
                      : "border-border"
                  }`}
                />

                {/* Aviso INLINE (GOAL 006): sobrepõe o próprio campo; input segue vazio e focado. */}
                <PdvScanInlineNotFound feedback={scanFeedback.inline} className="rounded-md pl-9 text-sm" />

                {showProductDropdown && filteredProducts.length > 0 && (
                  <div className="absolute z-40 mt-1 w-full overflow-hidden rounded-md border border-border bg-card shadow-lg">
                    <div className="max-h-60 overflow-y-auto">
                      {filteredProducts.map((p) => {
                        const isService = p.category === "Servicos"
                        const outOfStock = !isService && p.stock <= 0
                        const lowStock = !isService && !outOfStock && p.stock <= 5
                        return (
                          <button
                            key={p.id}
                            type="button"
                            disabled={outOfStock}
                            className="flex w-full items-center justify-between border-b border-border px-3 py-2 text-left last:border-0 hover:bg-secondary disabled:cursor-not-allowed disabled:opacity-50"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => addToCart(p)}
                          >
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-medium text-foreground">{p.name}</p>
                              <p className="text-[10px] text-muted-foreground">
                                {p.codigo ?? p.sku ?? ""}
                                {outOfStock ? " · Sem estoque" : lowStock ? ` · Baixo: ${p.stock} un` : ""}
                              </p>
                            </div>
                            <div className="ml-3 shrink-0 text-right">
                              <p className="text-xs font-bold tabular-nums text-primary">{brl(p.price)}</p>
                              <p className={cn("text-[10px]", outOfStock ? "text-destructive/70" : lowStock ? "text-amber-500" : "text-muted-foreground")}>
                                {isService ? "Serviço" : `${p.stock} un`}
                              </p>
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}

                {showProductDropdown && productQuery.trim() && products.length > 0 && filteredProducts.length === 0 && (
                  <div className="absolute z-40 mt-1 w-full rounded-md border border-border bg-card px-3 py-3 shadow-lg">
                    <p className="text-xs text-muted-foreground">
                      Nenhum resultado para &ldquo;{productQuery}&rdquo;
                    </p>
                  </div>
                )}
              </div>

              {products.length === 0 && !productQuery && cart.length === 0 && (
                <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border py-8 text-center">
                  <PackageSearch className="mb-1.5 h-6 w-6 text-muted-foreground/40" />
                  <p className="text-xs font-medium text-muted-foreground">Nenhum produto cadastrado</p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground/60">Cadastre itens no módulo Estoque</p>
                </div>
              )}

              {cart.length === 0 && products.length > 0 ? (
                <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border py-10 text-center">
                  <PackageSearch className="mb-2 h-8 w-8 text-muted-foreground/40" />
                  <p className="text-sm font-medium text-muted-foreground">Nenhum item adicionado</p>
                  <p className="mt-0.5 text-xs text-muted-foreground/60">Busque um produto acima</p>
                </div>
              ) : cart.length > 0 ? (
                <div className="overflow-x-auto rounded-xl border border-border">
                  <table className="w-full min-w-[680px] text-xs">
                    <thead>
                      <tr className="border-b border-border bg-muted/40">
                        <th className="w-8 px-2 py-2 text-right text-[10px] font-semibold text-muted-foreground">#</th>
                        <th className="w-24 px-2 py-2 text-left text-[10px] font-semibold text-muted-foreground">CÓDIGO</th>
                        <th className="px-2 py-2 text-left text-[10px] font-semibold text-muted-foreground">DESCRIÇÃO</th>
                        <th className="w-12 px-2 py-2 text-center text-[10px] font-semibold text-muted-foreground">UNID</th>
                        <th className="w-20 px-2 py-2 text-center text-[10px] font-semibold text-muted-foreground">QTD</th>
                        <th className="w-24 px-2 py-2 text-right text-[10px] font-semibold text-muted-foreground">UNIT</th>
                        <th className="w-[72px] px-2 py-2 text-center text-[10px] font-semibold text-muted-foreground">DESC%</th>
                        <th className="w-24 px-2 py-2 text-right text-[10px] font-semibold text-muted-foreground">TOTAL</th>
                        <th className={cn("px-2 py-2", brindesOperacional || brindesNoCarrinho > 0 ? "w-20" : "w-14")} />
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {cart.map((line, idx) => {
                        const isExpanded = expandedLineId === line.lineId
                        const hasDetail = line.detail && Object.values(line.detail).some(Boolean)
                        const lineTotal = line.price * line.qty * (1 - line.discountPct / 100)
                        return (
                          <>
                            <tr key={line.lineId} className="bg-card">
                              <td className="px-2 py-2.5 text-right tabular-nums text-muted-foreground">{idx + 1}</td>
                              <td className="px-2 py-2.5">
                                <span className="font-mono text-[10px] text-muted-foreground">{line.codigo || "—"}</span>
                              </td>
                              <td className="px-2 py-2.5">
                                <p className="font-medium leading-tight text-foreground">
                                  {line.name}
                                  {line.brinde && (
                                    <Badge variant="secondary" className="ml-1.5 h-4 gap-0.5 px-1 align-middle text-[9px]">
                                      <Gift className="h-2.5 w-2.5" />Brinde
                                    </Badge>
                                  )}
                                </p>
                                {line.device && (
                                  <p className="mt-0.5 text-[10px] text-muted-foreground">
                                    <span className="font-mono">{line.device.aparelho.imei1 || line.device.aparelho.serial}</span>
                                    {" · "}90 d legais{line.device.deviceSale.contratualDias > 0 ? ` + ${line.device.deviceSale.contratualDias} d contratuais` : ""}
                                  </p>
                                )}
                                {line.imeiPendente && (
                                  <p className="mt-0.5 text-[10px] text-muted-foreground">
                                    IMEI pendente{" · "}90 d legais{line.imeiPendente.contratualDias ? ` + ${line.imeiPendente.contratualDias} d contratuais` : line.imeiPendente.contratualDias === 0 ? "" : " + padrão da loja"}
                                  </p>
                                )}
                                {!line.device && hasDetail && (
                                  <p className="mt-0.5 text-[10px] text-muted-foreground">
                                    {[
                                      line.detail?.imei ? `IMEI: ${line.detail.imei}` : null,
                                      line.detail?.garantiaDias ? `${line.detail.garantiaDias}d gar.` : null,
                                    ].filter(Boolean).join(" · ")}
                                  </p>
                                )}
                              </td>
                              <td className="px-2 py-2.5 text-center text-muted-foreground">{line.unid}</td>
                              <td className="px-2 py-2.5 text-center">
                                <input
                                  type="number"
                                  min={1}
                                  aria-label={`Quantidade de ${line.name}`}
                                  disabled={!!line.device}
                                  value={line.qty}
                                  onChange={(e) => {
                                    const v = parseInt(e.target.value, 10)
                                    if (!isNaN(v)) updateQtyDirect(line.lineId, v)
                                  }}
                                  className="w-14 rounded border border-border bg-background px-1.5 py-0.5 text-center text-xs font-bold tabular-nums text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                                />
                              </td>
                              <td className="px-2 py-2.5 text-right tabular-nums text-muted-foreground">
                                {line.brinde && (
                                  <span className="mr-1 text-[10px] line-through">{brl(line.brinde.precoOriginal)}</span>
                                )}
                                {brl(line.price)}
                              </td>
                              <td className="px-2 py-2.5 text-center">
                                <div className="flex items-center justify-center gap-0.5">
                                  <input
                                    type="number"
                                    min={0}
                                    max={100}
                                    step={0.5}
                                    placeholder="0"
                                    aria-label={`Desconto de ${line.name}`}
                                    value={line.discountPct === 0 ? "" : line.discountPct}
                                    disabled={!discountsEnabled || !!line.brinde}
                                    readOnly={!discountsEnabled || !!line.brinde}
                                    onChange={(e) => updateLineDiscountPct(line.lineId, parseFloat(e.target.value))}
                                    className="w-12 rounded border border-border bg-background px-1 py-0.5 text-center text-xs tabular-nums text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                                  />
                                  <span className="text-[10px] text-muted-foreground">%</span>
                                </div>
                              </td>
                              <td className={cn(
                                "px-2 py-2.5 text-right tabular-nums font-semibold",
                                line.discountPct > 0 ? "text-amber-600 dark:text-amber-400" : "text-foreground",
                              )}>
                                {brl(lineTotal)}
                              </td>
                              <td className="px-2 py-2.5">
                                <div className="flex items-center justify-end gap-1">
                                  {(line.brinde || (brindesOperacional && linhaPodeSerBrinde(comercialLine(line)))) && (
                                    <button
                                      type="button"
                                      onClick={() => toggleBrinde(line.lineId)}
                                      aria-pressed={!!line.brinde}
                                      aria-label={line.brinde ? `Cobrar ${line.name} (desfazer brinde)` : `Marcar ${line.name} como brinde`}
                                      title={line.brinde ? "Desfazer brinde (volta o preço original)" : "Brinde — entregar sem cobrança"}
                                      className={cn(
                                        "flex h-6 w-6 items-center justify-center rounded border transition-colors",
                                        line.brinde
                                          ? "border-primary bg-primary/10 text-primary"
                                          : "border-border bg-background text-muted-foreground hover:bg-secondary",
                                      )}
                                    >
                                      <Gift className="h-3 w-3" />
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => setExpandedLineId(isExpanded ? null : line.lineId)}
                                    className={cn(
                                      "flex h-6 w-6 items-center justify-center rounded border transition-colors",
                                      isExpanded
                                        ? "border-primary bg-primary/10 text-primary"
                                        : hasDetail
                                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-500"
                                          : "border-border bg-background text-muted-foreground hover:bg-secondary",
                                    )}
                                  >
                                    {isExpanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => removeFromCart(line.lineId)}
                                    className="flex h-6 w-6 items-center justify-center rounded border border-border bg-background text-muted-foreground transition-colors hover:border-destructive/50 hover:bg-destructive/10 hover:text-destructive"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                            {line.brinde && (
                              <tr key={`${line.lineId}-brinde`} className="bg-muted/30">
                                <td colSpan={9} className="px-3 py-2">
                                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                                    <Label htmlFor={`brinde-motivo-${line.lineId}`} className="flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
                                      <Gift className="h-3 w-3" />Motivo do brinde <span className="text-destructive">*</span>
                                    </Label>
                                    <Input
                                      id={`brinde-motivo-${line.lineId}`}
                                      placeholder="Ex.: cortesia na compra do aparelho"
                                      value={line.brinde.motivo}
                                      maxLength={BRINDE_MOTIVO_MAX}
                                      onChange={(e) => updateBrindeMotivo(line.lineId, e.target.value)}
                                      aria-invalid={line.brinde.motivo.trim().length < 3 || undefined}
                                      className="h-7 min-w-0 flex-1 border-border bg-background text-xs"
                                    />
                                    {cart.some((x) => x.device || x.imeiPendente) && (
                                      <>
                                        <Label htmlFor={`brinde-aparelho-${line.lineId}`} className="shrink-0 text-[11px] text-muted-foreground">Cortesia do aparelho</Label>
                                        <select
                                          id={`brinde-aparelho-${line.lineId}`}
                                          value={line.brinde.aparelhoLineId ?? ""}
                                          onChange={(e) => updateBrindeAparelho(line.lineId, e.target.value)}
                                          className="h-7 min-w-0 max-w-56 rounded-md border border-border bg-background px-2 text-xs"
                                        >
                                          <option value="">Da venda (sem aparelho)</option>
                                          {cart.filter((x) => x.device || x.imeiPendente).map((x, n) => (
                                            <option key={x.lineId} value={x.lineId}>{`#${n + 1} ${x.name}${x.imeiPendente ? " · IMEI pendente" : ""}`}</option>
                                          ))}
                                        </select>
                                      </>
                                    )}
                                    <span className="text-[10px] text-muted-foreground">Sai do estoque pelo custo, sem receita.</span>
                                  </div>
                                </td>
                              </tr>
                            )}
                            {isExpanded && line.device && (
                              <tr key={`${line.lineId}-device`} className="bg-muted/30">
                                <td colSpan={9} className="px-3 py-3">
                                  <CoberturaRegua dataEntrega={line.device.deviceSale.dataEntrega ?? new Date().toISOString().slice(0, 10)} contratualDias={line.device.deviceSale.contratualDias} />
                                  <p className="mt-2 text-[11px] text-muted-foreground">Para trocar a unidade ou a garantia, remova a linha e adicione o aparelho de novo.</p>
                                </td>
                              </tr>
                            )}
                            {isExpanded && !line.device && (
                              <tr key={`${line.lineId}-detail`} className="bg-muted/30">
                                <td colSpan={9} className="px-3 py-3">
                                  <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                                    Dados do produto
                                  </p>
                                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                                    <div className="space-y-1">
                                      <Label className="text-[11px] text-muted-foreground">IMEI</Label>
                                      <Input
                                        placeholder="000000000000000"
                                        value={line.detail?.imei ?? ""}
                                        onChange={(e) => updateLineDetail(line.lineId, { imei: e.target.value })}
                                        className="h-8 border-border bg-background text-xs"
                                        maxLength={15}
                                      />
                                    </div>
                                    <div className="space-y-1">
                                      <Label className="text-[11px] text-muted-foreground">Nº de Série</Label>
                                      <Input
                                        placeholder="SN-…"
                                        value={line.detail?.serial ?? ""}
                                        onChange={(e) => updateLineDetail(line.lineId, { serial: e.target.value })}
                                        className="h-8 border-border bg-background text-xs"
                                      />
                                    </div>
                                    <div className="space-y-1">
                                      <Label className="text-[11px] text-muted-foreground">Garantia (dias)</Label>
                                      <Input
                                        type="number"
                                        min={0}
                                        max={3650}
                                        placeholder="90"
                                        value={line.detail?.garantiaDias !== undefined ? String(line.detail.garantiaDias) : ""}
                                        onChange={(e) =>
                                          updateLineDetail(line.lineId, {
                                            garantiaDias: e.target.value ? Math.max(0, parseInt(e.target.value, 10)) : undefined,
                                          })
                                        }
                                        className="h-8 border-border bg-background text-xs"
                                      />
                                    </div>
                                    <div className="space-y-1">
                                      <Label className="text-[11px] text-muted-foreground">Observação</Label>
                                      <Input
                                        placeholder="Obs. do item…"
                                        value={line.detail?.observacao ?? ""}
                                        onChange={(e) => updateLineDetail(line.lineId, { observacao: e.target.value })}
                                        className="h-8 border-border bg-background text-xs"
                                      />
                                    </div>
                                  </div>
                                  {hasDetail && (
                                    <div className="mt-2 flex items-center gap-1.5 rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-2 py-1.5">
                                      <Check className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                                      <p className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                                        Dados registrados — serão salvos no cupom e no sistema
                                      </p>
                                    </div>
                                  )}
                                </td>
                              </tr>
                            )}
                          </>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </section>

            {/* ── DADOS DA VENDA ── */}
            <section className="bg-background px-4 py-4">
              <div className="mb-2 flex items-center gap-1.5">
                <FileText className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Dados da Venda
                </span>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="min-w-0 space-y-1.5">
                  <p className="text-[11px] font-medium text-muted-foreground">Características</p>
                  {/* Derivadas e não excludentes: a venda pode ser a prazo E com garantia E com brinde. */}
                  <div className="flex min-w-0 flex-wrap gap-1.5" aria-live="polite">
                    {rotulosTela.length > 0 ? rotulosTela.map((label) => (
                      <Badge key={label} variant="secondary" className="text-[10px]">{label}</Badge>
                    )) : (
                      <Badge variant="outline" className="text-[10px] text-muted-foreground">Venda comum</Badge>
                    )}
                  </div>
                  <p className="text-[10px] text-muted-foreground">
                    A prazo (crediário da loja), cartão de crédito e pagamento misto vêm das formas de pagamento.
                  </p>
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-card px-2.5 py-1.5">
                    <Label htmlFor="venda-origem-orcamento" className="text-xs text-foreground">Originada de orçamento</Label>
                    <Switch
                      id="venda-origem-orcamento"
                      checked={origemOrcamento}
                      onCheckedChange={(v) => setOrigemOrcamento(v === true)}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="space-y-1">
                    <Label className="text-[11px] text-muted-foreground">Observação geral</Label>
                    <Input
                      placeholder="Observação para esta venda…"
                      value={observacaoGeral}
                      onChange={(e) => setObservacaoGeral(e.target.value)}
                      className="h-8 border-border bg-secondary text-xs"
                    />
                  </div>
                  <div className="flex items-center justify-between rounded-lg border border-border bg-card px-2.5 py-1.5 text-[11px] text-muted-foreground">
                    <span>Operador</span>
                    <span className="font-medium text-foreground">{operatorLabel}</span>
                  </div>
                </div>
              </div>

              {/* ── Data efetiva (venda retroativa) — recurso `sales.retroactive` + gerente ── */}
              {retroativaDisponivel ? (
                <div className="mt-4 min-w-0 rounded-lg border border-border bg-card">
                  <button
                    type="button"
                    onClick={() => setShowRetroativa((o) => !o)}
                    aria-expanded={showRetroativa}
                    className="flex w-full items-center justify-between px-2.5 py-2 text-xs text-muted-foreground transition-colors hover:bg-secondary"
                  >
                    <span className="flex items-center gap-1.5">
                      <CalendarClock className="h-3.5 w-3.5" />
                      Data efetiva (venda retroativa)
                      {retroativa.ativa && <Badge variant="secondary" className="h-4 px-1 text-[9px]">Ativa</Badge>}
                    </span>
                    {showRetroativa ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                  </button>
                  {showRetroativa && (
                    <div className="space-y-3 border-t border-border px-2.5 py-3">
                      <div className="flex items-center justify-between gap-2">
                        <Label htmlFor="venda-retroativa-ativa" className="text-xs text-foreground">
                          Registrar com data efetiva anterior a hoje
                        </Label>
                        <Switch
                          id="venda-retroativa-ativa"
                          checked={retroativa.ativa}
                          onCheckedChange={(v) => setRetroativa((r) => ({ ...r, ativa: v === true }))}
                        />
                      </div>
                      {retroativa.ativa && (
                        <>
                          <RetroativaModos
                            form={retroativa}
                            setForm={setRetroativa}
                            storeId={storeId}
                            temAparelho={cart.some((l) => !!l.device)}
                            total={total}
                            podeVerFinanceiro={podeVerFinanceiro}
                          />
                          <div className="grid gap-2 sm:grid-cols-2">
                            <div className="min-w-0 space-y-1">
                              <Label htmlFor="venda-retroativa-data" className="text-[11px] text-muted-foreground">
                                Data efetiva da venda <span className="text-destructive">*</span>
                              </Label>
                              <Input
                                id="venda-retroativa-data"
                                type="date"
                                min={retroLimites.minVenda}
                                max={retroLimites.ontem}
                                value={retroativa.dataEfetivaVenda}
                                onChange={(e) => setRetroativa((r) => ({ ...r, dataEfetivaVenda: e.target.value }))}
                                aria-invalid={(retroValidacao && !retroValidacao.ok && retroValidacao.field === "dataEfetivaVenda") || undefined}
                                className="h-8 border-border bg-background text-xs"
                              />
                              <p className="text-[10px] text-muted-foreground">Até {retroLimites.limiteDias} dias atrás.</p>
                            </div>
                            <div className="min-w-0 space-y-1">
                              <Label htmlFor="venda-retroativa-entrega" className="text-[11px] text-muted-foreground">
                                Entrega efetiva (opcional)
                              </Label>
                              <Input
                                id="venda-retroativa-entrega"
                                type="date"
                                min={retroativa.dataEfetivaVenda || retroLimites.minVenda}
                                max={retroLimites.hoje}
                                value={retroativa.dataEfetivaEntrega}
                                onChange={(e) => setRetroativa((r) => ({ ...r, dataEfetivaEntrega: e.target.value }))}
                                aria-invalid={(retroValidacao && !retroValidacao.ok && retroValidacao.field === "dataEfetivaEntrega") || undefined}
                                className="h-8 border-border bg-background text-xs"
                              />
                              <p className="text-[10px] text-muted-foreground">Sem data: igual à data da venda.</p>
                            </div>
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="venda-retroativa-justificativa" className="text-[11px] text-muted-foreground">
                              Justificativa <span className="text-destructive">*</span>
                            </Label>
                            <Textarea
                              id="venda-retroativa-justificativa"
                              rows={2}
                              maxLength={JUSTIFICATIVA_MAX}
                              placeholder="Por que a venda está sendo registrada depois?"
                              value={retroativa.justificativa}
                              onChange={(e) => setRetroativa((r) => ({ ...r, justificativa: e.target.value }))}
                              aria-invalid={(retroValidacao && !retroValidacao.ok && retroValidacao.field === "justificativa") || undefined}
                              className="min-h-0 border-border bg-background text-xs"
                            />
                            <p className={cn(
                              "text-right text-[10px] tabular-nums",
                              retroativa.justificativa.trim().length < JUSTIFICATIVA_MIN ? "text-destructive" : "text-muted-foreground",
                            )}>
                              {retroativa.justificativa.trim().length}/{JUSTIFICATIVA_MAX} (mínimo {JUSTIFICATIVA_MIN})
                            </p>
                          </div>
                          {retroValidacao && !retroValidacao.ok && (
                            <p className="text-[11px] font-medium text-destructive" role="alert">{retroValidacao.error}</p>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>
              ) : retroativa.ativa ? (
                // Rascunho com data efetiva, mas recurso/permissão indisponível agora: nunca some em silêncio.
                <div className="mt-4 flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-2.5 py-2">
                  <p className="min-w-0 text-[11px] text-destructive">
                    Data efetiva informada, mas a venda retroativa não está disponível para este usuário ou loja.
                  </p>
                  <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-xs" onClick={() => setRetroativa(RETROATIVA_FORM_VAZIA)}>
                    Remover data efetiva
                  </Button>
                </div>
              ) : null}

              {/* ── Garantias por item — recurso `sales.detailedWarranty` ── */}
              {garantiasOperacional && cart.length > 0 ? (
                <div className="mt-4 min-w-0 rounded-lg border border-border bg-card p-2.5" data-testid="venda-garantias-itens">
                  <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-foreground">
                    <ShieldCheck className="h-3.5 w-3.5 text-primary" />
                    Garantias por item
                  </p>
                  <GarantiasItensEditor
                    linhas={cart.map((l, i) => ({
                      lineIndex: i,
                      descricao: l.name,
                      tipo: comercialLine(l).isServico ? "servico" : "produto",
                      aparelho: !!l.device,
                    }))}
                    value={garantiasValor}
                    onChange={alterarGarantias}
                    dataEntrega={inicioGarantia}
                    disabled={isProcessing}
                  />
                </div>
              ) : !garantiasOperacional && cart.some((l) => l.garantia) ? (
                // Rascunho com garantia detalhada, mas recurso desligado agora: nunca some em silêncio.
                <div className="mt-4 flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-2.5 py-2">
                  <p className="min-w-0 text-[11px] text-destructive">
                    Há garantias detalhadas no carrinho, mas o recurso está desligado nesta unidade.
                  </p>
                  <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-xs"
                    onClick={() => setCart((prev) => prev.map((l) => (l.garantia ? { ...l, garantia: undefined } : l)))}>
                    Remover garantias
                  </Button>
                </div>
              ) : null}
            </section>

          </div>
        </div>

        {/* ── Sidebar direita: totais + finalizar ── */}
        <div className="flex w-72 shrink-0 flex-col overflow-hidden border-l border-border bg-background">

          <div className="flex-1 space-y-3 overflow-y-auto p-4">

            {/* Resumo de valores */}
            <div className="rounded-xl border border-border bg-card p-4">
              <p className="mb-3 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                Resumo
              </p>
              <div className="space-y-2">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-muted-foreground">Subtotal</span>
                  <span className="tabular-nums font-medium text-foreground">{brl(subtotal + totalPerLineDiscount)}</span>
                </div>
                {totalPerLineDiscount > 0 && (
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">Desc. por item</span>
                    <span className="tabular-nums text-amber-500">−{brl(totalPerLineDiscount)}</span>
                  </div>
                )}
                {totalPerLineDiscount > 0 && (
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-muted-foreground">Subtotal c/ desc.</span>
                    <span className="tabular-nums font-medium text-foreground">{brl(subtotal)}</span>
                  </div>
                )}
                <div className="space-y-1 pt-1">
                  <Label className="text-[11px] text-muted-foreground">Desconto global (R$)</Label>
                  <Input
                    type="number"
                    min={0}
                    placeholder="0,00"
                    value={discountReais || ""}
                    disabled={!discountsEnabled}
                    readOnly={!discountsEnabled}
                    onChange={(e) => {
                      if (!discountsEnabled) return
                      const v = parseFloat(e.target.value)
                      setDiscountReais(
                        applyDiscountIfEnabled(
                          discountsEnabled,
                          isNaN(v) ? 0 : Math.max(0, v),
                          discountReais,
                        ),
                      )
                    }}
                    className="h-8 border-border bg-background text-xs tabular-nums"
                  />
                </div>
                {discountReais > 0 && (
                  <div className="flex items-center justify-between text-xs text-amber-500">
                    <span>Desc. global</span>
                    <span className="tabular-nums">−{brl(discountReais)}</span>
                  </div>
                )}
                {impostoEstimado > 0 && (
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">Imposto estimado</span>
                    <span className="tabular-nums font-medium text-foreground">{brl(impostoEstimado)}</span>
                  </div>
                )}
                <div className="flex items-center justify-between border-t border-border pt-3">
                  <span className="text-base font-bold text-foreground">Total</span>
                  <span className="text-xl font-bold tabular-nums text-foreground">{brl(total)}</span>
                </div>
              </div>
            </div>

            {/* Resumo da venda */}
            <div className="rounded-xl border border-border bg-card p-3 text-xs text-muted-foreground">
              <div className="space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <span className="shrink-0">Tipo</span>
                  <span className="min-w-0 text-right font-medium text-foreground">
                    {rotulosTela.length > 0 ? rotulosTela.join(" · ") : "Venda comum"}
                  </span>
                </div>
                {brindesNoCarrinho > 0 && (
                  <div className="flex items-center justify-between">
                    <span>Brindes</span>
                    <Badge variant="secondary" className="h-4 gap-0.5 px-1 text-[9px] tabular-nums">
                      <Gift className="h-2.5 w-2.5" />{brindesNoCarrinho}
                    </Badge>
                  </div>
                )}
                {garantiasPrevias.length > 0 && (
                  <div className="min-w-0 space-y-1 border-t border-border pt-1.5" data-testid="resumo-garantias">
                    <span className="block">Garantias (prévia)</span>
                    {garantiasPrevias.map((g) => (
                      <p key={g.lineId} className="min-w-0 break-words text-[11px]">
                        <span className="font-medium text-foreground">{g.descricao}</span>: legal {g.legalDias} dias
                        {g.contratualFim ? ` · contratual até ${diaBr(g.contratualFim)}` : ""} · cobertura até{" "}
                        <span className="font-medium text-foreground">{diaBr(g.coberturaFim)}</span>
                      </p>
                    ))}
                  </div>
                )}
                {retroativa.ativa && retroativa.dataEfetivaVenda && (
                  <div className="flex items-center justify-between">
                    <span>Data efetiva</span>
                    <span className="font-medium text-foreground">{diaBr(retroativa.dataEfetivaVenda)}</span>
                  </div>
                )}
                <div className="flex items-center justify-between">
                  <span>Operador</span>
                  <span className="font-medium text-foreground">{operatorLabel}</span>
                </div>
                {cart.length > 0 && (
                  <div className="flex items-center justify-between">
                    <span>Linhas</span>
                    <span className="font-medium text-foreground">{cart.length}</span>
                  </div>
                )}
                <div className="flex items-center justify-between">
                  <span>Caixa</span>
                  <span className={cn("font-medium", caixa.isOpen ? "text-emerald-600 dark:text-emerald-400" : "text-destructive")}>
                    {caixa.isOpen ? "Aberto" : "Fechado"}
                  </span>
                </div>
                {customerStoreCredit > 0 && (
                  <div className="flex items-center justify-between">
                    <span>Crédito cliente</span>
                    <span className="font-medium text-emerald-600 dark:text-emerald-400">{brl(customerStoreCredit)}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Garantia dos aparelhos (régua de cobertura por unidade) */}
            {cart.some((l) => l.device) && (
              <div className="rounded-xl border border-border bg-card p-3">
                <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-foreground"><ShieldCheck className="h-3.5 w-3.5 text-primary" />Garantia dos aparelhos</p>
                <div className="space-y-3">
                  {cart.filter((l) => l.device).map((l) => (
                    <div key={l.lineId} className="min-w-0">
                      <p className="mb-1 truncate text-[11px] text-muted-foreground">{nomeLinhaAparelho(l.device!.aparelho)}</p>
                      <CoberturaRegua compact dataEntrega={l.device!.deviceSale.dataEntrega ?? new Date().toISOString().slice(0, 10)} contratualDias={l.device!.deviceSale.contratualDias} />
                    </div>
                  ))}
                </div>
                <p className="mt-2 text-[11px] text-muted-foreground">Ao finalizar: comprovante, termo de garantia e termo de entrega para assinatura.</p>
              </div>
            )}

            {/* Avisos */}
            {!selectedCliente && (
              <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 px-2.5 py-2">
                <p className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                  [F2] Selecione o cliente para continuar
                </p>
              </div>
            )}
            {cart.length === 0 && (
              <div className="rounded-lg border border-border bg-muted/30 px-2.5 py-2">
                <p className="text-[11px] text-muted-foreground">
                  Adicione produtos para finalizar.
                </p>
              </div>
            )}
            {!caixa.isOpen && !modoPagamentoExistente && (
              <div className="rounded-lg border border-destructive/20 bg-destructive/5 px-2.5 py-2">
                <p className="text-[11px] font-medium text-destructive">
                  Abra o caixa antes de registrar uma venda.
                </p>
              </div>
            )}
          </div>

          <div className="shrink-0 space-y-2 border-t border-border p-4">
            {tradeInOperacional && (
              <Button
                type="button"
                variant="outline"
                className="h-9 w-full min-w-0 text-xs"
                disabled={!canFinalize || isProcessing}
                onClick={() => setNegociacaoOpen(true)}
              >
                <Repeat className="mr-1.5 h-3.5 w-3.5 shrink-0" />
                <span className="truncate">Usado como parte do pagamento</span>
              </Button>
            )}
            <Button
              type="button"
              className="h-12 w-full rounded-xl bg-emerald-600 text-sm font-bold text-zinc-950 shadow-lg hover:bg-emerald-500 disabled:opacity-50"
              disabled={!canFinalize || isProcessing}
              onClick={handleClickFinalize}
            >
              <span>Finalizar Venda</span>
              <kbd className="ml-2 rounded border border-zinc-950/20 bg-zinc-950/10 px-1.5 py-0.5 font-mono text-[10px] font-medium">
                F1
              </kbd>
            </Button>
          </div>
        </div>
      </div>

      {/* ── Modal de pagamento (compartilhado: à vista / múltiplo / à prazo + entrada) ── */}
      <PaymentModal
        isOpen={isPaymentOpen}
        onClose={() => {
          if (!isProcessing) setIsPaymentOpen(false)
        }}
        cartSubtotal={subtotal}
        impostoEstimado={impostoEstimado}
        total={total}
        discountReais={discountReais}
        discountPercent={0}
        onDiscountReaisChange={(v) => {
          setDiscountReais(applyDiscountIfEnabled(discountsEnabled, v, discountReais))
        }}
        onDiscountPercentChange={(pct) => {
          const next = Math.max(0, Math.round(subtotal * (pct / 100) * 100) / 100)
          setDiscountReais(applyDiscountIfEnabled(discountsEnabled, next, discountReais))
        }}
        selectedCustomer={
          selectedCliente
            ? {
                id: selectedCliente.id,
                name: selectedCliente.name,
                cpf: (selectedCliente.document ?? "").trim(),
                phone: (selectedCliente.phone ?? "").trim(),
              }
            : null
        }
        customerStoreCredit={customerStoreCredit}
        cashierId={cashierId}
        onCustomerCpfUpdate={(id, cpf) =>
          setSelectedCliente((prev) => (prev && prev.id === id ? { ...prev, document: cpf } : prev))
        }
        onRequireCustomer={() => {
          if (customerSearchEnabled) clienteInputRef.current?.focus()
        }}
        discountsEnabled={discountsEnabled}
        storeCreditEnabled={storeCreditEnabled}
        allowMultiplePayments={multiplePaymentsEnabled}
        requireExplicitResult
        onConfirm={handleConfirmPayment}
      />

      {/* ── Modal de ajuda ── */}
      <Dialog open={helpOpen} onOpenChange={setHelpOpen}>
        <DialogContent className="max-w-md rounded-2xl border-border bg-card p-0">
          <DialogHeader className="border-b border-border px-5 py-3">
            <DialogTitle className="flex items-center gap-2 text-sm font-semibold">
              <HelpCircle className="h-4 w-4 text-primary" />
              Atalhos — Venda Completa Enterprise
            </DialogTitle>
          </DialogHeader>
          <div className="grid grid-cols-2 divide-x divide-border">
            <div className="p-4">
              <p className="mb-3 text-[10px] font-bold uppercase tracking-widest text-primary">Venda</p>
              <div className="space-y-2.5">
                {(
                  [
                    { key: "F1", label: "Finalizar venda" },
                    { key: "F2", label: "Buscar / limpar cliente" },
                    { key: "F3", label: "Foco no produto" },
                    { key: "INS", label: "Item avulso" },
                    { key: "F7", label: "Vendas em espera" },
                    { key: "↵",  label: "Bipe / 1º resultado" },
                  ] as const
                ).map(({ key, label }) => (
                  <div key={key} className="flex items-center justify-between gap-3">
                    <span className="text-xs text-muted-foreground">{label}</span>
                    <kbd className="shrink-0 rounded border border-primary/30 bg-primary/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-primary">
                      {key}
                    </kbd>
                  </div>
                ))}
              </div>
            </div>
            <div className="p-4">
              <p className="mb-3 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">Navegação</p>
              <div className="space-y-2.5">
                {(
                  [
                    { key: "END", label: "Esta ajuda" },
                    { key: "ESC", label: "Fechar modal" },
                  ] as const
                ).map(({ key, label }) => (
                  <div key={key} className="flex items-center justify-between gap-3">
                    <span className="text-xs text-muted-foreground">{label}</span>
                    <kbd className="shrink-0 rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[10px] font-bold text-muted-foreground">
                      {key}
                    </kbd>
                  </div>
                ))}
              </div>
            </div>
          </div>
          <div className="border-t border-border px-5 py-2.5">
            <p className="text-[11px] text-muted-foreground">F4, F5, F8, F9, F10 e F12: sem atalho nesta superfície. Pagamento múltiplo fica no modal. Escape também fecha as sugestões de entrada.</p>
            <p className="text-[11px] text-muted-foreground">
              Operador: <span className="font-medium text-foreground">{operatorLabel}</span>
            </p>
          </div>
        </DialogContent>
      </Dialog>

      {/* ── Item avulso (INSERT) ── */}
      <ItemAvulsoModal
        open={showItemAvulsoModal}
        initialCodigo={avulsoSeedCodigo}
        onOpenChange={(open) => {
          setShowItemAvulsoModal(open)
          // Cancelou/fechou: estado operacional limpo, sem código antigo na busca
          // e sem contexto transitório de scan (GOAL 007).
          if (!open) {
            setProductQuery("")
            scanFeedback.dismiss()
            missedScanCodeRef.current = null
            setAvulsoSeedCodigo(null)
          }
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          productInputRef.current?.focus()
        }}
        onConfirm={addItemAvulso}
        checkCodigoExistente={(codigo) => acharProdutoPorCodigoExato(products, codigo)}
      />

      {/* ── Acessório modelo/cor (mesmo contrato do Clássico) ── */}
      <SelecionarAcessorioDialog
        open={accessoryModelColorEnabled && accessoryProduct !== null}
        product={accessoryProduct}
        onCancel={() => setAccessoryProduct(null)}
        onConfirm={confirmAccessorySelection}
      />

      {/* ── Vendas em espera (F7) ── */}
      <VendaEsperaModal
        open={heldSalesEnabled && showVendaEsperaModal}
        onOpenChange={(open) => {
          if (!heldSalesEnabled && open) return
          setShowVendaEsperaModal(open)
        }}
        heldSales={heldSales}
        cartEmpty={cart.length === 0}
        onHold={handleHoldSale}
        onResume={handleResumeSale}
        onDiscard={handleDiscardHold}
      />

      {/* Avisos dos diálogos de aparelhos (sonner): a tela usa o toast shadcn, sem Toaster sonner próprio. */}
      {aparelhosHabilitado && <SonnerToaster position="top-center" richColors closeButton />}
      {destinoCadastro.dialogo}

      {/* ── Aparelho individualizado (IMEI + garantia) ── */}
      {aparelhosHabilitado && (
        <VendaAparelhoDialog
          open={aparelhoDialog.open}
          onOpenChange={(v) => setAparelhoDialog((d) => ({ ...d, open: v }))}
          storeId={storeId}
          produtoId={aparelhoDialog.produtoId}
          onVenderSemImei={(contratualDias) => {
            const modelo = products.find((p) => p.dbId === aparelhoDialog.produtoId)
            if (modelo) addToCart(modelo, { semImei: true, contratualDias })
          }}
          cliente={selectedCliente ? { id: selectedCliente.id, name: selectedCliente.name } : null}
          jaNoCarrinho={cart.flatMap((l) => (l.device ? [l.device.deviceSale.aparelhoId] : []))}
          onConfirm={(linha) => {
            const produto = inventory.find((i) => i.dbId === linha.produtoId)
            // Cadastro rápido com modelo NOVO: o produto acabou de nascer no servidor e ainda não está no
            // catálogo desta tela — recarrega; o efeito de reconciliação troca o id provisório pelo do catálogo.
            if (!produto) void refreshCatalogFromServer()
            setCart((prev) => [
              ...prev,
              {
                lineId: newPdvLineId(produto?.id ?? linha.produtoId),
                inventoryId: produto?.id ?? linha.produtoId,
                codigo: linha.aparelho.codigoInterno,
                name: linha.name,
                unid: "UN",
                price: linha.price,
                qty: 1,
                discountPct: 0,
                device: linha,
              },
            ])
          }}
        />
      )}
      {tradeInOperacional && (
        <NegociacaoUsadoDialog
          open={negociacaoOpen}
          onOpenChange={setNegociacaoOpen}
          storeId={storeId}
          cliente={selectedCliente ? { id: selectedCliente.id, name: selectedCliente.name, document: selectedCliente.document } : null}
          total={total}
          montarLinhas={linhasParaServidor}
          sessaoId={sessaoId ?? null}
          terminalId={readSelectedTerminal(storeId)?.id ?? null}
          bloqueio={bloqueioNegociacao}
          onConcluida={concluirNegociacao}
        />
      )}
      <DocumentosAparelhoDialog open={!!docsAparelhoPedido && !cupomOpen} onOpenChange={(v) => !v && setDocsAparelhoPedido(null)} storeId={storeId} pedidoId={docsAparelhoPedido} />
      <CentralDocumentosVenda open={!!docsVendaPedido && !cupomOpen} onOpenChange={(v) => !v && setDocsVendaPedido(null)} storeId={storeId} pedidoId={docsVendaPedido} />

      {/* ── Cupom não fiscal ── */}
      {cupomData && (
        <CupomNaoFiscal
          isOpen={cupomOpen}
          onClose={() => setCupomOpen(false)}
          data={cupomData}
          autoPrint={impressaoConfig.imprimirAutomatico}
          onAbrirDocumentos={cupomPedidoId && storeId && !docsAparelhoPedido ? () => setDocsVendaPedido(cupomPedidoId) : undefined}
        />
      )}
    </div>
  )
}
