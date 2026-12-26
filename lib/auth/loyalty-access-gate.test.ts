import { describe, expect, it } from "vitest"
import { getEnterprisePermissions } from "./enterprise-permissions"
import { canAccessPage } from "./page-access"
import {
  isLoyaltyPortalPath,
  isLoyaltyPortalPublicApiPath,
  isLoyaltyPortalWalletPath,
  isLoyaltyPublicPagePath,
} from "./proxy-session-gate"
import { MANUAL_ONLY_RESOURCES, resolveBusinessResource, type BusinessBranch } from "@/lib/store-business-capabilities"
import { validateCapabilitiesPayload } from "@/lib/capabilities-persistence-v1"

describe("Omni Loyalty — autorização, MANUAL_ONLY e separação de rotas do Portal", () => {
  it("canAccessPage separa permissões do HUB, Configurações, Campanhas e Auditoria por papel", () => {
    const admin = getEnterprisePermissions("ADMIN")
    const gerente = getEnterprisePermissions("GERENTE")
    const vendedor = getEnterprisePermissions("VENDEDOR")
    const caixa = getEnterprisePermissions("CAIXA")
    const tecnico = getEnterprisePermissions("TECNICO")

    expect(canAccessPage(admin, "/dashboard/fidelizacao")).toBe(true)
    expect(canAccessPage(admin, "/dashboard/fidelizacao/configuracoes")).toBe(true)
    expect(canAccessPage(admin, "/dashboard/fidelizacao/campanhas")).toBe(true)
    expect(canAccessPage(admin, "/dashboard/fidelizacao/auditoria")).toBe(true)

    expect(canAccessPage(gerente, "/dashboard/fidelizacao")).toBe(true)
    expect(canAccessPage(gerente, "/dashboard/fidelizacao/configuracoes")).toBe(true)
    expect(canAccessPage(gerente, "/dashboard/fidelizacao/auditoria")).toBe(true)

    // Vendedor vê painel/membros/relatórios (via relatorios), mas NÃO configura nem audita nem cria campanhas
    expect(canAccessPage(vendedor, "/dashboard/fidelizacao")).toBe(true)
    expect(canAccessPage(vendedor, "/dashboard/fidelizacao/membros")).toBe(true)
    expect(canAccessPage(vendedor, "/dashboard/fidelizacao/configuracoes")).toBe(false)
    expect(canAccessPage(vendedor, "/dashboard/fidelizacao/campanhas")).toBe(false)
    expect(canAccessPage(vendedor, "/dashboard/fidelizacao/auditoria")).toBe(false)

    // Caixa e Técnico NÃO acessam o HUB administrativo
    expect(canAccessPage(caixa, "/dashboard/fidelizacao")).toBe(false)
    expect(canAccessPage(caixa, "/dashboard/fidelizacao/configuracoes")).toBe(false)
    expect(canAccessPage(tecnico, "/dashboard/fidelizacao")).toBe(false)
    expect(canAccessPage(null, "/dashboard/fidelizacao")).toBe(false)
  })

  it("loyalty.hub é estritamente MANUAL_ONLY — nenhuma loja existente recebe automaticamente", () => {
    expect(MANUAL_ONLY_RESOURCES.has("loyalty.hub")).toBe(true)
    const branches: BusinessBranch[] = [
      "padaria", "assistencia", "acessorios", "moda", "variedades", "agropecuaria", "supermercado", "comercio",
    ]
    for (const b of branches) {
      const r = resolveBusinessResource({ version: 1, business: { primaryBranch: b }, overrides: {} }, "loyalty.hub")
      expect(r.requested).toBe(false)
      expect(r.operational).toBe(false)
      expect(r.source).toBe("manual")
    }
    expect(resolveBusinessResource(null, "loyalty.hub", "ASSISTENCIA").requested).toBe(false)
    expect(resolveBusinessResource({ version: 1, overrides: { "loyalty.hub": true } }, "loyalty.hub").operational).toBe(true)
    expect(validateCapabilitiesPayload({ version: 1, overrides: { "loyalty.hub": true } }).ok).toBe(true)
  })

  it("separa páginas públicas do Clube da carteira autenticada e mantém allowlist de API estrita", () => {
    expect(isLoyaltyPublicPagePath("/clube")).toBe(true)
    expect(isLoyaltyPublicPagePath("/clube/ativar")).toBe(true)
    expect(isLoyaltyPublicPagePath("/clube/regulamento")).toBe(true)
    expect(isLoyaltyPublicPagePath("/clube/carteira")).toBe(false)
    expect(isLoyaltyPortalWalletPath("/clube/carteira")).toBe(true)
    expect(isLoyaltyPortalWalletPath("/clube/carteira/extrato")).toBe(true)
    expect(isLoyaltyPortalPath("/clube/carteira/perfil")).toBe(true)

    // Allowlist estrita — NUNCA wildcard `/api/loyalty/**`
    expect(isLoyaltyPortalPublicApiPath("/api/loyalty/portal/public")).toBe(true)
    expect(isLoyaltyPortalPublicApiPath("/api/loyalty/portal/activate")).toBe(true)
    expect(isLoyaltyPortalPublicApiPath("/api/loyalty/portal/pin")).toBe(true)
    expect(isLoyaltyPortalPublicApiPath("/api/loyalty/portal/passkey/auth/options")).toBe(true)
    expect(isLoyaltyPortalPublicApiPath("/api/loyalty/portal/passkey/auth/verify")).toBe(true)

    // Rotas protegidas da carteira e APIs administrativas NUNCA estão na allowlist pública
    expect(isLoyaltyPortalPublicApiPath("/api/loyalty/portal/wallet")).toBe(false)
    expect(isLoyaltyPortalPublicApiPath("/api/loyalty/portal/export")).toBe(false)
    expect(isLoyaltyPortalPublicApiPath("/api/loyalty/portal/close")).toBe(false)
    expect(isLoyaltyPortalPublicApiPath("/api/loyalty/portal/passkey/register/options")).toBe(false)
    expect(isLoyaltyPortalPublicApiPath("/api/loyalty/overview")).toBe(false)
    expect(isLoyaltyPortalPublicApiPath("/api/loyalty/members")).toBe(false)
    expect(isLoyaltyPortalPublicApiPath("/api/loyalty/config")).toBe(false)
    expect(isLoyaltyPortalPublicApiPath("/api/loyalty/pdv/quote")).toBe(false)
  })
})
