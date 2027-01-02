/** Tipos compartilhados entre PDV (client) e rotas `/api/ops/vendas-*` (server). */

import type { DeviceSaleLineV1 } from "@/lib/aparelhos/device-sale-line"
import type { AccessorySelectionV1 } from "@/lib/acessorios/types"
import type { SaleLineItemType } from "@/lib/sale-line-classification"
import type { PixQrKind } from "@/lib/fiscal/payment/pix-qr-kind"
import type { StockDriftDetails } from "@/lib/estoque/stock-drift-reconcile"

export interface APrazoConfig {
  parcelas: number           // 1-24, default 1
  primeiroVencimento: string // DD/MM/YYYY
  intervalDias: number       // default 30
  /** Observação opcional do operador (persistida no payload do ContaReceberTitulo). */
  observacao?: string
}

export interface PaymentBreakdownFull {
  dinheiro: number
  pix: number
  cartaoDebito: number
  cartaoCredito: number
  carne: number
  /** Valor faturado “à prazo” (conta do cliente / título em Contas a Receber). */
  aPrazo: number
  creditoVale: number
}

export interface SaleLineRecord {
  inventoryId: string
  /**
   * Cuid do `Produto` (`InventoryItem.dbId`) no catálogo da loja no momento da venda.
   * Só em linhas `produto`. O servidor resolve por ele em vez do SKU (mutável).
   * Ausente em vendas antigas — elas seguem a resolução legada id|sku|barcode.
   */
  produtoId?: string
  name: string
  quantity: number
  unitPrice: number
  lineTotal: number
  qtyReturned?: number
  /** Produto, serviço real, item avulso ou linha originada de O.S. */
  itemType?: SaleLineItemType
  /**
   * `true` quando o item não veio do catálogo (Venda Avulsa via tecla INSERT no PDV).
   * Avulsos não baixam estoque e não exigem `Produto` resolvido no banco.
   * Persistido também em `Venda.payload.lines[]` para auditoria/relatórios.
   */
  isAvulso?: boolean
  /**
   * Custo unitário informado pelo operador no momento da venda avulsa.
   * Opcional: `null` ou ausente = custo desconhecido (não assumir lucro 100%).
   * Não há coluna `custoUnitario` em `ItemVenda` — o valor vive em `Venda.payload`.
   */
  custoUnitario?: number | null
  /**
   * Seleção de modelo/cor do acessório (PDV-ACESSORIOS-SELETOR-MODELO-COR-003).
   * Dado passivo/complementar: nunca participa de resolução de produto, estoque,
   * fiscal ou financeiro. Não há coluna dedicada em `ItemVenda` — persiste saneada
   * em `Venda.payload.lines[]`, mesmo padrão do `custoUnitario` acima.
   */
  accessorySelection?: AccessorySelectionV1
  /** Metadata do Serviço real preservada no snapshot da venda. */
  serviceId?: string
  serviceCategory?: string
  warrantyDays?: number
  serviceTerms?: string
  /**
   * Aparelho individualizado (OMNI-APARELHOS-ENDTOEND-001): unidade física + garantia escolhida.
   * O servidor revalida tudo dentro da transação da venda (lib/aparelhos/sale-hook.ts).
   */
  deviceSale?: DeviceSaleLineV1
  /** Aparelho por IMEI SEM a unidade (PDV-APARELHO-IMEI-OPCIONAL-001): prazo contratual pedido. */
  imeiPendente?: { contratualDias?: number }
}

