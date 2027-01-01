import { randomUUID } from "node:crypto"
import { describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))
import { LOJA_CENTRO, montarCenario, PESSOAL_A, USUARIO_A } from "./cenario-teste"
import { mesmaCategoria } from "./categorias"
import { interpretar } from "./interpretacao"
import { chaveConversa } from "./motor"
import { nomeDaConta } from "./planejamento"
import { cartaoConfirmacao } from "./web/cartao"
import { processarTurnoWeb } from "./web/turno"

const PERFIS = [PESSOAL_A, LOJA_CENTRO]
const HOJE = "2026-11-27" // sexta-feira

function app(aba = PESSOAL_A) {
  const c = montarCenario({ perfisA: PERFIS })
  const enviar = (turno: Parameters<typeof processarTurnoWeb>[2]) => processarTurnoWeb(USUARIO_A, aba, turno, c.deps, undefined, PERFIS)
  const dizer = (texto: string) => enviar({ tipo: "texto", id: randomUUID(), texto })
  return {
    c, dizer,
    rascunho: async () => (await c.deps.repositorio.carregar(chaveConversa(USUARIO_A, aba.ref.perfilId)))?.rascunho,
    async lancar(...frases: string[]) {
      let r = await dizer(frases[0])
      for (const f of frases.slice(1)) r = await dizer(f)
      expect(r.codigo, r.mensagens.join("\n")).toBe("aguardando_confirmacao")
      return enviar({ tipo: "confirmar", id: randomUUID(), token: r.confirmacao!.token, respondendoA: r.respostaId })
    },
    pedidos: () => [...c.planejamento.aplicados.values()],
  }
}
const tudo = (r: { mensagens: string[] }) => r.mensagens.join("\n")

