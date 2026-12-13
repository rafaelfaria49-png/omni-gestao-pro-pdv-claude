// OMNI-SAAS-001B — contratos puros (sem banco): tokens, cifra do link, contrato do formulário,
// disponibilidade (flag), Turnstile, modelos de email e rotas públicas do proxy.
import { describe, expect, it, vi } from "vitest"
import { isOpenPath, isPublicPath } from "@/lib/auth/proxy-session-gate"
import { renderizarModelo } from "@/lib/saas/email/modelos"
import { validarNovaNotificacao } from "@/lib/saas/outbox"
import {
  cifrarToken,
  decifrarToken,
  formatoTokenValido,
  gerarTokenBruto,
  hashToken,
  hmacIdentificador,
  montarLinkComToken,
  urlBaseAplicacao,
} from "@/lib/saas/tokens"
import { TURNSTILE_TOKEN_TESTE, modoTurnstile, verificarTurnstile } from "@/lib/saas/turnstile"
import {
  AVISO_FISCAL_VERSAO,
  PRIVACIDADE_VERSAO,
  TERMOS_VERSAO,
  TEXTOS_JURIDICOS_APROVADOS,
  cadastroSchema,
  chaveTesteEmail,
  cnpjValido,
  cpfValido,
  dominioDescartavel,
  normalizarWhatsapp,
} from "./contrato"
import { bancoEhLoopback, resolverDisponibilidadeCadastro } from "./disponibilidade"
import { mascararEmail } from "./servico"

const SEGREDO = "segredo-de-teste-unitario-0123456789"

describe("tokens", () => {
  it("256 bits em base64url, hash sha256 hex, nunca iguais", () => {
    const a = gerarTokenBruto()
    const b = gerarTokenBruto()
    expect(formatoTokenValido(a)).toBe(true)
    expect(a).not.toBe(b)
    expect(Buffer.from(a, "base64url")).toHaveLength(32)
    expect(hashToken(a)).toMatch(/^[0-9a-f]{64}$/)
    expect(hashToken(a)).not.toContain(a)
    expect(formatoTokenValido("curto")).toBe(false)
    expect(formatoTokenValido(`${a}=`)).toBe(false)
  })

  it("cifra do link: ida e volta; segredo errado, adulteração e lixo → null; sem o token em claro", () => {
    const t = gerarTokenBruto()
    const c = cifrarToken(t, SEGREDO)
    expect(c.startsWith("v1.")).toBe(true)
    expect(c).not.toContain(t)
    expect(cifrarToken(t, SEGREDO)).not.toBe(c) // IV aleatório
    expect(decifrarToken(c, SEGREDO)).toBe(t)
    expect(decifrarToken(c, "outro-segredo-qualquer-0123456789")).toBeNull()
    const partes = c.split(".")
    partes[3] = partes[3].slice(0, -2) + (partes[3].endsWith("A") ? "BB" : "AA")
    expect(decifrarToken(partes.join("."), SEGREDO)).toBeNull()
    expect(decifrarToken("v1.x.y", SEGREDO)).toBeNull()
    expect(decifrarToken(undefined, SEGREDO)).toBeNull()
  })

  it("HMAC por escopo: mesmo valor em escopos diferentes não colide; IP cru nunca aparece", () => {
    expect(hmacIdentificador(SEGREDO, "ip", "203.0.113.1")).not.toBe(hmacIdentificador(SEGREDO, "email", "203.0.113.1"))
    expect(hmacIdentificador(SEGREDO, "ip", "203.0.113.1")).not.toContain("203.0.113.1")
  })

  it("link com token só no fragmento; URL base exige https (ou localhost)", () => {
    expect(montarLinkComToken("https://app.x.invalid", "/cadastro/verificar", "T")).toBe("https://app.x.invalid/cadastro/verificar#t=T")
    expect(urlBaseAplicacao({ SAAS_APP_URL: "https://app.x.invalid/" })).toBe("https://app.x.invalid")
    expect(urlBaseAplicacao({ SAAS_APP_URL: "http://app.x.invalid" })).toBeNull()
    expect(urlBaseAplicacao({ NEXTAUTH_URL: "http://localhost:3005" })).toBe("http://localhost:3005")
    expect(urlBaseAplicacao({})).toBeNull()
  })
})

const valido = {
  nome: "Maria da Silva", nomeLoja: "Loja da Maria", email: "Maria@Exemplo.invalid", whatsapp: "(11) 99999-0000",
  senha: "SenhaForte123", confirmacaoSenha: "SenhaForte123", aceiteTermos: true, aceiteAvisoFiscal: true,
  termosVersao: TERMOS_VERSAO, privacidadeVersao: PRIVACIDADE_VERSAO, avisoFiscalVersao: AVISO_FISCAL_VERSAO,
}

