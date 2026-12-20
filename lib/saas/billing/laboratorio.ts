import { randomUUID } from "node:crypto"
import { diaSaoPaulo, diaValido, somarUmMes } from "@/lib/saas/billing/datas"
import type {
  AdaptadorCobranca,
  AssinaturaProvedor,
  CheckoutProvedor,
  ClienteProvedor,
  CobrancaProvedor,
  NovaAssinaturaPix,
  NovoCheckoutCartao,
  PixQrCode,
  ResultadoProvedor,
  StatusCobrancaNormalizado,
} from "@/lib/saas/billing/tipos"

/**
 * Provedor SINTÉTICO de laboratório — SAAS-003. NUNCA em ambiente hospedado (o resolvedor de
 * ambiente só o entrega com o isolamento do laboratório do 001B + atestação do banco). Estado em
 * memória do processo; ids com prefixo `lab_` e provedor `laboratorio` gravado no banco — nada aqui
 * pode ser confundido com cobrança real. Nenhum valor é cobrado.
 *
 * Emula o CONTRATO do Asaas que importa para a segurança: cobranças com status próprios,
 * externalReference, duplicidade possível (o provedor não deduplica), checkout de cartão que cria a
 * assinatura só depois de aprovado, e efeitos que acontecem mesmo quando a resposta se perde
 * (injeção de falha `timeout_depois`).
 */

type Falha = "timeout_antes" | "timeout_depois" | "recusar" | "erro_5xx"
type Metodo = keyof Omit<AdaptadorCobranca, "provedor" | "ambiente" | "capacidades">

type Checkout = { id: string; referenciaExterna: string; clienteId: string; valorCentavos: number; primeiroVencimento: string; status: "ACTIVE" | "PAID" | "EXPIRED"; assinaturaId: string | null }

export type EventoSintetico = { id: string; event: string; dateCreated: string; payment?: Record<string, unknown>; subscription?: Record<string, unknown>; checkout?: Record<string, unknown> }

const novoId = (p: string) => `lab_${p}_${randomUUID().replace(/-/g, "").slice(0, 20)}`

export class ProvedorLaboratorio implements AdaptadorCobranca {
  readonly provedor = "laboratorio" as const
  readonly ambiente = "laboratorio" as const
  readonly capacidades = Object.freeze({ pixRecorrente: true, cartaoRecorrente: true, cartaoPreservaInicioFuturo: false, pixAutomatico: false })

  readonly clientes = new Map<string, ClienteProvedor & { nome: string; documento: string }>()
  readonly assinaturas = new Map<string, AssinaturaProvedor>()
  readonly cobrancas = new Map<string, CobrancaProvedor>()
  readonly checkouts = new Map<string, Checkout>()
  readonly chamadas: { metodo: Metodo; efeito: boolean }[] = []
  #falhas: { metodo: Metodo; falha: Falha }[] = []
  #seqEvento = 0

  constructor(private readonly relogio: () => Date = () => new Date()) {}

  /** Injeta uma falha na PRÓXIMA chamada de `metodo` (testes de efeito externo incerto). */
  injetarFalha(metodo: Metodo, falha: Falha) {
    this.#falhas.push({ metodo, falha })
  }

