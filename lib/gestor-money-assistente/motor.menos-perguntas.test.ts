import { randomUUID } from "node:crypto"
import { describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))
import { CADASTROS, LOJA_CENTRO, montarCenario, PESSOAL_A, USUARIO_A } from "./cenario-teste"
import { chaveConversa } from "./motor"
import type { PerfilAutorizado } from "./tipos"
import { cartaoConfirmacao } from "./web/cartao"
import { processarTurnoWeb } from "./web/turno"

const PERFIS = [PESSOAL_A, LOJA_CENTRO]

function app(aba: PerfilAutorizado = PESSOAL_A) {
  const c = montarCenario({ perfisA: PERFIS })
  const enviar = (turno: Parameters<typeof processarTurnoWeb>[2]) => processarTurnoWeb(USUARIO_A, aba, turno, c.deps, undefined, PERFIS)
  const dizer = (texto: string) => enviar({ tipo: "texto", id: randomUUID(), texto })
  return {
    c, dizer,
    rascunho: async () => (await c.deps.repositorio.carregar(chaveConversa(USUARIO_A, aba.ref.perfilId)))?.rascunho,
    async lancar(...frases: string[]) {
      let r = await dizer(frases[0])
      for (const f of frases.slice(1)) r = await dizer(f)
      expect(r.codigo).toBe("aguardando_confirmacao")
      return enviar({ tipo: "confirmar", id: randomUUID(), token: r.confirmacao!.token, respondendoA: r.respostaId })
    },
  }
}
const tudo = (r: { mensagens: string[] }) => r.mensagens.join("\n")

describe("lançar com menos perguntas", () => {
  it("a primeira vez pergunta com opções; a segunda já vem pronta e avisa", async () => {
    const a = app()
    expect(tudo(await a.dizer("gastei 50 no posto"))).toContain("Como foi pago?\n1) Pix\n2) Dinheiro\n3) Débito")
    await a.dizer("1")
    expect((await a.lancar("cancelar", "gastei 50 no posto no pix", "nubank")).escritaFinanceira).toBeTruthy()
    const r = await a.dizer("gastei 32 na padaria")
    expect(r.codigo).toBe("aguardando_confirmacao")
    expect(tudo(r)).toContain("Usei o perfil aberto na tela e o pagamento da última vez. Se mudou, diga “é da empresa” ou “outro pagamento”.")
    // Sugerir nunca grava: só o primeiro, confirmado, foi executado.
    expect(a.c.execucao.chamadas).toHaveLength(1)
  })

  it("só completa o que combina com o que foi dito", async () => {
    const a = app()
    await a.lancar("gastei 50 no posto no pix, no nubank")
    await a.lancar("gastei 20 na feira no dinheiro")
    // O último foi em dinheiro, mas "no pix" lembra a conta do último Pix.
    expect(tudo(await a.dizer("gastei 80 no mercado no pix"))).toMatch(/Nubank/)
    await a.dizer("cancelar")
    expect(tudo(await a.dizer("gastei 15 no lanche"))).toMatch(/dinheiro[\s\S]*Carteira|Carteira[\s\S]*dinheiro/i)
  })

  it("entrada não usa o pagamento de saída, e um perfil não usa o do outro", async () => {
    const a = app()
    await a.lancar("gastei 50 no posto no pix, no nubank")
    expect(tudo(await a.dizer("recebi 200 de um cliente"))).toContain("Como você recebeu?")
    await a.dizer("cancelar")
    expect(tudo(await a.dizer("paguei 120 de luz da loja"))).toContain("Como foi pago?")
  })

  it("“outro pagamento” pergunta de novo; corrigir a forma troca só o que mudou", async () => {
    const a = app()
    await a.lancar("gastei 50 no posto no pix, no nubank")
    await a.dizer("gastei 32 na padaria")
    expect(tudo(await a.dizer("Outro pagamento"))).toContain("Como foi pago?")
    expect(tudo(await a.dizer("débito"))).toContain("De qual conta saiu o dinheiro?")
    const r = await a.dizer("nubank")
    expect(r.codigo).toBe("aguardando_confirmacao")
    expect(tudo(r)).toMatch(/débito/i)
    expect(tudo(r)).not.toContain("pagamento da última vez")
    await a.dizer("cancelar")
    await a.dizer("gastei 32 na padaria")
    // Dinheiro vivo não sai da conta do banco que foi sugerida.
    expect(tudo(await a.dizer("foi no dinheiro"))).toMatch(/Carteira/)
  })

  it.each(["2", "dinheiro"])("dinheiro vivo não sai sozinho da única conta, que é de banco: %s", async resposta => {
    const a = app(LOJA_CENTRO)
    expect(tudo(await a.dizer("paguei 120 de luz da loja"))).toContain("Como foi pago?")
    const r = await a.dizer(resposta)
    expect(tudo(r)).toContain("Este perfil não tem uma conta de dinheiro (caixa) cadastrada.")
    expect(tudo(r)).toContain("De qual conta saiu o dinheiro?\n1) Itaú PJ")
    // Dita pela pessoa, vale; e voltar para o Pix resolve sem perguntar.
    expect((await a.dizer("1")).codigo).toBe("aguardando_confirmacao")
    expect((await a.dizer("foi no pix")).codigo).toMatch(/aguardando_confirmacao|corrigido/)
  })

  it("conta dita que não existe não vira a do último lançamento", async () => {
    const a = app()
    await a.lancar("gastei 50 no posto no pix, no nubank")
    const r = await a.dizer("gastei 40 no mercado no pix, conta do itaú")
    expect(tudo(r)).toContain("De qual conta saiu o dinheiro?")
  })

  it("conta desativada depois do último lançamento é perguntada", async () => {
    const a = app()
    await a.lancar("gastei 50 no posto no pix, no nubank")
    const conta = CADASTROS.pf_pessoal_a.contas[0]
    conta.ativo = false
    try {
      expect(tudo(await a.dizer("gastei 32 na padaria no pix"))).not.toMatch(/pagamento da última vez/)
    } finally { conta.ativo = true }
  })

  it("o cartão da tela mostra o que foi completado e as trocas por um toque", async () => {
    const a = app()
    await a.lancar("gastei 50 no posto no pix, no nubank")
    await a.dizer("gastei 32 na padaria")
    expect(cartaoConfirmacao((await a.rascunho())!, "2026-11-27")?.presumido)
      .toEqual({ texto: "Usei o perfil aberto na tela e o pagamento da última vez.", trocas: ["É da empresa", "Outro pagamento"] })
  })
})

