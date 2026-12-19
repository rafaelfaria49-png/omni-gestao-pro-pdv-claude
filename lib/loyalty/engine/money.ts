/** Aritmética de centavos e basis points do Omni Loyalty. Puro e determinístico. */
import type { BasisPoints, Centavos } from "../contracts/rules"

function assertInt(n: number, what: string): void {
  if (!Number.isSafeInteger(n)) throw new RangeError(`${what} precisa ser inteiro (centavos/bp): ${n}`)
}

/** centavos × bp, arredondado meio-para-cima (valores ≥ 0). Usado no cashback ganho por linha. */
export function applyBpHalfUp(centavos: Centavos, bp: BasisPoints): Centavos {
  assertInt(centavos, "valor"); assertInt(bp, "taxa")
  if (centavos <= 0 || bp <= 0) return 0
  return Math.floor((centavos * bp + 5_000) / 10_000)
}

/** centavos × bp, arredondado para BAIXO. Usado em tetos (a favor da loja: "até R$ 24,97"). */
export function applyBpFloor(centavos: Centavos, bp: BasisPoints): Centavos {
  assertInt(centavos, "valor"); assertInt(bp, "taxa")
  if (centavos <= 0 || bp <= 0) return 0
  return Math.floor((centavos * bp) / 10_000)
}

/**
 * Rateio exato de `total` centavos pelos pesos (maior resto; empate pelo menor índice).
 * A soma do resultado é SEMPRE `total`. Pesos zero recebem zero.
 */
export function apportion(total: Centavos, weights: readonly number[]): Centavos[] {
  assertInt(total, "total")
  if (total < 0) throw new RangeError("rateio de valor negativo")
  const sum = weights.reduce((a, w) => a + Math.max(0, w), 0)
  if (total === 0) return weights.map(() => 0)
  if (sum <= 0) throw new RangeError("rateio sem base positiva")
  const raw = weights.map((w) => (Math.max(0, w) * total) / sum)
  const out = raw.map((x) => Math.floor(x))
  let rest = total - out.reduce((a, b) => a + b, 0)
  const order = raw.map((x, i) => ({ i, frac: x - Math.floor(x), w: Math.max(0, weights[i]) }))
    .filter((o) => o.w > 0)
    .sort((a, b) => b.frac - a.frac || a.i - b.i)
  for (let k = 0; rest > 0; k = (k + 1) % order.length, rest--) out[order[k].i]++
  return out
}

/** Arredonda bp para baixo no passo configurado (100 = ponto percentual inteiro). */
export function stepDownBp(bp: number, step: number): BasisPoints {
  if (bp <= 0) return 0
  return Math.floor(bp / step) * step
}

/** "R$ 1.234,56" — só para mensagens e testes; a UI usa o formatador do design system. */
export function formatBRL(centavos: Centavos): string {
  const neg = centavos < 0
  const abs = Math.abs(centavos)
  const reais = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".")
  return `${neg ? "-" : ""}R$ ${reais},${String(abs % 100).padStart(2, "0")}`
}
