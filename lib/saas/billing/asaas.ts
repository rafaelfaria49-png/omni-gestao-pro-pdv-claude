import { ASAAS_API_PREFIXO, ASAAS_SANDBOX_ORIGEM, CARTAO_SANDBOX_HOMOLOGADO, PIX_AUTOMATICO_HOMOLOGADO } from "@/lib/saas/billing/ambiente"
import { diaValido } from "@/lib/saas/billing/datas"
import {
  centavosParaReais,
  reaisParaCentavos,
  type AdaptadorCobranca,
  type AssinaturaProvedor,
  type CheckoutProvedor,
  type ClienteProvedor,
  type CobrancaProvedor,
  type MetodoCobranca,
  type NovaAssinaturaPix,
  type NovoCheckoutCartao,
  type PixQrCode,
  type ResultadoProvedor,
  type StatusCobrancaNormalizado,
} from "@/lib/saas/billing/tipos"

/**
 * Adaptador Asaas — SAAS-003. Referência: documentação oficial (docs.asaas.com, lida em 2026-12-14):
 *   autenticação `access_token`; clientes `/v3/customers`; assinaturas `/v3/subscriptions`;
 *   cobranças `/v3/payments`; QR Pix `/v3/payments/{id}/pixQrCode`; checkout `/v3/checkouts`.
 *
 * Segurança:
 *   · ORIGEM FIXA (`ASAAS_SANDBOX_ORIGEM`): não há parâmetro, variável ou campo de requisição que
 *     troque o host; cada URL montada é conferida contra a origem; redirecionamento é recusado;
 *   · só chave de homologação (validada em `ambiente.ts`); produção desligada no código;
 *   · nada de cartão: o cartão só existe no checkout hospedado do Asaas;
 *   · nenhum corpo de resposta ou de erro vai para log; erros viram códigos curtos;
 *   · o Asaas NÃO documenta cabeçalho de idempotência — a idempotência é nossa
 *     (`billing_operations`) + busca por `externalReference` antes de recriar.
 */

const ID_RE = /^[A-Za-z0-9_-]{1,100}$/
const LIMITE_RESPOSTA = 1_000_000
const USER_AGENT = "OmniGestao-Plataforma/1.0 (cobranca-mensalidade)"

type FetchLike = (input: string, init: RequestInit) => Promise<Response>

export type OpcoesAsaas = { apiKey: string; fetch?: FetchLike; timeoutMs?: number }

const desconhecido = <T>(codigo: string): ResultadoProvedor<T> => ({ ok: false, tipo: "desconhecido", codigo })
const recusado = <T>(codigo: string, status?: number): ResultadoProvedor<T> => ({ ok: false, tipo: "recusado", codigo, status })

export function mapearStatusCobranca(status: string, removida: boolean, temEstorno: boolean): StatusCobrancaNormalizado {
  if (removida) return "removida"
  switch (status) {
    case "PENDING":
      return "pendente"
    case "RECEIVED":
    case "CONFIRMED":
      return temEstorno ? "estorno_parcial" : "paga"
    case "OVERDUE":
    case "DUNNING_REQUESTED":
      return "vencida"
    case "REFUNDED":
    case "REFUND_REQUESTED":
    case "REFUND_IN_PROGRESS":
      return "estornada"
    case "CHARGEBACK_REQUESTED":
    case "CHARGEBACK_DISPUTE":
    case "AWAITING_CHARGEBACK_REVERSAL":
      return "contestada"
    // RECEIVED_IN_CASH (baixa manual), AWAITING_RISK_ANALYSIS, DUNNING_RECEIVED e desconhecidos:
    // não são prova de pagamento eletrônico — exigem revisão.
    default:
      return "em_analise"
  }
}

export function mapearMetodo(billingType: unknown): MetodoCobranca {
  return billingType === "PIX" ? "pix" : billingType === "CREDIT_CARD" ? "cartao" : "indefinido"
}

const texto = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null)

