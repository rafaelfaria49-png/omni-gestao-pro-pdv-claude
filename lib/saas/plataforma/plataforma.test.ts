import { readFileSync } from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import {
  calcularPrecoEfetivoAssinatura,
  descontoEstaAtivo,
  montarDescontoDeColunas,
  PRECO_MINIMO_CENTAVOS,
} from "@/lib/saas/preco-comercial"
import {
  CABECALHOS_PLATAFORMA_NO_STORE,
  papelTemPermissao,
  validarOrigemMutacao,
} from "@/lib/saas/plataforma/rbac-core"
import {
  acessoSomentePorCortesia,
  assinaturaEfetivamenteAdimplente,
  assinaturaEmCarencia,
  derivarSituacaoEfetiva,
  mascararDocumento,
  resolverAmbienteKpiPadrao,
} from "@/lib/saas/plataforma/consultas"
import { vinculacaoPilotoPermitidaNoAmbiente } from "@/lib/saas/plataforma/acoes"

const RAIZ = path.resolve(__dirname, "../../..")
const ler = (rel: string) => readFileSync(path.join(RAIZ, rel), "utf8").replace(/\r\n/g, "\n")

describe("SAAS-004B — motor de preco personalizado e descontos (§7)", () => {
  const agora = new Date("2026-12-16T12:00:00.000Z")

  it("calcula preco padrao e preserva preco personalizado por loja em centavos inteiros", () => {
    const padrao = calcularPrecoEfetivoAssinatura({
      precoPlanoPorLojaCentavos: 6990,
      lojas: 2,
      precoPersonalizadoPorLojaCentavos: null,
      desconto: null,
      agora,
    })
    expect(padrao.valorFinalCentavos).toBe(13980)
    expect(padrao.descontoAplicadoCentavos).toBe(0)

    const custom = calcularPrecoEfetivoAssinatura({
      precoPlanoPorLojaCentavos: 6990,
      lojas: 2,
      precoPersonalizadoPorLojaCentavos: 5990,
      desconto: null,
      agora,
    })
    expect(custom.precoBasePorLojaCentavos).toBe(5990)
    expect(custom.valorFinalCentavos).toBe(11980)
  })

  it("aplica desconto percentual e fixo respeitando escopo por_loja vs total_assinatura sem duplicar ao mudar lojas", () => {
    // 10% por loja em 3 lojas de R$ 69,90 -> bruto 20970, desconto 10% = 2097, final 18873
    const pct = calcularPrecoEfetivoAssinatura({
      precoPlanoPorLojaCentavos: 6990,
      lojas: 3,
      desconto: { tipo: "percentual", valor: 10, escopo: "por_loja", validoAte: null, motivo: "Acordo comercial anual" },
      agora,
    })
    expect(pct.subtotalCentavos).toBe(20970)
    expect(pct.descontoAplicadoCentavos).toBe(2097)
    expect(pct.valorFinalCentavos).toBe(18873)

    // R$ 20,00 fixo no TOTAL da assinatura com 3 lojas -> desconto continua 2000 (NAO 6000!)
    const fixoTotal = calcularPrecoEfetivoAssinatura({
      precoPlanoPorLojaCentavos: 6990,
      lojas: 3,
      desconto: { tipo: "valor_fixo_centavos", valor: 2000, escopo: "total_assinatura", validoAte: null, motivo: "Bonus lancamento" },
      agora,
    })
    expect(fixoTotal.descontoAplicadoCentavos).toBe(2000)
    expect(fixoTotal.valorFinalCentavos).toBe(18970)

    // R$ 10,00 fixo POR LOJA com 3 lojas -> 3000
    const fixoLoja = calcularPrecoEfetivoAssinatura({
      precoPlanoPorLojaCentavos: 6990,
      lojas: 3,
      desconto: { tipo: "valor_fixo_centavos", valor: 1000, escopo: "por_loja", validoAte: null, motivo: "Desconto volume" },
      agora,
    })
    expect(fixoLoja.descontoAplicadoCentavos).toBe(3000)
    expect(fixoLoja.valorFinalCentavos).toBe(17970)
  })

  it("ignora desconto vencido e impoe piso minimo de R$ 1,00", () => {
    const vencido = montarDescontoDeColunas({
      descontoTipo: "percentual",
      descontoValor: 30,
      descontoEscopo: "total_assinatura",
      descontoValidoAte: new Date("2026-12-15T23:59:59.000Z"),
      descontoMotivo: "Promocao expirada",
    })
    expect(descontoEstaAtivo(vencido, agora)).toBe(false)
    const calcVencido = calcularPrecoEfetivoAssinatura({
      precoPlanoPorLojaCentavos: 6990,
      lojas: 1,
      desconto: vencido,
      agora,
    })
    expect(calcVencido.valorFinalCentavos).toBe(6990)

    const piso = calcularPrecoEfetivoAssinatura({
      precoPlanoPorLojaCentavos: 6990,
      lojas: 1,
      desconto: { tipo: "valor_fixo_centavos", valor: 999999, escopo: "total_assinatura", validoAte: null, motivo: "Limite minimo" },
      agora,
    })
    expect(piso.valorFinalCentavos).toBe(PRECO_MINIMO_CENTAVOS)
    expect(piso.excedeuMinimo).toBe(true)
  })
})

