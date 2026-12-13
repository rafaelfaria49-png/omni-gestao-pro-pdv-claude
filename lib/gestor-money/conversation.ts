export const MAX_ANEXO_CONVERSA = 4 * 1024 * 1024
export const MAX_TEXTO_CONVERSA = 1000

export type EntradaConversaWeb =
  | { tipo: "texto"; texto: string }
  | { tipo: "audio" | "documento"; arquivo: File }
  | { tipo: "confirmar"; token: string; respondendoA: string }

export type MensagemConversaWeb = {
  id: string
  entrada: string
  resposta: string[]
}

export type ConversaWebSnapshot = {
  historico: MensagemConversaWeb[]
  rascunho: {
    valorCentavos: string | null
    estado: "COLETANDO" | "AGUARDANDO_CONFIRMACAO" | "EM_EXECUCAO" | "INCERTO"
    confirmacao?: { token: string; respondendoA: string }
  } | null
  atualizouFinanceiro?: boolean
}
