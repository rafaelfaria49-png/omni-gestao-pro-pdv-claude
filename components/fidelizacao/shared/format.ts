/**
 * Formatação das telas do Clube. Delega ao contrato (`formatBRL`, `formatDateBR`): a UI só formata,
 * nunca recalcula regra. Datas sempre no fuso do programa.
 */
import { formatBRL, formatDateBR } from "@/lib/loyalty/contracts"

export const LOYALTY_TZ = "America/Sao_Paulo"

export const brl = (centavos: number) => formatBRL(centavos)

/** "+R$ 4,50" / "−R$ 15,00" para extratos. */
export function signedBrl(centavos: number): string {
  if (centavos === 0) return formatBRL(0)
  return `${centavos > 0 ? "+" : "−"}${formatBRL(Math.abs(centavos))}`
}

export const dateBR = (iso: string, tz: string = LOYALTY_TZ) => formatDateBR(new Date(iso), tz)

/** "13/12" */
export const dayMonthBR = (iso: string, tz: string = LOYALTY_TZ) => dateBR(iso, tz).slice(0, 5)

/** "13/12 16:02" */
export function dateTimeBR(iso: string, tz: string = LOYALTY_TZ): string {
  const time = new Intl.DateTimeFormat("pt-BR", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(new Date(iso))
  return `${dayMonthBR(iso, tz)} ${time}`
}

/** bp → "12%" / "7,5%" */
export function pctFromBp(bp: number): string {
  return `${(bp / 100).toLocaleString("pt-BR", { maximumFractionDigits: 2 })}%`
}

/** "2026-12" → "dez" */
export function monthShort(yyyyMm: string): string {
  const [y, m] = yyyyMm.split("-").map(Number)
  return new Intl.DateTimeFormat("pt-BR", { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 15))).replace(".", "")
}

export function monthLong(yyyyMm: string): string {
  const [y, m] = yyyyMm.split("-").map(Number)
  const s = new Intl.DateTimeFormat("pt-BR", { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 15)))
  return s.charAt(0).toUpperCase() + s.slice(1)
}

/** Texto digitado ("7", "7,5", "7%") → bp inteiro; null se inválido. */
export function parsePercentToBp(raw: string): number | null {
  const s = raw.replace("%", "").trim().replace(",", ".")
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null
  const bp = Math.round(Number(s) * 100)
  return Number.isSafeInteger(bp) && bp >= 0 && bp <= 10_000 ? bp : null
}

/** "15,00" / "1.500,50" / "15" → centavos; null se inválido. */
export function parseBrlToCentavos(raw: string): number | null {
  const s = raw.replace(/R\$\s?/, "").trim().replace(/\./g, "").replace(",", ".")
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null
  const c = Math.round(Number(s) * 100)
  return Number.isSafeInteger(c) && c >= 0 ? c : null
}

export function parseIntSafe(raw: string, min = 0, max = Number.MAX_SAFE_INTEGER): number | null {
  const s = raw.trim()
  if (!/^\d+$/.test(s)) return null
  const n = Number(s)
  return n >= min && n <= max ? n : null
}

/** pontos por real em milésimos → "1,0" */
export const pointsPerReal = (milli: number) => (milli / 1000).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 3 })

export function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("")
}
