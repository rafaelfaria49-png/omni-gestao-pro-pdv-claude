import { randomUUID } from "node:crypto"
import { describe, expect, it } from "vitest"
import { LOJA_CENTRO, montarCenario, PESSOAL_A, USUARIO_A } from "./cenario-teste"
import type { EntradaConversa } from "./entradas"
import { processarMensagem } from "./motor"
import { processarAudioG009, criarProviderTranscricaoSimulado } from "./multimodal/audio-g009"
import { avisoHonestidadeDocumento, sanitizarDocumentoExtraido } from "./multimodal/documento-g010"

/** Respostas reais do provedor (23/12/2026), com nomes fictícios. */
const lido = (campos: Record<string, unknown>) => sanitizarDocumentoExtraido({ legibilidade: "LEGIVEL", ...campos } as never)
const EU = "Carlos Teste da Silva"

function chat() {
  const c = montarCenario({ perfisA: [PESSOAL_A, LOJA_CENTRO] })
  const enviar = (conteudo: EntradaConversa["conteudo"]) =>
    processarMensagem(USUARIO_A, { mensagemId: randomUUID(), conversaId: "c1", canal: "SIMULADO", recebidaEm: new Date().toISOString(), conteudo }, c.deps)
  return {
    c,
    texto: (texto: string) => enviar({ tipo: "TEXTO", texto }),
    doc: (campos: Record<string, unknown>) => {
      const documento = lido(campos)
      return enviar({ tipo: "DOCUMENTO_EXTRAIDO", documento, sha256: "a".repeat(64), avisoHonestidade: avisoHonestidadeDocumento(documento), provedor: "OPENAI_VISION", homologado: false })
    },
    audio: (transcricao: string) => enviar({ tipo: "AUDIO_TRANSCRITO", transcricao, idioma: "pt-BR", provedor: "OPENAI_WHISPER", homologado: false }),
  }
}

