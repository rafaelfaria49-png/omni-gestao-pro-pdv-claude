import { describe, expect, it, vi } from "vitest"
import { consultarCep, consultarCnpj, mascararCep, mascararCnpj } from "./consulta-publica"

const responder = (corpo: unknown, status = 200) =>
  vi.fn(async (..._args: Parameters<typeof fetch>) => new Response(JSON.stringify(corpo), { status }))

const CEP_OK = { cep: "01001-000", logradouro: "Praça da Sé", complemento: "lado ímpar", bairro: "Sé", localidade: "São Paulo", uf: "SP", ibge: "3550308" }
const CNPJ_OK = {
  cnpj: "11222333000181", razao_social: "DISTRIBUIDORA SUL ACESSORIOS LTDA", nome_fantasia: "DISTRIBUIDORA SUL", email: null,
  descricao_tipo_de_logradouro: "RUA", logradouro: "DAS OFICINAS", numero: "240", complemento: "", bairro: "CENTRO", municipio: "SAO PAULO", uf: "SP",
  ddd_telefone_1: "1133334444", descricao_situacao_cadastral: "ATIVA", qsa: [{ nome_socio: "PESSOA SINTETICA" }],
}

describe("consulta pública de CEP e CNPJ", () => {
  it("formata enquanto a pessoa digita", () => {
    expect(["01310", "013101", "01310100", "01310-1009"].map(mascararCep)).toEqual(["01310", "01310-1", "01310-100", "01310-100"])
    expect(["11", "112", "11222333", "112223330001", "11222333000181"].map(mascararCnpj)).toEqual(["11", "11.2", "11.222.333", "11.222.333/0001", "11.222.333/0001-81"])
  })

  it("CEP: só o número sai do sistema e volta apenas o endereço", async () => {
    const buscar = responder(CEP_OK)
    expect(await consultarCep("01001-000", buscar)).toEqual({ ok: true, endereco: { cep: "01001-000", rua: "Praça da Sé", bairro: "Sé", cidade: "São Paulo", uf: "SP" } })
    const [url, opcoes] = buscar.mock.calls[0]
    expect(url).toBe("https://viacep.com.br/ws/01001000/json/")
    expect(opcoes?.body).toBeUndefined()
    expect(Object.keys(opcoes?.headers ?? {})).toEqual(["Accept", "User-Agent"])
  })

  it("CNPJ: ajusta as maiúsculas da Receita e nunca devolve sócios", async () => {
    const buscar = responder(CNPJ_OK)
    const r = await consultarCnpj("11.222.333/0001-81", buscar)
    expect(r).toEqual({ ok: true, empresa: {
      cnpj: "11.222.333/0001-81", nomeFantasia: "Distribuidora Sul", razaoSocial: "Distribuidora Sul Acessorios LTDA",
      endereco: "Rua das Oficinas, 240, Centro, Sao Paulo, SP", telefone: "1133334444", email: "", situacao: "Ativa",
    } })
    expect(buscar.mock.calls[0][0]).toBe("https://brasilapi.com.br/api/cnpj/v1/11222333000181")
    expect(JSON.stringify(r)).not.toMatch(/sintetica/i)
  })

  it.each(["", "123", "0100100", "abc", null, undefined, {}, "https://exemplo.invalid/01001000/0"])("número inválido %j não consulta ninguém", async (valor) => {
    const buscar = responder({})
    expect(await consultarCep(valor, buscar)).toMatchObject({ ok: false, motivo: "invalido" })
    expect(await consultarCnpj(valor, buscar)).toMatchObject({ ok: false, motivo: "invalido" })
    expect(await consultarCnpj("11222333000182", buscar)).toMatchObject({ ok: false, motivo: "invalido" })
    expect(buscar).not.toHaveBeenCalled()
  })

  it("diz que não achou quando o serviço diz que não existe", async () => {
    expect(await consultarCep("99999999", responder({ erro: "true" }))).toMatchObject({ ok: false, motivo: "nao_encontrado" })
    expect(await consultarCnpj("11222333000181", responder({ message: "não encontrado" }, 404))).toMatchObject({ ok: false, motivo: "nao_encontrado" })
  })

  it("queda, bloqueio ou resposta estranha viram aviso, sem repetir o erro técnico", async () => {
    const queda = vi.fn(async () => { throw new Error("ERRO-BRUTO") }) as unknown as typeof fetch
    for (const r of [await consultarCep("01001000", queda), await consultarCnpj("11222333000181", queda), await consultarCep("01001000", responder({}, 503)), await consultarCnpj("11222333000181", responder([])), await consultarCnpj("11222333000181", responder({}))]) {
      expect(r).toMatchObject({ ok: false, motivo: "indisponivel" })
      expect(JSON.stringify(r)).not.toContain("ERRO-BRUTO")
    }
  })
})
