/**
 * Apoio à fala na ficha de produto. Módulo PURO, roda no navegador, sem IA e sem rede.
 *
 * 1. `normalizarNumerosFalados`: "venda trinta e nove e noventa" → "venda 39,90". O
 *    interpretador canônico só reconhece valor com algarismos no texto.
 * 2. `lerCorrecaoFalada`: "muda o preço para 35" vira uma troca de campo direta.
 * 3. `previaDaFala`: o que já dá para mostrar enquanto a pessoa ainda fala.
 *
 * Nada aqui grava ou guarda a fala.
 */
import { extrairDeterministico } from "@/lib/cadastros/natural-text/extracao-deterministica"
import type { NomeCampoTextoLivre } from "@/lib/cadastros/natural-text/types"

const UNIDADES: Record<string, number> = {
  um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9,
}
const DEZ_A_DEZENOVE: Record<string, number> = {
  dez: 10, onze: 11, doze: 12, treze: 13, quatorze: 14, catorze: 14, quinze: 15, dezesseis: 16, dezessete: 17, dezoito: 18, dezenove: 19,
}
const DEZENAS: Record<string, number> = {
  vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80, noventa: 90,
}
const CENTENAS: Record<string, number> = {
  cem: 100, cento: 100, duzentos: 200, duzentas: 200, trezentos: 300, trezentas: 300, quatrocentos: 400, quatrocentas: 400,
  quinhentos: 500, quinhentas: 500, seiscentos: 600, seiscentas: 600, setecentos: 700, setecentas: 700,
  oitocentos: 800, oitocentas: 800, novecentos: 900, novecentas: 900,
}

type Token = { texto: string; chave: string; palavra: boolean }

function chaveDe(texto: string): string {
  return texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
}

function tokenizar(texto: string): Token[] {
  return (texto.match(/[\p{L}]+|[^\p{L}]+/gu) ?? []).map((t) => ({ texto: t, chave: chaveDe(t), palavra: /^\p{L}+$/u.test(t) }))
}

/** Próxima palavra separada só por espaço (vírgula ou ponto encerram o número). */
function proximaPalavra(tokens: Token[], i: number): number {
  return tokens[i + 1] && /^\s+$/.test(tokens[i + 1].texto) && tokens[i + 2]?.palavra ? i + 2 : -1
}

/** Lê "e <palavra>" ou "<palavra>" a partir do fim do número atual. */
function continuacao(tokens: Token[], fim: number): { indice: number; comE: boolean } | null {
  const seguinte = proximaPalavra(tokens, fim)
  if (seguinte < 0) return null
  if (tokens[seguinte].chave !== "e") return { indice: seguinte, comE: false }
  const depois = proximaPalavra(tokens, seguinte)
  return depois < 0 ? null : { indice: depois, comE: true }
}

type Lido = { valor: number; fim: number; artigo: boolean }

/** Um número por extenso até 999.999, respeitando a ordem centena → dezena → unidade. */
function lerNumero(tokens: Token[], inicio: number): Lido | null {
  let fim = inicio
  let milhares = 0
  let parcial = 0
  /** Próxima ordem aceita: 100, 10 ou 1; 0 = grupo fechado. */
  let ordem = 1000
  let lidos = 0
  let indice = inicio
  let comE = true
  for (;;) {
    const chave = tokens[indice].chave
    if (chave === "mil" && milhares === 0) {
      milhares = (parcial || 1) * 1000
      parcial = 0
      ordem = 1000
    } else if (chave in CENTENAS && ordem > 100) {
      parcial += CENTENAS[chave]; ordem = 100
    } else if (chave in DEZENAS && ordem > 10 && comE) {
      parcial += DEZENAS[chave]; ordem = 10
    } else if (chave in DEZ_A_DEZENOVE && ordem > 10 && comE) {
      parcial += DEZ_A_DEZENOVE[chave]; ordem = 0
    } else if (chave in UNIDADES && ordem > 1 && comE) {
      parcial += UNIDADES[chave]; ordem = 0
    } else break
    lidos += 1
    fim = indice
    const proximo = continuacao(tokens, fim)
    if (!proximo) break
    // "dois mil quinhentos" dispensa o "e"; dezena e unidade exigem ("trinta e nove").
    indice = proximo.indice
    comE = proximo.comE || ordem === 1000
  }
  if (lidos === 0) return null
  const primeira = tokens[inicio].chave
  return { valor: milhares + parcial, fim, artigo: lidos === 1 && (primeira === "um" || primeira === "uma") }
}

