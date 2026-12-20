import type { Prisma } from "@/generated/prisma"
import type { AccessModule } from "./access-policy"

/**
 * Núcleo do provisionamento (extraído de `provisionClient` no SAAS-001B, sem mudar o assistido).
 *
 * Roda DENTRO de uma transação do chamador e cria: loja (`cliente-<uuid>`), configurações iniciais
 * (ramo em `printerConfig.capabilities`), administrador `ADMIN`/`STORE` e o vínculo de acesso à
 * loja. Nada além disso: nenhum produto, cliente, venda, caixa ou estoque.
 *
 * Chamadores:
 * - `provisionClient` (assistido, plataforma): senha temporária + `mustChangePassword: true`;
 * - `provisionarOrganizacao` (self-service, SAAS-001B): hash da senha que a própria pessoa criou +
 *   `mustChangePassword: false` + `organizationId`.
 */

export const RAMOS_PROVISIONAMENTO = ["padaria", "assistencia", "acessorios", "moda", "variedades", "agropecuaria", "supermercado", "comercio"] as const
export type RamoProvisionamento = (typeof RAMOS_PROVISIONAMENTO)[number]

export type DadosLojaEAdministrador = {
  storeName: string
  name: string
  email: string
  branch: RamoProvisionamento
  modules: readonly AccessModule[]
  passwordHash: string
  mustChangePassword: boolean
  /** Loja comercial (SaaS). Ausente = loja sem organização (comportamento assistido atual). */
  organizationId?: string
}

export type LojaEAdministrador = {
  store: { id: string; name: string }
  user: { id: string; email: string; role: string; accessScope: string | null; mustChangePassword: boolean }
}

export function perfilDoRamo(branch: RamoProvisionamento): "ASSISTENCIA" | "SUPERMERCADO" | "VARIEDADES" {
  return branch === "assistencia" ? "ASSISTENCIA" : branch === "supermercado" ? "SUPERMERCADO" : "VARIEDADES"
}

export async function criarLojaEAdministrador(tx: Prisma.TransactionClient, input: DadosLojaEAdministrador): Promise<LojaEAdministrador> {
  const storeId = `cliente-${crypto.randomUUID()}`
  const store = await tx.store.create({ data: {
    id: storeId, name: input.storeName,
    profile: perfilDoRamo(input.branch),
    moduleAccess: { version: 1, modules: [...new Set(input.modules)] },
    ...(input.organizationId ? { organizationId: input.organizationId } : {}),
    settings: { create: { printerConfig: { pdvMainLayout: "classic", capabilities: { version: 1, business: { primaryBranch: input.branch } } } } },
  }, select: { id: true, name: true } })
  const user = await tx.adminUser.create({ data: {
    name: input.name, email: input.email.toLowerCase(), password: input.passwordHash, role: "ADMIN", accessScope: "STORE",
    lojaId: store.id, mustChangePassword: input.mustChangePassword, adminUserStores: { create: { storeId: store.id } },
  }, select: { id: true, email: true, role: true, accessScope: true, mustChangePassword: true } })
  return { store, user }
}
