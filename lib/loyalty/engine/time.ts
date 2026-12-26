/**
 * Tempo do Omni Loyalty: sempre a hora do SERVIDOR (nunca o relógio do PDV) e o dia civil no fuso do
 * programa. Puro: recebe o instante por parâmetro.
 */
const DAY_MS = 86_400_000

/** Dia civil "AAAA-MM-DD" do instante no fuso informado (ex.: America/Sao_Paulo). */
export function dayKey(instant: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(instant)
  const get = (t: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === t)?.value
  return `${get("year")}-${get("month")}-${get("day")}`
}

export function addDays(instant: Date, days: number): Date {
  return new Date(instant.getTime() + days * DAY_MS)
}

export function addMinutes(instant: Date, minutes: number): Date {
  return new Date(instant.getTime() + minutes * 60_000)
}

export function addMonths(instant: Date, months: number): Date {
  const origDay = instant.getUTCDate()
  const d = new Date(instant.getTime())
  d.setUTCDate(1)
  d.setUTCMonth(d.getUTCMonth() + months)
  const lastDay = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
  d.setUTCDate(Math.min(origDay, lastDay))
  return d
}

export function iso(instant: Date): string {
  return instant.toISOString()
}

/** dd/mm/aaaa no fuso do programa (recibo, portal, mensagem pronta). */
export function formatDateBR(instant: Date, timeZone: string): string {
  const [y, m, d] = dayKey(instant, timeZone).split("-")
  return `${d}/${m}/${y}`
}