describe("sentido do dinheiro nos documentos", () => {
  it("Pix recebido é receita, com quem pagou", async () => {
    const t = chat()
    await t.doc({ tipoDocumento: "COMPROVANTE_PIX", situacaoPagamento: "RECEBIDO", emitente: "Mariana Exemplo Souza", destinatario: EU, valorTotalCentavos: "35000", formaPagamento: "pix", textoResumo: "Pix recebido de Mariana Exemplo Souza para Carlos Teste da Silva" })
    const r = await t.texto("pessoal")
    expect(r.rascunho?.intencao).toBe("RECEITA")
    expect((await t.texto("1")).mensagens.join(" ")).toMatch(/Receita de R\$ 350,00.*Mariana/)
    expect(t.c.execucao.chamadas).toHaveLength(0)
  })

  it("Pix enviado é despesa, com quem recebeu", async () => {
    const t = chat()
    await t.doc({ tipoDocumento: "COMPROVANTE_PIX", situacaoPagamento: "PAGO", emitente: EU, destinatario: "Padaria Pão Dourado Ltda", valorTotalCentavos: "6490", formaPagamento: "pix", textoResumo: "Você recebeu a confirmação do Pix enviado para Padaria Pão Dourado" })
    const r = await t.texto("pessoal")
    expect(r.rascunho?.intencao).toBe("DESPESA")
    expect((await t.texto("1")).mensagens.join(" ")).toContain("Padaria Pão Dourado")
  })

  it("Pix agendado vira conta a pagar na data marcada, nunca gasto pago", async () => {
    const t = chat()
    const a = await t.doc({ tipoDocumento: "COMPROVANTE_PIX", situacaoPagamento: "AGENDADO", emitente: EU, destinatario: "Dentista Sorriso", data: "2026-11-27", vencimento: "2026-12-30", valorTotalCentavos: "21000", formaPagamento: "pix" })
    expect(a.mensagens.join(" ")).toContain("ainda não saiu")
    const r = await t.texto("pessoal")
    expect(r.rascunho?.intencao).toBe("DIVIDA")
    expect(r.mensagens.join(" ")).toMatch(/Dentista Sorriso.*30\/12\/2026/)
  })

  it("boleto com pagamento efetuado não volta a ser conta em aberto", async () => {
    const t = chat()
    const a = await t.doc({ tipoDocumento: "BOLETO", situacaoPagamento: "PAGO", emitente: "Internet Rápida Ltda", destinatario: EU, data: "2026-11-26", vencimento: "2026-11-28", valorTotalCentavos: "9990", textoResumo: "Comprovante de pagamento de boleto da Internet Rápida" })
    expect(a.mensagens.join(" ")).not.toContain("não comprova pagamento")
    expect((await t.texto("pessoal")).rascunho?.intencao).not.toBe("DIVIDA")
    expect(lido({ tipoDocumento: "BOLETO" }).efeitoFinanceiro).toBe("OBRIGACAO_NAO_PAGA")
  })

  it("cupom com desconto usa o valor pago; troco não conta", () => {
    expect(lido({ tipoDocumento: "CUPOM_FISCAL", valorTotalCentavos: "19245", valoresPagosCentavos: ["18745"], descontoCentavos: "500" }).valorTotalCentavos).toBe("18745")
    expect(lido({ tipoDocumento: "CUPOM_FISCAL", valorTotalCentavos: "6280", valoresPagosCentavos: ["10000"] }).valorTotalCentavos).toBe("6280")
  })

  it("compra em dinheiro registra o total, não as notas entregues", () => {
    const cupom = (campos: Record<string, unknown>) => lido({ tipoDocumento: "CUPOM_FISCAL", formaPagamento: "dinheiro", trocoCentavos: "389", ...campos })
    // Caso real: compra de 146,11 paga com 150,00.
    expect(cupom({ valorTotalCentavos: "14611", valoresPagosCentavos: ["15000"] }).valorTotalCentavos).toBe("14611")
    expect(cupom({ valorTotalCentavos: "15000", valoresPagosCentavos: ["15000"] }).valorTotalCentavos).toBe("14611")
    expect(cupom({ valoresPagosCentavos: ["15000"] }).valorTotalCentavos).toBe("14611")
    expect(cupom({ valorTotalCentavos: "14611", valoresPagosCentavos: ["10000", "5000"] }).valorTotalCentavos).toBe("14611")
    expect(cupom({ valorTotalCentavos: "14611", descontoCentavos: "611", valoresPagosCentavos: ["20000"], trocoCentavos: "6000" }).valorTotalCentavos).toBe("14000")
    // Trocas observadas no leitor real.
    expect(cupom({ valorTotalCentavos: "15000", valoresPagosCentavos: ["14611"] }).valorTotalCentavos).toBe("14611")
    expect(cupom({ valorTotalCentavos: "14611", descontoCentavos: "611", valoresPagosCentavos: ["14000"], trocoCentavos: "6000" }).valorTotalCentavos).toBe("14000")
    expect(cupom({ valorTotalCentavos: "14611", valoresPagosCentavos: ["10000", "5000", "389"] }).valorTotalCentavos).toBe("14611")
    expect(cupom({ valorTotalCentavos: "10000", valoresPagosCentavos: ["10000", "500"], trocoCentavos: "500" }).valorTotalCentavos).toBe("10000")
  })

  it("troco que não fecha a conta deixa o valor em aberto para perguntar", () => {
    const semPagamento = lido({ tipoDocumento: "CUPOM_FISCAL", valorTotalCentavos: "15000", trocoCentavos: "389" })
    expect(semPagamento.valorTotalCentavos).toBeUndefined()
    expect(semPagamento.valoresCandidatosCentavos).toEqual(["15000", "14611"])
    const divergente = lido({ tipoDocumento: "CUPOM_FISCAL", valorTotalCentavos: "14811", valoresPagosCentavos: ["15000"], trocoCentavos: "389" })
    expect(divergente.valorTotalCentavos).toBeUndefined()
    expect(divergente.valoresCandidatosCentavos).toEqual(["14811", "14611"])
  })

  it("maquininha: via do cliente é pagamento; via do estabelecimento pergunta", () => {
    expect(lido({ tipoDocumento: "COMPROVANTE_VENDA_NAO_FISCAL", viaMaquininha: "CLIENTE" }).efeitoFinanceiro).toBe("COMPROVANTE_PAGAMENTO_DECLARADO")
    expect(lido({ tipoDocumento: "COMPROVANTE_BANCARIO", viaMaquininha: "ESTABELECIMENTO", situacaoPagamento: "PAGO" }).efeitoFinanceiro).toBe("PERSPECTIVA_COMERCIAL_A_CONFIRMAR")
  })

  it("nome de loja impresso no cupom não escolhe nem recusa o perfil", async () => {
    const t = chat()
    const a = await t.doc({ tipoDocumento: "CUPOM_FISCAL", emitente: "Lojas Exemplo", valorTotalCentavos: "8980", formaPagamento: "debito", textoResumo: "Compra na loja Americanas da empresa Exemplo" })
    expect(a.mensagens.join(" ")).toMatch(/Em qual perfil/)
    expect((await t.texto("pessoal")).mensagens.join(" ")).toMatch(/já foi paga/)
    expect((await t.texto("sim")).mensagens.join(" ")).toMatch(/De qual conta/)
    expect((await t.texto("1")).codigo).toBe("aguardando_confirmacao")
    expect(t.c.execucao.chamadas).toHaveLength(0)
  })
})

describe("áudio real", () => {
  it("venda por voz não é classificada como compra de mercadoria", async () => {
    const r = await chat().audio("Vendi um celular por R$ 800 no Pix, da loja.")
    expect(r.rascunho?.intencao).toBe("RECEITA")
    expect(r.mensagens.join(" ")).not.toContain("compra de mercadoria")
  })

  it("“quanto gastei na loja?” responde sobre a loja, por voz e por texto", async () => {
    expect((await chat().audio("Quanto eu gastei esse mês na loja?")).mensagens.join(" ")).toContain(LOJA_CENTRO.rotulo)
    expect((await chat().texto("quanto gastei na loja?")).mensagens.join(" ")).toContain(LOJA_CENTRO.rotulo)
  })

  it.each(["Legendas pela comunidade Amara.org", "Obrigado por assistir!"])("silêncio (“%s”) pede nova gravação", async frase => {
    const r = await processarAudioG009({ bytes: Buffer.from("x"), mime: "audio/webm", nomeArquivo: "a.webm", sha256: "a".repeat(64) }, criarProviderTranscricaoSimulado({ "*": frase }))
    expect(r).toMatchObject({ ok: false, codigo: "AUDIO_ILEGIVEL" })
  })
})
