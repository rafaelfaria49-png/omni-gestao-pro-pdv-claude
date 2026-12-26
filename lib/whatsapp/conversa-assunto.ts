/**
 * WhatsApp HUB · o assunto da conversa em palavras de loja (núcleo puro).
 *
 * Alimenta a lista ("Preço de tela", "Reclamação"), o aviso de que uma pessoa deve responder e a ficha do
 * cliente. Só lê a mensagem: não responde, não calcula preço e não decide envio.
 */
import { acharModeloNoTexto, falaDeTela, type ModeloParaBusca } from "@/lib/cadastros/telas/modelo"
import { classifyWhatsAppIntent, type WhatsAppIntentKind } from "@/lib/whatsapp/whatsapp-intent-classifier"

export type AssuntoTom = "bom" | "atencao" | "problema" | "neutro"
export type AssuntoConversa = {
  /** Curto, para a lista. */
  rotulo: string
  tom: AssuntoTom
  /** Frase para a ficha do cliente. */
  frase: string
  sobreTela: boolean
}

const normalizar = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "")

const RECLAMA = /\b(reclam\w*|reembolso|devolver|devolucao|procon|dinheiro de volta)\b/
/** A loja já atendeu ou vendeu… */
const JA_ATENDIDO = /\b(trocaram|trocou|arrumaram|arrumou|consertaram|consertou|colocaram|comprei|peguei|de novo|voltou|mesmo (?:defeito|problema))\b/
/** …e agora algo deu errado. Sozinho, "não liga" é só um pedido de conserto. */
const DEU_ERRADO = /\b(defeito|parou|quebrou|estragou|descolou|falhando|travando|piscando|manch\w*|problema|ruim|pessim\w*|nao (?:esta |ta )?(?:funciona\w*|liga\w*|carrega\w*|presta\w*|pega\w*))\b/
const SEM_PROBLEMA = /\b(sem|nenhum|nao tem|nao teve) (?:defeito|problema)s?\b/g
const PEDE_PESSOA = /\b(atendente|gerente|falar com (?:alguem|uma pessoa|o dono|a dona|o responsavel|voces|vcs))\b/

export function pareceReclamacao(texto: string): boolean {
  const t = normalizar(texto).replace(SEM_PROBLEMA, "")
  return RECLAMA.test(t) || (JA_ATENDIDO.test(t) && DEU_ERRADO.test(t))
}

/** Reclamação vence: quem reclama e pede um atendente está reclamando. */
export function pedeUmaPessoa(texto: string): "reclamacao" | "pedido" | null {
  if (pareceReclamacao(texto)) return "reclamacao"
  return PEDE_PESSOA.test(normalizar(texto)) ? "pedido" : null
}

const POR_INTENCAO: Partial<Record<WhatsAppIntentKind, { rotulo: string; frase: string }>> = {
  CONSULTA_PRODUTO_ESTOQUE: { rotulo: "Produto", frase: "Procura um produto." },
  ORCAMENTO_ASSISTENCIA: { rotulo: "Orçamento", frase: "Quer um orçamento de conserto." },
  STATUS_OS: { rotulo: "Andamento da OS", frase: "Quer saber como está o conserto." },
  GARANTIA: { rotulo: "Garantia", frase: "Perguntou sobre a garantia." },
  FINANCEIRO_CLIENTE: { rotulo: "Pagamento", frase: "Falou sobre pagamento." },
}

/** Foto, áudio e outros anexos chegam com o corpo "[Imagem]", "[Áudio]"…: não há texto para entender. */
export const semTexto = (corpo: string) => !corpo.trim() || /^\[[^\]]+\]$/.test(corpo.trim())

export function assuntoDaMensagem(texto: string, telas: readonly ModeloParaBusca[]): AssuntoConversa | null {
  if (semTexto(texto)) return null
  const pessoa = pedeUmaPessoa(texto)
  if (pessoa === "reclamacao") return { rotulo: "Reclamação", tom: "problema", frase: "Parece uma reclamação.", sobreTela: false }
  if (pessoa === "pedido") return { rotulo: "Quer falar com uma pessoa", tom: "atencao", frase: "Pediu para falar com uma pessoa.", sobreTela: false }
  if (falaDeTela(texto)) {
    const achado = acharModeloNoTexto(texto, telas)
    return achado.tipo === "exato"
      ? { rotulo: "Preço de tela", tom: "bom", frase: `Quer o preço da tela do ${achado.modelo.modelo}.`, sobreTela: true }
      : { rotulo: "Falta confirmar o modelo", tom: "atencao", frase: "Quer o preço de uma tela. Falta confirmar o modelo.", sobreTela: true }
  }
  const { intent, entities } = classifyWhatsAppIntent({ text: texto })
  const base = POR_INTENCAO[intent]
  if (!base) return null
  const produto = intent === "CONSULTA_PRODUTO_ESTOQUE" ? entities.termoProduto?.trim() : ""
  return { rotulo: base.rotulo, tom: "neutro", frase: produto ? `Procura um produto: ${produto}.` : base.frase, sobreTela: false }
}