  #falha(metodo: Metodo): Falha | null {
    const i = this.#falhas.findIndex((f) => f.metodo === metodo)
    if (i < 0) return null
    return this.#falhas.splice(i, 1)[0].falha
  }

  /** Executa `efeito` respeitando a falha injetada: `timeout_depois` aplica o efeito e perde a resposta. */
  #executar<T>(metodo: Metodo, efeito: () => ResultadoProvedor<T>): Promise<ResultadoProvedor<T>> {
    const f = this.#falha(metodo)
    if (f === "timeout_antes") {
      this.chamadas.push({ metodo, efeito: false })
      return Promise.resolve({ ok: false, tipo: "desconhecido", codigo: "timeout" })
    }
    if (f === "erro_5xx") {
      this.chamadas.push({ metodo, efeito: false })
      return Promise.resolve({ ok: false, tipo: "desconhecido", codigo: "http_503" })
    }
    if (f === "recusar") {
      this.chamadas.push({ metodo, efeito: false })
      return Promise.resolve({ ok: false, tipo: "recusado", codigo: "invalid_action", status: 400 })
    }
    const r = efeito()
    this.chamadas.push({ metodo, efeito: true })
    if (f === "timeout_depois") return Promise.resolve({ ok: false, tipo: "desconhecido", codigo: "timeout" })
    return Promise.resolve(r)
  }

  buscarClientesPorReferencia(ref: string) {
    return this.#executar("buscarClientesPorReferencia", () => ({ ok: true as const, valor: [...this.clientes.values()].filter((c) => c.referenciaExterna === ref).map(({ id, referenciaExterna, removido }) => ({ id, referenciaExterna, removido })) }))
  }

  criarCliente(d: { nome: string; documento: string; referenciaExterna: string }) {
    return this.#executar("criarCliente", () => {
      const c = { id: novoId("cus"), referenciaExterna: d.referenciaExterna, removido: false, nome: d.nome, documento: d.documento }
      this.clientes.set(c.id, c)
      return { ok: true as const, valor: { id: c.id, referenciaExterna: c.referenciaExterna, removido: false } }
    })
  }

  buscarAssinaturasPorReferencia(ref: string) {
    return this.#executar("buscarAssinaturasPorReferencia", () => ({ ok: true as const, valor: [...this.assinaturas.values()].filter((a) => a.referenciaExterna === ref && !a.removida).map((a) => ({ ...a })) }))
  }

  #novaAssinatura(clienteId: string, valorCentavos: number, primeiroVencimento: string, ref: string, metodo: "pix" | "cartao", checkoutId: string | null): AssinaturaProvedor {
    const a: AssinaturaProvedor = { id: novoId("sub"), clienteId, status: "ACTIVE", removida: false, valorCentavos, proximoVencimento: somarUmMes(primeiroVencimento), ciclo: "MONTHLY", referenciaExterna: ref, metodo, checkoutId }
    this.assinaturas.set(a.id, a)
    this.#novaCobranca(a, primeiroVencimento)
    return a
  }

  #novaCobranca(a: AssinaturaProvedor, vencimento: string): CobrancaProvedor {
    const c: CobrancaProvedor = { id: novoId("pay"), assinaturaId: a.id, clienteId: a.clienteId, valorCentavos: a.valorCentavos, moeda: "BRL", status: "pendente", statusProvedor: "PENDING", metodo: a.metodo, vencimento, pagoEm: null, referenciaExterna: a.referenciaExterna }
    this.cobrancas.set(c.id, c)
    return c
  }

  criarAssinaturaPix(d: NovaAssinaturaPix) {
    return this.#executar("criarAssinaturaPix", (): ResultadoProvedor<AssinaturaProvedor> => {
      if (!this.clientes.has(d.clienteId)) return { ok: false, tipo: "recusado", codigo: "invalid_customer", status: 400 }
      if (!diaValido(d.primeiroVencimento) || !Number.isInteger(d.valorCentavos) || d.valorCentavos <= 0) return { ok: false, tipo: "recusado", codigo: "invalid_value", status: 400 }
      return { ok: true, valor: { ...this.#novaAssinatura(d.clienteId, d.valorCentavos, d.primeiroVencimento, d.referenciaExterna, "pix", null) } }
    })
  }

  criarCheckoutCartao(d: NovoCheckoutCartao) {
    return this.#executar("criarCheckoutCartao", (): ResultadoProvedor<CheckoutProvedor> => {
      if (!this.clientes.has(d.clienteId)) return { ok: false, tipo: "recusado", codigo: "invalid_customer", status: 400 }
      const k: Checkout = { id: novoId("chk"), referenciaExterna: d.referenciaExterna, clienteId: d.clienteId, valorCentavos: d.valorCentavos, primeiroVencimento: d.primeiroVencimento, status: "ACTIVE", assinaturaId: null }
      this.checkouts.set(k.id, k)
      // Página de laboratório (sem formulário de cartão): só explica que o checkout é sintético.
      return { ok: true, valor: { id: k.id, url: `/dashboard/assinatura?checkout-laboratorio=${k.id}`, status: "ACTIVE" } }
    })
  }

  buscarAssinaturaDoCheckout(checkoutId: string, ref: string) {
    return this.#executar("buscarAssinaturaDoCheckout", () => {
      const achada = [...this.assinaturas.values()].find((a) => a.checkoutId === checkoutId && a.referenciaExterna === ref && !a.removida)
      return { ok: true as const, valor: achada ? { ...achada } : null }
    })
  }

  consultarAssinatura(id: string) {
    return this.#executar("consultarAssinatura", () => {
      const a = this.assinaturas.get(id)
      return { ok: true as const, valor: a ? { ...a } : null }
    })
  }

  listarCobrancasDaAssinatura(assinaturaId: string) {
    return this.#executar("listarCobrancasDaAssinatura", () => ({ ok: true as const, valor: [...this.cobrancas.values()].filter((c) => c.assinaturaId === assinaturaId).map((c) => ({ ...c })) }))
  }

  consultarCobranca(id: string) {
    return this.#executar("consultarCobranca", () => {
      const c = this.cobrancas.get(id)
      return { ok: true as const, valor: c ? { ...c } : null }
    })
  }

  obterPixQrCode(cobrancaId: string) {
    return this.#executar("obterPixQrCode", (): ResultadoProvedor<PixQrCode> => {
      if (!this.cobrancas.has(cobrancaId)) return { ok: false, tipo: "recusado", codigo: "not_found", status: 404 }
      return { ok: true, valor: { payload: `LABORATORIO-PIX-SINTETICO-NAO-PAGAR-${cobrancaId}`, imagemBase64: null, expiraEm: null } }
    })
  }

  cancelarAssinatura(id: string) {
    return this.#executar("cancelarAssinatura", () => {
      const a = this.assinaturas.get(id)
      if (a && !a.removida) {
        a.removida = true
        a.status = "INACTIVE"
        // Como o Asaas: remove as cobranças pendentes/vencidas, mantém as pagas.
        for (const c of this.cobrancas.values()) {
          if (c.assinaturaId === id && (c.status === "pendente" || c.status === "vencida")) {
            c.status = "removida"
            c.statusProvedor = "PENDING"
          }
        }
      }
      return { ok: true as const, valor: { removida: true as const } }
    })
  }

  // ─── Controle do laboratório (simula o que aconteceria no provedor) ─────────────────────────

  #evento(event: string, recurso: "payment" | "subscription" | "checkout", obj: Record<string, unknown>): EventoSintetico {
    this.#seqEvento += 1
    return { id: `evt_lab_${randomUUID().replace(/-/g, "").slice(0, 16)}_${this.#seqEvento}`, event, dateCreated: this.relogio().toISOString().replace("T", " ").slice(0, 19), [recurso]: obj }
  }

  #mudarCobranca(id: string, status: StatusCobrancaNormalizado, statusProvedor: string, event: string): EventoSintetico {
    const c = this.cobrancas.get(id)
    if (!c) throw new Error("LAB_COBRANCA_INEXISTENTE")
    c.status = status
    c.statusProvedor = statusProvedor
    if (status === "paga") c.pagoEm = this.relogio()
    // O corpo do evento NÃO é confiável (o webhook reconsulta): traz só o id, como prova disso.
    return this.#evento(event, "payment", { id: c.id, subscription: c.assinaturaId })
  }

  pagar(id: string) {
    return this.#mudarCobranca(id, "paga", "RECEIVED", "PAYMENT_RECEIVED")
  }
  vencer(id: string) {
    return this.#mudarCobranca(id, "vencida", "OVERDUE", "PAYMENT_OVERDUE")
  }
  estornar(id: string) {
    return this.#mudarCobranca(id, "estornada", "REFUNDED", "PAYMENT_REFUNDED")
  }
  estornarParcial(id: string) {
    return this.#mudarCobranca(id, "estorno_parcial", "RECEIVED", "PAYMENT_PARTIALLY_REFUNDED")
  }
  contestar(id: string) {
    return this.#mudarCobranca(id, "contestada", "CHARGEBACK_REQUESTED", "PAYMENT_CHARGEBACK_REQUESTED")
  }
  recusarCartao(id: string) {
    const c = this.cobrancas.get(id)
    if (!c) throw new Error("LAB_COBRANCA_INEXISTENTE")
    return this.#evento("PAYMENT_CREDIT_CARD_CAPTURE_REFUSED", "payment", { id: c.id })
  }
  /** Altera o valor da cobrança no provedor (divergência / pagamento parcial). */
  alterarValor(id: string, valorCentavos: number) {
    const c = this.cobrancas.get(id)
    if (!c) throw new Error("LAB_COBRANCA_INEXISTENTE")
    c.valorCentavos = valorCentavos
    return this.#evento("PAYMENT_UPDATED", "payment", { id: c.id })
  }
  /** Gera a cobrança do próximo ciclo (o provedor faz isso antes do vencimento — D-06). */
  gerarProxima(assinaturaId: string) {
    const a = this.assinaturas.get(assinaturaId)
    if (!a || a.removida || !a.proximoVencimento) throw new Error("LAB_ASSINATURA_INATIVA")
    const c = this.#novaCobranca(a, a.proximoVencimento)
    a.proximoVencimento = somarUmMes(a.proximoVencimento)
    return { cobrancaId: c.id, evento: this.#evento("PAYMENT_CREATED", "payment", { id: c.id }) }
  }
  aprovarCheckout(checkoutId: string) {
    const k = this.checkouts.get(checkoutId)
    if (!k || k.status !== "ACTIVE") throw new Error("LAB_CHECKOUT_INVALIDO")
    k.status = "PAID"
    const a = this.#novaAssinatura(k.clienteId, k.valorCentavos, k.primeiroVencimento, k.referenciaExterna, "cartao", k.id)
    k.assinaturaId = a.id
    // Cartão aprovado: a primeira cobrança já nasce confirmada (sem trial — o cartão no teste é recusado antes).
    const primeira = [...this.cobrancas.values()].find((c) => c.assinaturaId === a.id)!
    primeira.status = "paga"
    primeira.statusProvedor = "CONFIRMED"
    primeira.pagoEm = this.relogio()
    return this.#evento("CHECKOUT_PAID", "checkout", { id: k.id })
  }
  recusarCheckout(checkoutId: string) {
    const k = this.checkouts.get(checkoutId)
    if (!k) throw new Error("LAB_CHECKOUT_INVALIDO")
    // Cartão recusado no checkout: nenhuma assinatura é criada; o checkout expira.
    k.status = "EXPIRED"
    return this.#evento("CHECKOUT_EXPIRED", "checkout", { id: k.id })
  }
  /** Evento arbitrário (ex.: forjado com token válido) — só para testes. */
  eventoCru(event: string, recurso: "payment" | "subscription" | "checkout", obj: Record<string, unknown>) {
    return this.#evento(event, recurso, obj)
  }
  cobrancasDe(assinaturaId: string) {
    return [...this.cobrancas.values()].filter((c) => c.assinaturaId === assinaturaId)
  }
  hoje() {
    return diaSaoPaulo(this.relogio())
  }
}

const CHAVE_GLOBAL = Symbol.for("omni.saas.cobranca.laboratorio")

/** Instância do processo (rotas do laboratório e webhook compartilham o mesmo estado). */
export function provedorLaboratorioGlobal(): ProvedorLaboratorio {
  const g = globalThis as unknown as Record<symbol, ProvedorLaboratorio | undefined>
  g[CHAVE_GLOBAL] ??= new ProvedorLaboratorio()
  return g[CHAVE_GLOBAL]!
}
