import { describe, expect, it } from "vitest"
import { LEGACY_PRODUCTION_ORIGIN, PRODUCTION_ORIGIN, validateBuildConfig, validateOriginForChannel, windowTitle } from "../../src/shared/build-config"

describe("validateOriginForChannel", () => {
  it("produção aceita só a origem canônica", () => {
    expect(validateOriginForChannel("production", PRODUCTION_ORIGIN)).toBe(PRODUCTION_ORIGIN)
    expect(validateOriginForChannel("production", `${PRODUCTION_ORIGIN}/`)).toBe(PRODUCTION_ORIGIN)
    expect(() => validateOriginForChannel("production", "https://omni-gestao-pi.vercel.app")).toThrow(/legado/)
    expect(() => validateOriginForChannel("production", "https://omni-gestao-pro-git-x.vercel.app")).toThrow()
    expect(() => validateOriginForChannel("production", "http://omni-gestao-pro.vercel.app")).toThrow()
    // Domínio próprio é a origem de Produção; a origem anterior não é aceita como origem de build.
    expect(PRODUCTION_ORIGIN).toBe("https://app.omnigestaopro.tech")
    expect(() => validateOriginForChannel("production", LEGACY_PRODUCTION_ORIGIN)).toThrow()
  })

  it("QA nunca se passa por produção", () => {
    expect(() => validateOriginForChannel("qa", PRODUCTION_ORIGIN)).toThrow(/Produção/)
    expect(() => validateOriginForChannel("qa", LEGACY_PRODUCTION_ORIGIN)).toThrow()
    const preview = "https://omni-gestao-ianimio1i-rafaelfaria49-4373s-projects.vercel.app"
    expect(validateOriginForChannel("qa", preview)).toBe(preview)
    // Preview de outro projeto/time na Vercel não é QA autorizado.
    expect(() => validateOriginForChannel("qa", "https://omni-gestao-pro-git-abc-team.vercel.app")).toThrow()
    expect(() => validateOriginForChannel("qa", "https://evil-rafaelfaria49-4373s-projects.vercel.app")).toThrow()
    expect(() => validateOriginForChannel("qa", "https://omni-gestao--rafaelfaria49-4373s-projects.vercel.app.evil.com")).toThrow()
    expect(() => validateOriginForChannel("qa", "http://x.vercel.app")).toThrow(/https/)
    expect(() => validateOriginForChannel("qa", "https://evil.com")).toThrow()
    expect(() => validateOriginForChannel("qa", "https://vercel.app.evil.com")).toThrow()
    expect(() => validateOriginForChannel("qa", "https://omni-gestao-pi.vercel.app")).toThrow(/legado/)
  })

  it("development só em loopback", () => {
    expect(validateOriginForChannel("development", "http://127.0.0.1:3000")).toBe("http://127.0.0.1:3000")
    expect(validateOriginForChannel("development", "http://localhost:3000")).toBe("http://localhost:3000")
    expect(() => validateOriginForChannel("development", "http://192.168.0.10:3000")).toThrow()
  })

  it("recusa caminho, query, credenciais e lixo", () => {
    expect(() => validateOriginForChannel("production", `${PRODUCTION_ORIGIN}/dashboard`)).toThrow(/caminho/)
    expect(() => validateOriginForChannel("production", `${PRODUCTION_ORIGIN}/?a=1`)).toThrow(/query/)
    expect(() => validateOriginForChannel("qa", "https://u:p@x.vercel.app")).toThrow(/credenciais/)
    expect(() => validateOriginForChannel("production", "")).toThrow()
    expect(() => validateOriginForChannel("production", 42)).toThrow()
  })
})

describe("validateBuildConfig", () => {
  it("canal inválido falha", () => {
    expect(() => validateBuildConfig({ channel: "staging", origin: PRODUCTION_ORIGIN })).toThrow()
    expect(() => validateBuildConfig(null)).toThrow()
  })
  it("manifesto de atualização precisa estar na mesma origem e em https", () => {
    expect(() =>
      validateBuildConfig({ channel: "production", origin: PRODUCTION_ORIGIN, updateManifestUrl: "https://evil.com/m.json" }),
    ).toThrow(/mesma origem/)
    const ok = validateBuildConfig({
      channel: "production",
      origin: PRODUCTION_ORIGIN,
      updateManifestUrl: `${PRODUCTION_ORIGIN}/desktop/production.json`,
    })
    expect(ok.updateManifestUrl).toBe(`${PRODUCTION_ORIGIN}/desktop/production.json`)
    expect(validateBuildConfig({ channel: "production", origin: PRODUCTION_ORIGIN }).updateManifestUrl).toBeNull()
  })
})

describe("windowTitle", () => {
  it("QA aparece identificado no título", () => {
    expect(windowTitle({ channel: "production", origin: PRODUCTION_ORIGIN })).toBe("OmniGestão Pro")
    expect(windowTitle({ channel: "qa", origin: "https://omni-gestao-x-rafaelfaria49-4373s-projects.vercel.app" })).toBe(
      "OmniGestão Pro — QA (omni-gestao-x-rafaelfaria49-4373s-projects.vercel.app)",
    )
  })
})
