import { describe, expect, it } from "vitest"
import {
  chaveIdempotenciaCaptura,
  direcaoDoTipo,
  permissoesDispositivoSchema,
  sanitizarDescricao,
  validarCaptura,
} from "./captura"
import {
  ALFABETO_CODIGO,
  extrairTokenBearer,
  formatarCodigo,
  gerarCodigoPareamento,
  gerarTokenDispositivo,
  hashCodigoPareamento,
  hashTokenDispositivo,
  normalizarCodigo,
  urlPareamento,
} from "./codigo"

const agora = new Date("2026-12-20T15:00:00-03:00")
const base = {
  chave: chaveIdempotenciaCaptura({ appPacote: "com.nu.production", postTimeMs: 1, tipo: "PIX_RECEBIDO", valorCentavos: 35000 }),
  appPacote: "com.nu.production",
  instituicao: "Nubank",
  tipo: "PIX_RECEBIDO",
  valorCentavos: 35000,
  ocorridoEm: "2026-12-20T14:55:00-03:00",
  descricao: "Maria Souza",
}

describe("código de pareamento", () => {
  it("gera 8 símbolos do alfabeto sem ambiguidade", () => {
    for (let i = 0; i < 200; i++) {
      const c = gerarCodigoPareamento()
      expect(c).toHaveLength(8)
      for (const ch of c) expect(ALFABETO_CODIGO).toContain(ch)
      expect(c).not.toMatch(/[01OI]/)
    }
  })

  it("normaliza o que o usuário digita e recusa o que não pode ser código", () => {
    expect(normalizarCodigo("k7qm-3xpa")).toBe("K7QM3XPA")
    expect(normalizarCodigo(" K7QM 3XPA ")).toBe("K7QM3XPA")
    expect(normalizarCodigo("K7QM3XP")).toBeNull()
    expect(normalizarCodigo("K7QM3XP0")).toBeNull() // 0 não existe no alfabeto
    expect(normalizarCodigo(12345678)).toBeNull()
    expect(formatarCodigo("K7QM3XPA")).toBe("K7QM-3XPA")
  })

  it("hash não expõe o código e muda com o código", () => {
    const h = hashCodigoPareamento("K7QM3XPA")
    expect(h).toMatch(/^[a-f0-9]{64}$/)
    expect(h).not.toContain("K7QM")
    expect(hashCodigoPareamento("K7QM3XPB")).not.toBe(h)
  })

  it("QR leva código e servidor no deep link do app", () => {
    const u = new URL(urlPareamento("K7QM3XPA", "https://app.omnigestaopro.tech"))
    expect(u.protocol).toBe("omnimoney:")
    expect(u.searchParams.get("codigo")).toBe("K7QM3XPA")
    expect(u.searchParams.get("servidor")).toBe("https://app.omnigestaopro.tech")
  })
})

describe("token do aparelho", () => {
  it("formato fixo, só aceito como Bearer", () => {
    const t = gerarTokenDispositivo()
    expect(t).toMatch(/^gmd_[A-Za-z0-9_-]{43}$/)
    expect(extrairTokenBearer(`Bearer ${t}`)).toBe(t)
    expect(extrairTokenBearer(t)).toBeNull()
    expect(extrairTokenBearer("Bearer abc")).toBeNull()
    expect(extrairTokenBearer(null)).toBeNull()
    expect(hashTokenDispositivo(t)).toMatch(/^[a-f0-9]{64}$/)
    expect(hashTokenDispositivo(t)).not.toBe(hashCodigoPareamento(t))
  })
})