describe("contrato do cadastro", () => {
  it("aceita o válido e normaliza WhatsApp/documento", () => {
    const r = cadastroSchema.safeParse({ ...valido, documento: "529.982.247-25" })
    expect(r.success).toBe(true)
    expect(r.data).toMatchObject({ whatsapp: "11999990000", documento: "52998224725" })
  })

  it.each([
    ["senha fraca", { senha: "fraca", confirmacaoSenha: "fraca" }, "senha"],
    ["confirmação diferente", { confirmacaoSenha: "SenhaForte124" }, "confirmacaoSenha"],
    ["sem aceite dos termos", { aceiteTermos: false }, "aceiteTermos"],
    ["sem aceite fiscal", { aceiteAvisoFiscal: "true" }, "aceiteAvisoFiscal"],
    ["versão de termos antiga", { termosVersao: "antiga" }, "termosVersao"],
    ["CPF inválido", { documento: "111.111.111-11" }, "documento"],
    ["WhatsApp sem DDD", { whatsapp: "99999" }, "whatsapp"],
    ["campo-isca preenchido", { site: "x" }, "site"],
    ["campo desconhecido (strict)", { planoId: "premium" }, "form"],
  ])("recusa: %s", (_, over, campo) => {
    const r = cadastroSchema.safeParse({ ...valido, ...over })
    expect(r.success).toBe(false)
    const caminhos = r.error!.issues.map((i) => String(i.path[0] ?? "form"))
    expect(caminhos).toContain(campo)
  })

  it("senha acima de 72 bytes é recusada (bcrypt truncaria)", () => {
    const longa = "Aa1" + "é".repeat(40)
    expect(cadastroSchema.safeParse({ ...valido, senha: longa, confirmacaoSenha: longa }).success).toBe(false)
  })

  it("CPF/CNPJ com dígito verificador", () => {
    expect(cpfValido("52998224725")).toBe(true)
    expect(cpfValido("52998224724")).toBe(false)
    expect(cnpjValido("11222333000181")).toBe(true)
    expect(cnpjValido("11222333000180")).toBe(false)
    expect(cnpjValido("00000000000000")).toBe(false)
  })

  it("chave anti-abuso do teste: Gmail sem pontos e sem +sufixo; outros domínios intactos", () => {
    expect(chaveTesteEmail("ma.ria+loja2@gmail.com")).toBe("maria@gmail.com")
    expect(chaveTesteEmail("ma.ria@googlemail.com")).toBe("maria@gmail.com")
    expect(chaveTesteEmail("ma.ria+x@empresa.com.br")).toBe("ma.ria+x@empresa.com.br")
    expect(normalizarWhatsapp("11999990000")).toBe("5511999990000")
    expect(normalizarWhatsapp("5511999990000")).toBe("5511999990000")
    expect(dominioDescartavel("a@mailinator.com")).toBe(true)
    expect(dominioDescartavel("a@gmail.com")).toBe(false)
    expect(mascararEmail("maria@exemplo.invalid")).toBe("ma***@exemplo.invalid")
  })

  it("textos jurídicos ainda NÃO aprovados (D-15/D-16) — trava explícita para o SAAS-006", () => {
    expect(TEXTOS_JURIDICOS_APROVADOS).toBe(false)
    expect(TERMOS_VERSAO).toContain("rascunho")
  })
})

describe("disponibilidade do cadastro (R-P0-02)", () => {
  const LOCAL = "postgresql://u@127.0.0.1:5432/x"
  const REMOTO = "postgresql://u@ep-x.sa-east-1.aws.neon.tech/neondb"
  it("padrão: desligado", () => {
    expect(resolverDisponibilidadeCadastro({})).toEqual({ habilitado: false, modo: "desligado", motivo: "flag_desligada" })
  })
  it("SAAS_CADASTRO_PUBLICO=on SEM enforcement efetivo continua desligado (mesmo com SAAS_ENTITLEMENT_ENFORCE=on)", () => {
    expect(resolverDisponibilidadeCadastro({ SAAS_CADASTRO_PUBLICO: "on", SAAS_ENTITLEMENT_ENFORCE: "on", DATABASE_URL: REMOTO }))
      .toEqual({ habilitado: false, modo: "desligado", motivo: "enforcement_inativo" })
  })
  it("laboratório só com banco loopback e fora de Production", () => {
    expect(resolverDisponibilidadeCadastro({ SAAS_CADASTRO_LABORATORIO: "on", DATABASE_URL: LOCAL })).toEqual({ habilitado: true, modo: "laboratorio" })
    expect(resolverDisponibilidadeCadastro({ SAAS_CADASTRO_LABORATORIO: "on", DATABASE_URL: REMOTO })).toMatchObject({ habilitado: false, motivo: "laboratorio_fora_de_ambiente_isolado" })
    expect(resolverDisponibilidadeCadastro({ SAAS_CADASTRO_LABORATORIO: "on", DATABASE_URL: LOCAL, VERCEL_ENV: "production" })).toMatchObject({ habilitado: false })
    expect(resolverDisponibilidadeCadastro({ SAAS_CADASTRO_LABORATORIO: "true", DATABASE_URL: LOCAL })).toMatchObject({ habilitado: false })
    expect(resolverDisponibilidadeCadastro({ SAAS_CADASTRO_PUBLICO: "on", SAAS_CADASTRO_LABORATORIO: "on", DATABASE_URL: LOCAL })).toEqual({ habilitado: true, modo: "laboratorio" })
  })
  it("loopback reconhecido com precisão", () => {
    expect(bancoEhLoopback("postgresql://u@localhost/x")).toBe(true)
    expect(bancoEhLoopback("postgresql://u@127.0.0.1.nip.io/x")).toBe(false)
    expect(bancoEhLoopback("lixo")).toBe(false)
  })
})

