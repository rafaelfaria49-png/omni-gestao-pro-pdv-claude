import { describe, expect, it } from "vitest"
import { getEnterprisePermissions, type EnterprisePermissions } from "@/lib/auth/enterprise-permissions"
import { canAccessPage } from "@/lib/auth/page-access"
import { dashboardNavFor, dashboardNavSections, isDashboardRouteActive } from "./dashboard-nav-items"

const DONO: EnterprisePermissions = { ...getEnterprisePermissions("SUPER_ADMIN"), platformAuthority: true }
const menu = (p: EnterprisePermissions | null) => dashboardNavFor(p).map((s) => [s.label ?? "", s.items.map((i) => i.label)])

describe("menu do sistema", () => {
  it("dono vê 19 itens em grupos, na ordem do trabalho da loja", () => {
    expect(menu(DONO)).toEqual([
      ["", ["Painel"]],
      ["Atendimento", ["PDV", "Operações", "Vendas", "Histórico de caixa", "WhatsApp", "Marketing"]],
      ["Cadastros e estoque", ["Cadastros", "Inventário", "Compat"]],
      ["Dinheiro", ["Financeiro", "Gestor Money", "Relatórios", "Contador"]],
      ["Assistentes", ["IA Mestre", "Omni Agent"]],
      ["Administração", ["Clientes piloto", "Gestão da Rede", "Configurações"]],
    ])
    expect(dashboardNavFor(DONO).flatMap((s) => s.items)).toHaveLength(19)
  })

  it("uma só Operações no menu; os endereços das versões antigas continuam abrindo", () => {
    const rotas = dashboardNavSections.flatMap((s) => s.items.map((i) => i.to))
    expect(rotas.filter((r) => r.includes("operacoes"))).toEqual(["/dashboard/operacoes-v3"])
    for (const antiga of ["/dashboard/operacoes-v2", "/dashboard/operacoes-v4-preview"]) expect(canAccessPage(DONO, antiga)).toBe(true)
    expect(new Set(rotas).size).toBe(rotas.length)
  })

  it("Receber O.S. aparece só para quem recebe no caixa e não entra em Operações", () => {
    const modules = { pdv: true, service: true }
    const tem = (papel: string) => menu({ ...getEnterprisePermissions(papel), modules }).some(([, itens]) => itens.includes("Receber O.S."))
    expect(["CAIXA", "ADMIN", "GERENTE", "OPERADOR", "TECNICO"].filter(tem)).toEqual(["CAIXA"])
    expect(isDashboardRouteActive("/dashboard/vendas/receber-os", "/dashboard/vendas")).toBe(false)
    expect(isDashboardRouteActive("/dashboard/vendas/receber-os", "/dashboard/vendas/receber-os")).toBe(true)
  })

  it("só oferece o que a pessoa pode abrir, e grupo vazio some", () => {
    for (const papel of ["ADMIN", "GERENTE", "OPERADOR", "CAIXA", "TECNICO"]) {
      const p = getEnterprisePermissions(papel)
      const grupos = dashboardNavFor(p)
      for (const s of grupos) {
        expect(s.items.length, `${papel} ${s.label}`).toBeGreaterThan(0)
        for (const i of s.items) expect(canAccessPage(p, i.to), `${papel} ${i.to}`).toBe(true)
      }
    }
    expect(menu(null)).toEqual([])
  })
})
