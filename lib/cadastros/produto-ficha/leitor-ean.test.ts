import { describe, expect, it } from "vitest"
import { lerCodigoDaImagem, lerLinha } from "./leitor-ean"

const L = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"]
const R = L.map((p) => [...p].map((b) => (b === "1" ? "0" : "1")).join(""))
const G = R.map((p) => [...p].reverse().join(""))
const PARIDADE = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"]

function barras(codigo: string): string {
  const d = [...codigo].map(Number)
  if (codigo.length === 8) return `101${d.slice(0, 4).map((n) => L[n]).join("")}01010${d.slice(4).map((n) => R[n]).join("")}101`
  const paridade = PARIDADE[d[0]]
  return `101${d.slice(1, 7).map((n, i) => (paridade[i] === "L" ? L : G)[n]).join("")}01010${d.slice(7).map((n) => R[n]).join("")}101`
}

/** Pseudoaleatório fixo: o teste não oscila. */
function ruido(semente: number) { let s = semente; return () => { s = (s * 16807) % 2147483647; return s / 2147483647 - 0.5 } }

function imagem(codigo: string, opts: { modulo?: number; ruido?: number; sombra?: boolean; inverter?: boolean; inclinar?: number; desfoque?: number } = {}) {
  const { modulo = 3, inclinar = 0 } = opts
  const bits = `${"0".repeat(12)}${barras(codigo)}${"0".repeat(12)}`
  const width = Math.round(bits.length * modulo)
  const height = 120
  const data = new Uint8ClampedArray(width * height * 4)
  const sorteio = ruido(7)
  for (let y = 0; y < height; y += 1) {
    const linha = Array.from({ length: width }, (_, x) => {
      const origem = Math.floor((x + inclinar * (y - height / 2)) / modulo)
      return bits[origem] === "1" ? 30 : 225
    })
    for (let x = 0; x < width; x += 1) {
      const raio = opts.desfoque ?? 0
      let v = 0
      for (let k = -raio; k <= raio; k += 1) v += linha[Math.min(width - 1, Math.max(0, x + k))]
      v = v / (raio * 2 + 1)
      if (opts.sombra) v *= 0.45 + (0.55 * x) / width
      v += sorteio() * (opts.ruido ?? 0)
      const p = (y * width + (opts.inverter ? width - 1 - x : x)) * 4
      data[p] = data[p + 1] = data[p + 2] = v
      data[p + 3] = 255
    }
  }
  return { data, width, height }
}

describe("Leitor de código de barras por imagem", () => {
  it.each(["7894900011517", "0036000291452", "4006381333931", "9780201379624", "96385074", "2012345678903"])("lê %s", (codigo) => {
    expect(lerCodigoDaImagem(imagem(codigo))).toBe(codigo)
  })
  it.each([
    ["de cabeça para baixo", { inverter: true }],
    ["com sombra", { sombra: true }],
    ["com ruído", { ruido: 40 }],
    ["desfocado", { modulo: 4, desfoque: 2 }],
    ["pequeno", { modulo: 2 }],
    ["largura quebrada", { modulo: 2.6 }],
    ["inclinado", { inclinar: 0.12 }],
  ])("lê %s", (_, opts) => { expect(lerCodigoDaImagem(imagem("7894900011517", opts))).toBe("7894900011517") })
  it("não inventa código", () => {
    const sorteio = ruido(11)
    const largura = 640
    for (let n = 0; n < 300; n += 1) expect(lerLinha(Array.from({ length: largura }, () => 128 + sorteio() * 250))).toBeNull()
    expect(lerLinha(new Array(640).fill(200))).toBeNull()
    expect(lerCodigoDaImagem(imagem("7894900011518"))).toBeNull() // dígito verificador errado
  })
})
