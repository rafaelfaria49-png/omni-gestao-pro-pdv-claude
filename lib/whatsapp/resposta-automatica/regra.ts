/**
 * WhatsApp HUB · resposta automática: o que pode ser respondido sem uma pessoa (núcleo puro).
 *
 * Só cinco assuntos, sempre com dado gravado pela loja. Na dúvida, fica para uma pessoa: desconto, dívida,
 * cancelamento, reclamação, pedido de atendente, mensagem longa ou com mais de uma pergunta nunca são respondidos.
 */
import { falaDeTela } from "@/lib/cadastros/telas/modelo"
import { pedeUmaPessoa, semTexto } from "@/lib/whatsapp/conversa-assunto"
import { classifyWhatsAppIntent, type WhatsAppIntentEntities } from "@/lib/whatsapp/whatsapp-intent-classifier"

export const ASSUNTOS = ["precoTela", "produto", "statusOs", "garantia", "horario"] as const
export type Assunto = (typeof ASSUNTOS)[number]
/** "ensaio" só mostra à loja o que teria respondido. */
export const MODOS = ["desligado", "ensaio", "ligado"] as const
export type Modo = (typeof MODOS)[number]
export type ConfigAutomatica = { assuntos: Record<Assunto, boolean>; textoHorario: string }
export type AjusteAutomatico = { modo: Modo; config: ConfigAutomatica }

export const NOME_ASSUNTO: Record<Assunto, string> = {
  precoTela: "Preço de troca de tela", produto: "Produto com foto e preço", statusOs: "Andamento do conserto", garantia: "Garantia do conserto", horario: "Horário e endereço",
}
export const TEXTO_HORARIO_MAX = 600
/** Por conversa, em 24 horas. Passou disso, a conversa precisa de uma pessoa. */
export const MAXIMO_POR_CONVERSA = 5
/** Um atendente que escreveu há pouco está cuidando da conversa: nada sai no meio. */
export const PAUSA_APOS_ATENDENTE_MS = 3 * 3_600_000
/** Mensagem que demorou a chegar já pode ter sido resolvida de outro jeito. */
export const ATRASO_MAXIMO_MS = 10 * 60_000
export const AVISO_AUTOMATICO = "Resposta automática da loja. Para falar com uma pessoa, escreva atendente."

const objeto = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

/** Tudo que falta ou não se entende conta como desligado. */
export function lerAjuste(modo: unknown, config: unknown): AjusteAutomatico {
  const c = objeto(config), a = objeto(c.assuntos)
  return {
    modo: MODOS.find((m) => m === modo) ?? "desligado",
    config: {
      assuntos: Object.fromEntries(ASSUNTOS.map((s) => [s, a[s] === true])) as Record<Assunto, boolean>,
      textoHorario: typeof c.textoHorario === "string" ? c.textoHorario.trim().slice(0, TEXTO_HORARIO_MAX) : "",
    },
  }
}

/** Motivo para não salvar, ou `null`. */
export function problemaDoAjuste({ modo, config }: AjusteAutomatico): string | null {
  if (config.assuntos.horario && !config.textoHorario) return "Escreva o horário e o endereço da loja."
  if (modo !== "desligado" && !ASSUNTOS.some((a) => config.assuntos[a])) return "Escolha pelo menos um assunto."
  return null
}

const normalizar = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "")
const SO_PESSOA = /\b(desconto\w*|abat\w*|negoci\w*|mais barato|menor preco|melhor preco|faz por|fecha por|parcel\w*|fiado|cancel\w*|desist\w*|devo|devendo|divida|cobranca|boleto|advogad\w*|processo|processar|justica|urgente|urgencia)\b/
const HORARIO = /\b(horarios?|que horas|abertos?|abertas?|abrem?|fecham?|endereco|localizacao|onde (?:fica|e|voces|vcs))\b|\bfuncionam?\b.*\b(?:hoje|amanha|sabado|domingo|feriado|ate)\b/
const PRECO = /\b(quanto|valor|preco|custa)\b/

export type Leitura = { assunto: Assunto; entidades: WhatsAppIntentEntities } | null

export function lerAssunto(texto: string): Leitura {
  const t = normalizar(texto)
  if (semTexto(texto) || texto.length > 300 || (texto.match(/\?/g)?.length ?? 0) > 1) return null
  if (pedeUmaPessoa(texto) || SO_PESSOA.test(t)) return null
  const { intent, entities } = classifyWhatsAppIntent({ text: texto })
  if (intent === "FINANCEIRO_CLIENTE") return null
  const achou = (assunto: Assunto): Leitura => ({ assunto, entidades: entities })
  if (falaDeTela(texto) && (PRECO.test(t) || !["STATUS_OS", "GARANTIA"].includes(intent))) return achou("precoTela")
  if (intent === "STATUS_OS") return achou("statusOs")
  if (intent === "GARANTIA") return achou("garantia")
  if (HORARIO.test(t)) return achou("horario")
  return intent === "CONSULTA_PRODUTO_ESTOQUE" ? achou("produto") : null
}

export type MensagemRecente = { createdAt: Date; body: string; de: "cliente" | "loja" | "automatica" }

/** A conversa aceita mais uma resposta automática agora? `recentes` = as mensagens das últimas 24 horas. */
export function podeResponder(recentes: readonly MensagemRecente[], texto: string, agora: Date): boolean {
  const automaticas = recentes.filter((m) => m.de === "automatica")
  return automaticas.length < MAXIMO_POR_CONVERSA
    // Quem reclamou ou pediu uma pessoa não volta a falar com a máquina.
    && !recentes.some((m) => m.de === "cliente" && pedeUmaPessoa(m.body) !== null)
    // Perguntou de novo e a resposta é a mesma: ela não resolveu, então é com uma pessoa.
    && !automaticas.some((s) => s.body === texto)
    && !recentes.some((m) => m.de === "loja" && agora.getTime() - m.createdAt.getTime() < PAUSA_APOS_ATENDENTE_MS)
}

/** DDD e os 8 últimos números: o WhatsApp às vezes omite o 9, e o DDD separa duas pessoas de cidades diferentes. */
export function mesmoTelefone(a: string, b: string): boolean {
  const chave = (v: string) => {
    const d = v.replace(/\D/g, ""), local = d.length >= 12 && d.startsWith("55") ? d.slice(2) : d
    return local.length === 10 || local.length === 11 ? local.slice(0, 2) + local.slice(-8) : ""
  }
  return chave(a) !== "" && chave(a) === chave(b)
}