describe("conta fixa", () => {
  it.each([
    ["internet 120 todo dia 10", { descricao: "Internet", valorCentavos: "12000", frequencia: "MENSAL", dia: 10, primeiroVencimento: "2026-12-10" }],
    ["pago 99,90 de academia todo mês no dia 5", { descricao: "Academia", valorCentavos: "9990", dia: 5, primeiroVencimento: "2026-12-05" }],
    ["todo dia 31 pago 800 da escola das crianças", { descricao: "Escola das crianças", dia: 31, primeiroVencimento: "2026-11-30" }],
    ["cadastra conta fixa de luz de mais ou menos 300 dia 15", { valorCentavos: "30000", valorVaria: true, dia: 15 }],
    ["aluguel de 1500 mensal dia 10", { descricao: "Aluguel", valorCentavos: "150000", dia: 10 }],
    ["faxina 150 toda sexta", { descricao: "Faxina", frequencia: "SEMANAL", primeiroVencimento: "2026-11-27" }],
    ["seguro do carro 2400 todo ano em 15/03", { frequencia: "ANUAL", primeiroVencimento: "2027-03-15" }],
    ["recebo 3000 de salário todo dia 5", { natureza: "RECEBER", valorCentavos: "300000", dia: 5 }],
    ["me lembra de pagar 200 de internet todo dia 8", { valorCentavos: "20000", dia: 8 }],
  ])("%s", async (frase, esperado) => {
    const a = app()
    const r = await a.lancar(frase)
    expect(r.codigo).toBe("planejado")
    expect(a.pedidos()).toEqual([expect.objectContaining({ tipo: "CONTA_FIXA", ...esperado })])
    // Conta fixa não é lançamento: nada passa pelo G004.
    expect(a.c.execucao.chamadas).toHaveLength(0)
  })

  it("pergunta só o que falta, um de cada vez", async () => {
    const a = app()
    expect(tudo(await a.dizer("internet 120 todo mês"))).toContain("Em que dia ela vence?")
    const r = await a.dizer("10")
    expect(tudo(r)).toContain("Conta fixa: Internet, R$ 120,00, todo mês, dia 10.")
    expect(tudo(r)).toContain("Primeiro vencimento: 10/12/2026.")
    expect(tudo(await app().dizer("nova conta fixa"))).toContain("Que conta é essa?")
    const b = app()
    await b.dizer("nova conta fixa")
    expect(tudo(await b.dizer("academia"))).toContain("Qual é o valor de Academia?")
    expect(tudo(await b.dizer("90"))).toContain("Em que dia ela vence?")
    expect(tudo(await b.dizer("dia 5"))).toContain("Conta fixa: Academia, R$ 90,00, todo mês, dia 5.")
  })

  it("dá para corrigir antes de confirmar", async () => {
    const a = app()
    await a.lancar("internet 120 todo dia 10", "o valor é 130", "dia 12")
    expect(a.pedidos()).toEqual([expect.objectContaining({ valorCentavos: "13000", dia: 12, descricao: "Internet" })])
  })

  it.each([
    "paguei 120 de internet do mês", "gastei 50 no mercado esta semana", "comprei uma tv de 1200 em 12x de 100 por mês", "quero guardar 200 por mês",
    "quanto gasto por mês?", "recebi 3000 do salário mensal", "tenho que pagar 1500 de aluguel dia 10",
  ])("não vira conta fixa: %s", frase => {
    expect(interpretar(frase, HOJE).intencao).not.toBe("CONTA_FIXA")
  })

  it("mudar ou desligar é na tela, e nada é criado em dobro", async () => {
    const a = app()
    for (const f of ["tira a conta fixa da internet", "muda a conta fixa de internet para 150"]) {
      const r = await a.dizer(f)
      expect(r.codigo).toBe("so_na_tela")
      expect(tudo(r)).toContain("Nada foi alterado.")
    }
    expect(await a.rascunho()).toBeFalsy()
  })

  it("sem resposta do servidor, não diz que registrou e o reenvio usa a mesma chave", async () => {
    const a = app()
    a.c.planejamento.falhar = "INCERTO"
    const r = await a.lancar("internet 120 todo dia 10")
    expect(tudo(r)).not.toContain("Registrado")
    a.c.planejamento.falhar = undefined
    a.c.avancar(60_000)
    await a.dizer("confirmar")
    expect(a.pedidos().length).toBeLessThanOrEqual(1)
  })

  it("recusa do servidor chega com o motivo dele", async () => {
    const a = app()
    a.c.planejamento.falhar = "DEFINITIVO"
    expect(tudo(await a.lancar("internet 120 todo dia 10"))).toContain("Confira o dia do vencimento.")
  })

  it.each([
    ["pago 99,90 de academia todo dia 5", "Academia"], ["Netflix 55,90 todo mês", "Netflix"], ["todo dia 5 eu pago 120", undefined],
    ["a internet da loja custa 120 por mês", "Internet da loja"], ["200 reais de plano de saúde todo dia 20", "Plano de saúde"],
  ])("nome da conta em “%s”", (frase, nome) => { expect(nomeDaConta(frase)).toBe(nome) })
})