describe("Turnstile", () => {
  it("sem segredo: teste local no laboratório (só o token fictício), indisponível fora dele", async () => {
    expect(modoTurnstile({}, true)).toBe("teste_local")
    expect(modoTurnstile({}, false)).toBe("indisponivel")
    expect(await verificarTurnstile(TURNSTILE_TOKEN_TESTE, { env: {}, laboratorio: true })).toEqual({ ok: true, modo: "teste_local" })
    expect(await verificarTurnstile("outro", { env: {}, laboratorio: true })).toMatchObject({ ok: false })
    expect(await verificarTurnstile(TURNSTILE_TOKEN_TESTE, { env: {}, laboratorio: false })).toEqual({ ok: false, modo: "indisponivel" })
  })
  it("com segredo: consulta siteverify e falha fechado em erro/timeout", async () => {
    const env = { TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA" }
    const ok = vi.fn(async () => ({ ok: true, json: async () => ({ success: true }) }))
    expect(await verificarTurnstile("tok", { env, laboratorio: false, fetchImpl: ok, ip: "203.0.113.9" })).toEqual({ ok: true, modo: "real" })
    const corpo = (ok.mock.calls[0] as unknown as [string, { body: URLSearchParams }])[1].body
    expect(corpo.get("remoteip")).toBe("203.0.113.9")
    expect(await verificarTurnstile("tok", { env, laboratorio: false, fetchImpl: async () => ({ ok: true, json: async () => ({ success: false }) }) })).toMatchObject({ ok: false })
    expect(await verificarTurnstile("tok", { env, laboratorio: false, fetchImpl: async () => { throw new Error("rede") } })).toMatchObject({ ok: false })
    expect(await verificarTurnstile(undefined, { env, laboratorio: false, fetchImpl: ok })).toMatchObject({ ok: false })
  })
})

describe("modelos de email com link", () => {
  const env = { AUTH_SECRET: SEGREDO, SAAS_APP_URL: "https://app.x.invalid" }
  it("verificação: link montado no envio, no fragmento; sem segredo/URL não renderiza", () => {
    const t = gerarTokenBruto()
    const dados = { nome: "Maria", nomeLoja: "Loja\nda Maria", linkCifrado: cifrarToken(t, SEGREDO) }
    // A outbox aceita os dados (nenhuma chave sensível) e eles não contêm o token.
    expect(validarNovaNotificacao({ dedupeKey: "verify:x:1", canal: "email", modelo: "saas.cadastro.verificacao", destino: "a@b.invalid", dados })).toBeNull()
    expect(JSON.stringify(dados)).not.toContain(t)
    const r = renderizarModelo("saas.cadastro.verificacao", dados, env)
    expect(r?.texto).toContain(`https://app.x.invalid/cadastro/verificar#t=${t}`)
    expect(r?.texto).not.toContain("?t=")
    expect(r?.texto).toContain('"Loja da Maria"')
    expect(renderizarModelo("saas.cadastro.verificacao", dados, { SAAS_APP_URL: env.SAAS_APP_URL })).toBeNull()
    expect(renderizarModelo("saas.cadastro.verificacao", dados, { AUTH_SECRET: SEGREDO })).toBeNull()
  })
  it("redefinição de senha no fragmento; avisos sem token", () => {
    const t = gerarTokenBruto()
    expect(renderizarModelo("saas.senha.redefinir", { linkCifrado: cifrarToken(t, SEGREDO) }, env)?.texto).toContain(`/redefinir-senha#t=${t}`)
    expect(renderizarModelo("saas.senha.alterada", {}, env)?.texto).toContain("/recuperar-senha")
    expect(renderizarModelo("saas.cadastro.conta_existente", {}, env)?.texto).toContain("/login")
    expect(renderizarModelo("saas.cadastro.boas_vindas", { nomeLoja: "L", comTeste: true }, env)?.texto).toContain("7 dias")
  })
})

describe("proxy: só as rotas públicas exatas do SAAS-001B", () => {
  it.each(["/cadastro", "/cadastro/", "/cadastro/verificar", "/cadastro/termos", "/recuperar-senha", "/redefinir-senha/"])("%s é pública", (p) => {
    expect(isPublicPath(p)).toBe(true)
    expect(isOpenPath(p)).toBe(true)
  })
  it.each(["/cadastro/qualquer", "/cadastro/verificar/x", "/cadastrox", "/dashboard/cadastro", "/redefinir-senha-admin"])("%s NÃO é pública", (p) => {
    expect(isPublicPath(p)).toBe(false)
  })
})
