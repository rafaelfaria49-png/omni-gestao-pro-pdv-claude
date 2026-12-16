/**
 * Contrato do provedor de cobrança da MENSALIDADE (SAAS-003 · arquitetura §7).
 *
 * O resto do sistema só conhece este contrato e as tabelas `subscriptions`/`billing_*`. Há dois
 * adaptadores: o Asaas real (`asaas.ts`, só Sandbox nesta etapa) e o laboratório sintético
 * (`laboratorio.ts`, nunca em ambiente hospedado). Produção está desligada no código.
 *
 * Regras do contrato:
 *   · nenhum método recebe ou devolve dado de cartão (o cartão só existe no checkout hospedado);
 *   · valores em CENTAVOS inteiros; datas de vencimento como `AAAA-MM-DD` (dia civil do provedor);
 *   · falha com efeito externo INCERTO (timeout, 5xx, rede) = `desconhecido` — quem chama concilia
 *     antes de repetir; recusa determinística (4xx) = `recusado`.
 */

export type ModoAmbienteCobranca = "laboratorio" | "sandbox" | "producao"
export type ProvedorCobranca = "asaas" | "laboratorio"

export type ResultadoProvedor<T> =
  | { ok: true; valor: T }
  | { ok: false; tipo: "desconhecido"; codigo: string }
  | { ok: false; tipo: "recusado"; codigo: string; status?: number }

/** Status de cobrança normalizado (independente do provedor). */
export type StatusCobrancaNormalizado =
  | "pendente"
  | "paga"
  | "vencida"
  | "estornada"
  | "estorno_parcial"
  | "contestada"
  | "removida"
  | "em_analise"

export type MetodoCobranca = "pix" | "pix_automatico" | "cartao" | "indefinido"

export type ClienteProvedor = { id: string; referenciaExterna: string | null; removido: boolean }

export type AssinaturaProvedor = {
  id: string
  clienteId: string
  /** ACTIVE | INACTIVE | EXPIRED (como o provedor devolve). */
  status: string
  removida: boolean
  valorCentavos: number
  proximoVencimento: string | null
  ciclo: string
  referenciaExterna: string | null
  metodo: MetodoCobranca
  /** Checkout que originou a assinatura (cartão). */
  checkoutId: string | null
}

export type CobrancaProvedor = {
  id: string
  assinaturaId: string | null
  clienteId: string
  valorCentavos: number
  moeda: "BRL"
  status: StatusCobrancaNormalizado
  statusProvedor: string
  metodo: MetodoCobranca
  /** AAAA-MM-DD */
  vencimento: string
  pagoEm: Date | null
  referenciaExterna: string | null
}

export type CheckoutProvedor = { id: string; url: string; status: string }

export type PixQrCode = { payload: string; imagemBase64: string | null; expiraEm: string | null }

export type NovaAssinaturaPix = {
  clienteId: string
  valorCentavos: number
  /** AAAA-MM-DD — vencimento da PRIMEIRA cobrança (fim do teste ou hoje). */
  primeiroVencimento: string
  descricao: string
  referenciaExterna: string
}

export type NovoCheckoutCartao = {
  clienteId: string
  valorCentavos: number
  primeiroVencimento: string
  descricao: string
  referenciaExterna: string
  urls: { sucesso: string; cancelado: string; expirado: string }
}

export interface AdaptadorCobranca {
  readonly provedor: ProvedorCobranca
  readonly ambiente: ModoAmbienteCobranca
  /** Capacidades COMPROVADAS neste ambiente (nunca presumidas). */
  readonly capacidades: CapacidadesCobranca
  buscarClientesPorReferencia(referenciaExterna: string): Promise<ResultadoProvedor<ClienteProvedor[]>>
  criarCliente(dados: { nome: string; documento: string; referenciaExterna: string }): Promise<ResultadoProvedor<ClienteProvedor>>
  buscarAssinaturasPorReferencia(referenciaExterna: string): Promise<ResultadoProvedor<AssinaturaProvedor[]>>
  criarAssinaturaPix(dados: NovaAssinaturaPix): Promise<ResultadoProvedor<AssinaturaProvedor>>
  criarCheckoutCartao(dados: NovoCheckoutCartao): Promise<ResultadoProvedor<CheckoutProvedor>>
  /** Assinatura criada pelo checkout (cartão), se já existir. */
  buscarAssinaturaDoCheckout(checkoutId: string, referenciaExterna: string): Promise<ResultadoProvedor<AssinaturaProvedor | null>>
  consultarAssinatura(id: string): Promise<ResultadoProvedor<AssinaturaProvedor | null>>
  listarCobrancasDaAssinatura(assinaturaId: string): Promise<ResultadoProvedor<CobrancaProvedor[]>>
  consultarCobranca(id: string): Promise<ResultadoProvedor<CobrancaProvedor | null>>
  obterPixQrCode(cobrancaId: string): Promise<ResultadoProvedor<PixQrCode>>
  /** Encerra a recorrência. Idempotente: assinatura já removida = ok. */
  cancelarAssinatura(id: string): Promise<ResultadoProvedor<{ removida: true }>>
}

export type CapacidadesCobranca = {
  pixRecorrente: boolean
  /** Checkout hospedado de cartão recorrente. */
  cartaoRecorrente: boolean
  /**
   * O checkout de cartão comprovadamente NÃO cobra antes de `primeiroVencimento` (preserva os dias
   * grátis). Sem prova, contratar cartão DURANTE o teste é recusado.
   */
  cartaoPreservaInicioFuturo: boolean
  /** Pix Automático (autorização recorrente) — gate próprio; não confundir com Pix avulso recorrente. */
  pixAutomatico: boolean
}

/** Reais (número do provedor) → centavos, recusando valor não exato. */
export function reaisParaCentavos(valor: unknown): number | null {
  if (typeof valor !== "number" || !Number.isFinite(valor) || valor < 0) return null
  const c = Math.round(valor * 100)
  return Math.abs(c - valor * 100) < 1e-6 ? c : null
}

export function centavosParaReais(c: number): number {
  if (!Number.isInteger(c) || c <= 0) throw new Error("VALOR_INVALIDO")
  return c / 100
}
