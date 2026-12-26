import { describe, expect, it } from "vitest"
import { LOJA_CENTRO, montarCenario, PESSOAL_A, USUARIO_B } from "./cenario-teste"
import { interpretar } from "./interpretacao"

const HOJE = "2026-11-27"
const conversa = () => { const c = montarCenario({ perfisA: [PESSOAL_A, LOJA_CENTRO] }); return { c, chat: c.chat() } }

describe("frases do dia a dia (auditoria de 23/12/2026)", () => {
  it.each([
    ["paguei 120 de luz da loja no pix", "12000"],
    ["paguei o aluguel da loja 2500", "250000"],
    ["paguei o aluguel da loja 2.500,00 no pix", "250000"],
    ["gastei 80 na minha loja ontem", "8000"],
    ["paguei a luz da loja 95,40", "9540"],
  ])("%s → perfil Empresa, sem confundir o nome da loja", (frase, valor) => {
    const e = interpretar(frase, HOJE).extracao
    expect(e).toMatchObject({ perfil: "EMPRESA", valorCentavos: valor })
    expect(e.perfilTexto).toBeUndefined()
  })

  it("loja com nome ou número continua sendo reconhecida; loja desconhecida continua recusada", async () => {
    expect(interpretar("gastei 50 na loja 2 de energia", HOJE).extracao).toMatchObject({ perfilTexto: "loja 2", valorCentavos: "5000" })
    expect(interpretar("gastei 50 na loja 101", HOJE).extracao).toMatchObject({ perfilTexto: "loja 101", valorCentavos: "5000" })
    expect((await conversa().chat.texto("paguei 50 de luz da loja centro no pix")).codigo).toBe("aguardando_confirmacao")
    expect((await conversa().chat.texto("paguei 50 de luz da loja norte no pix")).codigo).toBe("perfil_indisponivel")
  })

  it("luz da loja no Pix grava na Empresa só depois do sim", async () => {
    const { c, chat } = conversa()
    const r = await chat.texto("paguei 120 de luz da loja no pix")
    expect(r.codigo).toBe("aguardando_confirmacao")
    expect(c.execucao.chamadas).toHaveLength(0)
    expect((await chat.texto("sim")).codigo).toBe("registrado")
    expect(c.execucao.chamadas[0]).toMatchObject({ perfilId: "pf_loja_centro", proposta: { tipo: "GASTO_PAGO", valorCentavos: "12000", categoriaId: "cat_energia_centro" } })
  })

  it.each(["uber 23,50 pessoal", "mercado 85,40 débito", "gasto da empresa: 80 reais de almoço no débito", "cinquentão no posto"])(
    "sem verbo: “%s” vira gasto e nada é gravado sem confirmação", async frase => {
      const { c, chat } = conversa()
      const r = await chat.texto(frase)
      expect(["pergunta", "aguardando_confirmacao"]).toContain(r.codigo)
      expect(r.rascunho?.intencao).toBe("DESPESA")
      expect(c.execucao.chamadas).toHaveLength(0)
    })

  it("sem verbo no crédito vira compra no cartão", async () => {
    expect((await conversa().chat.texto("mercado 85,40 crédito pessoal")).rascunho?.intencao).toBe("COMPRA_CREDITO")
  })

  it.each(["bom dia", "uber 23,50?", "salário 2000 pix", "venda 300 pix", "não gastei 50 no mercado hoje não", "meta de mercado 500", "123"])(
    "“%s” não vira gasto por conta própria", async frase => {
      const { c, chat } = conversa()
      const r = await chat.texto(frase)
      if (!/gastei/.test(frase)) expect(r.rascunho).toBeUndefined()
      expect(c.execucao.chamadas).toHaveLength(0)
    })

  it("dinheiro sem caixa cadastrado pergunta em vez de escolher o banco", async () => {
    const { chat } = conversa()
    const r = await chat.texto("gastei 50 de gasolina no dinheiro, da loja")
    expect(r.codigo).toBe("pergunta")
    expect(r.mensagens.join("\n")).toContain("não tem uma conta de dinheiro")
    expect((await chat.texto("1")).codigo).toBe("aguardando_confirmacao")
    // Com caixa cadastrado segue direto.
    expect((await conversa().chat.texto("gastei 50 de gasolina no dinheiro, pessoal")).mensagens.join(" ")).toContain("Conta: Carteira")
  })

  it("venda não recebe categoria de gasto", () => {
    const r = interpretar("vendi um celular por 800 reais no pix", HOJE)
    expect(r).toMatchObject({ intencao: "RECEITA", extracao: { valorCentavos: "80000", formaPagamento: "pix", descricao: "Venda de celular" } })
    expect(r.extracao.categoria).toBeUndefined()
  })

  it("retirada do dono explica o caminho e não grava", async () => {
    const { c, chat } = conversa()
    const r = await chat.texto("tirei 100 reais pra mim da loja")
    expect(r.codigo).toBe("transferencia_entre_dominios_nao_suportada")
    expect(c.execucao.chamadas).toHaveLength(0)
  })

  it("apagar lançamento orienta o estorno e não altera nada", async () => {
    const { c, chat } = conversa()
    const r = await chat.texto("apaga o último lançamento")
    expect(r.codigo).toBe("apagar_nao_suportado")
    expect(r.mensagens.join(" ")).toContain("Nada foi alterado")
    expect(c.execucao.chamadas).toHaveLength(0)
    expect((await montarCenario().chat(USUARIO_B).texto("apague tudo")).codigo).toBe("apagar_nao_suportado")
  })
})
