import { describe, expect, it } from "vitest"
import { interpretar } from "./interpretacao"

const HOJE = "2026-11-27" // sexta-feira
const plano = (frase: string) => {
  const r = interpretar(frase, HOJE)
  return r.intencao === "CONSULTA" ? r.consulta : { intencao: r.intencao, perguntaSemResposta: r.perguntaSemResposta }
}
const MES = { dataInicio: "2026-11-01", dataFim: HOJE }

describe("perguntas da loja", () => {
  it.each([
    ["Quanto vendi hoje?", { tipo: "VENDAS", dataInicio: HOJE, dataFim: HOJE, rotulo: "hoje" }],
    ["quanto a gente vendeu esse mês", { tipo: "VENDAS", ...MES }],
    ["Quanto a loja vendeu ontem?", { tipo: "VENDAS", dataInicio: "2026-11-26", dataFim: "2026-11-26" }],
    ["oi, quanto vendemos essa semana", { tipo: "VENDAS", dataInicio: "2026-11-23", dataFim: HOJE }],
    ["Quantas vendas fiz no mês passado?", { tipo: "VENDAS", dataInicio: "2026-10-01", dataFim: "2026-10-31" }],
    ["vendas de hoje", { tipo: "VENDAS", dataInicio: HOJE }],
    ["Como estão as vendas?", { tipo: "VENDAS", ...MES }],
    ["quanto vendi em outubro?", { tipo: "VENDAS", dataInicio: "2026-10-01", dataFim: "2026-10-31", rotulo: "em outubro" }],
    ["quanto vendi em dezembro?", { tipo: "VENDAS", dataInicio: "2025-12-01", dataFim: "2025-12-31", rotulo: "em dezembro de 2025" }],
    ["quanto vendi nos últimos 7 dias?", { tipo: "VENDAS", dataInicio: "2026-11-21", dataFim: HOJE }],
    ["quanto vendi de 01/11 a 15/11?", { tipo: "VENDAS", dataInicio: "2026-11-01", dataFim: "2026-11-15", rotulo: "de 01/11/2026 a 15/11/2026" }],
    ["quanto vendi do dia 3 ao dia 9?", { tipo: "VENDAS", dataInicio: "2026-11-03", dataFim: "2026-11-09" }],
    ["preciso saber quanto vendi ontem", { tipo: "VENDAS", dataInicio: "2026-11-26" }],
    ["vendi quanto hoje", { tipo: "VENDAS", dataInicio: HOJE }],
    ["quanto vendi à vista hoje?", { tipo: "VENDAS", formaVenda: "a vista" }],
    ["quanto deu a prazo esse mês?", { tipo: "VENDAS", formaVenda: "a prazo" }],
    ["quanto vendi dia 10?", { tipo: "VENDAS", dataInicio: "2026-11-10", dataFim: "2026-11-10", rotulo: "em 10/11/2026" }],
    // HOJE é sexta, 27/11/2026. Com o mês por extenso a resposta saía do mês inteiro (visto na loja em 26/12/2026).
    ["quanto vendi dia 24 de novembro?", { tipo: "VENDAS", dataInicio: "2026-11-24", dataFim: "2026-11-24", rotulo: "em 24/11/2026" }],
    ["quanto vendi em 5 de outubro", { tipo: "VENDAS", dataInicio: "2026-10-05", dataFim: "2026-10-05" }],
    ["quanto vendi no dia 24 de dezembro?", { tipo: "VENDAS", dataInicio: "2025-12-24", dataFim: "2025-12-24" }],
    ["quanto vendi em 24 de dezembro de 2025?", { tipo: "VENDAS", dataInicio: "2025-12-24", dataFim: "2025-12-24" }],
    ["quanto vendi no primeiro de novembro?", { tipo: "VENDAS", dataInicio: "2026-11-01", dataFim: "2026-11-01" }],
    ["quanto vendi 1º de novembro?", { tipo: "VENDAS", dataInicio: "2026-11-01", dataFim: "2026-11-01" }],
    ["quanto vendi de 10 a 15 de outubro?", { tipo: "VENDAS", dataInicio: "2026-10-10", dataFim: "2026-10-15" }],
    ["quanto vendi de 20 de outubro a 5 de novembro?", { tipo: "VENDAS", dataInicio: "2026-10-20", dataFim: "2026-11-05" }],
    ["quanto vendi dia 10 do mês passado?", { tipo: "VENDAS", dataInicio: "2026-10-10", dataFim: "2026-10-10" }],
    ["quanto vendi dia 10 deste mês?", { tipo: "VENDAS", dataInicio: "2026-11-10", dataFim: "2026-11-10" }],
    ["quanto vendi no sábado?", { tipo: "VENDAS", dataInicio: "2026-11-21", dataFim: "2026-11-21", rotulo: "em 21/11/2026" }],
    ["quanto vendi na segunda-feira?", { tipo: "VENDAS", dataInicio: "2026-11-23", dataFim: "2026-11-23" }],
    ["quanto vendi sexta passada?", { tipo: "VENDAS", dataInicio: "2026-11-20", dataFim: "2026-11-20" }],
    ["quanto vendi de segunda a sexta?", { tipo: "VENDAS", dataInicio: "2026-11-23", dataFim: HOJE }],
    ["quanto vendi de segunda a quarta?", { tipo: "VENDAS", dataInicio: "2026-11-23", dataFim: "2026-11-25" }],
    ["quanto vendi no fim de semana?", { tipo: "VENDAS", dataInicio: "2026-11-21", dataFim: "2026-11-22" }],
    ["quanto vendi no fim de semana passado?", { tipo: "VENDAS", dataInicio: "2026-11-21", dataFim: "2026-11-22" }],
    ["quanto vendi em dezembro de 2025?", { tipo: "VENDAS", dataInicio: "2025-12-01", dataFim: "2025-12-31" }],
    ["Quanto vendi a prazo este mês?", { tipo: "VENDAS", formaVenda: "a prazo" }],
    ["quanto vendi no pix hoje?", { tipo: "VENDAS", formaVenda: "pix", dataInicio: HOJE }],
    ["quanto vendi no cartão?", { tipo: "VENDAS", formaVenda: "cartao" }],
    ["vendi mais que no mês passado?", { tipo: "VENDAS", comparar: true, ...MES }],
    ["compara as vendas com o mês passado", { tipo: "VENDAS", comparar: true, ...MES }],
    ["Quanto faturei este mês?", { tipo: "FATURAMENTO", ...MES }],
    ["quanto faturei de OS este mês?", { tipo: "VENDAS", soOrdens: true }],
    ["Quanto deu de ordem de serviço no mês?", { tipo: "VENDAS", soOrdens: true }],
  ])("%s → vendas", (frase, esperado) => expect(plano(frase)).toMatchObject(esperado))

  it.each([
    ["Qual o produto mais vendido?", { tipo: "PRODUTOS", ...MES }, undefined],
    ["o que mais vendeu essa semana?", { tipo: "PRODUTOS", dataInicio: "2026-11-23" }, undefined],
    ["Quais os mais vendidos do mês", { tipo: "PRODUTOS" }, undefined],
    ["quantos produtos vendi hoje?", { tipo: "PRODUTOS", dataInicio: HOJE }, undefined],
    ["o que vendi hoje?", { tipo: "PRODUTOS", dataInicio: HOJE }, undefined],
    ["qual acessório mais vendido?", { tipo: "PRODUTOS", ...MES }, "acessorio"],
    ["Quantas películas vendi este mês?", { tipo: "PRODUTOS", ...MES }, "pelicula"],
    ["quantos carregadores a gente vendeu ontem?", { tipo: "PRODUTOS", dataInicio: "2026-11-26" }, "carregador"],
    ["quanto vendi de capinha para iPhone hoje?", { tipo: "PRODUTOS", dataInicio: HOJE }, "capinha iphone"],
    ["quantas películas vendi em 24 de novembro?", { tipo: "PRODUTOS", dataInicio: "2026-11-24", dataFim: "2026-11-24" }, "pelicula"],
    ["quantas películas vendi no sábado?", { tipo: "PRODUTOS", dataInicio: "2026-11-21", dataFim: "2026-11-21" }, "pelicula"],
  ])("%s → produtos", (frase, esperado, produto) => {
    const p = plano(frase)
    expect(p).toMatchObject(esperado)
    expect((p as { produto?: string }).produto).toBe(produto)
  })

  it.each([
    ["Quantas OS abertas?", { recorte: "ABERTAS" }],
    ["quantas os abertas", { recorte: "ABERTAS" }],
    ["Quantas ordens de serviço estão abertas?", { recorte: "ABERTAS" }],
    ["quais OS estão atrasadas?", { recorte: "ATRASADAS" }],
    ["tem OS pronta?", { recorte: "PRONTAS" }],
    ["quantos aparelhos estão prontos?", { recorte: "PRONTAS" }],
    ["quais OS estão aguardando peça?", { recorte: "ABERTAS", situacao: "aguardando_peca" }],
    ["Quantas OS entraram hoje?", { recorte: "ENTRARAM" }],
    ["quantas OS entreguei este mês?", { recorte: "ENTREGUES" }],
    ["quantas OS este mês?", { recorte: "ENTRARAM" }],
    ["como está a OS 123?", { recorte: "TODAS", numero: "123" }],
    ["os 123", { recorte: "TODAS", numero: "123" }],
    ["qual o status da ordem de serviço 2026-0042?", { recorte: "TODAS", numero: "2026-0042" }],
    ["quais as OS da Maria?", { recorte: "ABERTAS", cliente: "Maria" }],
    ["o celular do João já está pronto?", { recorte: "TODAS", cliente: "João" }],
  ])("%s → ordens de serviço", (frase, ordens) => {
    const p = plano(frase) as { tipo?: string; ordens?: unknown }
    expect(p.tipo).toBe("ORDENS")
    if (frase.includes("da Maria")) expect(p.ordens).toMatchObject({ cliente: "Maria" })
    else expect(p.ordens).toEqual(ordens)
  })

  it.each([
    ["Quanto a Maria está devendo?", "CLIENTE_DEVE", "Maria"],
    ["quanto a maria deve", "CLIENTE_DEVE", "Maria"],
    ["quanto o João da Silva me deve?", "CLIENTE_DEVE", "João da Silva"],
    ["quanto o cliente José ainda tem que pagar?", "CLIENTE_DEVE", "José"],
    ["a Maria está devendo?", "CLIENTE_DEVE", "Maria"],
    ["a Maria já pagou?", "CLIENTE_DEVE", "Maria"],
    ["quero saber quanto a Maria deve", "CLIENTE_DEVE", "Maria"],
    ["vendi pra Maria quanto?", "COMPRAS_CLIENTE", "Maria"],
    ["quanto tenho a receber da Maria Souza?", "CLIENTE_DEVE", "Maria Souza"],
    ["qual a dívida do João?", "CLIENTE_DEVE", "João"],
    ["quanto a Maria deve na loja?", "CLIENTE_DEVE", "Maria"],
    ["Quanto a Maria comprou este mês?", "COMPRAS_CLIENTE", "Maria"],
    ["o que o João comprou?", "COMPRAS_CLIENTE", "João"],
    ["quando foi a última compra da Maria?", "COMPRAS_CLIENTE", "Maria"],
    ["quanto vendi para a Maria?", "COMPRAS_CLIENTE", "Maria"],
  ])("%s → cliente", (frase, tipo, cliente) => expect(plano(frase)).toMatchObject({ tipo, cliente }))

  it.each([
    ["quem está me devendo?", { tipo: "DEVEDORES" }], ["quais clientes estão em atraso?", { tipo: "DEVEDORES", somenteAtrasados: true }],
    ["quanto tenho a receber?", { tipo: "A_RECEBER" }], ["quanto tem para receber a prazo?", { tipo: "A_RECEBER" }], ["quanto me devem?", { tipo: "A_RECEBER" }],
    // O que EU devo continua sendo conta a pagar.
    ["Quanto ainda estou devendo?", { tipo: "DIVIDAS" }], ["quanto eu devo?", { tipo: "DIVIDAS" }], ["quanto a gente deve?", { tipo: "DIVIDAS" }],
    ["quanto a loja está devendo?", { tipo: "DIVIDAS" }], ["quanto estou devendo para o fornecedor?", { tipo: "DIVIDAS" }],
    // E dinheiro que entrou ou saiu continua no caixa.
    ["quanto gastei com conserto este mês?", { tipo: "GASTOS" }], ["quanto recebi de venda hoje?", { tipo: "RECEITAS" }], ["qual o lucro do mês?", { tipo: "RECEITAS_DESPESAS" }],
    ["quais contas vencem amanhã?", { tipo: "VENCIMENTOS" }], ["quais os gastos por categoria?", { tipo: "POR_CATEGORIA" }],
  ])("%s não muda de assunto", (frase, esperado) => expect(plano(frase)).toMatchObject(esperado))

  it.each(["quanto ela está devendo?", "qual dia vendi mais?", "quanto o vendedor Pedro vendeu?", "quanto a Maria vendeu?", "quanto vendi de manhã?",
    "quanto tenho em estoque?", "qual foi a última venda?", "quem é você?", "como está o tempo?", "quanto custa uma tela?"])("%s: diz que não sabe, sem lançar nada", frase => {
    expect(plano(frase)).toMatchObject({ perguntaSemResposta: true })
  })

  it.each([
    ["vendi um celular por 800 reais no pix", "RECEITA"], ["vendi 300 hoje", "RECEITA"], ["paguei 50 na OS", "DESPESA"], ["Estou devendo 800 para o fornecedor.", "DIVIDA"],
    ["comprei 3 películas por 60 no pix", "DESPESA"], ["recebi 200 da Maria", "RECEITA"],
  ])("%s continua sendo lançamento", (frase, intencao) => {
    const r = interpretar(frase, HOJE)
    expect(r.intencao).toBe(intencao)
    expect(r.perguntaSemResposta).toBeUndefined()
  })
})
