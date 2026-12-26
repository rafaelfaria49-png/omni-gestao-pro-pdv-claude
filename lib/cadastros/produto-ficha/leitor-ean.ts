/**
 * Leitor de EAN-13, EAN-8 e UPC-A a partir de pixels, para navegadores sem
 * `BarcodeDetector` (Windows, iPhone). Módulo PURO: recebe luminância, devolve o código.
 *
 * Várias linhas horizontais são lidas nos dois sentidos; só vale código com guardas,
 * zona de silêncio e dígito verificador corretos, repetido em pelo menos duas linhas.
 */
import { validarGtin } from "@/lib/cadastros/gtin"

/** Larguras (em módulos) dos padrões L; G é o L invertido e R usa as mesmas larguras do L. */
const PADROES_L = [[3, 2, 1, 1], [2, 2, 2, 1], [2, 1, 2, 2], [1, 4, 1, 1], [1, 1, 3, 2], [1, 2, 3, 1], [1, 1, 1, 4], [1, 3, 1, 2], [1, 2, 1, 3], [3, 1, 1, 2]]
const PADROES_G = PADROES_L.map((p) => [...p].reverse())
/** Primeiro dígito do EAN-13 = combinação de L e G nos seis dígitos da esquerda. */
const PARIDADE = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"]
const ERRO_MAX = 1.6

type Faixas = { larguras: number[]; comecaPreta: boolean }

/**
 * Preto e branco pelo meio entre o claro e o escuro da vizinhança: aguenta sombra e
 * mantém a largura das barras finas numa foto desfocada.
 */
function faixasDaLinha(linha: ArrayLike<number>): Faixas {
  const n = linha.length
  const bloco = Math.max(4, Math.round(n / 80))
  const blocos = Math.ceil(n / bloco)
  const minimos = new Float32Array(blocos).fill(255)
  const maximos = new Float32Array(blocos)
  let min = 255
  let max = 0
  for (let i = 0; i < n; i += 1) {
    const b = Math.floor(i / bloco)
    if (linha[i] < minimos[b]) minimos[b] = linha[i]
    if (linha[i] > maximos[b]) maximos[b] = linha[i]
    if (linha[i] < min) min = linha[i]
    if (linha[i] > max) max = linha[i]
  }
  // Área lisa (fundo) não tem limiar próprio: usa o do trecho com barras mais perto.
  const limiares = new Float32Array(blocos).fill(-1)
  for (let b = 0; b < blocos; b += 1) {
    let escuro = 255
    let claro = 0
    for (let k = Math.max(0, b - 2); k <= Math.min(blocos - 1, b + 2); k += 1) {
      if (minimos[k] < escuro) escuro = minimos[k]
      if (maximos[k] > claro) claro = maximos[k]
    }
    if (claro - escuro >= (max - min) * 0.3) limiares[b] = (claro + escuro) / 2
  }
  for (let b = 1; b < blocos; b += 1) if (limiares[b] < 0) limiares[b] = limiares[b - 1]
  for (let b = blocos - 2; b >= 0; b -= 1) if (limiares[b] < 0) limiares[b] = limiares[b + 1]
  const larguras: number[] = []
  let anterior = false
  let comecaPreta = false
  for (let i = 0; i < n; i += 1) {
    const preto = linha[i] < limiares[Math.floor(i / bloco)]
    if (i === 0) { comecaPreta = preto; anterior = preto; larguras.push(1); continue }
    if (preto === anterior) larguras[larguras.length - 1] += 1
    else { larguras.push(1); anterior = preto }
  }
  return { larguras, comecaPreta }
}

function melhorDigito(faixas: number[], inicio: number, padroes: number[][]): { digito: number; erro: number } {
  const total = faixas[inicio] + faixas[inicio + 1] + faixas[inicio + 2] + faixas[inicio + 3]
  let digito = -1
  let erro = Infinity
  for (let d = 0; d < 10; d += 1) {
    let e = 0
    for (let k = 0; k < 4; k += 1) e += Math.abs((faixas[inicio + k] * 7) / total - padroes[d][k])
    if (e < erro) { erro = e; digito = d }
  }
  return { digito, erro }
}