describe("sanitização da descrição", () => {
  it("mantém nome de estabelecimento/contraparte", () => {
    expect(sanitizarDescricao("Supermercado Bom Preço")).toBe("Supermercado Bom Preço")
  })

  it("descarta qualquer texto com termo sensível", () => {
    for (const t of [
      "Seu código de verificação é 123456",
      "Não compartilhe sua senha",
      "Token 998877",
      "CPF 123.456.789-00",
      "Cartão final 1234",
      "Chave Pix maria@x.com",
      "Agência 0001",
    ]) expect(sanitizarDescricao(t)).toBeNull()
  })

  it("remove sequências numéricas longas e e-mails", () => {
    expect(sanitizarDescricao("Loja 12345678 Centro")).toBe("Loja Centro")
    expect(sanitizarDescricao("Pago a joao@exemplo.com")).toBe("Pago a")
  })

  it("corta em 80 e recusa vazio", () => {
    expect(sanitizarDescricao("a".repeat(200))).toHaveLength(80)
    expect(sanitizarDescricao("  ")).toBeNull()
    expect(sanitizarDescricao(undefined)).toBeNull()
  })
})

describe("validação de captura", () => {
  it("aceita captura válida e deriva a direção no servidor", () => {
    const r = validarCaptura(base, agora)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.captura.direcao).toBe("ENTRADA")
    expect(r.captura.valorCentavos).toBe(BigInt(35000))
  })

  it("ignora direção enviada pelo aparelho (campo extra é recusado)", () => {
    expect(validarCaptura({ ...base, direcao: "SAIDA" }, agora)).toEqual({ ok: false, motivo: "FORMATO_INVALIDO" })
  })

  it("recusa texto bruto da notificação (campo não previsto)", () => {
    expect(validarCaptura({ ...base, texto: "Pix recebido de Maria" }, agora).ok).toBe(false)
  })

  it("recusa valor zero, negativo, fracionário ou acima do teto", () => {
    for (const v of [0, -1, 10.5, 100_000_000_001]) {
      expect(validarCaptura({ ...base, valorCentavos: v }, agora).ok).toBe(false)
    }
  })

  it("recusa horário muito antigo ou no futuro", () => {
    expect(validarCaptura({ ...base, ocorridoEm: "2026-10-01T10:00:00-03:00" }, agora)).toEqual({ ok: false, motivo: "FORA_DA_JANELA" })
    expect(validarCaptura({ ...base, ocorridoEm: "2026-12-20T16:00:00-03:00" }, agora)).toEqual({ ok: false, motivo: "FORA_DA_JANELA" })
  })

  it("recusa pacote e chave malformados", () => {
    expect(validarCaptura({ ...base, appPacote: "nubank" }, agora).ok).toBe(false)
    expect(validarCaptura({ ...base, chave: "x".repeat(64) }, agora).ok).toBe(false)
  })

  it("descrição sensível some, captura continua", () => {
    const r = validarCaptura({ ...base, descricao: "código 123456" }, agora)
    expect(r.ok && r.captura.descricao).toBeNull()
  })

  it("direção por tipo", () => {
    expect(direcaoDoTipo("PIX_ENVIADO")).toBe("SAIDA")
    expect(direcaoDoTipo("COMPRA_CARTAO")).toBe("SAIDA")
    expect(direcaoDoTipo("TRANSFERENCIA_RECEBIDA")).toBe("ENTRADA")
  })

  it("chave de idempotência é determinística (mesma fórmula do app Android)", () => {
    const a = chaveIdempotenciaCaptura({ appPacote: "com.nu.production", postTimeMs: 1734700000000, tipo: "PIX_ENVIADO", valorCentavos: 15000 })
    expect(a).toBe(chaveIdempotenciaCaptura({ appPacote: "com.nu.production", postTimeMs: 1734700000000, tipo: "PIX_ENVIADO", valorCentavos: 15000 }))
    // Vetor fixo compartilhado com o teste Kotlin (CapturaChaveTest).
    expect(a).toBe("1091baaf3fbe7ce84b8a6479b20ac910443d83df4d852a974d0086f989ebe265")
  })
})

describe("permissões do aparelho", () => {
  it("aceita só pacotes válidos e no máximo 40", () => {
    expect(permissoesDispositivoSchema.safeParse({ notificacoes: true, apps: ["com.nu.production"] }).success).toBe(true)
    expect(permissoesDispositivoSchema.safeParse({ notificacoes: true, apps: ["x"] }).success).toBe(false)
    expect(permissoesDispositivoSchema.safeParse({ notificacoes: true, apps: Array(41).fill("com.a.b") }).success).toBe(false)
  })
})
