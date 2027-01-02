/**
 * Leitura de pixels no navegador, sem IA e sem rede: recorte de fundo liso, área útil do
 * produto e cores do logo. Módulo PURO (recebe o vetor RGBA).
 */

export type Area = { x: number; y: number; largura: number; altura: number }

/** Retângulo com tudo que é visível; `null` se a imagem for vazia. */
export function areaVisivel(px: Uint8ClampedArray, largura: number, altura: number, alfaMin = 24): Area | null {
  let [x0, y0, x1, y1] = [largura, altura, -1, -1]
  for (let y = 0; y < altura; y++) {
    for (let x = 0; x < largura; x++) {
      if (px[(y * largura + x) * 4 + 3] < alfaMin) continue
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      y1 = y
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, largura: x1 - x0 + 1, altura: y1 - y0 + 1 }
}

export function temTransparencia(px: Uint8ClampedArray): boolean {
  let vazios = 0
  const passo = Math.max(1, Math.floor(px.length / 4 / 20_000)) * 4
  for (let i = 3; i < px.length; i += passo) if (px[i] < 24) vazios++
  return vazios > (px.length / passo) * 0.02
}

const mediana = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1]
const BORDA_LISA = 0.94
const PARECIDO = 26
const DIFERENTE = 60

/**
 * Apaga o fundo quando ele é liso e claro (foto de fornecedor, fundo branco). Só some o que
 * está ligado à borda: branco DENTRO do produto fica. Foto de balcão devolve `false` e não muda.
 */
export function recortarFundoLiso(px: Uint8ClampedArray, largura: number, altura: number): boolean {
  const total = largura * altura
  const borda: number[] = []
  for (let x = 0; x < largura; x++) borda.push(x, (altura - 1) * largura + x)
  for (let y = 1; y < altura - 1; y++) borda.push(y * largura, y * largura + largura - 1)
  const fundo = [0, 1, 2].map((c) => mediana(borda.map((i) => px[i * 4 + c])))
  if (Math.min(...fundo) < 205) return false
  const distancia = (i: number) => Math.max(Math.abs(px[i * 4] - fundo[0]), Math.abs(px[i * 4 + 1] - fundo[1]), Math.abs(px[i * 4 + 2] - fundo[2]))
  if (borda.filter((i) => distancia(i) <= PARECIDO).length < borda.length * BORDA_LISA) return false

  const fora = new Uint8Array(total)
  const fila = new Int32Array(total)
  let [inicio, fim] = [0, 0]
  const entrar = (i: number) => { if (!fora[i] && distancia(i) <= PARECIDO) { fora[i] = 1; fila[fim++] = i } }
  borda.forEach(entrar)
  while (inicio < fim) {
    const i = fila[inicio++]
    const x = i % largura
    if (x > 0) entrar(i - 1)
    if (x < largura - 1) entrar(i + 1)
    if (i >= largura) entrar(i - largura)
    if (i < total - largura) entrar(i + largura)
  }
  const sobra = (total - fim) / total
  if (sobra < 0.02 || sobra > 0.92) return false

  // Contorno: meio transparente conforme a mistura com o fundo, para não ficar serrilhado.
  for (let i = 0; i < total; i++) {
    if (fora[i]) { px[i * 4 + 3] = 0; continue }
    const x = i % largura
    const vizinho = (x > 0 && fora[i - 1]) || (x < largura - 1 && fora[i + 1]) || (i >= largura && fora[i - largura]) || (i < total - largura && fora[i + largura])
    if (vizinho) px[i * 4 + 3] = Math.round(255 * Math.min(1, Math.max(0.25, distancia(i) / DIFERENTE)))
  }
  return true
}

const hex = (c: readonly number[]) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`.toUpperCase()

/** Cor forte, cor escura e cor de apoio do logo; `null` no que o logo não tem. */
export function coresDoLogo(px: Uint8ClampedArray): { principal: string | null; escura: string | null; destaque: string | null } {
  const grupos = new Map<number, { n: number; soma: [number, number, number] }>()
  const passo = Math.max(1, Math.floor(px.length / 4 / 40_000)) * 4
  let vistos = 0
  for (let i = 0; i < px.length; i += passo) {
    if (px[i + 3] < 128) continue
    vistos++
    const chave = ((px[i] >> 4) << 8) | ((px[i + 1] >> 4) << 4) | (px[i + 2] >> 4)
    const g = grupos.get(chave) ?? { n: 0, soma: [0, 0, 0] }
    g.n++
    for (const c of [0, 1, 2] as const) g.soma[c] += px[i + c]
    grupos.set(chave, g)
  }
  const cores = [...grupos.values()].filter((g) => g.n > vistos * 0.004).map((g) => {
    const rgb = g.soma.map((s) => s / g.n)
    const [max, min] = [Math.max(...rgb), Math.min(...rgb)]
    const d = max - min
    const matiz = d < 1 ? 0 : max === rgb[0] ? ((rgb[1] - rgb[2]) / d + 6) % 6 : max === rgb[1] ? (rgb[2] - rgb[0]) / d + 2 : (rgb[0] - rgb[1]) / d + 4
    return { rgb, n: g.n, viva: d, max, matiz: matiz * 60 }
  })
  const vivas = cores.filter((c) => c.viva > 60 && c.max > 90).sort((a, b) => b.n * b.viva - a.n * a.viva)
  const longe = (a: number, b: number) => { const d = Math.abs(a - b); return Math.min(d, 360 - d) }
  const principal = vivas[0]
  const destaque = principal && vivas.find((c) => longe(c.matiz, principal.matiz) > 25)
  const escura = cores.filter((c) => c.max < 80).sort((a, b) => b.n - a.n)[0]
  return { principal: principal ? hex(principal.rgb) : null, escura: escura ? hex(escura.rgb) : null, destaque: destaque ? hex(destaque.rgb) : null }
}
