/**
 * WhatsApp HUB · modelos de mensagem aprovados pela Meta, os únicos que chegam depois das 24 horas.
 *
 * A lista vem sempre da conta da própria loja na Meta: aqui nada é inventado nem guardado. Sem I/O neste arquivo.
 */
import type { TemplateComponent } from "@/lib/whatsapp"

export type SituacaoModelo = "aprovado" | "analise" | "recusado" | "parado"
export type Modelo = {
  nome: string
  idioma: string
  situacao: SituacaoModelo
  /** Cobrado como propaganda ou como aviso de serviço. */
  tipo: "propaganda" | "servico"
  titulo: string
  corpo: string
  rodape: string
  /** O que preencher, na ordem. Nos numerados, "1", "2"… */
  campos: string[]
  nomeados: boolean
  /** Dá para enviar daqui: aprovado e só com texto para preencher. */
  enviavel: boolean
}

export type ModeloDaMeta = {
  name?: string; language?: string; status?: string; category?: string; parameter_format?: string
  components?: { type?: string; format?: string; text?: string; buttons?: { type?: string; url?: string }[] }[]
}

const CAMPO = /\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g
const SITUACAO: Record<string, SituacaoModelo> = { APPROVED: "aprovado", PENDING: "analise", IN_APPEAL: "analise", REJECTED: "recusado" }

export function lerModelo(m: ModeloDaMeta): Modelo | null {
  const categoria = String(m.category ?? "").toUpperCase()
  const partes = m.components ?? []
  const parte = (tipo: string) => partes.find((p) => String(p.type).toUpperCase() === tipo)
  const corpo = parte("BODY")?.text?.trim() ?? ""
  // Código de acesso não é conversa; sem texto não há o que mostrar.
  if (!m.name || !m.language || !corpo || categoria === "AUTHENTICATION") return null
  const topo = parte("HEADER")
  const titulo = topo?.text?.trim() ?? ""
  const situacao = SITUACAO[String(m.status ?? "").toUpperCase()] ?? "parado"
  const botoes = partes.flatMap((p) => p.buttons ?? [])
  const campos = [...new Set([...corpo.matchAll(CAMPO)].map((c) => c[1]!))]
  const nomeados = String(m.parameter_format ?? "").toUpperCase() === "NAMED"
  const soTexto = (!topo || (String(topo.format ?? "TEXT").toUpperCase() === "TEXT" && !titulo.includes("{{")))
    && botoes.every((b) => ["QUICK_REPLY", "PHONE_NUMBER"].includes(String(b.type).toUpperCase()) || (String(b.type).toUpperCase() === "URL" && !String(b.url ?? "").includes("{{")))
  return {
    nome: m.name, idioma: m.language, situacao, tipo: categoria === "MARKETING" ? "propaganda" : "servico", titulo, corpo,
    rodape: parte("FOOTER")?.text?.trim() ?? "", nomeados, enviavel: situacao === "aprovado" && soTexto,
    campos: nomeados ? campos : campos.sort((a, b) => Number(a) - Number(b)),
  }
}

/** A Meta recusa campo vazio, com quebra de linha ou com espaços seguidos. */
const limpar = (v: string) => v.replace(/\s+/g, " ").trim().slice(0, 300)

export function textoDoModelo(m: Pick<Modelo, "titulo" | "corpo" | "rodape" | "campos">, valores: readonly string[]): string {
  const por = new Map(m.campos.map((c, i) => [c, limpar(valores[i] ?? "")]))
  const corpo = m.corpo.replace(CAMPO, (inteiro, c: string) => por.get(c) || inteiro)
  return [m.titulo && `*${m.titulo}*`, corpo, m.rodape].filter(Boolean).join("\n\n")
}

/** `null` quando falta preencher algum campo. */
export function componentesDoModelo(m: Pick<Modelo, "campos" | "nomeados">, valores: readonly string[]): TemplateComponent[] | null {
  const limpos = m.campos.map((_, i) => limpar(valores[i] ?? ""))
  if (limpos.some((v) => !v)) return null
  if (!limpos.length) return []
  return [{ type: "body", parameters: limpos.map((text, i) => ({ type: "text", ...(m.nomeados ? { parameter_name: m.campos[i] } : {}), text })) }]
}

/** Modelos que a loja pode pedir com um toque. A Meta analisa cada um na conta da loja. */
export const SUGESTOES = [
  {
    nome: "aparelho_pronto", titulo: "Aparelho pronto", categoria: "UTILITY", campos: ["Nome do cliente", "Aparelho"], exemplo: ["Maria", "Samsung A12"],
    corpo: "Olá, {{1}}! O conserto do seu {{2}} ficou pronto. Você já pode retirar na loja. Se tiver alguma dúvida, responda esta mensagem.",
  },
  {
    nome: "orcamento_pronto", titulo: "Orçamento pronto", categoria: "UTILITY", campos: ["Nome do cliente", "Aparelho"], exemplo: ["Maria", "Samsung A12"],
    corpo: "Olá, {{1}}! O orçamento do seu {{2}} ficou pronto. Responda esta mensagem para ver o valor e dizer se podemos fazer o conserto.",
  },
  {
    nome: "lembrete_retirada", titulo: "Lembrete de retirada", categoria: "UTILITY", campos: ["Nome do cliente", "Aparelho"], exemplo: ["Maria", "Samsung A12"],
    corpo: "Olá, {{1}}! Seu {{2}} está pronto e guardado na loja, esperando a retirada. Se precisar combinar um horário, responda esta mensagem.",
  },
  {
    nome: "retomar_conversa", titulo: "Retomar a conversa", categoria: "MARKETING", campos: ["Nome do cliente"], exemplo: ["Maria"],
    corpo: "Olá, {{1}}! Ficou alguma dúvida do nosso atendimento? Responda esta mensagem e continuamos por aqui.",
  },
] as const satisfies readonly { nome: string; titulo: string; categoria: "UTILITY" | "MARKETING"; campos: readonly string[]; exemplo: readonly string[]; corpo: string }[]

export const sugestaoDoModelo = (nome: string) => SUGESTOES.find((s) => s.nome === nome)
export const nomeDoModelo = (nome: string) => sugestaoDoModelo(nome)?.titulo ?? (nome.charAt(0).toUpperCase() + nome.slice(1)).replace(/_/g, " ")
export const nomeDoCampo = (m: Pick<Modelo, "nome" | "campos">, i: number) =>
  sugestaoDoModelo(m.nome)?.campos[i] ?? (/^\d+$/.test(m.campos[i]!) ? `Campo ${m.campos[i]}` : m.campos[i]!.replace(/_/g, " "))

/** O texto para ler antes de enviar: o que falta preencher aparece pelo nome, entre parênteses. */
export const previaDoModelo = (m: Pick<Modelo, "nome" | "titulo" | "corpo" | "rodape" | "campos">, valores: readonly string[] = []) =>
  textoDoModelo(m, m.campos.map((_, i) => valores[i]?.trim() || `(${nomeDoCampo(m, i).toLowerCase()})`))

export function pedidoDeModelo(s: (typeof SUGESTOES)[number]) {
  return {
    name: s.nome, language: "pt_BR", category: s.categoria, parameter_format: "POSITIONAL",
    components: [{ type: "BODY", text: s.corpo, example: { body_text: [[...s.exemplo]] } }],
  }
}