export function mapearCobranca(p: Record<string, unknown>): CobrancaProvedor | null {
  const id = texto(p.id)
  const clienteId = texto(p.customer)
  const vencimento = texto(p.dueDate)
  const valorCentavos = reaisParaCentavos(p.value)
  if (!id || !ID_RE.test(id) || !clienteId || !vencimento || !diaValido(vencimento) || valorCentavos === null) return null
  const refunds = Array.isArray(p.refunds) ? p.refunds : []
  const statusProvedor = texto(p.status) ?? "DESCONHECIDO"
  const pago = texto(p.clientPaymentDate) ?? texto(p.paymentDate) ?? texto(p.confirmedDate)
  return {
    id,
    assinaturaId: texto(p.subscription),
    clienteId,
    valorCentavos,
    moeda: "BRL",
    status: mapearStatusCobranca(statusProvedor, p.deleted === true, refunds.length > 0),
    statusProvedor: statusProvedor.slice(0, 60),
    metodo: mapearMetodo(p.billingType),
    vencimento,
    pagoEm: pago && diaValido(pago.slice(0, 10)) ? new Date(`${pago.slice(0, 10)}T15:00:00.000Z`) : null,
    referenciaExterna: texto(p.externalReference),
  }
}

export function mapearAssinatura(s: Record<string, unknown>): AssinaturaProvedor | null {
  const id = texto(s.id)
  const clienteId = texto(s.customer)
  const valorCentavos = reaisParaCentavos(s.value)
  if (!id || !ID_RE.test(id) || !clienteId || valorCentavos === null) return null
  const prox = texto(s.nextDueDate)
  const checkout = s.checkoutSession
  return {
    id,
    clienteId,
    status: texto(s.status) ?? "DESCONHECIDO",
    removida: s.deleted === true,
    valorCentavos,
    proximoVencimento: prox && diaValido(prox) ? prox : null,
    ciclo: texto(s.cycle) ?? "",
    referenciaExterna: texto(s.externalReference),
    metodo: mapearMetodo(s.billingType),
    checkoutId: typeof checkout === "string" ? checkout : texto((checkout as Record<string, unknown> | null)?.id),
  }
}

export class AdaptadorAsaasSandbox implements AdaptadorCobranca {
  readonly provedor = "asaas" as const
  readonly ambiente = "sandbox" as const
  readonly capacidades = Object.freeze({
    pixRecorrente: true,
    cartaoRecorrente: CARTAO_SANDBOX_HOMOLOGADO,
    cartaoPreservaInicioFuturo: false,
    pixAutomatico: PIX_AUTOMATICO_HOMOLOGADO,
  })
  readonly #apiKey: string
  readonly #fetch: FetchLike
  readonly #timeoutMs: number

  constructor(opcoes: OpcoesAsaas) {
    if (!/^\$aact_hmlg_/.test(opcoes.apiKey)) throw new Error("ASAAS_CHAVE_NAO_SANDBOX")
    this.#apiKey = opcoes.apiKey
    this.#fetch = opcoes.fetch ?? ((i, init) => fetch(i, init))
    this.#timeoutMs = Math.min(Math.max(opcoes.timeoutMs ?? 10_000, 1_000), 25_000)
  }

