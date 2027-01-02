import { BASIC_MODULE_ACCESS, type AccessModule } from "@/lib/auth/access-policy"

/**
 * Pacotes vendidos hoje: atalhos para a lista de módulos da loja. Quem decide o acesso continua sendo
 * `Store.moduleAccess`; trocar de pacote é trocar a lista.
 */
export type PacoteClienteId = "vendas" | "assistencia"

export const PACOTES_CLIENTE: ReadonlyArray<{ id: PacoteClienteId; nome: string; resumo: string; modules: readonly AccessModule[] }> = [
  {
    id: "vendas",
    nome: "Vendas",
    resumo: "PDV, vendas, caixa, cadastros, estoque, relatórios e configurações.",
    modules: BASIC_MODULE_ACCESS.modules,
  },
  {
    id: "assistencia",
    nome: "Assistência técnica",
    resumo: "Tudo do pacote Vendas, mais ordens de serviço, orçamentos, recebimento de O.S. e Compat (películas e capinhas).",
    modules: [...BASIC_MODULE_ACCESS.modules, "service", "deviceCatalog"],
  },
]

/** Pacote sugerido pelo ramo; a plataforma pode trocar antes de criar a conta. */
export function pacoteSugerido(ramo: string): PacoteClienteId {
  return ramo === "assistencia" ? "assistencia" : "vendas"
}

export function modulosDoPacote(id: PacoteClienteId): AccessModule[] {
  return [...(PACOTES_CLIENTE.find((p) => p.id === id) ?? PACOTES_CLIENTE[0]!).modules]
}

/** Pacote que corresponde exatamente à lista de módulos, ou `null` quando ela foi personalizada. */
export function pacoteDosModulos(modules: readonly string[]): PacoteClienteId | null {
  const atual = new Set(modules)
  return PACOTES_CLIENTE.find((p) => p.modules.length === atual.size && p.modules.every((m) => atual.has(m)))?.id ?? null
}