describe("jeito de falar do dia a dia", () => {
  const primeira = async (frase: string, aba = PESSOAL_A) => { const a = app(aba); return { r: await a.dizer(frase), rascunho: await a.rascunho() } }

  it.each([
    ["Entrou 500 de freelance no perfil empresarial", "RECEITA", "50000", "EMPRESA"],
    ["o cliente da capinha me deu 30 no pix", "RECEITA", "3000", "PESSOAL"],
    ["caiu 200 do freela na conta", "RECEITA", "20000", "PESSOAL"],
    ["foi 45 de lanche com a galera", "DESPESA", "4500", "PESSOAL"],
    ["marca 90 de internet pra pagar dia 5", "DIVIDA", "9000", "PESSOAL"],
    ["me mandaram um boleto de 80 de internet, vence dia 10", "DIVIDA", "8000", "PESSOAL"],
    // Frases que a própria ajuda ensina.
    ["gastei 50 no posto no Pix", "DESPESA", "5000", "PESSOAL"], ["comprei 600 em 3 vezes no cartão", "PARCELAMENTO", "60000", "PESSOAL"],
    ["tenho que pagar 1500 de aluguel dia 10", "DIVIDA", "150000", "PESSOAL"], ["recebi 200 de um cliente", "RECEITA", "20000", "PESSOAL"],
  ])("%s", async (frase, intencao, valorCentavos, tipo) => {
    expect((await primeira(frase)).rascunho).toMatchObject({ intencao, perfil: { tipo }, dados: { valorCentavos } })
  })

  it.each([
    ["quanto devo no cartão?", "Nubank Crédito"], ["o que eu tenho pra pagar amanhã", "vence amanhã"], ["me fala as contas da semana", "próximos 7 dias"],
    ["quanto foi de luz esse mês?", "em Energia"], ["quanto sobrou esse mês?", "• Resultado:"], ["onde tá indo meu dinheiro?", "Gastos por categoria"],
    ["qual foi minha maior despesa do mês?", "Os maiores:\n• 25/11 Mercado do bairro: R$ 120,00\n• 26/11 Almoço"], ["valeu!", "Por nada!"],
    ["quais contas vencem esta semana?", "próximos 7 dias"], ["qual meu saldo?", "R$ 5.123,40"],
  ])("%s", async (frase, esperado) => {
    const { r, rascunho } = await primeira(frase)
    expect(tudo(r)).toContain(esperado)
    expect(rascunho).toBeUndefined()
  })

  it("“foi 45…” logo depois de um lançamento é tentativa de correção, não outro gasto", async () => {
    const a = app()
    await a.lancar("gastei 50 no posto no pix, no nubank")
    expect((await a.dizer("foi 45 de gasolina")).codigo).toBe("correcao_sem_rascunho")
  })
})

