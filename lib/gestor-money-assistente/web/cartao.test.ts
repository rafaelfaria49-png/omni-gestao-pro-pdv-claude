import { randomUUID } from "node:crypto"
import { describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))
vi.mock("@/lib/prisma", () => ({ prisma: {} }))
import { montarCenario, PESSOAL_A, USUARIO_A } from "../cenario-teste"
import { chaveConversa } from "../motor"
import { sanitizarDocumentoExtraido } from "../multimodal/documento-g010"
import type { EntradaConversa } from "../entradas"
import { snapshotConversa, type TurnoWebPersistido } from "./persistencia"
import { processarTurnoWeb, rotuloTurnoWeb, type TurnoWeb } from "./turno"

function conversa() {
  const c = montarCenario({ perfisA: [PESSOAL_A] })
  // Relógio real: a validade da proposta é conferida contra o horário atual.
  const deps = { ...c.deps, agora: () => new Date() }
  const historico: TurnoWebPersistido[] = []
  const estado = () => c.repositorio.espiar(chaveConversa(USUARIO_A, PESSOAL_A.ref.perfilId)) ?? null
  async function enviar(turno: TurnoWeb, midia?: EntradaConversa["conteudo"]) {
    const resposta = await processarTurnoWeb(USUARIO_A, PESSOAL_A, turno, deps, midia)
    historico.push({ id: turno.id, entrada: rotuloTurnoWeb(turno), resposta })
    return { resposta, tela: snapshotConversa(historico, estado()) }
  }
  return { c, enviar, dizer: (texto: string) => enviar({ tipo: "texto", id: randomUUID(), texto }) }
}

describe("cartão de conferência da conversa no app", () => {
  it("mostra os mesmos dados do resumo e tira do texto o que já está no cartão", async () => {
    const { dizer } = conversa()
    const { resposta, tela } = await dizer("gastei 50 reais no mercado no pix no nubank")
    expect(resposta.codigo).toBe("aguardando_confirmacao")
    const [turno] = tela.historico
    expect(turno.cartao).toMatchObject({ tipo: "saida", titulo: "Gasto", acao: "Confirmar gasto", valorCentavos: "5000" })
    const resumo = resposta.mensagens.join(" ").toLowerCase()
    for (const { rotulo, valor } of turno.cartao!.linhas) {
      if (valor !== "Sem categoria") expect(resumo, rotulo).toContain(valor.toLowerCase())
    }
    expect(turno.cartao!.linhas.map(l => l.rotulo)).toEqual(expect.arrayContaining(["Pagamento", "Conta", "Data", "Perfil"]))
    expect(turno.resposta.join(" ")).not.toMatch(/Despesa de|Confirma\?/)
  })

  it("só a proposta em aberto tem cartão; cancelada, volta a ser texto sem a pergunta", async () => {
    const { c, dizer } = conversa()
    await dizer("gastei 50 reais no mercado no pix no nubank")
    const corrigida = (await dizer("O valor é R$ 45,00")).tela
    expect(corrigida.historico.map(t => t.cartao?.valorCentavos)).toEqual([undefined, "4500"])
    expect(corrigida.historico[0].resposta.join(" ")).toContain("Despesa de R$ 50,00")
    const cancelada = (await dizer("cancelar")).tela
    expect(cancelada.historico.some(t => t.cartao)).toBe(false)
    expect(cancelada.historico.flatMap(t => t.resposta)).not.toContain("Confirma?")
    expect(c.execucao.chamadas).toHaveLength(0)
  })

  it("confirmar pelo cartão registra uma vez e o histórico marca a ação", async () => {
    const { c, enviar, dizer } = conversa()
    const { tela } = await dizer("gastei 50 reais no mercado no pix no nubank")
    const depois = await enviar({ tipo: "confirmar", id: randomUUID(), ...tela.rascunho!.confirmacao! })
    expect(c.execucao.chamadas).toHaveLength(1)
    expect(depois.tela.historico.at(-1)).toMatchObject({ origem: "acao" })
    expect(depois.tela.historico.some(t => t.cartao)).toBe(false)
  })

  it("cupom pago com dinheiro: valor da compra em destaque e o troco explicado; corrigir o valor tira a explicação", async () => {
    const { enviar, dizer } = conversa()
    const documento = sanitizarDocumentoExtraido({
      legibilidade: "LEGIVEL", tipoDocumento: "CUPOM_FISCAL", situacaoPagamento: "PAGO", emitente: "Supermercado Modelo",
      valorTotalCentavos: "14611", valoresPagosCentavos: ["15000"], trocoCentavos: "389", formaPagamento: "dinheiro",
    } as Parameters<typeof sanitizarDocumentoExtraido>[0])
    expect(documento).toMatchObject({ valorTotalCentavos: "14611", pagoComTroco: { entregueCentavos: "15000", trocoCentavos: "389" } })
    let { tela } = await enviar({ tipo: "documento", id: randomUUID(), arquivo: new File(["x"], "cupom.jpg") }, {
      tipo: "DOCUMENTO_EXTRAIDO", documento, sha256: "a".repeat(64), provedor: "SIMULADO", homologado: false,
    } as EntradaConversa["conteudo"])
    for (let i = 0; i < 3 && !tela.historico.at(-1)?.cartao; i += 1) ({ tela } = await dizer(i ? "1" : "sim, paguei em dinheiro"))
    const cartao = tela.historico.at(-1)!.cartao!
    expect(cartao).toMatchObject({ valorCentavos: "14611", contraparte: "Supermercado Modelo" })
    expect(cartao.avisos).toContain("Você entregou R$ 150,00 e recebeu R$ 3,89 de troco.")
    const corrigido = (await dizer("O valor é R$ 140,00")).tela.historico.at(-1)!.cartao!
    expect(corrigido.valorCentavos).toBe("14000")
    expect(corrigido.avisos.join(" ")).not.toContain("troco")
  })

  it.each(["Quanto gastei no mês?", "Quais contas vão vencer?", "Qual é o meu saldo?", "Quem está me devendo?"])("a pergunta pronta “%s” é entendida", async pergunta => {
    const { resposta } = await conversa().dizer(pergunta)
    expect(resposta.consulta, resposta.mensagens.join(" ")).toBeTruthy()
  })
})
