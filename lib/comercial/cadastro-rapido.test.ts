import { describe, expect, it } from "vitest"
import { luhnCheckDigit } from "@/lib/aparelhos/imei"
import { aparelhoPermissionsForRole } from "@/lib/aparelhos/permissions"
import type { AparelhoCtx } from "@/lib/aparelhos/service"
import {
  cadastrarEVenderAgora, chaveCadastroRapido, decidirDestinoCadastroRapido, hashCadastroRapido, parseCadastroRapidoInput,
} from "./cadastro-rapido"
import { DESTINO_SE_ABANDONAR } from "./cadastro-rapido-contract"

const body = "35678921234567"
const IMEI = body + String(luhnCheckDigit(body))
const OP = "cad_teste_12345678"

const base = (extra: Record<string, unknown> = {}, aparelho: Record<string, unknown> = {}) => ({
  operationId: OP,
  aparelho: { marca: "Apple", modelo: "iPhone 12", armazenamento: "128 GB", condicao: "usado", imei1: IMEI, precoVenda: 2500, ...aparelho },
  conferencia: { resultado: "sem_restricao", fonte: "Consulta manual QA" },
  ...extra,
})

const ctx = (role: string): AparelhoCtx => ({ storeId: "loja-x", actorId: `${role}-1`, actorLabel: role, perms: aparelhoPermissionsForRole(role) })
/** Banco que falha se for tocado: as recusas abaixo acontecem antes de qualquer I/O. */
const semBanco = new Proxy({}, { get: () => { throw new Error("não deveria tocar o banco") } }) as never

describe("cadastro rápido — entrada", () => {
  it("aceita o caso completo e normaliza", () => {
    const r = parseCadastroRapidoInput(base({ reservaToken: "tok-1234-abcd" }))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.input).toMatchObject({ operationId: OP, reservaToken: "tok-1234-abcd", conferencia: { resultado: "sem_restricao", fonte: "Consulta manual QA" }, custoStatus: null, preexistente: false })
    expect(r.input.aparelho).toMatchObject({ imei1: IMEI, precoVenda: 2500, fotos: [], despesas: 0 })
  })

  it("identificador é SEMPRE obrigatório (identificacaoPendente é ignorado)", () => {
    expect(parseCadastroRapidoInput(base({}, { imei1: "", identificacaoPendente: true }))).toMatchObject({ ok: false, code: "IDENTIFICADOR_OBRIGATORIO" })
    expect(parseCadastroRapidoInput(base({}, { imei1: "", serial: "C02ABC123" })).ok).toBe(true)
  })

  it("operationId e token inválidos são recusados", () => {
    expect(parseCadastroRapidoInput(base({ operationId: "curto" }))).toMatchObject({ ok: false, code: "OPERACAO_INVALIDA" })
    expect(parseCadastroRapidoInput(base({ operationId: "com espaço inválido" }))).toMatchObject({ ok: false, code: "OPERACAO_INVALIDA" })
    expect(parseCadastroRapidoInput(base({ reservaToken: "x" }))).toMatchObject({ ok: false, field: "reservaToken" })
  })

  it("preço de venda é obrigatório para vender agora", () => {
    expect(parseCadastroRapidoInput(base({}, { precoVenda: 0 }))).toMatchObject({ ok: false, code: "PRECO_OBRIGATORIO" })
  })

  it("restrição conhecida nunca vira venda; conferência exige fonte", () => {
    expect(parseCadastroRapidoInput(base({ conferencia: { resultado: "restricao_conhecida", fonte: "Portal" } }))).toMatchObject({ ok: false, status: 409, code: "RESTRICAO_CONHECIDA" })
    expect(parseCadastroRapidoInput(base({ conferencia: { resultado: "sem_restricao", fonte: "" } }))).toMatchObject({ ok: false, field: "conferencia.fonte" })
    const semConf = parseCadastroRapidoInput(base({ conferencia: null }))
    expect(semConf.ok && semConf.input.conferencia).toBeNull()
  })

  it("custo: desconhecido não é zero; estimado e zero exigem justificativa", () => {
    expect(parseCadastroRapidoInput(base({ custoStatus: "desconhecido", custoJustificativa: "Sem nota de compra" }, { custoAquisicao: 300 })))
      .toMatchObject({ ok: false, code: "VALOR_COM_CUSTO_DESCONHECIDO" })
    expect(parseCadastroRapidoInput(base({ custoStatus: "desconhecido", custoJustificativa: "curta" }))).toMatchObject({ ok: false, code: "JUSTIFICATIVA_OBRIGATORIA" })
    expect(parseCadastroRapidoInput(base({ custoStatus: "desconhecido", custoJustificativa: "Sem nota de compra" })).ok).toBe(true)
    expect(parseCadastroRapidoInput(base({ custoStatus: "estimado", custoJustificativa: "Média do fornecedor" }))).toMatchObject({ ok: false, code: "VALOR_OBRIGATORIO" })
    expect(parseCadastroRapidoInput(base({ custoStatus: "estimado", custoJustificativa: "x" }, { custoAquisicao: 900 }))).toMatchObject({ ok: false, code: "JUSTIFICATIVA_OBRIGATORIA" })
    expect(parseCadastroRapidoInput(base({ custoStatus: "conhecido" }, { custoAquisicao: 0 }))).toMatchObject({ ok: false, code: "JUSTIFICATIVA_OBRIGATORIA" })
    expect(parseCadastroRapidoInput(base({ custoStatus: "conhecido" }, { custoAquisicao: 900 })).ok).toBe(true)
    expect(parseCadastroRapidoInput(base({ custoStatus: "talvez" }))).toMatchObject({ ok: false, code: "CUSTO_STATUS_INVALIDO" })
  })
})