describe("extrato, resumo, ajuda e lembrete", () => {
  it("extrato lista do mais novo para o mais antigo, com sinal e totais", async () => {
    const r = await app().dizer("Extrato do mês")
    expect(r.mensagens.join("\n")).toContain([
      "• 27/11 Salário: + R$ 6.500,00", "• 26/11 Almoço: − R$ 35,50", "• 25/11 Mercado do bairro: − R$ 120,00",
      "• 24/11 Nubank para Carteira: R$ 200,00 (entre contas)",
    ].join("\n").replace(/([+−]) /g, "$1\u00a0"))
    expect(tudo(r)).toContain("Entrou R$ 6.500,00 · Saiu R$ 2.345,50")
  })

  it("resumo traz entradas, saídas, onde mais gastou e a posição de hoje", async () => {
    const texto = tudo(await app().dizer("resumo do mês"))
    for (const parte of ["• Entrou: R$ 6.500,00", "• Saiu: R$ 2.345,50", "• Resultado: R$ 4.154,50", "• Alimentação: R$ 1.178,30", "• Saldo nas contas: R$ 5.123,40"]) expect(texto).toContain(parte)
    expect(tudo(await app().dizer("balanço do mês passado"))).not.toContain("Saldo nas contas")
  })

  it.each([
    ["Extrato do mês da empresa", "Loja Centro"], ["Gastos de hoje na conta pessoal", "Você gastou"], ["Despesas da semana no perfil empresarial", "Você gastou"],
    ["Resumo financeiro da empresa", "Loja Centro"], ["Relatório de novembro perfil pessoal", "Resumo em novembro"], ["Balanço do mês na conta empresarial", "Resumo neste mês"],
    ["Como estão minhas finanças?", "Resumo neste mês"], ["Ajuda", "Para lançar"], ["O que você pode fazer?", "Para lançar"], ["Menu", "Para lançar"],
    ["Como funciona?", "Para lançar"], ["Quais comandos posso usar?", "Para lançar"], ["oi", "Para lançar"], ["oi, tudo bem?", "Para lançar"],
    ["Me lembre de pagar o aluguel dia 10", "Qual é o valor de Aluguel?"], ["Lembrete: pagar 200 de internet amanhã", "Conta a pagar de R$ 200,00"],
    ["Me lembre de ligar para o João", "Eu lembro de contas com vencimento"],
  ])("%s", async (frase, esperado) => {
    const a = app()
    expect(tudo(await a.dizer(frase))).toContain(esperado)
    expect(a.c.execucao.chamadas).toHaveLength(0)
  })

  it.each(["Menu.", "Oi! Tudo bem?", "bom dia"])("ajuda vinda da voz, com pontuação: %s", async frase => {
    expect((await app().dizer(frase)).codigo).toBe("ajuda")
  })

  it.each(["gastos de 01/11 a 15/11", "despesas do dia 1 ao dia 15", "receitas dos últimos 15 dias", "despesas de 24 de novembro", "gastos de 2026", "extrato dos últimos 30 dias"])("número de data não é valor: %s", async frase => {
    expect((await app().dizer(frase)).codigo).toBe("consulta")
  })

  it.each(["despesas 45 almoço", "gastos cinquenta reais no mercado", "gastei 20 com lembretes de festa", "despesas de 50 no posto no pix", "gastos de 80 reais no mercado", "gastei 50 no resumo de livro"])("com valor dito continua sendo lançamento: %s", async frase => {
    expect((await app().dizer(frase)).codigo).toMatch(/pergunta|aguardando_confirmacao/)
  })
})
