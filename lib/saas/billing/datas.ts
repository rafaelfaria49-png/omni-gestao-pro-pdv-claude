/**
 * Datas da cobrança — SAAS-003. O provedor trabalha com DIA CIVIL (`AAAA-MM-DD`); o acesso, com
 * instantes. Conversão em America/Sao_Paulo com deslocamento fixo −03:00 (sem horário de verão
 * desde 2019 — determinístico e igual em todas as instâncias).
 *
 * Regras (PROPOSTAS ao Founder — D-07):
 *   · o período pago por uma cobrança com vencimento D é [D 00:00, D+1 mês 00:00);
 *   · carência de 3 dias DEPOIS do dia do vencimento: o acesso fica limitado a partir de
 *     D + 1 (fim do dia do vencimento) + 3 dias, às 00:00 de São Paulo. Nunca há cancelamento
 *     automático por falta de pagamento.
 */

export const DIAS_CARENCIA = 3
const DIA_MS = 24 * 60 * 60 * 1000
const OFFSET_SP_MS = 3 * 60 * 60 * 1000
const DIA_RE = /^(\d{4})-(\d{2})-(\d{2})$/

export function diaValido(dia: string): boolean {
  const m = DIA_RE.exec(dia)
  if (!m) return false
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]))
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3]
}

/** Dia civil de São Paulo do instante. */
export function diaSaoPaulo(instante: Date): string {
  return new Date(instante.getTime() - OFFSET_SP_MS).toISOString().slice(0, 10)
}

/** 00:00 de São Paulo do dia civil. */
export function inicioDoDia(dia: string): Date {
  if (!diaValido(dia)) throw new Error("DIA_INVALIDO")
  return new Date(`${dia}T03:00:00.000Z`)
}

/** Mesmo dia do mês seguinte; dia inexistente vira o último dia do mês (31/01 → 28 ou 29/02). */
export function somarUmMes(dia: string): string {
  if (!diaValido(dia)) throw new Error("DIA_INVALIDO")
  const [a, m, d] = dia.split("-").map(Number)
  const anoAlvo = m === 12 ? a + 1 : a
  const mesAlvo = m === 12 ? 1 : m + 1
  const ultimo = new Date(Date.UTC(anoAlvo, mesAlvo, 0)).getUTCDate()
  return `${anoAlvo}-${String(mesAlvo).padStart(2, "0")}-${String(Math.min(d, ultimo)).padStart(2, "0")}`
}

/** Período liberado por uma cobrança paga com vencimento `dia`. */
export function periodoDaCobranca(dia: string): { inicio: Date; fim: Date } {
  return { inicio: inicioDoDia(dia), fim: inicioDoDia(somarUmMes(dia)) }
}

/** Instante em que a carência de uma cobrança com vencimento `dia` termina. */
export function fimDaCarencia(dia: string): Date {
  return new Date(inicioDoDia(dia).getTime() + (1 + DIAS_CARENCIA) * DIA_MS)
}

/**
 * Primeiro vencimento de uma contratação (D-13 — PROPOSTA): durante o teste, o dia em que o teste
 * termina (os dias grátis restantes são preservados); fora do teste, hoje.
 */
export function primeiroVencimento(agora: Date, trialEndsAt: Date | null): string {
  const hoje = diaSaoPaulo(agora)
  if (trialEndsAt && trialEndsAt.getTime() > agora.getTime()) {
    const fimTeste = diaSaoPaulo(trialEndsAt)
    return fimTeste > hoje ? fimTeste : hoje
  }
  return hoje
}
