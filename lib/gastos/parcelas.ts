/** Divide em centavos exatos; o resto vai para a primeira parcela (soma sempre igual ao total). */
export function dividirParcelas(totalCentavos: string, n: number): string[] {
  const total = BigInt(totalCentavos), qtd = BigInt(n)
  const base = total / qtd, resto = total % qtd
  return Array.from({ length: n }, (_, i) => (i === 0 ? base + resto : base).toString())
}

/** Mesmo dia, `meses` depois; mês mais curto usa o último dia (31/01 → 28/02 → 31/03). */
export function somarMeses(data: string, meses: number): string {
  const [ano, mes, dia] = data.split("-").map(Number)
  const ultimoDia = new Date(Date.UTC(ano, mes + meses, 0)).getUTCDate()
  return new Date(Date.UTC(ano, mes - 1 + meses, Math.min(dia, ultimoDia))).toISOString().slice(0, 10)
}

/** Uma parcela por mês a partir do primeiro vencimento. */
export function parcelasMensais(totalCentavos: string, n: number, primeiroVencimento: string) {
  return dividirParcelas(totalCentavos, n).map((valorCentavos, i) => ({
    numero: i + 1, total: n, valorCentavos, vencimento: somarMeses(primeiroVencimento, i),
  }))
}

/** Número e total gravados no payload do título; nulos quando ele não é parcela. */
export function extrairParcelasPayload(payload: unknown): { numero: number | null; total: number | null } {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return { numero: null, total: null }
  const obj = payload as Record<string, unknown>
  const inteiro = (v: unknown) => (typeof v === "number" && Number.isInteger(v) ? v : null)
  return { numero: inteiro(obj.parcelaNumero), total: inteiro(obj.parcelaTotal) }
}