export interface SaleRecord {
  /**
   * Número comercial exibido (`pedidoId` / VDA) depois da reconciliação.
   * No fluxo V2 offline, começa como referência provisória `PEND-…` — nunca um VDA inventado.
   */
  id: string
  /**
   * Identidade técnica estável da tentativa (UUID opaco). Única por loja.
   * Não é número comercial e não vai a recibo.
   */
  clientSaleId?: string
  /** `Venda.id` técnico devolvido pelo banco após persistência confirmada. */
  serverId?: string
  at: string
  lines: SaleLineRecord[]
  total: number
  /** Status da venda conforme coluna `Venda.status` no banco. Ausente = legado (tratar como concluida). */
  status?: "concluida" | "cancelada" | "parcialmente_devolvida" | "devolvida"
  /** Total de descontos aplicados na venda (quando persistido pelo PDV). */
  discountTotal?: number
  customerCpf?: string
  customerName?: string
  /** FK real para Cliente (cuid). Nulo em consumidor final ou vendas antigas. */
  clienteId?: string
  paymentBreakdown: PaymentBreakdownFull
  /**
   * Discriminador fiscal observado do PIX (GOAL 077). Só existe quando PIX > 0
   * e o operador informou o subtipo. Sem default. Não altera o valor do PIX.
   */
  pixQrKind?: PixQrKind | string
  /**
   * Dinheiro fisicamente entregue pelo cliente (GOAL 083). Não é receita nem
   * valor aplicado à venda (`paymentBreakdown.dinheiro`). Ausente = sem troco.
   */
  cashTendered?: number
  /** Em quantas vezes passou cada crédito. Ausente = tudo à vista. Não altera valores da venda. */
  cartaoCreditoParcelas?: { valor: number; parcelas: number }[]
  /** Auditoria: operador do caixa (id local do dispositivo). */
  cashierId?: string
  /** Sessão de caixa ativa no momento da venda (persiste no payload JSON da Venda). */
  sessaoId?: string
  /** Terminal PDV (PDV1, PDV2...) em que a venda foi feita (persiste no payload JSON da Venda). */
  terminalId?: string
  /** Vínculo operacional com a O.S. que originou a venda, quando existente. */
  linkedOsId?: string
  /** Auditoria: supervisor/admin que autorizou desconto manual (id local quando disponível). */
  discountAuthorizedByAdminId?: string
  /** Desconto manual no checkout (somente auditoria). */
  discountReais?: number
  /** Desconto manual no checkout (somente auditoria). */
  discountPercent?: number
  /** Configuração de parcelamento para venda à prazo. */
  aPrazoConfig?: APrazoConfig
  /** true = venda gravada localmente mas ainda não confirmada no Prisma. */
  syncPending?: boolean
  /**
   * `code` do último erro de sincronização (ex.: `CAIXA_ORIGINAL_FECHADO`) — estado
   * local puro para a UI decidir como orientar o operador. Limpo em qualquer sucesso.
   */
  syncBlockedCode?: string
  /**
   * Efeitos locais (estoque/caixa/ledger/crédito) desta tentativa.
   * `false` = PENDING sem efeito econômico (contrato atual).
   * `true` = aplicados uma vez, na confirmação.
   * Ausente = legado: finalize já tinha mutado caixa/ledger antes do persist.
   */
  localEffectsApplied?: boolean
  /** HTTP da última tentativa de persistência (quando houver resposta). */
  syncHttpStatus?: number
  /** Instantâneo ISO da última tentativa de sync. */
  syncLastAttemptAt?: string
  /** Quantas vezes esta identidade tentou persistir. */
  syncAttemptCount?: number
  /** Recorte curto da última falha — sem stack/segredo. */
  syncFailureMessage?: string
  /** Diagnóstico estruturado de drift de estoque (quando o 409 trouxer). */
  syncDrift?: StockDriftDetails
  /**
   * `PRODUTO_NAO_RESOLVIDO`: referências (`inventoryId`) das linhas DESTA venda que o
   * servidor não casou com `Produto` da loja — aponta a linha exata ao operador.
   */
  syncUnresolvedInventoryIds?: string[]
  /** true = a última falha foi de rede/abort, não corpo HTTP. */
  syncNetworkError?: boolean
  /**
   * PDV-OFFLINE-SYNC-CONFIABILIDADE-E2E-001: quem disparou a última tentativa e o desfecho
   * dela, persistidos com a venda — o resultado do Reenviar não vive só num toast.
   */
  syncLastAttemptSource?: "manual" | "auto" | "finalize"
  syncLastAttemptOutcome?: import("@/lib/vendas/sale-sync-engine").SaleSyncAttemptOutcome
  /** Instantâneo ISO da confirmação server-side (só com evidência da venda no servidor). */
  syncConfirmedAt?: string
  /** A venda nasceu sem conexão útil com o servidor (registro local, ainda não confirmado). */
  registeredOffline?: boolean
  /**
   * Alguma tentativa pode ter gravado sem a resposta chegar (rede com navegador online,
   * prazo, 5xx, 2xx sem prova). Só uma recusa de negócio do writer zera.
   */
  syncResultUnknown?: boolean
}

export interface DevolucaoRecord {
  id: string
  at: string
  saleId: string
  customerCpf: string
  customerName: string
  lines: { inventoryId: string; name: string; quantity: number; valor: number }[]
  mode: "vale_credito" | "somente_estoque"
  creditIssued: number
  /** true = devolução gravada localmente mas ainda não confirmada no servidor. */
  syncPending?: boolean
  /** Sessão de caixa ativa no momento da devolução. */
  sessaoId?: string
  /** Tipo detalhado de devolução para a API. */
  tipo?: "vale_credito" | "somente_estoque" | "troca" | "devolucao"
  motivo?: string
  observacao?: string
  payload?: any
  /**
   * OMNI-PDV-TROCAS-…-P1-002 — devolução antiga que o servidor confirmou NÃO ter e que o
   * operador arquivou neste terminal (registro mantido; efeitos locais desfeitos). A trilha
   * fica no servidor (`AuditoriaFinanceira`, entidade `devolucao_pdv_pendencia_local`).
   */
  arquivada?: { at: string; motivo: string }
}

export interface CaixaOperacaoRecord {
  id: string // localId
  at: string // timestamp
  sessaoId: string
  tipo: "sangria" | "suprimento"
  valor: number
  motivo: string
  operador?: string
  syncPending?: boolean
}
