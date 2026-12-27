import { describe, expect, it, vi } from "vitest"
import {
  RECEBIMENTO_DE_OS,
  RECEBIMENTO_JA_ESTORNADO,
  RECEBIMENTO_SEM_VINCULO,
  avaliarAcoesRecebimento,
  contasDaOperacao,
  estornarRecebimento,
  pagamentoDaOperacao,
  recebimentosEstornados,
} from "./conferencia-recebimento"

const pag = (index: number, valor: number, extra: Partial<{ loteId: string; estornado: boolean }> = {}) => ({
  index, valor, loteId: extra.loteId ?? null, at: "2026-12-26T12:00:00Z", estornado: extra.estornado ?? false,
})
const f9 = { id: "op1", tipo: "recebimento_cr", valor: 50, payload: { localId: "pdv-rc:x", localKey: "t1", historicoIndex: 2, formaPagamento: "pix" } }
const lote = {
  id: "op2", tipo: "recebimento_cr", valor: 80,
  payload: { origem: "pdv_lote", idempotencyKey: "k1", itens: [{ localKey: "a", valor: 30 }, { localKey: "b", valor: 50 }] },
}

describe("ligação entre a entrada de caixa e o pagamento da conta", () => {
  it("F9: usa o índice gravado, mesmo com outro pagamento de igual valor", () => {
    expect(pagamentoDaOperacao(f9, contasDaOperacao(f9)[0]!, [pag(1, 50), pag(2, 50)])?.index).toBe(2)
  })

  it("lote: uma conta por item, achada pela identidade da operação", () => {
    const contas = contasDaOperacao(lote)
    expect(contas.map((c) => c.localKey)).toEqual(["a", "b"])
    expect(pagamentoDaOperacao(lote, contas[0]!, [pag(0, 30), pag(3, 30, { loteId: "k1" })])?.index).toBe(3)
  })

  it("sem identidade: só aceita valor igual quando é o único; na dúvida, nada", () => {
    const op = { id: "o", tipo: "recebimento_cr", valor: 20, payload: { localKey: "t", localId: "rc-caixa:l:t:20" } }
    const conta = contasDaOperacao(op)[0]!
    expect(pagamentoDaOperacao(op, conta, [pag(0, 20), pag(1, 35)])?.index).toBe(0)
    expect(pagamentoDaOperacao(op, conta, [pag(0, 20), pag(1, 20)])).toBeNull()
  })
})

describe("ações oferecidas", () => {
  const aberto = { estornado: false, sessaoAberta: true }
  it("recebimento de conta: reimprime e estorna", () => {
    expect(avaliarAcoesRecebimento(f9, aberto)).toEqual({ reimprimir: { habilitada: true }, estornar: { habilitada: true } })
  })
  it("O.S. estorna na tela dela; sem vínculo e já estornado bloqueiam com a razão", () => {
    const os = { ...f9, payload: { ...f9.payload, origem: "operacoes-v3-os" } }
    expect(avaliarAcoesRecebimento(os, aberto).estornar.motivo).toBe(RECEBIMENTO_DE_OS)
    expect(avaliarAcoesRecebimento({ ...f9, payload: {} }, aberto).estornar.motivo).toBe(RECEBIMENTO_SEM_VINCULO)
    expect(avaliarAcoesRecebimento(f9, { ...aberto, estornado: true }).estornar.motivo).toBe(RECEBIMENTO_JA_ESTORNADO)
  })
  it("só conta como estornado quando o valor inteiro voltou", () => {
    const est = (valor: number) => ({ id: `e${valor}`, tipo: "estorno_recebimento_cr", valor, payload: { refCaixaOperacaoId: "op2" } })
    expect(recebimentosEstornados([lote, est(30)]).has("op2")).toBe(false)
    expect(recebimentosEstornados([lote, est(30), est(50)]).has("op2")).toBe(true)
  })
})

describe("estornarRecebimento", () => {
  const resposta = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status })

  it("manda o pagamento exato de cada conta, com motivo e quem autorizou", async () => {
    const posts: unknown[] = []
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (init?.method === "POST") {
        posts.push(JSON.parse(String(init.body)))
        return resposta({ ok: true })
      }
      return resposta({ ok: true, pagamentos: [String(url).includes("localKey=a") ? pag(4, 30, { loteId: "k1" }) : pag(7, 50, { loteId: "k1" })] })
    }) as unknown as typeof fetch
    const r = await estornarRecebimento({ fetchImpl, storeId: "loja-x", op: lote, motivo: " valor errado ", autorizadoPor: "Ana" })
    expect(r).toEqual({ ok: true })
    expect(posts).toEqual([
      { localKey: "a", pagamentoIndex: 4, motivo: "valor errado [autorizado por Ana]" },
      { localKey: "b", pagamentoIndex: 7, motivo: "valor errado [autorizado por Ana]" },
    ])
  })

  it("repetir depois de falha não estorna de novo o que já voltou", async () => {
    let posts = 0
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      if (init?.method === "POST") {
        posts += 1
        return resposta({ ok: false, error: "Caixa fechado", code: "caixa_sessao_fechada" }, 409)
      }
      const a = String(url).includes("localKey=a")
      return resposta({ ok: true, pagamentos: [pag(a ? 4 : 7, a ? 30 : 50, { loteId: "k1", estornado: a })] })
    }) as unknown as typeof fetch
    const r = await estornarRecebimento({ fetchImpl, storeId: "loja-x", op: lote, motivo: "erro", autorizadoPor: "Ana" })
    expect(posts).toBe(1)
    expect(r).toEqual({ ok: false, estornadas: 1, mensagem: "1 de 2 contas estornadas. Caixa fechado" })
  })
})
