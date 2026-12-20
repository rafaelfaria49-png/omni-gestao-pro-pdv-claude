/**
 * Fixture de ciclos de cartão: dia 20 do mês `hoje + n` (n ≥ 1).
 * Garante competências mensais distintas por construção (ao contrário de hoje+15/hoje+45, que podem
 * cair no mesmo mês) e é válido em qualquer mês, inclusive fevereiro e virada de ano.
 */
export function cicloMensal(hoje: string, mesesAFrente: number): string {
  const [ano, mes] = hoje.split("-").map(Number)
  const d = new Date(Date.UTC(ano, mes - 1 + mesesAFrente, 20))
  return d.toISOString().slice(0, 10)
}
