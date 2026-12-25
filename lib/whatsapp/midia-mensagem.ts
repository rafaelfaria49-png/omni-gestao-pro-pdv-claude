/**
 * WhatsApp HUB · foto, figurinha e áudio de uma mensagem. Módulo PURO, usado no servidor e na tela.
 *
 * Só o identificador do arquivo fica no banco (`payload.media.id`). O arquivo continua privado na Meta e é
 * buscado com o token da loja quando alguém abre a conversa; nenhum link público é criado.
 */
export type TipoMidia = "imagem" | "audio"
export type MidiaMensagem = { tipo: TipoMidia; id: string | null; link: string | null; vencida: boolean }
/** Gravado em `payload.media`. `ate` é quando a Meta apaga o arquivo. */
export type MidiaGuardada = { id: string; ate: string }

/** Prazos da Meta, contados do dia em que ela nos deu o identificador, não da data da mensagem. */
const DIAS_NA_META = { recebida: 7, enviada: 30 } as const
export const guardarMidia = (id: string, origem: keyof typeof DIAS_NA_META, agora = Date.now()): MidiaGuardada =>
  ({ id, ate: new Date(agora + DIAS_NA_META[origem] * 86_400_000).toISOString() })

const TIPO: Record<string, TipoMidia> = { image: "imagem", sticker: "imagem", audio: "audio" }
const objeto = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

/** Lê o identificador no objeto da mensagem que a Meta mandou (`image`, `sticker` ou `audio`). */
export function mediaDaMeta(mensagem: { type?: string }): { media?: MidiaGuardada } {
  const tipo = mensagem.type ?? ""
  if (!TIPO[tipo]) return {}
  const id = objeto((mensagem as Record<string, unknown>)[tipo]).id
  return typeof id === "string" && id.trim() ? { media: guardarMidia(id.trim(), "recebida") } : {}
}

export function lerMidia(m: { messageType: string; payload?: unknown }, agora = Date.now()): MidiaMensagem | null {
  const tipo = TIPO[m.messageType]
  if (!tipo) return null
  const payload = objeto(m.payload)
  const { id, ate } = objeto(payload.media)
  const link = objeto(payload.cloud).link
  return {
    tipo,
    id: typeof id === "string" && id ? id : null,
    link: typeof link === "string" && link.startsWith("https://") ? link : null,
    vencida: typeof ate === "string" && Date.parse(ate) < agora,
  }
}

/** Limite da Meta para o texto que vai junto da foto. */
export const LEGENDA_MAX = 1024