function guardaOk(faixas: number[], inicio: number, quantas: number, modulo: number): boolean {
  for (let k = 0; k < quantas; k += 1) {
    const razao = faixas[inicio + k] / modulo
    if (razao < 0.4 || razao > 1.9) return false
  }
  return true
}

function lerAPartirDe(faixas: number[], inicio: number, porLado: 6 | 4): string | null {
  const total = 3 + porLado * 4 + 5 + porLado * 4 + 3
  if (inicio + total > faixas.length) return null
  const modulos = 3 + porLado * 7 + 5 + porLado * 7 + 3
  let largura = 0
  for (let i = inicio; i < inicio + total; i += 1) largura += faixas[i]
  const modulo = largura / modulos
  if (modulo < 0.9) return null
  const silencioAntes = faixas[inicio - 1] ?? 0
  const silencioDepois = faixas[inicio + total] ?? 0
  if (silencioAntes < modulo * 4 || silencioDepois < modulo * 4) return null
  const centro = inicio + 3 + porLado * 4
  if (!guardaOk(faixas, inicio, 3, modulo) || !guardaOk(faixas, centro, 5, modulo) || !guardaOk(faixas, centro + 5 + porLado * 4, 3, modulo)) return null

  let esquerda = ""
  let paridade = ""
  for (let i = 0; i < porLado; i += 1) {
    const l = melhorDigito(faixas, inicio + 3 + i * 4, PADROES_L)
    const g = porLado === 6 ? melhorDigito(faixas, inicio + 3 + i * 4, PADROES_G) : { digito: -1, erro: Infinity }
    const escolhido = g.erro < l.erro ? g : l
    if (escolhido.erro > ERRO_MAX) return null
    esquerda += escolhido.digito
    paridade += g.erro < l.erro ? "G" : "L"
  }
  let direita = ""
  for (let i = 0; i < porLado; i += 1) {
    const r = melhorDigito(faixas, centro + 5 + i * 4, PADROES_L)
    if (r.erro > ERRO_MAX) return null
    direita += r.digito
  }
  if (porLado === 4) return esquerda + direita
  const primeiro = PARIDADE.indexOf(paridade)
  return primeiro < 0 ? null : `${primeiro}${esquerda}${direita}`
}

/** Uma linha de luminância (0 preto a 255 branco), no sentido em que veio. */
function lerSentido({ larguras, comecaPreta }: Faixas): string | null {
  for (let i = comecaPreta ? 2 : 1; i < larguras.length; i += 2) {
    for (const porLado of [6, 4] as const) {
      const codigo = lerAPartirDe(larguras, i, porLado)
      if (codigo && validarGtin(codigo).valid) return codigo
    }
  }
  return null
}

export function lerLinha(linha: ArrayLike<number>): string | null {
  const faixas = faixasDaLinha(linha)
  const ultimaPreta = faixas.larguras.length % 2 === 1 ? faixas.comecaPreta : !faixas.comecaPreta
  return lerSentido(faixas) ?? lerSentido({ larguras: [...faixas.larguras].reverse(), comecaPreta: ultimaPreta })
}

export type ImagemRgba = { data: ArrayLike<number>; width: number; height: number }

/** Quadro inteiro: linhas espalhadas pelo meio da imagem, com confirmação em duas delas. */
export function lerCodigoDaImagem({ data, width, height }: ImagemRgba, linhas = 21): string | null {
  const vistos = new Map<string, number>()
  const linha = new Float32Array(width)
  for (let n = 0; n < linhas; n += 1) {
    // Do centro para fora: é onde a pessoa enquadra o código.
    const passo = Math.ceil(n / 2) * (n % 2 ? 1 : -1)
    const y = Math.round(height / 2 + (passo * height * 0.8) / linhas)
    if (y < 0 || y >= height) continue
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4
      linha[x] = data[p] * 0.299 + data[p + 1] * 0.587 + data[p + 2] * 0.114
    }
    const codigo = lerLinha(linha)
    if (!codigo) continue
    const vezes = (vistos.get(codigo) ?? 0) + 1
    if (vezes >= 2) return codigo
    vistos.set(codigo, vezes)
  }
  return null
}
