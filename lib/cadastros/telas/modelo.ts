/**
 * Tabela de telas · achar, no texto do cliente, o modelo cadastrado pela loja (núcleo puro).
 *
 * Preço errado é pior que nenhum preço: "S23 Ultra" nunca vira "S23", "Note 12" nunca vira "Redmi 12", e
 * qualquer sobra (5G não cadastrado, dois aparelhos na mesma mensagem) volta como dúvida para uma pessoa.
 */

const MARCA_POR_PALAVRA: Record<string, string> = {
  samsung: "samsung", galaxy: "samsung", apple: "apple", iphone: "apple", ipad: "apple",
  motorola: "motorola", moto: "motorola", xiaomi: "xiaomi", redmi: "xiaomi", poco: "xiaomi",
  realme: "realme", infinix: "infinix", tecno: "tecno", asus: "asus", zenfone: "asus", lg: "lg", nokia: "nokia",
}
/** Palavras que o cliente costuma omitir. "iphone", "redmi" e "poco" ficam: sem elas, "12" pode ser outro aparelho. */
const OMITIVEIS = new Set(["samsung", "galaxy", "apple", "motorola", "moto", "xiaomi"])
/** Depois do modelo, qualquer uma destas indica OUTRO aparelho. */
const VARIANTES = new Set(["pro", "max", "plus", "ultra", "lite", "mini", "fe", "neo", "power", "play", "fusion", "prime", "core", "edge", "note", "s"])
const REDES = new Set(["4g", "5g"])

export function tokensModelo(texto: string): string[] {
  const brutos = texto
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/(\d)\s*\+/g, "$1 plus ")
    .replace(/promax/g, "pro max")
    // "ip11" e "i11" são jeitos comuns de escrever iPhone 11.
    .replace(/\bip?\s?(1[1-9])(?!\d)/g, "iphone $1")
    .replace(/\b([45])\s*g\b/g, "$1g")
    // "iphone13" → "iphone 13"; "13pro" → "13 pro"; "a54", "g22" e "a52s" ficam inteiros.
    .replace(/([a-z]{2,})(\d)/g, "$1 $2")
    .replace(/(\d)([a-z]{2,})/g, "$1 $2")
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
  const tokens: string[] = []
  for (const t of brutos) {
    const anterior = tokens[tokens.length - 1]
    // "a 54" → "a54", só para letras usadas em linhas de aparelho.
    if (anterior && /^[acefgjmsx]$/.test(anterior) && /^\d{1,2}s?$/.test(t)) tokens[tokens.length - 1] = anterior + t
    else tokens.push(t)
  }
  return tokens
}

export function chaveModeloTela(marca: string, modelo: string): string {
  const nome = tokensModelo(modelo)
  const familia = marcaDoAparelho(marca, modelo)
  return [familia, ...nome.filter((t) => !OMITIVEIS.has(t))].filter(Boolean).join(" ")
}

function marcaDoAparelho(marca: string, modelo: string): string {
  const palavras = [...tokensModelo(marca), ...tokensModelo(modelo)]
  return palavras.map((p) => MARCA_POR_PALAVRA[p]).find(Boolean) ?? tokensModelo(marca).join(" ")
}

export type ModeloParaBusca = { id: string; marca: string; modelo: string }
export type ModeloEncontrado<T> =
  | { tipo: "exato"; modelo: T }
  | { tipo: "duvida"; candidatos: T[] }
  | { tipo: "nenhum" }

/** O nome do produto traz "Pro", "Plus", "5G"… que o cliente não disse: pode ser de outro aparelho. */
export function temVarianteDiferente(pedido: string, nome: string): boolean {
  const ditas = new Set(tokensModelo(pedido))
  return tokensModelo(nome).some((t) => (VARIANTES.has(t) || REDES.has(t)) && !ditas.has(t))
}

type Casamento<T> = { modelo: T; inicio: number; fim: number; certo: boolean }

export function acharModeloNoTexto<T extends ModeloParaBusca>(texto: string, modelos: readonly T[]): ModeloEncontrado<T> {
  const todos = tokensModelo(texto)
  const marcasCitadas = new Set(todos.map((t) => MARCA_POR_PALAVRA[t]).filter(Boolean))
  const fala = todos.filter((t) => !OMITIVEIS.has(t))
  const casamentos: Casamento<T>[] = []

  for (const modelo of modelos) {
    const marca = marcaDoAparelho(modelo.marca, modelo.modelo)
    if (marcasCitadas.size && !marcasCitadas.has(marca)) continue
    const nome = tokensModelo(modelo.modelo).filter((t) => !OMITIVEIS.has(t))
    const rede = nome.find((t) => REDES.has(t))
    const alvo = nome.filter((t) => !REDES.has(t))
    if (!alvo.length) continue
    for (let i = 0; i < fala.length; i++) {
      let n = 0
      while (n < alvo.length && fala[i + n] === alvo[n]) n++
      const fim = i + n
      // Uma palavra sem número ("iphone", "note") não identifica aparelho; "iphone xr" identifica.
      if (n < 2 && !/\d/.test(alvo.slice(0, n).join(""))) continue
      // "note 12" não é o "12". Já "pro" antes do modelo costuma ser "para o": "tela pro A54".
      if (i > 0 && fala[i - 1] !== "pro" && VARIANTES.has(fala[i - 1])) continue
      const seguinte = fala[fim]
      if (n < alvo.length) {
        // Cliente disse menos que o cadastro ("s23" × "S23 Ultra"): pode ser, mas alguém confirma.
        if (!seguinte || !VARIANTES.has(seguinte)) casamentos.push({ modelo, inicio: i, fim, certo: false })
        continue
      }
      if (seguinte && VARIANTES.has(seguinte)) continue
      const redeDita = seguinte && REDES.has(seguinte) ? seguinte : undefined
      casamentos.push({ modelo, inicio: i, fim: redeDita ? fim + 1 : fim, certo: redeDita === rede })
    }
  }

  const certos = casamentos.filter((c) => c.certo)
  const idsCertos = [...new Set(certos.map((c) => c.modelo.id))]
  if (idsCertos.length === 1) return { tipo: "exato", modelo: certos[0].modelo }
  const base = idsCertos.length ? certos : casamentos
  const candidatos = [...new Map(base.map((c) => [c.modelo.id, c.modelo])).values()].slice(0, 5)
  return candidatos.length ? { tipo: "duvida", candidatos } : { tipo: "nenhum" }
}

/** Reclamação, garantia já em uso ou pedido de uma pessoa: responder com preço seria a pior resposta. */
const PARA_UMA_PESSOA =
  /\b(trocaram|trocou|arrumaram|consertaram|comprei|com defeito|reclam\w*|reembolso|devolver|devolucao|cancelar|procon|atendente|gerente|falar com)\b/

/** Pergunta sobre a tela do aparelho (não película, capinha ou protetor). */
export function falaDeTela(texto: string): boolean {
  const t = texto.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "")
  if (PARA_UMA_PESSOA.test(t)) return false
  if (!/\b(telas?|telinha|display|frontal|visor|vidro|touch|lcd)\b/.test(t)) return false
  return !/\b(pelicula|capinha|capa|protetor)\b/.test(t)
}
