import { describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

import { ambienteDeploySaas, proxyConfiavel } from "@/lib/saas/ambiente-deploy"
import { resolverAmbienteCobranca } from "@/lib/saas/billing/ambiente"
import { ambienteHospedado, laboratorioPermitidoPorAmbiente } from "@/lib/saas/cadastro/disponibilidade"
import { ipDaRequisicao, ORIGEM_SEM_PROXY_CONFIAVEL } from "@/lib/saas/cadastro/http"
import { resolverAmbienteComunicacao } from "@/lib/saas/comunicacao/elegibilidade"
import { pendenciasAberturaPublica } from "@/lib/saas/flags"
import { vinculacaoPilotoPermitidaNoAmbiente } from "@/lib/saas/plataforma/acoes"

/** OMNI-SAAS-006A-AWS-RECONCILIATION-001 — gates do SaaS sob a identidade self-host (AWS). */

const AWS_PROD = { OMNI_DEPLOY_PLATFORM: "selfhost", OMNI_DEPLOY_ENV: "production", OMNI_DEPLOYMENT_ID: "omni-gestao-pro-selfhost-production" }
const AWS_STAGING = { OMNI_DEPLOY_PLATFORM: "selfhost", OMNI_DEPLOY_ENV: "preview", OMNI_DEPLOYMENT_ID: "omni-gestao-pro-selfhost-staging" }
const CONFLITO = { ...AWS_PROD, VERCEL_ENV: "preview" }
const CHAVE_SANDBOX = "$aact_hmlg_" + "x".repeat(40)
const SANDBOX = { SAAS_COBRANCA: "on", SAAS_COBRANCA_AMBIENTE: "sandbox", ASAAS_API_KEY: CHAVE_SANDBOX, ASAAS_WEBHOOK_TOKEN: "t".repeat(40) }
const LAB_DB = "postgresql://saas_user@127.0.0.1:5432/saas_lab?schema=public"
const LAB = { SAAS_LABORATORIO_ID: "lab-omni-saas-0001-x", DATABASE_URL: LAB_DB, DIRECT_URL: LAB_DB }

describe("ambienteDeploySaas — identidade canônica", () => {
  it("AWS produção: hospedado e produção", () => {
    expect(ambienteDeploySaas(AWS_PROD)).toEqual({ plataforma: "selfhost", hospedado: true, producao: true })
  })
  it("AWS staging (preview) e development: hospedado, não produção", () => {
    expect(ambienteDeploySaas(AWS_STAGING)).toEqual({ plataforma: "selfhost", hospedado: true, producao: false })
    expect(ambienteDeploySaas({ ...AWS_STAGING, OMNI_DEPLOY_ENV: "development" }).producao).toBe(false)
  })
  it("self-host sem ambiente ou com ambiente desconhecido = produção (fail-closed)", () => {
    expect(ambienteDeploySaas({ OMNI_DEPLOY_PLATFORM: "selfhost" }).producao).toBe(true)
    expect(ambienteDeploySaas({ OMNI_DEPLOY_PLATFORM: "selfhost", OMNI_DEPLOY_ENV: "Preview" }).producao).toBe(true)
    expect(ambienteDeploySaas({ OMNI_DEPLOY_PLATFORM: "selfhost", OMNI_DEPLOY_ENV: "staging" }).producao).toBe(true)
  })
  it("selfhost + VERCEL* = conflito, tratado como produção hospedada", () => {
    expect(ambienteDeploySaas(CONFLITO)).toEqual({ plataforma: "conflito", hospedado: true, producao: true })
  })
  it("Vercel/legado inalterado", () => {
    expect(ambienteDeploySaas({ VERCEL: "1", VERCEL_ENV: "production" })).toEqual({ plataforma: "vercel", hospedado: true, producao: true })
    expect(ambienteDeploySaas({ VERCEL: "1", VERCEL_ENV: "preview" }).producao).toBe(false)
    expect(ambienteDeploySaas({})).toEqual({ plataforma: "vercel", hospedado: false, producao: false })
  })
})

describe("isolamento produção × staging × sandbox × laboratório na AWS", () => {
  it("Asaas sandbox é recusado na produção AWS e no conflito; aceito no staging AWS", () => {
    expect(resolverAmbienteCobranca({ ...SANDBOX, ...AWS_PROD })).toEqual({ ok: false, motivo: "sandbox_em_producao" })
    expect(resolverAmbienteCobranca({ ...SANDBOX, ...CONFLITO })).toEqual({ ok: false, motivo: "sandbox_em_producao" })
    expect(resolverAmbienteCobranca({ ...SANDBOX, ...AWS_STAGING })).toMatchObject({ ok: true, ambiente: { modo: "sandbox" } })
  })
  it("cobrança de produção continua desligada pelo literal, inclusive na AWS", () => {
    expect(resolverAmbienteCobranca({ ...AWS_PROD, SAAS_COBRANCA: "on", SAAS_COBRANCA_AMBIENTE: "producao" })).toEqual({ ok: false, motivo: "producao_desligada" })
  })
  it("laboratório nunca roda em processo self-host (produção nem staging), mesmo com banco loopback", () => {
    expect(ambienteHospedado(AWS_PROD)).toBe(true)
    expect(ambienteHospedado(AWS_STAGING)).toBe(true)
    expect(laboratorioPermitidoPorAmbiente({ ...LAB, ...AWS_PROD })).toBe(false)
    expect(laboratorioPermitidoPorAmbiente({ ...LAB, ...AWS_STAGING })).toBe(false)
    expect(laboratorioPermitidoPorAmbiente(LAB)).toBe(true)
  })
  it("comunicação: produção AWS é produção; sinais de sandbox/lab nela são contradição", () => {
    expect(resolverAmbienteComunicacao(AWS_PROD)).toBe("producao")
    expect(resolverAmbienteComunicacao({ ...AWS_PROD, SAAS_COBRANCA_AMBIENTE: "sandbox" })).toBe("bloqueado_contradicao")
    expect(resolverAmbienteComunicacao({ ...AWS_PROD, SAAS_LABORATORIO_ID: "lab-omni-saas-0001-x" })).toBe("bloqueado_contradicao")
    expect(resolverAmbienteComunicacao({ ...AWS_PROD, SAAS_CADASTRO_LABORATORIO: "on" })).toBe("bloqueado_contradicao")
  })
  it("comunicação: staging AWS é sandbox; produção ou laboratório nele são contradição", () => {
    expect(resolverAmbienteComunicacao(AWS_STAGING)).toBe("sandbox")
    expect(resolverAmbienteComunicacao({ ...AWS_STAGING, SAAS_COBRANCA_AMBIENTE: "producao" })).toBe("bloqueado_contradicao")
    expect(resolverAmbienteComunicacao({ ...AWS_STAGING, SAAS_COBRANCA_AMBIENTE: "laboratorio" })).toBe("bloqueado_contradicao")
  })
  it("vínculo de piloto nunca na produção AWS nem no conflito", () => {
    expect(vinculacaoPilotoPermitidaNoAmbiente({ ...AWS_PROD, SAAS_VINCULAR_PILOTO_LABORATORIO: "on" })).toBe(false)
    expect(vinculacaoPilotoPermitidaNoAmbiente({ ...CONFLITO, SAAS_VINCULAR_PILOTO_LABORATORIO: "on" })).toBe(false)
    expect(vinculacaoPilotoPermitidaNoAmbiente({ ...AWS_STAGING, SAAS_VINCULAR_PILOTO_LABORATORIO: "on" })).toBe(true)
  })
})

describe("proxy confiável Nginx e anti-spoofing de IP", () => {
  const forjado = () => new Headers({ "x-forwarded-for": "6.6.6.6, 203.0.113.10", "x-real-ip": "203.0.113.10" })

  it("self-host sem declaração: nenhum cabeçalho é aceito (balde único)", () => {
    expect(proxyConfiavel(AWS_PROD)).toBeNull()
    expect(ipDaRequisicao(forjado(), AWS_PROD)).toBe(ORIGEM_SEM_PROXY_CONFIAVEL)
  })
  it("SAAS_PROXY_CONFIAVEL=nginx: só X-Real-IP (sobrescrito pelo Nginx); X-Forwarded-For forjado é ignorado", () => {
    const env = { ...AWS_PROD, SAAS_PROXY_CONFIAVEL: "nginx" }
    expect(proxyConfiavel(env)).toBe("nginx")
    expect(ipDaRequisicao(forjado(), env)).toBe("203.0.113.10")
    expect(ipDaRequisicao(new Headers({ "x-forwarded-for": "6.6.6.6" }), env)).toBe("desconhecido")
    expect(ipDaRequisicao(new Headers({ "x-real-ip": "2001:db8:aa:bb:1:2:3:4" }), env)).toBe("2001:db8:aa:bb::/64")
  })
  it("declarar 'vercel' no self-host não concede nada; 'nginx' na Vercel também não", () => {
    expect(proxyConfiavel({ ...AWS_PROD, SAAS_PROXY_CONFIAVEL: "vercel" })).toBeNull()
    expect(pendenciasAberturaPublica({ ...AWS_PROD, SAAS_ENTITLEMENT_ENFORCE: "on", SAAS_PROXY_CONFIAVEL: "vercel" })).toContain("proxy_confiavel")
    expect(pendenciasAberturaPublica({ VERCEL: "1", SAAS_ENTITLEMENT_ENFORCE: "on", SAAS_PROXY_CONFIAVEL: "nginx" })).toContain("proxy_confiavel")
  })
  it("conflito nunca tem proxy confiável", () => {
    expect(proxyConfiavel({ ...CONFLITO, SAAS_PROXY_CONFIAVEL: "nginx" })).toBeNull()
    expect(ipDaRequisicao(forjado(), { ...CONFLITO, SAAS_PROXY_CONFIAVEL: "nginx" })).toBe(ORIGEM_SEM_PROXY_CONFIAVEL)
  })
  it("Nginx declarado + enforcement: só o literal de ativação comercial segue pendente", () => {
    expect(pendenciasAberturaPublica({ ...AWS_PROD, SAAS_ENTITLEMENT_ENFORCE: "on", SAAS_PROXY_CONFIAVEL: "nginx" })).toEqual(["ativacao_comercial"])
  })
  it("Vercel inalterado: lê X-Real-IP e cai no 1º X-Forwarded-For", () => {
    expect(ipDaRequisicao(new Headers({ "x-forwarded-for": "198.51.100.1, 10.0.0.1" }), { VERCEL: "1" })).toBe("198.51.100.1")
  })
})
