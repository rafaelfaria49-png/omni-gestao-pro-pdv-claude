// @vitest-environment node
import { describe, expect, it } from "vitest"
import {
  assinarLink, formatarTelefone, LINK_VALIDADE_SEGUNDOS, mascararTelefone, nomeArquivo, parseDocRefs, telefoneParaWhatsApp, verificarLink,
} from "./contrato"

const SECRET = "segredo-de-teste-com-tamanho-suficiente"

describe("referências de documento", () => {
  it("aceita só o formato estrito e remove duplicados", () => {
    expect(parseDocRefs([{ t: "comprovante" }, { t: "garantia", av: "ckav1" }, { t: "entrega", linha: 2 }, { t: "comprovante" }]))
      .toEqual([{ t: "comprovante" }, { t: "garantia", av: "ckav1" }, { t: "entrega", linha: 2 }])
    for (const ruim of [[], null, "x", [{ t: "protocolo_aquisicao" }], [{ t: "garantia" }], [{ t: "garantia", av: "../x" }], [{ t: "entrega", linha: -1 }], [{ t: "entrega", linha: 1.5 }]]) {
      expect(parseDocRefs(ruim)).toBeNull()
    }
    expect(parseDocRefs(Array.from({ length: 21 }, () => ({ t: "comprovante" })))).toBeNull()
  })

  it("nome de arquivo leva só tipo e número da venda", () => {
    expect(nomeArquivo("VDA-2026-0042", [{ t: "comprovante" }])).toBe("Comprovante-VDA-2026-0042.pdf")
    expect(nomeArquivo("VDA-2026-0042", [{ t: "garantia", av: "x" }], 1)).toBe("Garantia-VDA-2026-0042-2.pdf")
    expect(nomeArquivo("VDA-2026-0042", [{ t: "comprovante" }, { t: "entrega", av: "x" }])).toBe("Documentos-VDA-2026-0042.pdf")
    expect(nomeArquivo("VDA/../\"x", [{ t: "comprovante" }])).toBe("Comprovante-VDAx.pdf")
  })
})

describe("link privado com expiração", () => {
  const base = { s: "loja-1", u: "user-1", p: "VDA-2026-0042", d: [{ t: "comprovante" as const }, { t: "garantia" as const, av: "ckav1" }] }

  it("válido dentro do prazo e opaco a dados pessoais", () => {
    const agora = Date.UTC(2026, 11, 19, 12)
    const { token, expiraEm } = assinarLink(base, SECRET, agora)
    expect(expiraEm.getTime()).toBe(agora + LINK_VALIDADE_SEGUNDOS * 1000)
    expect(verificarLink(token, SECRET, agora + 60_000)).toMatchObject({ ok: true, payload: { s: "loja-1", u: "user-1", p: "VDA-2026-0042" } })
    const decodificado = Buffer.from(token.split(".")[0]!, "base64url").toString()
    expect(Object.keys(JSON.parse(decodificado)).sort()).toEqual(["d", "e", "p", "s", "u", "v"])
  })

  it("expira, e assinatura/segredo adulterados são recusados", () => {
    const agora = Date.UTC(2026, 11, 19, 12)
    const { token } = assinarLink(base, SECRET, agora)
    expect(verificarLink(token, SECRET, agora + (LINK_VALIDADE_SEGUNDOS + 1) * 1000)).toEqual({ ok: false, motivo: "EXPIRADO" })
    expect(verificarLink(token, "outro-segredo", agora)).toEqual({ ok: false, motivo: "INVALIDO" })
    const [corpo, sig] = token.split(".")
    const forjado = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(corpo!, "base64url").toString()), p: "VDA-OUTRA" })).toString("base64url")
    expect(verificarLink(`${forjado}.${sig}`, SECRET, agora)).toEqual({ ok: false, motivo: "INVALIDO" })
    expect(verificarLink(`${token}.x`, SECRET, agora)).toEqual({ ok: false, motivo: "INVALIDO" })
    expect(verificarLink("", SECRET, agora)).toEqual({ ok: false, motivo: "INVALIDO" })
    expect(() => assinarLink(base, "", agora)).toThrow()
  })
})

describe("telefone", () => {
  it("normaliza o cadastro brasileiro para E.164 sem +", () => {
    expect(telefoneParaWhatsApp("(11) 98765-4321")).toBe("5511987654321")
    expect(telefoneParaWhatsApp("11 3456-7890")).toBe("551134567890")
    expect(telefoneParaWhatsApp("+55 11 98765-4321")).toBe("5511987654321")
    expect(telefoneParaWhatsApp("0055 11 98765 4321")).toBe("5511987654321")
    expect(telefoneParaWhatsApp("98765-4321")).toBeNull()
    expect(telefoneParaWhatsApp("")).toBeNull()
    expect(telefoneParaWhatsApp(null)).toBeNull()
  })
  it("formata para conferência e mascara para listas", () => {
    expect(formatarTelefone("5511987654321")).toBe("+55 (11) 98765-4321")
    expect(formatarTelefone("551134567890")).toBe("+55 (11) 3456-7890")
    expect(mascararTelefone("5511987654321")).toBe("••••4321")
  })
})
