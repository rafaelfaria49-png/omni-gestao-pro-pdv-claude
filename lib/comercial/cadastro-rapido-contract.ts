export const DESTINO_SE_ABANDONAR = "pendente" as const

export const DESTINOS_CADASTRO_RAPIDO = ["estoque", "pendente", "cancelar"] as const
export type DestinoCadastroRapido = (typeof DESTINOS_CADASTRO_RAPIDO)[number]

/** A reserva privada do cadastro rápido usa o estado canônico fora do saldo comercial. */
export function temReservaCadastroRapido(unit: { status: string; entradaEstoqueEm: Date | null; reservaToken: string | null }): boolean {
  return unit.status === "aguardando_conferencia" && !unit.entradaEstoqueEm && !!unit.reservaToken
}