describe("limite por categoria", () => {
  it.each([
    ["limite de 400 para mercado", "cat_mercado_a", "40000"], ["quero gastar no máximo 800 com supermercado", "cat_mercado_a", "80000"],
    ["coloca um limite de 300 em energia", "cat_energia_a", "30000"], ["meta de gastar só 500 com alimentação", "cat_alim_a", "50000"],
    ["meta de mercado 500", "cat_mercado_a", "50000"],
    ["não quero gastar mais de 600 em alimentação", "cat_alim_a", "60000"],
  ])("%s", async (frase, categoriaId, valorCentavos) => {
    const a = app()
    const r = await a.lancar(frase)
    expect(r.codigo).toBe("planejado")
    expect(a.pedidos()).toEqual([{ tipo: "LIMITE_CATEGORIA", categoriaId, valorCentavos }])
  })

  it("sem categoria conhecida, mostra as do perfil", async () => {
    const a = app()
    expect(tudo(await a.dizer("limite de 400 para pet"))).toContain("O limite é para qual categoria?\n1) Alimentação\n2) Energia\n3) Supermercado")
    expect(tudo(await a.dizer("3"))).toContain("Limite de R$ 400,00 por mês para Supermercado.")
  })

  it("limite do cartão continua sendo do cartão", () => {
    expect(interpretar("limite de 3000 no cartão nubank", HOJE).intencao).not.toBe("LIMITE_CATEGORIA")
    expect(interpretar("qual o limite do cartão?", HOJE).consulta?.tipo).toBe("LIMITES")
  })

  it("depois do gasto, avisa como ficou; sem limite, não fala nada", async () => {
    const a = app()
    a.c.planejamento.limitesDoMes = [{ categoriaId: "cat_mercado_a", categoria: "Supermercado", gastoCentavos: "35000", limiteCentavos: "40000" }]
    const r = await a.lancar("gastei 50 no mercado no pix, no nubank")
    expect(r.codigo).toBe("registrado")
    expect(r.avisoLimite).toBe("⚠️ Perto do limite. Supermercado: R$ 350,00 de R$ 400,00 (ainda cabe R$ 50,00).")
    expect((await a.lancar("gastei 20 de lanche no pix, no nubank")).avisoLimite).toBeUndefined()
  })

  it("falha ao ler o limite não muda o gasto registrado", async () => {
    const a = app()
    a.c.planejamento.limites = async () => { throw new Error("fora do ar") }
    const r = await a.lancar("gastei 50 no mercado no pix, no nubank")
    expect(r.codigo).toBe("registrado")
    expect(r.escritaFinanceira?.valorCentavos).toBe("5000")
  })
})

describe("perguntas de planejamento", () => {
  const mes = (mes: string, sobra: string, falta: { dia: string; centavos: string } | null = null) => ({
    mes, comecaCentavos: "100000", entraCentavos: "50000", saiCentavos: "70000", sobraCentavos: sobra, falta, costume: null, entradas: [],
    saidas: [{ dia: `${mes}-10`, titulo: "Aluguel", valorCentavos: "70000", previsto: false }],
  })
  it.each(["quanto vai sobrar este mês?", "previsão do mês", "vou fechar no vermelho?", "vai dar para pagar tudo?"])("previsão: %s", async frase => {
    const a = app()
    a.c.planejamento.meses = { atrasadoReceberCentavos: "3000", meses: [mes("2026-11", "80000"), mes("2026-12", "-4000", { dia: "2026-12-10", centavos: "4000" })] } as never
    const texto = tudo(await a.dizer(frase))
    expect(texto).toContain("Pelo que já está marcado, neste mês sobram R$ 800,00.")
    expect(texto).toContain("Não contei R$ 30,00")
  })

  it("mês que vem, dizendo o dia em que o dinheiro não dá", async () => {
    const a = app()
    a.c.planejamento.meses = { atrasadoReceberCentavos: "0", meses: [mes("2026-11", "80000"), mes("2026-12", "-4000", { dia: "2026-12-10", centavos: "4000" })] } as never
    const texto = tudo(await a.dizer("vai faltar dinheiro mês que vem?"))
    expect(texto).toContain("no mês que vem faltam R$ 40,00")
    expect(texto).toContain("O dinheiro não dá a partir de 10/12/2026")
  })

  it("lista as contas fixas", async () => {
    const a = app()
    expect(tudo(await a.dizer("quais são minhas contas fixas?"))).toContain("Você ainda não tem contas fixas.")
    a.c.planejamento.fixas = [
      { descricao: "Internet", natureza: "PAGAR", valorCentavos: "12000", valorVaria: false, frequencia: "MENSAL", dia: 31, proximoEm: "2026-11-30", ativo: true },
      { descricao: "Antiga", natureza: "PAGAR", valorCentavos: "100", valorVaria: false, frequencia: "MENSAL", dia: 1, proximoEm: "2026-12-01", ativo: false },
    ]
    const texto = tudo(await a.dizer("contas fixas"))
    expect(texto).toContain("• Internet: R$ 120,00, todo mês, dia 31")
    expect(texto).not.toContain("Antiga")
  })

  it("limites: todos, um só, e sem nenhum fala também do cartão", async () => {
    const a = app()
    a.c.planejamento.limitesDoMes = [{ categoriaId: "cat_mercado_a", categoria: "Supermercado", gastoCentavos: "45000", limiteCentavos: "40000" }]
    expect(tudo(await a.dizer("como estão meus limites?"))).toContain("• Supermercado: R$ 450,00 de R$ 400,00 (passou R$ 50,00)")
    expect(tudo(await a.dizer("quanto ainda posso gastar no mercado?"))).toContain("passou R$ 50,00")
    expect(tudo(await a.dizer("quanto posso gastar com combustível?"))).toContain("Combustível não tem limite neste mês.")
    const b = app()
    const texto = tudo(await b.dizer("quais meus limites?"))
    expect(texto).toContain("Nenhuma categoria tem limite neste mês.")
    expect(texto).toContain("Nubank Crédito")
  })
})