describe("SAAS-004B — RBAC D-12, CSRF, headers no-store e derivacao de KPIs (§4, §6, §11)", () => {
  it("matriz D-12 distingue PLATFORM_ADMIN e PLATFORM_SUPORTE (conciliacao manual restrita ao ADMIN)", () => {
    expect(papelTemPermissao("PLATFORM_ADMIN", "consulta")).toBe(true)
    expect(papelTemPermissao("PLATFORM_ADMIN", "reenviar_comunicacao")).toBe(true)
    expect(papelTemPermissao("PLATFORM_ADMIN", "estender_teste_suporte")).toBe(true)
    expect(papelTemPermissao("PLATFORM_ADMIN", "admin_comercial")).toBe(true)

    expect(papelTemPermissao("PLATFORM_SUPORTE", "consulta")).toBe(true)
    expect(papelTemPermissao("PLATFORM_SUPORTE", "reenviar_comunicacao")).toBe(true)
    expect(papelTemPermissao("PLATFORM_SUPORTE", "estender_teste_suporte")).toBe(true)
    expect(papelTemPermissao("PLATFORM_SUPORTE", "admin_comercial")).toBe(false)
  })

  it("valida CSRF (cross-site, same-site sem origem, esquema divergente e referer divergente bloqueados)", () => {
    const crossSite = new Request("https://app.omni.local/api/platform/saas/clientes", {
      method: "POST",
      headers: { "sec-fetch-site": "cross-site", origin: "https://evil.example" },
    })
    expect(validarOrigemMutacao(crossSite).ok).toBe(false)

    const origemErrada = new Request("https://app.omni.local/api/platform/saas/clientes", {
      method: "POST",
      headers: { host: "app.omni.local", origin: "https://attacker.example" },
    })
    expect(validarOrigemMutacao(origemErrada).ok).toBe(false)

    const esquemaErrado = new Request("https://app.omni.local/api/platform/saas/clientes", {
      method: "POST",
      headers: { host: "app.omni.local", "x-forwarded-proto": "https", origin: "http://app.omni.local" },
    })
    expect(validarOrigemMutacao(esquemaErrado).ok).toBe(false)

    const sameSiteSemOrigem = new Request("https://app.omni.local/api/platform/saas/clientes", {
      method: "POST",
      headers: { host: "app.omni.local", "sec-fetch-site": "same-site" },
    })
    expect(validarOrigemMutacao(sameSiteSemOrigem).ok).toBe(false)

    const refererDivergente = new Request("https://app.omni.local/api/platform/saas/clientes", {
      method: "POST",
      headers: { host: "app.omni.local", referer: "https://evil.example/phish" },
    })
    expect(validarOrigemMutacao(refererDivergente).ok).toBe(false)

    const mesmaOrigem = new Request("https://app.omni.local/api/platform/saas/clientes", {
      method: "POST",
      headers: { host: "app.omni.local", "x-forwarded-proto": "https", origin: "https://app.omni.local", "sec-fetch-site": "same-origin" },
    })
    expect(validarOrigemMutacao(mesmaOrigem).ok).toBe(true)
  })

  it("define headers no-store, private e Vary: Cookie", () => {
    expect(CABECALHOS_PLATAFORMA_NO_STORE["Cache-Control"]).toContain("no-store")
    expect(CABECALHOS_PLATAFORMA_NO_STORE["Cache-Control"]).toContain("private")
    expect(CABECALHOS_PLATAFORMA_NO_STORE.Vary).toBe("Cookie")
  })

  it("deriva situacao efetiva com cron atrasado, carencia, cortesia e mascara documento", () => {
    const agora = new Date("2026-12-16T12:00:00.000Z")
    const ontem = new Date("2026-12-15T12:00:00.000Z")
    const amanha = new Date("2026-12-17T12:00:00.000Z")

    // Cron atrasado: status ainda 'trialing' mas trialEndsAt passou -> efetivamente trial_expired
    expect(derivarSituacaoEfetiva({ status: "trialing", trialEndsAt: ontem, graceEndsAt: null, currentPeriodEnd: null }, agora)).toBe("trial_expired")
    // Teste contratado vencido ainda dentro da carencia -> past_due + em carencia
    expect(derivarSituacaoEfetiva({ status: "trialing", trialEndsAt: ontem, graceEndsAt: amanha, currentPeriodEnd: null }, agora)).toBe("past_due")
    expect(assinaturaEmCarencia({ status: "trialing", trialEndsAt: ontem, graceEndsAt: amanha, currentPeriodEnd: null }, agora)).toBe(true)
    // Active vencida (graceEndsAt passou) -> past_due e NAO adimplente (nao entra em MRR)
    expect(derivarSituacaoEfetiva({ status: "active", trialEndsAt: null, graceEndsAt: ontem, currentPeriodEnd: ontem }, agora)).toBe("past_due")
    expect(assinaturaEmCarencia({ status: "active", trialEndsAt: null, graceEndsAt: amanha, currentPeriodEnd: ontem }, agora)).toBe(true)
    expect(assinaturaEfetivamenteAdimplente({ status: "active", graceEndsAt: ontem }, agora)).toBe(false)
    expect(assinaturaEfetivamenteAdimplente({ status: "active", graceEndsAt: amanha }, agora)).toBe(true)
    // Cortesia vigente em conta expirada != assinatura paga
    expect(acessoSomentePorCortesia({ status: "trial_expired", cortesiaAte: amanha, graceEndsAt: null, trialEndsAt: ontem }, agora)).toBe(true)
    expect(acessoSomentePorCortesia({ status: "suspended", cortesiaAte: amanha, graceEndsAt: null, trialEndsAt: ontem }, agora)).toBe(false)

    expect(mascararDocumento("12345678901")).toBe("123.***.***-01")
    expect(mascararDocumento("12345678000199")).toBe("12.***.***/0001-99")
    expect(resolverAmbienteKpiPadrao({ VERCEL_ENV: "production" })).toBe("producao")
  })

  it("vinculacao de piloto e SEMPRE bloqueada em Production mesmo se flag ligada", () => {
    expect(vinculacaoPilotoPermitidaNoAmbiente({ VERCEL_ENV: "production", SAAS_VINCULAR_PILOTO_LABORATORIO: "on" })).toBe(false)
    expect(vinculacaoPilotoPermitidaNoAmbiente({ SAAS_VINCULAR_PILOTO_LABORATORIO: "off" })).toBe(false)
    expect(vinculacaoPilotoPermitidaNoAmbiente({ SAAS_VINCULAR_PILOTO_LABORATORIO: "on" })).toBe(true)
  })
})

