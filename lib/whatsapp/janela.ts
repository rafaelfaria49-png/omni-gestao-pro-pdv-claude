/**
 * WhatsApp HUB · prazo de 24 horas da Meta. Mensagem comum só chega até 24 h depois da última do cliente; passado
 * disso, a Meta aceita o pedido e a mensagem nunca é entregue. Só um modelo aprovado reabre a conversa.
 */
const JANELA_MS = 24 * 3_600_000
/** Folga para a mensagem não chegar à Meta um instante depois do prazo. */
const MARGEM_MS = 60_000

export function prazoDeResposta(ultimaDoCliente: string | Date | null, agora = new Date()): { aberto: boolean; ate: Date | null } {
  const em = ultimaDoCliente ? new Date(ultimaDoCliente).getTime() : Number.NaN
  if (Number.isNaN(em)) return { aberto: false, ate: null }
  const ate = new Date(em + JANELA_MS - MARGEM_MS)
  return { aberto: agora < ate, ate }
}

/** Nada foi enviado: quem recebe este erro pode oferecer outro caminho sem risco de mensagem repetida. */
export class ForaDoPrazoError extends Error {
  constructor(nuncaEscreveu: boolean) {
    super(`A mensagem não saiu: o cliente ${nuncaEscreveu ? "ainda não escreveu" : "não escreve há mais de 24 horas"} para o WhatsApp da loja, e a Meta não entrega mensagem comum nesse caso.`)
    this.name = "ForaDoPrazoError"
  }
}
