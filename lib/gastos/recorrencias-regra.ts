/** Regras puras das contas fixas: datas em AAAA-MM-DD, sem banco. */
export const FREQUENCIAS_RECORRENCIA = ["SEMANAL", "MENSAL", "ANUAL"] as const
export type FrequenciaRecorrencia = (typeof FREQUENCIAS_RECORRENCIA)[number]
export type NaturezaRecorrencia = "PAGAR" | "RECEBER"

/** A próxima conta aparece na lista um mês antes de vencer. */
export const DIAS_ANTECEDENCIA_RECORRENCIA = 30
/** Ninguém abriu o app por muito tempo: o restante entra na vez seguinte. */
export const MAX_GERACOES_POR_VEZ = 24

const iso = (d: Date) => d.toISOString().slice(0, 10)
const partes = (data: string) => data.split("-").map(Number)

export function somarDiasCivis(data: string, dias: number): string {
  const [a, m, d] = partes(data)
  return iso(new Date(Date.UTC(a, m - 1, d + dias)))
}

/** `dia` no mês que fica `meses` depois de `data`; mês mais curto usa o último dia. */
function diaNoMes(data: string, meses: number, dia: number): string {
  const [a, m] = partes(data)
  const ultimo = new Date(Date.UTC(a, m + meses, 0)).getUTCDate()
  return iso(new Date(Date.UTC(a, m - 1 + meses, Math.min(dia, ultimo))))
}

/** Vencimento seguinte. O dia escolhido é sempre o original: 31/01 → 28/02 → 31/03. */
export function vencimentoSeguinte(atual: string, frequencia: FrequenciaRecorrencia, dia: number): string {
  if (frequencia === "SEMANAL") return somarDiasCivis(atual, 7)
  return diaNoMes(atual, frequencia === "ANUAL" ? 12 : 1, dia)
}

/** O mesmo mês do vencimento atual, com outro dia. */
export const trocarDia = (atual: string, dia: number) => diaNoMes(atual, 0, dia)

type Regra = { proximoEm: string; frequencia: FrequenciaRecorrencia; dia: number; fimEm?: string | null }

/** Vencimentos de `proximoEm` até `ate` (inclusive), respeitando o fim combinado. */
export function vencimentosAte(regra: Regra, ate: string, maximo = MAX_GERACOES_POR_VEZ) {
  const datas: string[] = []
  let proximo = regra.proximoEm
  while (proximo <= ate && (!regra.fimEm || proximo <= regra.fimEm) && datas.length < maximo) {
    datas.push(proximo)
    proximo = vencimentoSeguinte(proximo, regra.frequencia, regra.dia)
  }
  return { datas, proximoEm: proximo, terminou: Boolean(regra.fimEm && proximo > regra.fimEm) }
}

/** Ao religar: o primeiro vencimento de hoje em diante, sem cobrar o tempo em que ficou desligada. */
export function primeiroVencimentoDesde(regra: Regra, hoje: string): string {
  let proximo = regra.proximoEm
  for (let i = 0; proximo < hoje && i < 5_000; i++) proximo = vencimentoSeguinte(proximo, regra.frequencia, regra.dia)
  return proximo
}

/** Uma conta por vencimento: repetir a geração encontra a mesma. */
export const chaveDaRecorrencia = (id: string, vencimento: string) => `recorrencia:${id}:${vencimento}`

/** Recorrência e previsão gravadas no título; nulo quando ele não nasceu de uma conta fixa. */
export function recorrenciaDoPayload(payload: unknown): { recorrenciaId: string; valorEstimado: boolean } | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null
  const p = payload as Record<string, unknown>
  return typeof p.recorrenciaId === "string" && p.recorrenciaId
    ? { recorrenciaId: p.recorrenciaId, valorEstimado: p.valorEstimado === true } : null
}
