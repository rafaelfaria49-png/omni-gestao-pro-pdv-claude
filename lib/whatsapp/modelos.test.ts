/** Modelos da Meta, prazo de 24 horas, situação da conexão e cliente sem telefone (núcleos puros). */
import { afterEach, describe, expect, it, vi } from "vitest"
import { contatoParaTela, destinoDoContato, lerBsuid, telefoneDoContato } from "./contato-id"
import { prazoDeResposta } from "./janela"
import { componentesDoModelo, lerModelo, nomeDoCampo, nomeDoModelo, pedidoDeModelo, previaDoModelo, SUGESTOES, textoDoModelo, type ModeloDaMeta } from "./modelos"
import { conferirConexao, lerSaude } from "./saude-conexao"

const daMeta = (m: Partial<ModeloDaMeta> = {}): ModeloDaMeta => ({
  name: "aparelho_pronto", language: "pt_BR", status: "APPROVED", category: "UTILITY", parameter_format: "POSITIONAL",
  components: [{ type: "BODY", text: "Olá, {{1}}! Seu {{2}} ficou pronto, {{1}}." }, { type: "FOOTER", text: "RafaCell" }], ...m,
})

describe("modelos", () => {
  it("lê os campos uma vez só, na ordem, e monta o mesmo texto que o cliente recebe", () => {
    const m = lerModelo(daMeta())!
    expect(m).toMatchObject({ situacao: "aprovado", tipo: "servico", campos: ["1", "2"], enviavel: true })
    expect(textoDoModelo(m, ["Ana\nMaria", "  A12 "])).toBe("Olá, Ana Maria! Seu A12 ficou pronto, Ana Maria.\n\nRafaCell")
    expect(componentesDoModelo(m, ["Ana", "A12"])).toEqual([{ type: "body", parameters: [{ type: "text", text: "Ana" }, { type: "text", text: "A12" }] }])
    expect(componentesDoModelo(m, ["Ana", "  "])).toBeNull()
    expect(previaDoModelo(m, ["Ana", " "])).toBe("Olá, Ana! Seu (aparelho) ficou pronto, Ana.\n\nRafaCell")
  })
  it("campos com nome vão com o nome; modelo sem campo vai sem nada", () => {
    const m = lerModelo(daMeta({ name: "x", parameter_format: "NAMED", components: [{ type: "BODY", text: "Oi {{nome_cliente}}" }] }))!
    expect(componentesDoModelo(m, ["Ana"])).toEqual([{ type: "body", parameters: [{ type: "text", parameter_name: "nome_cliente", text: "Ana" }] }])
    expect(nomeDoCampo(m, 0)).toBe("nome cliente")
    expect(componentesDoModelo(lerModelo(daMeta({ components: [{ type: "BODY", text: "Oi" }] }))!, [])).toEqual([])
  })
  it("só aprovado e só de texto pode sair da conversa", () => {
    expect(lerModelo(daMeta({ status: "PENDING" }))).toMatchObject({ situacao: "analise", enviavel: false })
    expect(lerModelo(daMeta({ status: "REJECTED" }))).toMatchObject({ situacao: "recusado", enviavel: false })
    expect(lerModelo(daMeta({ status: "PAUSED" }))).toMatchObject({ situacao: "parado", enviavel: false })
    const corpo = { type: "BODY", text: "Oi" }
    expect(lerModelo(daMeta({ components: [{ type: "HEADER", format: "DOCUMENT" }, corpo] }))?.enviavel).toBe(false)
    expect(lerModelo(daMeta({ components: [corpo, { type: "BUTTONS", buttons: [{ type: "URL", url: "https://x/{{1}}" }] }] }))?.enviavel).toBe(false)
    expect(lerModelo(daMeta({ components: [corpo, { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY" }] }] }))?.enviavel).toBe(true)
    expect(lerModelo(daMeta({ category: "AUTHENTICATION" }))).toBeNull()
  })
  it("os pedidos prontos respeitam o que a Meta exige: um exemplo por campo e texto que não começa nem termina em campo", () => {
    for (const s of SUGESTOES) {
      const corpo = pedidoDeModelo(s).components[0]!
      expect(new Set(s.corpo.match(/\{\{\d\}\}/g)).size).toBe(s.campos.length)
      expect(corpo.example.body_text[0]).toHaveLength(s.campos.length)
      expect(s.corpo).not.toMatch(/^\{\{|\}\}[.!]?$/)
      expect(s.nome).toMatch(/^[a-z0-9_]+$/)
      expect(nomeDoModelo(s.nome)).toBe(s.titulo)
    }
    expect(nomeDoModelo("documentos_venda")).toBe("Documentos venda")
  })
})

describe("prazo de 24 horas", () => {
  const agora = new Date("2027-01-02T12:00:00Z")
  it("fecha um minuto antes para a mensagem não chegar tarde", () => {
    expect(prazoDeResposta("2027-01-01T12:02:00Z", agora).aberto).toBe(true)
    expect(prazoDeResposta("2027-01-01T12:00:30Z", agora).aberto).toBe(false)
    expect(prazoDeResposta(null, agora)).toEqual({ aberto: false, ate: null })
    expect(prazoDeResposta("lixo", agora).aberto).toBe(false)
  })
})

describe("cliente que esconde o telefone", () => {
  it("o código nunca é confundido com telefone", () => {
    expect(lerBsuid(" BR.13491208655302741918 ")).toBe("BR.13491208655302741918")
    expect(lerBsuid("US.ENT.11815799212886844830")).not.toBe("")
    for (const v of ["5514991110001", "br.123", "BR.", "BR.12 34", null, 12]) expect(lerBsuid(v)).toBe("")
  })
  it("a tela recebe o contato sem telefone; o envio recebe o código", () => {
    expect(contatoParaTela({ id: "c", phoneDigits: "id:BR.1" })).toEqual({ id: "c", phoneDigits: "" })
    expect(destinoDoContato("id:BR.1")).toBe("BR.1")
    expect(telefoneDoContato("5514991110001")).toBe("5514991110001")
  })
})

describe("situação da conexão", () => {
  afterEach(() => vi.unstubAllGlobals())
  const creds = { phoneNumberId: "1", accessToken: "segredo" }
  const erro = (error_code: number) => ({ entity_type: "WABA", errors: [{ error_code, error_description: "raw" }] })
  it("traduz o cartão e a empresa não verificada, sem repetir a mesma pendência", () => {
    const s = lerSaude({ health_status: { can_send_message: "LIMITED", entities: [erro(141006), erro(141006), erro(141010), erro(999)] } })
    expect(s.estado).toBe("atencao")
    expect(s.pendencias.map((p) => [p.codigo, p.cartao])).toEqual([[141006, true], [141010, false], [999, false]])
    expect(JSON.stringify(s)).not.toContain("raw")
    expect(lerSaude({ health_status: { can_send_message: "BLOCKED" } }).estado).toBe("bloqueada")
    expect(lerSaude({ health_status: { can_send_message: "AVAILABLE" } })).toEqual({ estado: "pronta", pendencias: [] })
  })
  it("chave vencida pede nova conexão; Meta fora do ar não vira afirmação", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: { code: 190, message: "expired" } }, { status: 400 })))
    expect(await conferirConexao(creds)).toMatchObject({ estado: "vencida" })
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed") }))
    expect(await conferirConexao(creds)).toBeNull()
  })
})
