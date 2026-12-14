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
import { analisarUrlLaboratorio, bancoEhLoopback, bancoLaboratorio, resolverDisponibilidadeCadastro } from "./disponibilidade"
import { MARCA_LABORATORIO, _reiniciarAtestacaoParaTeste, atestarBancoLaboratorio } from "./laboratorio"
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

  it("chave anti-abuso do teste: +sufixo removido em todo provedor; pontos só no Gmail (F-04)", () => {
    expect(chaveTesteEmail("ma.ria+loja2@gmail.com")).toBe("maria@gmail.com")
    expect(chaveTesteEmail("ma.ria@googlemail.com")).toBe("maria@gmail.com")
    expect(chaveTesteEmail("ma.ria+x@empresa.com.br")).toBe("ma.ria@empresa.com.br")
    expect(chaveTesteEmail("joao+loja2@outlook.com")).toBe("joao@outlook.com")
    expect(chaveTesteEmail("joao+1@hotmail.com")).toBe("joao@hotmail.com")
    expect(chaveTesteEmail("jo.ao@outlook.com")).toBe("jo.ao@outlook.com")
    expect(chaveTesteEmail("+x@empresa.com.br")).toBe("+x@empresa.com.br")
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
  const LOCAL = "postgresql://u@127.0.0.1:5432/saas_lab_e2e"
  const REMOTO = "postgresql://u@ep-x.sa-east-1.aws.neon.tech/neondb"
  const ID = "lab-0123456789abcdef"
  const LAB = { SAAS_CADASTRO_LABORATORIO: "on", SAAS_LABORATORIO_ID: ID, DATABASE_URL: LOCAL, DIRECT_URL: LOCAL }
  it("padrão: desligado", () => {
    expect(resolverDisponibilidadeCadastro({})).toEqual({ habilitado: false, modo: "desligado", motivo: "flag_desligada" })
  })
  it("SAAS_CADASTRO_PUBLICO=on sem enforcement continua desligado", () => {
    expect(resolverDisponibilidadeCadastro({ SAAS_CADASTRO_PUBLICO: "on", DATABASE_URL: REMOTO }))
      .toEqual({ habilitado: false, modo: "desligado", motivo: "enforcement_inativo" })
  })
  it("SAAS-002: público + enforcement ligados por engano continuam fechados (gate de ativação comercial do SAAS-006)", () => {
    expect(resolverDisponibilidadeCadastro({ SAAS_CADASTRO_PUBLICO: "on", SAAS_ENTITLEMENT_ENFORCE: "on", DATABASE_URL: REMOTO }))
      .toEqual({ habilitado: false, modo: "desligado", motivo: "ativacao_comercial_pendente" })
  })
  it("laboratório: identidade explícita + DATABASE_URL e DIRECT_URL loopback coerentes + fora da Vercel", () => {
    expect(resolverDisponibilidadeCadastro(LAB)).toEqual({ habilitado: true, modo: "laboratorio" })
    expect(resolverDisponibilidadeCadastro({ ...LAB, SAAS_CADASTRO_PUBLICO: "on" })).toEqual({ habilitado: true, modo: "laboratorio" })
    const recusa = { habilitado: false, motivo: "laboratorio_fora_de_ambiente_isolado" }
    // "loopback + não-Production" sozinho NÃO basta mais:
    expect(resolverDisponibilidadeCadastro({ SAAS_CADASTRO_LABORATORIO: "on", DATABASE_URL: LOCAL })).toMatchObject(recusa)
    expect(resolverDisponibilidadeCadastro({ ...LAB, SAAS_LABORATORIO_ID: "" })).toMatchObject(recusa)
    expect(resolverDisponibilidadeCadastro({ ...LAB, SAAS_LABORATORIO_ID: "curto" })).toMatchObject(recusa)
    expect(resolverDisponibilidadeCadastro({ ...LAB, DIRECT_URL: undefined })).toMatchObject(recusa)
    expect(resolverDisponibilidadeCadastro({ ...LAB, DIRECT_URL: REMOTO })).toMatchObject(recusa)
    expect(resolverDisponibilidadeCadastro({ ...LAB, DIRECT_URL: "postgresql://u@127.0.0.1:5432/saas_outro" })).toMatchObject(recusa)
    expect(resolverDisponibilidadeCadastro({ ...LAB, DIRECT_URL: "postgresql://outro@127.0.0.1:5432/saas_lab_e2e" })).toMatchObject(recusa)
    expect(resolverDisponibilidadeCadastro({ ...LAB, DATABASE_URL: REMOTO })).toMatchObject(recusa)
    // Nome de banco fora do padrão de laboratório, sem porta, ou parâmetros que redirecionam a conexão:
    for (const u of ["postgresql://u@127.0.0.1:5432/omnigestao_prod", "postgresql://u@127.0.0.1/saas_lab_e2e",
      "postgresql://u@127.0.0.1:5432/saas_lab_e2e?host=db.real.example", "postgresql://u@127.0.0.1:5432/saas_lab_e2e?options=-c%20x",
      "postgresql://u@127.0.0.1.nip.io:5432/saas_lab_e2e", "mysql://u@127.0.0.1:5432/saas_lab_e2e"]) {
      expect(resolverDisponibilidadeCadastro({ ...LAB, DATABASE_URL: u, DIRECT_URL: u })).toMatchObject(recusa)
    }
    // Qualquer ambiente hospedado da Vercel:
    for (const extra of [{ VERCEL: "1" }, { VERCEL_ENV: "production" }, { VERCEL_ENV: "preview" }, { VERCEL_URL: "x.vercel.app" }]) {
      expect(resolverDisponibilidadeCadastro({ ...LAB, ...extra })).toMatchObject(recusa)
    }
    expect(resolverDisponibilidadeCadastro({ ...LAB, VERCEL: "0", VERCEL_ENV: "development" })).toEqual({ habilitado: true, modo: "laboratorio" })
    expect(resolverDisponibilidadeCadastro({ ...LAB, SAAS_CADASTRO_LABORATORIO: "true" })).toMatchObject({ habilitado: false })
    expect(bancoLaboratorio(LAB)).toEqual({ host: "127.0.0.1", porta: "5432", banco: "saas_lab_e2e", usuario: "u" })
    expect(analisarUrlLaboratorio("postgresql://u@localhost:55491/saas_e2e?schema=public&sslmode=disable")).toMatchObject({ banco: "saas_e2e" })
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
  it("F-06: segredo de TESTE da Cloudflare só vale no laboratório", async () => {
    for (const s of ["1x0000000000000000000000000000000AA", "2x0000000000000000000000000000000AA", "3x0000000000000000000000000000000AA"]) {
      expect(modoTurnstile({ TURNSTILE_SECRET_KEY: s }, false)).toBe("indisponivel")
      expect(modoTurnstile({ TURNSTILE_SECRET_KEY: s }, true)).toBe("real")
    }
  })
  it("F-06: token aprovado para OUTRO hostname é recusado", async () => {
    const env = { TURNSTILE_SECRET_KEY: "0x4AAAAAAAsegredoficticiodeprodutivo" }
    const resp = (hostname: string) => async () => ({ ok: true, json: async () => ({ success: true, hostname }) })
    expect(await verificarTurnstile("tok", { env, laboratorio: false, fetchImpl: resp("app.x.invalid"), hostnameEsperado: "app.x.invalid" })).toEqual({ ok: true, modo: "real" })
    expect(await verificarTurnstile("tok", { env, laboratorio: false, fetchImpl: resp("outro.invalid"), hostnameEsperado: "app.x.invalid" })).toEqual({ ok: false, modo: "real" })
  })
  it("com segredo: consulta siteverify e falha fechado em erro/timeout", async () => {
    const env = { TURNSTILE_SECRET_KEY: "0x4AAAAAAAsegredoficticiodeprodutivo" }
    const ok = vi.fn(async () => ({ ok: true, json: async () => ({ success: true }) }))
    expect(await verificarTurnstile("tok", { env, laboratorio: false, fetchImpl: ok, ip: "203.0.113.9" })).toEqual({ ok: true, modo: "real" })
    const corpo = (ok.mock.calls[0] as unknown as [string, { body: URLSearchParams }])[1].body
    expect(corpo.get("remoteip")).toBe("203.0.113.9")
    expect(await verificarTurnstile("tok", { env, laboratorio: false, fetchImpl: async () => ({ ok: true, json: async () => ({ success: false }) }) })).toMatchObject({ ok: false })
    expect(await verificarTurnstile("tok", { env, laboratorio: false, fetchImpl: async () => { throw new Error("rede") } })).toEqual({ ok: false, modo: "real", falhaProvedor: true })
    expect(await verificarTurnstile("tok", { env, laboratorio: false, fetchImpl: async () => ({ ok: false, json: async () => ({}) }) })).toEqual({ ok: false, modo: "real", falhaProvedor: true })
    expect(await verificarTurnstile("tok", { env, laboratorio: false, fetchImpl: async () => ({ ok: true, json: async () => ({ success: false, "error-codes": ["internal-error"] }) }) })).toEqual({ ok: false, modo: "real", falhaProvedor: true })
    // Token recusado pelo provedor é do USUÁRIO (sem falhaProvedor):
    expect(await verificarTurnstile("tok", { env, laboratorio: false, fetchImpl: async () => ({ ok: true, json: async () => ({ success: false, "error-codes": ["invalid-input-response"] }) }) })).toEqual({ ok: false, modo: "real" })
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

describe("F-08: nome e nome da loja sem links", () => {
  it.each(["Loja https://golpe.example", "Visite www.golpe", "loja-golpe.com", "Mercado x.xyz", "javascript://x"])("%s é recusado", (v) => {
    expect(cadastroSchema.safeParse({ ...valido, nomeLoja: v }).success).toBe(false)
    expect(cadastroSchema.safeParse({ ...valido, nome: v }).success).toBe(false)
  })
  it.each(["Mercadinho São João", "Padaria Pão & Cia.", "Loja 2.0 Celulares", "Maria J. Silva"])("%s é aceito", (v) => {
    expect(cadastroSchema.safeParse({ ...valido, nomeLoja: v }).success).toBe(true)
  })
})

describe("atestação do banco de laboratório dentro da conexão", () => {
  const URL_LAB = "postgresql://lab_user@127.0.0.1:55491/saas_lab_e2e"
  const ID = "lab-0123456789abcdef"
  const ENV = { SAAS_CADASTRO_LABORATORIO: "on", SAAS_LABORATORIO_ID: ID, DATABASE_URL: URL_LAB, DIRECT_URL: URL_LAB }
  const banco = (linha: unknown) => ({ $queryRaw: vi.fn(async () => (linha === "lanca" ? Promise.reject(new Error("x")) : [linha])) })
  it("só atesta com banco, usuário e marca exatos lidos da conexão", async () => {
    _reiniciarAtestacaoParaTeste()
    const certo = { banco: "saas_lab_e2e", usuario: "lab_user", marca: MARCA_LABORATORIO + ID }
    for (const errado of [
      { ...certo, marca: null }, // banco real alcançado por túnel: sem marca
      { ...certo, marca: MARCA_LABORATORIO + "lab-outro-identificador" },
      { ...certo, banco: "omnigestao_prod" },
      { ...certo, usuario: "postgres" },
      "lanca",
    ]) {
      expect(await atestarBancoLaboratorio(banco(errado) as never, ENV)).toBe(false)
    }
    // Ambiente inválido: nem consulta o banco.
    const naoConsulta = banco(certo)
    expect(await atestarBancoLaboratorio(naoConsulta as never, { ...ENV, VERCEL: "1" })).toBe(false)
    expect(naoConsulta.$queryRaw).not.toHaveBeenCalled()
    const ok = banco(certo)
    expect(await atestarBancoLaboratorio(ok as never, ENV)).toBe(true)
    // Sucesso fica em cache por identidade; outra identidade volta a consultar.
    expect(await atestarBancoLaboratorio(ok as never, ENV)).toBe(true)
    expect(ok.$queryRaw).toHaveBeenCalledTimes(1)
    expect(await atestarBancoLaboratorio(banco(certo) as never, { ...ENV, SAAS_LABORATORIO_ID: "lab-outro-identificador" })).toBe(false)
    _reiniciarAtestacaoParaTeste()
  })
})