  /** Monta a URL SEMPRE na origem fixa; `caminho` é construído aqui, nunca vem de fora. */
  static montarUrl(caminho: string, query?: Record<string, string>): string {
    if (!/^\/[A-Za-z0-9/_-]+$/.test(caminho)) throw new Error("ASAAS_CAMINHO_INVALIDO")
    const url = new URL(ASAAS_API_PREFIXO + caminho, ASAAS_SANDBOX_ORIGEM)
    for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, v)
    if (url.origin !== ASAAS_SANDBOX_ORIGEM) throw new Error("ASAAS_ORIGEM_INVALIDA")
    return url.toString()
  }

  async #requisitar(metodo: "GET" | "POST" | "DELETE", caminho: string, opcoes: { query?: Record<string, string>; corpo?: unknown; nuloEm404?: boolean } = {}): Promise<ResultadoProvedor<Record<string, unknown> | null>> {
    const url = AdaptadorAsaasSandbox.montarUrl(caminho, opcoes.query)
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), this.#timeoutMs)
    let resp: Response
    try {
      resp = await this.#fetch(url, {
        method: metodo,
        headers: { access_token: this.#apiKey, "Content-Type": "application/json", Accept: "application/json", "User-Agent": USER_AGENT },
        body: opcoes.corpo === undefined ? undefined : JSON.stringify(opcoes.corpo),
        redirect: "error",
        signal: ctrl.signal,
        cache: "no-store",
      })
    } catch (e) {
      // Timeout/rede: o efeito pode ter acontecido no provedor → desconhecido (concilia antes de repetir).
      return desconhecido((e as Error)?.name === "AbortError" ? "timeout" : "rede")
    } finally {
      clearTimeout(timer)
    }
    if (resp.status === 404 && opcoes.nuloEm404) return { ok: true, valor: null }
    if (resp.status === 429) return recusado("limite_requisicoes", 429)
    if (resp.status >= 500) return desconhecido(`http_${resp.status}`)
    let bruto = ""
    try {
      bruto = await resp.text()
    } catch {
      return resp.ok ? desconhecido("resposta_ilegivel") : recusado(`http_${resp.status}`, resp.status)
    }
    if (bruto.length > LIMITE_RESPOSTA) return resp.ok ? desconhecido("resposta_grande") : recusado(`http_${resp.status}`, resp.status)
    let json: unknown = null
    try {
      json = bruto ? JSON.parse(bruto) : {}
    } catch {
      return resp.ok ? desconhecido("resposta_invalida") : recusado(`http_${resp.status}`, resp.status)
    }
    if (!resp.ok) {
      const erro = (json as { errors?: { code?: unknown }[] })?.errors?.[0]?.code
      const codigo = typeof erro === "string" && /^[a-z0-9_]{1,60}$/i.test(erro) ? erro : `http_${resp.status}`
      return recusado(codigo, resp.status)
    }
    return { ok: true, valor: (json ?? {}) as Record<string, unknown> }
  }

  #lista<T>(r: ResultadoProvedor<Record<string, unknown> | null>, mapa: (x: Record<string, unknown>) => T | null): ResultadoProvedor<T[]> {
    if (!r.ok) return r
    const dados = r.valor?.data
    if (!Array.isArray(dados)) return desconhecido("lista_invalida")
    const itens = dados.map((d) => mapa(d as Record<string, unknown>))
    if (itens.some((i) => i === null)) return desconhecido("item_invalido")
    return { ok: true, valor: itens as T[] }
  }

  async buscarClientesPorReferencia(referenciaExterna: string): Promise<ResultadoProvedor<ClienteProvedor[]>> {
    const r = await this.#requisitar("GET", "/customers", { query: { externalReference: referenciaExterna, limit: "10" } })
    return this.#lista(r, (c) => {
      const id = texto(c.id)
      return id && ID_RE.test(id) ? { id, referenciaExterna: texto(c.externalReference), removido: c.deleted === true } : null
    })
  }

  async criarCliente(dados: { nome: string; documento: string; referenciaExterna: string }): Promise<ResultadoProvedor<ClienteProvedor>> {
    const r = await this.#requisitar("POST", "/customers", {
      // Sem email/telefone: o Asaas não envia nada ao cliente (notificationDisabled) — avisos são nossos (outbox).
      corpo: { name: dados.nome, cpfCnpj: dados.documento, externalReference: dados.referenciaExterna, notificationDisabled: true },
    })
    if (!r.ok) return r
    const id = texto(r.valor?.id)
    return id && ID_RE.test(id) ? { ok: true, valor: { id, referenciaExterna: dados.referenciaExterna, removido: false } } : desconhecido("cliente_sem_id")
  }

  async buscarAssinaturasPorReferencia(referenciaExterna: string): Promise<ResultadoProvedor<AssinaturaProvedor[]>> {
    const r = await this.#requisitar("GET", "/subscriptions", { query: { externalReference: referenciaExterna, limit: "10" } })
    return this.#lista(r, mapearAssinatura)
  }

  async criarAssinaturaPix(d: NovaAssinaturaPix): Promise<ResultadoProvedor<AssinaturaProvedor>> {
    if (!diaValido(d.primeiroVencimento)) return recusado("vencimento_invalido")
    const r = await this.#requisitar("POST", "/subscriptions", {
      corpo: {
        customer: d.clienteId,
        billingType: "PIX",
        value: centavosParaReais(d.valorCentavos),
        nextDueDate: d.primeiroVencimento,
        cycle: "MONTHLY",
        description: d.descricao.slice(0, 500),
        externalReference: d.referenciaExterna,
        // Pix recorrente AVULSO: sem oferta de Pix Automático (gate próprio, não homologado).
        pixAutomaticAuthorizationMode: "DISABLED",
      },
    })
    if (!r.ok) return r
    const a = r.valor ? mapearAssinatura(r.valor) : null
    return a ? { ok: true, valor: a } : desconhecido("assinatura_sem_id")
  }

  async criarCheckoutCartao(d: NovoCheckoutCartao): Promise<ResultadoProvedor<CheckoutProvedor>> {
    if (!this.capacidades.cartaoRecorrente) return recusado("cartao_nao_homologado")
    const r = await this.#requisitar("POST", "/checkouts", {
      corpo: {
        billingTypes: ["CREDIT_CARD"],
        chargeTypes: ["RECURRENT"],
        minutesToExpire: 60,
        externalReference: d.referenciaExterna,
        customer: d.clienteId,
        items: [{ name: d.descricao.slice(0, 100), quantity: 1, value: centavosParaReais(d.valorCentavos) }],
        subscription: { cycle: "MONTHLY", nextDueDate: d.primeiroVencimento },
        callback: { successUrl: d.urls.sucesso, cancelUrl: d.urls.cancelado, expiredUrl: d.urls.expirado },
      },
    })
    if (!r.ok) return r
    const id = texto(r.valor?.id)
    const link = texto(r.valor?.link) ?? texto(r.valor?.url)
    return id && ID_RE.test(id) && link && /^https:\/\//.test(link) ? { ok: true, valor: { id, url: link, status: texto(r.valor?.status) ?? "ACTIVE" } } : desconhecido("checkout_sem_link")
  }

  async buscarAssinaturaDoCheckout(checkoutId: string, referenciaExterna: string): Promise<ResultadoProvedor<AssinaturaProvedor | null>> {
    const r = await this.buscarAssinaturasPorReferencia(referenciaExterna)
    if (!r.ok) return r
    const achadas = r.valor.filter((a) => a.checkoutId === checkoutId && !a.removida)
    return achadas.length > 1 ? desconhecido("assinaturas_duplicadas") : { ok: true, valor: achadas[0] ?? null }
  }

  async consultarAssinatura(id: string): Promise<ResultadoProvedor<AssinaturaProvedor | null>> {
    if (!ID_RE.test(id)) return recusado("id_invalido")
    const r = await this.#requisitar("GET", `/subscriptions/${id}`, { nuloEm404: true })
    if (!r.ok) return r
    if (!r.valor) return { ok: true, valor: null }
    const a = mapearAssinatura(r.valor)
    return a ? { ok: true, valor: a } : desconhecido("assinatura_invalida")
  }

  async listarCobrancasDaAssinatura(assinaturaId: string): Promise<ResultadoProvedor<CobrancaProvedor[]>> {
    if (!ID_RE.test(assinaturaId)) return recusado("id_invalido")
    const r = await this.#requisitar("GET", `/subscriptions/${assinaturaId}/payments`, { query: { limit: "100" } })
    return this.#lista(r, mapearCobranca)
  }

  async consultarCobranca(id: string): Promise<ResultadoProvedor<CobrancaProvedor | null>> {
    if (!ID_RE.test(id)) return recusado("id_invalido")
    const r = await this.#requisitar("GET", `/payments/${id}`, { nuloEm404: true })
    if (!r.ok) return r
    if (!r.valor) return { ok: true, valor: null }
    const c = mapearCobranca(r.valor)
    return c ? { ok: true, valor: c } : desconhecido("cobranca_invalida")
  }

  async obterPixQrCode(cobrancaId: string): Promise<ResultadoProvedor<PixQrCode>> {
    if (!ID_RE.test(cobrancaId)) return recusado("id_invalido")
    const r = await this.#requisitar("GET", `/payments/${cobrancaId}/pixQrCode`)
    if (!r.ok) return r
    const payload = texto(r.valor?.payload)
    const imagem = texto(r.valor?.encodedImage)
    if (!payload) return desconhecido("pix_sem_payload")
    return { ok: true, valor: { payload, imagemBase64: imagem && /^[A-Za-z0-9+/=]+$/.test(imagem) ? imagem : null, expiraEm: texto(r.valor?.expirationDate) } }
  }

  async cancelarAssinatura(id: string): Promise<ResultadoProvedor<{ removida: true }>> {
    if (!ID_RE.test(id)) return recusado("id_invalido")
    const r = await this.#requisitar("DELETE", `/subscriptions/${id}`, { nuloEm404: true })
    if (!r.ok) return r
    // 404 = já não existe; `deleted: true` = removida agora. Ambos encerram a recorrência.
    if (r.valor === null || r.valor.deleted === true) return { ok: true, valor: { removida: true } }
    return desconhecido("cancelamento_sem_confirmacao")
  }
}
