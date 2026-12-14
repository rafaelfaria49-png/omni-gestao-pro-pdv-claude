import { describe, expect, it } from "vitest"
import { BASIC_MODULE_ACCESS } from "@/lib/auth/access-policy"
import { OFERTA_COMERCIAL_GESTAO_LOJAS } from "@/lib/comercial/gestao-lojas-oferta"
import { ATIVACAO_COMERCIAL_LIBERADA, flagLigada, lerSaasFlags, pendenciasAberturaPublica } from "@/lib/saas/flags"
import { CATALOGO_PLANOS_SAAS, condicoesContratadas, obterPlanoSaas, PLANO_VENDAS_E_ESTOQUE, planosAtivosParaVenda } from "@/lib/saas/planos"

describe("catálogo de planos SaaS", () => {
  it("Vendas e Estoque reflete a oferta da landing sem mudar valores", () => {
    expect(PLANO_VENDAS_E_ESTOQUE).toMatchObject({
      id: "vendas-e-estoque",
      nome: "OmniGestão Pro — Vendas e Estoque",
      precoMensalCentavos: 6990,
      limiteUsuariosPorLoja: 2,
      diasTeste: 7,
      cobranca: "por_loja",
      versao: 1,
    })
    expect(OFERTA_COMERCIAL_GESTAO_LOJAS).toMatchObject({ precoMensalCentavos: 6990, usuariosInclusos: 2, diasTesteGratuito: 7 })
  })
  it("só concede o pacote básico — nenhum módulo não autorizado", () => {
    expect([...PLANO_VENDAS_E_ESTOQUE.modulos]).toEqual(BASIC_MODULE_ACCESS.modules)
    for (const proibido of ["service", "deviceCatalog", "ai", "agent", "marketing", "marketplace", "accountant", "whatsapp", "finance", "fiscal", "experiments"]) {
      expect(PLANO_VENDAS_E_ESTOQUE.modulos).not.toContain(proibido)
    }
  })
  it("é imutável em tempo de execução", () => {
    expect(Object.isFrozen(PLANO_VENDAS_E_ESTOQUE)).toBe(true)
    expect(Object.isFrozen(PLANO_VENDAS_E_ESTOQUE.modulos)).toBe(true)
    expect(Object.isFrozen(CATALOGO_PLANOS_SAAS)).toBe(true)
  })
  it("busca por id e versão; id desconhecido = null", () => {
    expect(obterPlanoSaas("vendas-e-estoque")).toBe(PLANO_VENDAS_E_ESTOQUE)
    expect(obterPlanoSaas("vendas-e-estoque", 1)).toBe(PLANO_VENDAS_E_ESTOQUE)
    expect(obterPlanoSaas("vendas-e-estoque", 2)).toBeNull()
    for (const legado of ["BRONZE", "OURO", "DIAMANTE", "essencial", "comercio-plus"]) expect(obterPlanoSaas(legado)).toBeNull()
  })
  it("condições contratadas são cópia (preço e limite) para gravar na assinatura", () => {
    expect(condicoesContratadas(PLANO_VENDAS_E_ESTOQUE)).toEqual({ planoId: "vendas-e-estoque", planoVersao: 1, precoContratadoCentavos: 6990, limiteUsuariosPorLoja: 2 })
    expect(planosAtivosParaVenda().map((p) => p.id)).toEqual(["vendas-e-estoque"])
  })
})

describe("flags SaaS — ausência = desligado", () => {
  it.each([undefined, "", "off", "true", "1", "yes", "ON ", " on"])("flagLigada(%j)", (v) => {
    expect(flagLigada(v)).toBe(v !== undefined && v.trim().toLowerCase() === "on")
  })
  it("sem configuração tudo desligado", () => {
    expect(lerSaasFlags({})).toEqual({
      entitlementEnforceSolicitado: false, entitlementEnforceEfetivo: false, emailEnvio: false,
      cadastroPublico: false, provisionamentoComercial: false, ativacaoComercialLiberada: false,
    })
  })
  it("SAAS_ENTITLEMENT_ENFORCE=on liga o enforcement real (SAAS-002)", () => {
    const f = lerSaasFlags({ SAAS_ENTITLEMENT_ENFORCE: "on" })
    expect(f.entitlementEnforceSolicitado).toBe(true)
    expect(f.entitlementEnforceEfetivo).toBe(true)
  })
  it("cadastro público continua FECHADO mesmo com cadastro e enforcement ligados por engano (gate SAAS-006)", () => {
    expect(ATIVACAO_COMERCIAL_LIBERADA).toBe(false)
    expect(lerSaasFlags({ SAAS_CADASTRO_PUBLICO: "on" }).cadastroPublico).toBe(false)
    expect(lerSaasFlags({ SAAS_CADASTRO_PUBLICO: "on", SAAS_ENTITLEMENT_ENFORCE: "on" }).cadastroPublico).toBe(false)
    // Tudo ligado por engano, inclusive proxy declarado na Vercel: o literal do código ainda fecha.
    const tudo = { SAAS_CADASTRO_PUBLICO: "on", SAAS_ENTITLEMENT_ENFORCE: "on", SAAS_PROXY_CONFIAVEL: "vercel", VERCEL: "1" }
    expect(lerSaasFlags(tudo).cadastroPublico).toBe(false)
    expect(pendenciasAberturaPublica(tudo)).toEqual(["ativacao_comercial"])
  })
  it("F-07: abertura exige proxy confiável DECLARADO e ambiente Vercel (fora disso, pendência)", () => {
    expect(pendenciasAberturaPublica({})).toEqual(["ativacao_comercial", "enforcement", "proxy_confiavel"])
    expect(pendenciasAberturaPublica({ SAAS_ENTITLEMENT_ENFORCE: "on", VERCEL: "1" })).toContain("proxy_confiavel")
    expect(pendenciasAberturaPublica({ SAAS_ENTITLEMENT_ENFORCE: "on", SAAS_PROXY_CONFIAVEL: "vercel" })).toContain("proxy_confiavel")
    expect(pendenciasAberturaPublica({ SAAS_ENTITLEMENT_ENFORCE: "on", SAAS_PROXY_CONFIAVEL: "vercel", VERCEL: "1" })).not.toContain("proxy_confiavel")
  })
  it("SAAS_PROVISIONAMENTO_COMERCIAL só com 'on'", () => {
    expect(lerSaasFlags({ SAAS_PROVISIONAMENTO_COMERCIAL: "on" }).provisionamentoComercial).toBe(true)
    expect(lerSaasFlags({ SAAS_PROVISIONAMENTO_COMERCIAL: "1" }).provisionamentoComercial).toBe(false)
  })
  it("SAAS_EMAIL_ENVIO só com 'on'", () => {
    expect(lerSaasFlags({ SAAS_EMAIL_ENVIO: "on" }).emailEnvio).toBe(true)
    expect(lerSaasFlags({ SAAS_EMAIL_ENVIO: "true" }).emailEnvio).toBe(false)
  })
})
