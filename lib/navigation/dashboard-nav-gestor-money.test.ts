import { describe, expect, it } from "vitest"
import { filterDashboardNav, hubsNavItems, isDashboardRouteActive } from "./dashboard-nav-items"
import { getEnterprisePermissions } from "@/lib/auth/enterprise-permissions"
import { canAccessPage } from "@/lib/auth/page-access"

const GM = "/dashboard/gestor-money"
const rotas = (items: { to: string }[]) => items.map((i) => i.to)

describe("Gestor Money na sidebar oficial", () => {
  it("fica entre Financeiro HUB e Contador HUB, sem duplicar", () => {
    const r = rotas(hubsNavItems)
    const gm = r.indexOf(GM)
    expect(r.filter((x) => x === GM)).toHaveLength(1)
    expect(r[gm - 1]).toMatch(/^\/dashboard\/financeiro(-v2)?$/)
    expect(r[gm + 1]).toBe("/dashboard/contador")
    const item = hubsNavItems[gm]
    expect(item.label).toBe("Gestor Money")
    expect(item.subtitle).toBe("Finanças pessoais e empresariais")
  })

  it("visibilidade da sidebar coincide com a autorização de página", () => {
    for (const role of ["SUPER_ADMIN", "ADMIN", "GERENTE", "OPERADOR", "CAIXA", "TECNICO"]) {
      const p = getEnterprisePermissions(role)
      const visivel = rotas(filterDashboardNav(hubsNavItems, p)).includes(GM)
      expect(visivel, role).toBe(canAccessPage(p, GM))
      expect(visivel, role).toBe(p.hubs.financeiro)
    }
  })

  it("oculta para quem não tem Financeiro e sem sessão", () => {
    const p = getEnterprisePermissions("OPERADOR")
    if (!p.hubs.financeiro) expect(rotas(filterDashboardNav(hubsNavItems, p))).not.toContain(GM)
    expect(filterDashboardNav(hubsNavItems, null)).toEqual([])
  })

  it("estado ativo cobre subrotas", () => {
    expect(isDashboardRouteActive(GM, GM)).toBe(true)
    expect(isDashboardRouteActive(`${GM}/whatsapp-coexistencia`, GM)).toBe(true)
    expect(isDashboardRouteActive("/dashboard/financeiro-v2", GM)).toBe(false)
  })
})