describe("SAAS-004B — guarda estatica das 15 rotas /api/platform/saas/* e protecao PWA (§11)", () => {
  const ROTAS_LEITURA = [
    "app/api/platform/saas/resumo/route.ts",
    "app/api/platform/saas/clientes/[organizationId]/route.ts",
    "app/api/platform/saas/pendencias/route.ts",
  ]
  const ROTAS_ESCRITA = [
    "app/api/platform/saas/clientes/route.ts",
    "app/api/platform/saas/pilotos/vincular/route.ts",
    "app/api/platform/saas/clientes/[organizationId]/estender-teste/route.ts",
    "app/api/platform/saas/clientes/[organizationId]/cortesia/route.ts",
    "app/api/platform/saas/clientes/[organizationId]/cortesia/revogar/route.ts",
    "app/api/platform/saas/clientes/[organizationId]/preco/route.ts",
    "app/api/platform/saas/clientes/[organizationId]/desconto/route.ts",
    "app/api/platform/saas/clientes/[organizationId]/suspender/route.ts",
    "app/api/platform/saas/clientes/[organizationId]/reativar/route.ts",
    "app/api/platform/saas/clientes/[organizationId]/notificacoes/reenviar/route.ts",
    "app/api/platform/saas/clientes/[organizationId]/conciliar/route.ts",
  ]

  it("todas as rotas exigem exigirOperadorPlataforma, nodejs e force-dynamic; mutacoes usam Zod .strict()", () => {
    for (const arq of [...ROTAS_LEITURA, ...ROTAS_ESCRITA]) {
      const fonte = ler(arq)
      expect(fonte, arq).toContain('export const runtime = "nodejs"')
      expect(fonte, arq).toContain('export const dynamic = "force-dynamic"')
      expect(fonte, arq).toContain("exigirOperadorPlataforma(")
    }
    for (const arq of ROTAS_ESCRITA) {
      const fonte = ler(arq)
      expect(fonte, arq).toContain(".strict()")
    }
    // Rotas puramente GET nunca escrevem no banco
    const ESCRITA = /\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\(|\$executeRaw/
    for (const arq of ROTAS_LEITURA) {
      expect(ESCRITA.test(ler(arq)), arq).toBe(false)
    }
    // Conciliacao manual exige explicitamente `admin_comercial` (PLATFORM_ADMIN)
    expect(ler("app/api/platform/saas/clientes/[organizationId]/conciliar/route.ts")).toContain('"admin_comercial"')
  })

  it("next.config.mjs preserva NetworkOnly allowlist-only para /api/* e /dashboard* (PWA sem cache comercial)", () => {
    const cfg = ler("next.config.mjs")
    expect(cfg).toContain("cacheOnFrontEndNav: false")
    expect(cfg).toContain("extendDefaultRuntimeCaching: false")
    expect(cfg).toContain('handler: "NetworkOnly"')
  })
})
