/**
 * Em que grupo do Clube cada categoria do estoque entra. O cashback é achado pelo NOME da
 * categoria: nome fora daqui = produto sem cashback nem pontos. Puro, serve à tela e ao servidor.
 *
 * Mesma ordem do caixa (`resolveCategoryCodeForProduct`, em `server/pdv-adapter.ts`): primeiro o
 * mapa das regras, depois o código e o nome do próprio grupo. Acento conta; maiúscula não.
 */
import type { LoyaltyRulesV1 } from "./contracts/rules"

export type GrupoDoClube = { code: string; label: string; cashback: string }
export type ClubeDasCategorias = {
  /** Quem não publica regras do Clube vê o aviso, mas não escolhe o grupo. */
  podeLigar: boolean
  grupos: GrupoDoClube[]
  /** Nome em minúsculas → código do grupo. */
  nomes: Record<string, string>
}
export type LigacaoAoClube = { nome: string; grupo: string }

/** Limite do nome no mapa das regras (`categoryMapping`). */
export const MAX_NOME_NO_CLUBE = 80

const chave = (nome: string) => nome.trim().toLowerCase()
const porcento = (bp: number) => `${(bp / 100).toLocaleString("pt-BR")}%`

function cashbackDe(ratesBp: Record<string, number>): string {
  const taxas = Object.values(ratesBp)
  const menor = Math.min(...taxas), maior = Math.max(...taxas)
  if (maior === 0) return "sem cashback"
  return menor === maior ? porcento(maior) : `${porcento(menor)} a ${porcento(maior)}`
}

export function montarClube(rules: LoyaltyRulesV1, podeLigar: boolean): ClubeDasCategorias {
  const nomes = new Map<string, string>()
  const incluir = (nome: string, code: string) => { if (!nomes.has(chave(nome))) nomes.set(chave(nome), code) }
  for (const [nome, code] of Object.entries(rules.categoryMapping ?? {})) incluir(nome, code)
  for (const c of rules.categories) { incluir(c.code, c.code); incluir(c.label, c.code) }
  return {
    podeLigar,
    grupos: rules.categories.map((c) => ({ code: c.code, label: c.label, cashback: cashbackDe(c.ratesBp) })),
    nomes: Object.fromEntries(nomes),
  }
}

export function grupoDoNome(clube: ClubeDasCategorias, nome: string): GrupoDoClube | null {
  const k = chave(nome)
  if (!Object.hasOwn(clube.nomes, k)) return null
  return clube.grupos.find((g) => g.code === clube.nomes[k]) ?? null
}