const CONTEXTO_VALOR = /(?:cust(?:o|a|ou)|paguei|comprei|vend(?:o|e|a|er)|pre[cç]o|valor|sai|por|para|pra|r\$)\s*(?:de|a|é|eh|por|para|pra|r\$)?\s*$/i

/** Converte números por extenso em algarismos; "um/uma" sozinho continua artigo. */
export function normalizarNumerosFalados(texto: string): string {
  const tokens = tokenizar(texto)
  let saida = ""
  let i = 0
  while (i < tokens.length) {
    const lido = tokens[i].palavra ? lerNumero(tokens, i) : null
    if (!lido || lido.artigo) { saida += tokens[i].texto; i += 1; continue }
    const emValor = CONTEXTO_VALOR.test(saida)
    let numero = String(lido.valor)
    let fim = lido.fim
    if (emValor) {
      // "trinta e nove e noventa": o segundo número são os centavos.
      const proximo = continuacao(tokens, fim)
      const centavos = proximo?.comE ? lerNumero(tokens, proximo.indice) : null
      if (centavos && !centavos.artigo && centavos.valor >= 10 && centavos.valor <= 99) {
        numero += `,${centavos.valor}`
        fim = centavos.fim
      }
    }
    saida += numero
    i = fim + 1
  }
  return saida
    // "39 reais e 90 centavos" → "39,90 reais"
    .replace(/\b(\d+)\s+reais?\s+e\s+(\d{1,2})(?:\s+centavos?)?\b/gi, (_, r: string, c: string) => `${r},${c.padStart(2, "0")} reais`)
    // O próprio reconhecedor às vezes devolve "39 e 90" depois de "venda".
    .replace(/((?:cust(?:o|a|ou)|paguei|vend(?:o|e|a)|pre[cç]o|por)\s+(?:de\s+|a\s+|por\s+)?(?:r\$\s*)?)(\d{1,6})\s+e\s+(\d{2})\b(?!\s*(?:unidades?|pe[cç]as?|dias?|meses))/gi, "$1$2,$3")
}

const ROTULOS_CORRECAO: ReadonlyArray<{ campo: NomeCampoTextoLivre; padrao: string }> = [
  { campo: "custo", padrao: "(?:pre[cç]o\\s+de\\s+custo|custo)" },
  { campo: "preco", padrao: "(?:pre[cç]o\\s+de\\s+venda|pre[cç]o|valor|venda)" },
  { campo: "estoque", padrao: "(?:estoque(?:\\s+inicial)?|quantidade)" },
  { campo: "nome", padrao: "(?:nome|t[ií]tulo)" },
  { campo: "categoria", padrao: "categoria" },
  { campo: "marca", padrao: "marca" },
  { campo: "fornecedor", padrao: "fornecedor" },
  { campo: "garantia", padrao: "garantia" },
  { campo: "descricao", padrao: "descri[cç][aã]o" },
]
const VERBO_CORRECAO = "(?:muda|mude|mudar|troca|troque|trocar|corrige|corrija|corrigir|altera|altere|alterar|coloca|coloque|p[oõ]e|bota)"

export type CorrecaoFalada = { campo: NomeCampoTextoLivre; valor: string }

function valorDaCorrecao(campo: NomeCampoTextoLivre, bruto: string): string | null {
  const texto = bruto.trim().replace(/[.\s]+$/g, "")
  if (!texto) return null
  if (campo === "preco" || campo === "custo") {
    const m = /^(?:r\$\s*)?(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)(?:\s*reais?)?$/i.exec(texto)
    if (!m) return null
    return m[1].includes(",") || /^\d{1,3}(?:\.\d{3})+$/.test(m[1]) ? m[1] : m[1].replace(".", ",")
  }
  if (campo === "estoque") return /^(\d{1,6})(?:\s*(?:unidades?|pe[cç]as?|itens?))?$/i.exec(texto)?.[1] ?? null
  if (campo === "garantia") {
    const m = /^(\d{1,4})\s*(dias?|m[eê]s|meses|anos?)?$/i.exec(texto)
    if (!m) return null
    const unidade = (m[2] ?? "dias").toLowerCase()
    return String(Number(m[1]) * (unidade.startsWith("m") ? 30 : unidade.startsWith("a") ? 365 : 1))
  }
  return texto[0].toLocaleUpperCase("pt-BR") + texto.slice(1)
}

