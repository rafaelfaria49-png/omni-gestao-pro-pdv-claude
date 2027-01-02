/**
 * Títulos e legenda da arte. Módulo PURO.
 *
 * Funciona sem IA (textos padrão) e confere o que a IA escreveu: número, preço, desconto,
 * garantia ou frete só ficam se a pessoa ou o cadastro tiver dito. O preço entra por `{preco}`.
 */
import { MODELOS, type Modelo, type Motivo, type TipoItem } from "./tipos"
import type { PrecoArte } from "./marca"

export type Textos = { nome: string; titulos: Record<Modelo, string>; legenda: string; hashtags: string }

export const TITULO_MAX = 60
const PRECO = "{preco}"

const TITULOS: Record<Motivo | "servico" | "produto" | "semEstoque", readonly string[]> = {
  novo: ["Chegou na loja.", "Novidade na loja.", "Acabou de chegar."],
  campeao: ["O mais pedido.", "Todo mundo leva.", "O favorito da loja."],
  parado: ["Pronta entrega.", "Tem aqui na loja.", "É só vir buscar."],
  servico: ["A gente resolve.", "Deixa com a gente.", "Conserto aqui."],
  produto: ["Tem na loja.", "Pronta entrega.", "Vem buscar o seu."],
  semEstoque: ["Consulte na loja.", "Pergunte pra gente.", "Fale com a loja."],
}

const SIGLA = /^(?:[A-Z]{1,3}\d.*|\d.*|USB|LED|HD|SSD|TV|RGB|NFC|GPS|OTG|HDMI|FHD|UHD|RAM|PC|DVD|CD|JBL|LG|XL|GG|PP|3D|5G|4G|BTUS?)$/

/** "CABO USB TIPO C 2M" → "Cabo USB tipo C 2M". Nome que já tem minúsculas fica como está. */
export function nomeParaArte(nome: string): string {
  const limpo = nome.replace(/\s+/g, " ").trim()
  if (limpo !== limpo.toUpperCase()) return limpo.slice(0, 80)
  const palavras = limpo.split(" ").map((p, i) => (SIGLA.test(p) || p.length === 1 ? p : i === 0 ? p[0] + p.slice(1).toLowerCase() : p.toLowerCase()))
  return palavras.join(" ").slice(0, 80)
}

export function textosPadrao(item: { tipo: TipoItem; nome: string; estoque: number | null }, motivo?: Motivo | null): Textos {
  const nome = nomeParaArte(item.nome)
  const lista = item.tipo === "assunto" ? [nome.slice(0, TITULO_MAX)]
    : TITULOS[motivo ?? (item.tipo === "servico" ? "servico" : (item.estoque ?? 0) > 0 ? "produto" : "semEstoque")]
  const titulos = Object.fromEntries(MODELOS.map((m, i) => [m, lista[i % lista.length]])) as Record<Modelo, string>
  const fim = item.tipo === "servico" ? "Traga na loja ou chame a gente." : "Passe na loja ou chame a gente."
  return { nome: item.tipo === "assunto" ? "" : nome, titulos, legenda: `${nome.replace(/[.!?]$/, "")}. ${PRECO}. ${fim}`, hashtags: "" }
}

// ── conferência do que a IA escreveu ─────────────────────────────────────────

const chave = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()

/** Só pode aparecer se a pessoa ou o cadastro já tiver dito. */
const PROMESSAS = /\b(?:garantia|garantid\w*|gratis|gratuit\w*|frete|entrega gratis|desconto\w*|promocao|promocoes|oferta\w*|liquidacao|sem juros|parcel\w*|original|originais|oficial|autorizad\w*|certificad\w*|anatel|melhor preco|menor preco|mais barato|ultimas? unidades?|ultimos? dias?|so hoje|por tempo limitado|a prova d.?agua|vitalici\w*|devolucao|brinde\w*)\b/g

export function afirmacaoSemBase(frase: string, fonte: string): boolean {
  const [f, base] = [chave(frase.replaceAll(PRECO, "")), chave(fonte)]
  if (/r\$|\breais\b|%|\bpor cento\b/.test(f) && !/r\$|\breais\b|%/.test(base)) return true
  const numeros = new Set(base.match(/\d+/g) ?? [])
  if ((f.match(/\d+/g) ?? []).some((n) => !numeros.has(n))) return true
  return (f.match(PROMESSAS) ?? []).some((p) => !base.includes(p))
}

export function palavrasProibidas(naoUsar: string): string[] {
  return naoUsar.split(/[,;\n]/).map((p) => chave(p).trim()).filter((p) => p.length > 1)
}

const semControle = (t: unknown) => (typeof t === "string" ? t.replace(/[\u0000-\u0009\u000b-\u001f<>]/g, " ") : "")

function aceita(frase: string, fonte: string, proibidas: string[]): boolean {
  const f = chave(frase)
  return !afirmacaoSemBase(frase, fonte) && !proibidas.some((p) => f.includes(p))
}

/** `bruto` é a resposta da IA; o que não passa volta ao texto padrão. */
export function conferirTextos(bruto: Record<string, unknown>, padrao: Textos, fonte: string, naoUsar: string): Textos {
  const proibidas = palavrasProibidas(naoUsar)
  const curto = (v: unknown, max: number) => semControle(v).replace(/\s+/g, " ").replace(/^["“]|["”]$/g, "").trim().slice(0, max)

  const bons = [1, 2, 3, 4, 5, 6].map((n) => curto(bruto[`titulo${n}`], TITULO_MAX)).filter((t) => t && !t.includes("{") && aceita(t, fonte, proibidas))
  const titulos = Object.fromEntries(MODELOS.map((m, i) => [m, bons.length ? bons[i % bons.length] : padrao.titulos[m]])) as Record<Modelo, string>

  const nome = curto(bruto.nome, 60)
  const legenda = semControle(bruto.legenda).split(/(?<=[.!?])\s+/)
    .filter((f) => f.trim() && !/[#{}]/.test(f.replaceAll(PRECO, "")) && aceita(f, fonte, proibidas))
    .join(" ").replace(/[ \t]+/g, " ").trim().slice(0, 900)
  const hashtags = [...new Set(semControle(bruto.hashtags).match(/#?[\p{L}\d_]{3,30}/gu) ?? [])]
    .filter((h) => aceita(h, fonte, proibidas)).slice(0, 5).map((h) => (h.startsWith("#") ? h : `#${h}`)).join(" ")
  return {
    nome: nome && aceita(nome, fonte, proibidas) ? nome : padrao.nome,
    titulos,
    legenda: legenda.length >= 20 ? legenda : padrao.legenda,
    hashtags,
  }
}

/** Texto final: preço do cadastro no lugar de `{preco}`; sem preço, a frase dele sai. */
export function montarLegenda(textos: Pick<Textos, "legenda" | "hashtags">, preco: PrecoArte | null, contato: string): string {
  const valor = preco ? [preco.valor, preco.parcelas].filter(Boolean).join(" ") : ""
  let corpo = textos.legenda
  if (!preco) corpo = corpo.split(/(?<=[.!?])\s+/).filter((f) => !f.includes(PRECO)).join(" ")
  else if (corpo.includes(PRECO)) corpo = corpo.replaceAll(PRECO, valor)
  else corpo = `${corpo} ${valor}.`
  return [corpo.trim(), contato.trim(), textos.hashtags.trim()].filter(Boolean).join("\n\n")
}
