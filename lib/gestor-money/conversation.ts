export const MAX_ANEXO_CONVERSA = 4 * 1024 * 1024
export const MAX_TEXTO_CONVERSA = 1000

export type EntradaConversaWeb =
  | { tipo: "texto"; texto: string }
  | { tipo: "audio" | "documento"; arquivo: File }
  | { tipo: "confirmar"; token: string; respondendoA: string }

/** Proposta em campos, para conferência antes de gravar. */
export type CartaoConfirmacaoWeb = {
  tipo: "saida" | "entrada" | "transferencia"
  titulo: string
  acao: string
  valorCentavos: string
  contraparte?: string
  linhas: Array<{ rotulo: string; valor: string }>
  avisos: string[]
  /** O que veio da tela ou do último lançamento. Cada troca é a própria frase enviada ao assistente. */
  presumido?: { texto: string; trocas: string[] }
  /** Exige atenção antes de confirmar (ex.: operação igual registrada há pouco). */
  alerta?: string
}

export type MensagemConversaWeb = {
  id: string
  entrada: string
  /** Como a mensagem foi enviada; as do botão Confirmar vêm como "acao". */
  origem: "texto" | "audio" | "documento" | "acao"
  resposta: string[]
  /** Só na proposta em aberto; as linhas do resumo saem de `resposta`. */
  cartao?: CartaoConfirmacaoWeb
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
