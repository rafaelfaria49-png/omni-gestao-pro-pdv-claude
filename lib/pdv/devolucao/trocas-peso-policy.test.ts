/**
 * PADARIA-KG-F8-TROCAS-CONFIGURAVEIS-FINAL-001 — testes de política/configuração (sem banco).
 *
 * Regra do proprietário: trocas KG permitidas POR PADRÃO (F8_KG_EXCHANGE_DEFAULT=ENABLED),
 * configuráveis por loja (F8_KG_EXCHANGE_SCOPE=PER_STORE). Ausência da chave = padrão
 * aprovado (ATIVADO); chave presente com valor inválido = fail-closed (DESATIVADO) —
 * ausência de schema/erro de leitura nunca vira autorização implícita.
 */
import { describe, expect, it } from "vitest"
import {
  DEFAULT_TROCAS_PESO,
  TROCAS_PESO_KEY,
  normalizeTrocasPesoValue,
  trocasPesoPermitidas,
} from "@/lib/pdv/devolucao/trocas-peso-policy"
import { getEnterprisePermissions } from "@/lib/auth/enterprise-permissions"

describe("política de trocas por peso — printerConfig.pdvTrocasPeso", () => {
  it("chave ausente = padrão APROVADO ativado; null/undefined não bloqueiam", () => {
    expect(trocasPesoPermitidas(undefined)).toBe(true)
    expect(trocasPesoPermitidas({})).toBe(true)
    expect(trocasPesoPermitidas({ printerConfig: null })).toBe(true)
    expect(trocasPesoPermitidas({ printerConfig: { outraCoisa: 1 } })).toBe(true)
  })

  it("enabled libera e disabled bloqueia; valor presente inválido = fail-closed", () => {
    expect(trocasPesoPermitidas({ printerConfig: { [TROCAS_PESO_KEY]: "enabled" } })).toBe(true)
    expect(trocasPesoPermitidas({ printerConfig: { [TROCAS_PESO_KEY]: "disabled" } })).toBe(false)
    expect(trocasPesoPermitidas({ printerConfig: { [TROCAS_PESO_KEY]: "maybe" } })).toBe(false)
    expect(trocasPesoPermitidas({ printerConfig: { [TROCAS_PESO_KEY]: true } })).toBe(false)
  })

  it("normalização: só enabled/disabled; default documentado", () => {
    expect(DEFAULT_TROCAS_PESO).toBe("enabled")
    expect(normalizeTrocasPesoValue("enabled")).toBe("enabled")
    expect(normalizeTrocasPesoValue("disabled")).toBe("disabled")
    expect(normalizeTrocasPesoValue("x")).toBeNull()
  })
})

describe("RBAC — permissão específica para alterar a configuração de trocas por peso", () => {
  it("proprietário (admin) e gerente podem; caixa, vendedor e técnico não", () => {
    expect(getEnterprisePermissions("ADMIN").pdv.configTrocasPeso).toBe(true)
    expect(getEnterprisePermissions("GERENTE").pdv.configTrocasPeso).toBe(true)
    expect(getEnterprisePermissions("CAIXA").pdv.configTrocasPeso).toBe(false)
    expect(getEnterprisePermissions("VENDEDOR").pdv.configTrocasPeso).toBe(false)
    expect(getEnterprisePermissions("TECNICO").pdv.configTrocasPeso).toBe(false)
  })
})