describe("categoria que o perfil ainda não tem", () => {
  const categorias = async (a: ReturnType<typeof app>) => {
    const acesso = await a.c.deps.autorizacao.contexto(USUARIO_A, PESSOAL_A.ref, "view")
    return acesso.ok ? (await a.c.deps.cadastros.listarCategorias(acesso.contexto)).map(c => c.nome) : []
  }
  it("é criada só quando a pessoa confirma, e reaproveitada depois", async () => {
    const a = app()
    expect(tudo(await a.dizer("gastei 80 de gasolina no pix, no nubank"))).toContain("Categoria nova: Combustível")
    expect(cartaoConfirmacao((await a.rascunho())!, HOJE)!.linhas).toContainEqual({ rotulo: "Categoria", valor: "Combustível (nova)" })
    await a.dizer("cancelar")
    expect(await categorias(a)).not.toContain("Combustível")
    await a.lancar("gastei 80 de gasolina no pix, no nubank")
    expect((await categorias(a)).filter(c => c === "Combustível")).toHaveLength(1)
    expect(a.c.execucao.chamadas[0].proposta).toMatchObject({ categoriaId: expect.stringContaining("Combustível") })
    expect(tudo(await a.dizer("gastei 50 de gasolina no pix, no nubank"))).not.toContain("Categoria nova")
  })
  it("limite numa categoria conhecida que ainda não existe", async () => {
    const a = app()
    expect((await a.lancar("limite de 300 para gasolina")).codigo).toBe("planejado")
    expect(a.pedidos()).toEqual([expect.objectContaining({ tipo: "LIMITE_CATEGORIA", categoriaId: expect.stringContaining("Combustível") })])
  })
  it("se a categoria falhar, o gasto é registrado sem ela e o limite não é enviado", async () => {
    const a = app()
    a.c.deps.cadastros.criarCategoria = async () => { throw new Error("desligada") }
    expect((await a.lancar("gastei 80 de gasolina no pix, no nubank")).codigo).toBe("registrado")
    const r = await a.lancar("limite de 300 para gasolina")
    expect(tudo(r)).toContain("Nada foi registrado.")
    expect(a.pedidos()).toEqual([])
  })
  it.each([["Mercado", "Supermercado", true], ["gasolina", "Combustível", true], ["Mercado Livre", "Supermercado", false], ["Energia", "Energia", true]])(
    "%s vale por %s: %s", (cadastrada, sugerida, vale) => { expect(mesmaCategoria(cadastrada, sugerida)).toBe(vale) })
})

describe("cartão de confirmação", () => {
  it("conta fixa e limite mostram o que vai ser salvo", async () => {
    const a = app()
    await a.dizer("internet 120 todo dia 10")
    expect(cartaoConfirmacao((await a.rascunho())!, HOJE)).toMatchObject({ titulo: "Conta fixa", acao: "Criar conta fixa", valorCentavos: "12000",
      linhas: expect.arrayContaining([{ rotulo: "Repete", valor: "Todo mês, dia 10" }, { rotulo: "Primeiro vencimento", valor: "10/12/2026" }]) })
    await a.dizer("cancelar")
    await a.dizer("limite de 400 para mercado")
    expect(cartaoConfirmacao((await a.rascunho())!, HOJE)).toMatchObject({ titulo: "Limite do mês", acao: "Salvar limite",
      linhas: expect.arrayContaining([{ rotulo: "Categoria", valor: "Supermercado" }]) })
  })
})