describe("cadastro rápido — idempotência", () => {
  it("chave estável e hash independente do token da reserva", () => {
    expect(chaveCadastroRapido(OP)).toBe(`cadastro-rapido:${OP}`)
    const a = parseCadastroRapidoInput(base({ reservaToken: "token-aaaaaaa" }))
    const b = parseCadastroRapidoInput(base({ reservaToken: "token-bbbbbbb" }))
    if (!a.ok || !b.ok) throw new Error("entrada válida esperada")
    expect(hashCadastroRapido("loja-x", a.input)).toBe(hashCadastroRapido("loja-x", b.input))
  })
  it("conteúdo diferente, outra loja ou outra operação mudam o hash", () => {
    const a = parseCadastroRapidoInput(base())
    const b = parseCadastroRapidoInput(base({}, { precoVenda: 2400 }))
    const c = parseCadastroRapidoInput(base({ operationId: "cad_outra_operacao_1" }))
    const d = parseCadastroRapidoInput(base({}, { produtoId: "modelo-explicito" }))
    if (!a.ok || !b.ok || !c.ok || !d.ok) throw new Error("entrada válida esperada")
    const h = hashCadastroRapido("loja-x", a.input)
    expect(hashCadastroRapido("loja-x", b.input)).not.toBe(h)
    expect(hashCadastroRapido("loja-y", a.input)).not.toBe(h)
    expect(hashCadastroRapido("loja-x", c.input)).not.toBe(h)
    expect(hashCadastroRapido("loja-x", d.input)).not.toBe(h)
    expect(hashCadastroRapido("loja-x", d.input, true)).toBe(h)
  })
  it("destino padrão da venda abandonada é pendente", () => {
    expect(DESTINO_SE_ABANDONAR).toBe("pendente")
  })
})

describe("cadastro rápido — permissões antes de qualquer I/O", () => {
  it("vendedor recebe 403 SEGREGACAO_FUNCOES; caixa e técnico não cadastram para vender", async () => {
    expect(await cadastrarEVenderAgora(ctx("VENDEDOR"), base(), { implantacaoAtiva: false }, semBanco)).toMatchObject({ ok: false, status: 403, code: "SEGREGACAO_FUNCOES" })
    expect(await cadastrarEVenderAgora(ctx("CAIXA"), base(), { implantacaoAtiva: false }, semBanco)).toMatchObject({ ok: false, status: 403 })
    expect(await cadastrarEVenderAgora(ctx("TECNICO"), base(), { implantacaoAtiva: false }, semBanco)).toMatchObject({ ok: false, status: 403 })
  })
  it("preexistente só com o modo de implantação ligado", async () => {
    expect(await cadastrarEVenderAgora(ctx("GERENTE"), base({ preexistente: true }), { implantacaoAtiva: false }, semBanco))
      .toMatchObject({ ok: false, code: "IMPLANTACAO_DESLIGADA" })
  })
  it("entrada inválida volta sem tocar o banco", async () => {
    expect(await cadastrarEVenderAgora(ctx("GERENTE"), base({}, { imei1: "" }), { implantacaoAtiva: false }, semBanco))
      .toMatchObject({ ok: false, code: "IDENTIFICADOR_OBRIGATORIO" })
  })
  it("decisão exige permissão de liberação e identificação da reserva antes de acessar o banco", async () => {
    expect(await decidirDestinoCadastroRapido(ctx("VENDEDOR"), {}, semBanco)).toMatchObject({ ok: false, status: 403 })
    expect(await decidirDestinoCadastroRapido(ctx("GERENTE"), { destino: "estoque" }, semBanco)).toMatchObject({ ok: false, status: 400 })
  })
})