/** Vazio = não é um pedido de correção; segue para o interpretador normal. */
export function lerCorrecaoFalada(textoNormalizado: string): CorrecaoFalada[] {
  const texto = textoNormalizado.trim()
  if (!new RegExp(`^(?:agora\\s+|e\\s+|n[aã]o,?\\s+)?${VERBO_CORRECAO}(?!\\p{L})`, "iu").test(texto)) return []
  const correcoes: CorrecaoFalada[] = []
  // Cada pedido vai até o próximo verbo ou até ", <campo> para".
  const partes = texto.split(new RegExp(`(?:,|\\be\\b)?\\s*(?<!\\p{L})${VERBO_CORRECAO}(?!\\p{L})\\s*`, "iu")).filter((p) => p.trim())
  const campos = ROTULOS_CORRECAO.map((r) => r.padrao).join("|")
  for (const parte of partes) {
    for (const pedaco of parte.split(new RegExp(`(?:,|\\s+e)\\s+(?=(?:o|a)?\\s*(?:${campos})\\s+(?:para|pra|por)(?!\\p{L}))`, "iu"))) {
      for (const { campo, padrao } of ROTULOS_CORRECAO) {
        const m = new RegExp(`^(?:(?:o|a|no|na)\\s+)?${padrao}\\s+(?:para|pra|por|em|é|:)\\s*(?:o\\s+|a\\s+)?(.+)$`, "iu").exec(pedaco.trim())
        if (!m) continue
        const valor = valorDaCorrecao(campo, m[1])
        if (valor && !correcoes.some((c) => c.campo === campo)) correcoes.push({ campo, valor })
        break
      }
    }
  }
  return correcoes
}

const INICIO_DADO = /[,;.]?\s*(?<!\p{L})(?:c[oó]digo\s+de\s+barras|cust(?:o|a|ou|ando)|paguei|comprei|vend(?:o|e|a|endo|er)|pre[cç]o|valor|estoque|garantia|fornecedor|sku|ean|ncm|cest|r\$|por\s+(?:r\$\s*)?\d|\d+\s*(?:unidades?|pe[cç]as?|itens?|caixas?))(?!\p{L})/iu

/** Começo da frase, antes do primeiro dado de preço ou estoque: é o nome do produto. */
export function nomeDaFala(textoNormalizado: string): string {
  const limpo = textoNormalizado.replace(/\s+/g, " ").trim()
  const corte = INICIO_DADO.exec(limpo)
  const nome = (corte ? limpo.slice(0, corte.index) : limpo)
    .replace(/^(?:cadastr(?:a|e|ar)|novo\s+produto|produto|adiciona|coloca)\s+/i, "")
    .replace(/[\s,;.-]+$/g, "")
    .slice(0, 120)
  return nome ? nome[0].toLocaleUpperCase("pt-BR") + nome.slice(1) : ""
}

/** Categoria da loja citada na fala, no singular ou no plural ("capinha" acha "Capinhas"). */
export function categoriaNaFala(texto: string, opcoes: readonly string[]): string {
  const palavras = ` ${chaveDe(texto).replace(/[^\p{L}\d]+/gu, " ").trim()} `
  let achada = ""
  for (const opcao of opcoes) {
    const chave = chaveDe(opcao).replace(/[^\p{L}\d]+/gu, " ").trim()
    const raiz = chave.replace(/s\b/g, "")
    if (raiz.length < 3 || opcao.length <= achada.length) continue
    if (palavras.includes(` ${chave} `) || palavras.includes(` ${raiz} `)) achada = opcao
  }
  return achada
}

export type PreviaFala = Array<{ campo: NomeCampoTextoLivre; rotulo: string; valor: string }>

const reais = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }).replace(/\u00a0/g, " ")

/** Lista ao vivo no celular: só o que o texto já afirma. Campo ainda não dito vem vazio. */
export function previaDaFala(texto: string, categorias: readonly string[] = []): PreviaFala {
  const normalizado = normalizarNumerosFalados(texto)
  const lido = extrairDeterministico(normalizado)
  return [
    { campo: "nome", rotulo: "Nome", valor: nomeDaFala(normalizado) },
    { campo: "categoria", rotulo: "Categoria", valor: categoriaNaFala(normalizado, categorias) },
    { campo: "custo", rotulo: "Custo", valor: lido.custo ? reais(lido.custo.valor) : "" },
    { campo: "preco", rotulo: "Venda", valor: lido.preco ? reais(lido.preco.valor) : "" },
    { campo: "estoque", rotulo: "Estoque", valor: lido.estoque ? String(lido.estoque.valor) : "" },
  ]
}

/** Valor vindo do interpretador ("39.9") no formato que a ficha mostra e grava ("39,90"). */
export function valorParaCampo(campo: NomeCampoTextoLivre, valor: string): string {
  if (campo !== "preco" && campo !== "custo") return valor
  const n = Number(valor)
  return Number.isFinite(n) ? n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : valor
}
