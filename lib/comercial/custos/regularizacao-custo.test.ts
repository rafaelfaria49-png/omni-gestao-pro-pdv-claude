import { describe, expect, it } from "vitest"
import { parseRegularizacaoCusto } from "./regularizacao-custo"
import { ORIENTACAO_RECUSA_CUSTO, orientarRecusaCusto } from "./orientacao-recusas"

const base = { operationId: "reg_custo_qa_1", valorCentavos: 25_000, justificativa: "Nota fiscal localizada no arquivo", evidencia: { tipo: "nota_fiscal", numero: "NF-1" } }

describe("regularização de custo desconhecido — validação pura", () => {
  it("aceita evidência + valor em centavos + justificativa", () => {
    expect(parseRegularizacaoCusto(base)).toEqual({
      ok: true,
      input: { operationId: "reg_custo_qa_1", valorCentavos: 25_000, justificativa: base.justificativa, evidencia: { tipo: "nota_fiscal", numero: "NF-1", contaPagarTituloId: null, descricao: "" } },
    })
  })

  it("recusa sem evidência, sem número, título ausente, valor não inteiro/zero e justificativa curta", () => {
    expect(parseRegularizacaoCusto({ ...base, evidencia: undefined })).toMatchObject({ ok: false, code: "EVIDENCIA_OBRIGATORIA" })
    expect(parseRegularizacaoCusto({ ...base, evidencia: { tipo: "recibo", numero: " " } })).toMatchObject({ ok: false, code: "EVIDENCIA_OBRIGATORIA", field: "evidencia.numero" })
    expect(parseRegularizacaoCusto({ ...base, evidencia: { tipo: "conta_pagar" } })).toMatchObject({ ok: false, field: "evidencia.contaPagarTituloId" })
    expect(parseRegularizacaoCusto({ ...base, evidencia: { tipo: "palpite", numero: "x" } })).toMatchObject({ ok: false, field: "evidencia.tipo" })
    expect(parseRegularizacaoCusto({ ...base, valorCentavos: 0 })).toMatchObject({ ok: false, code: "VALOR_OBRIGATORIO" })
    expect(parseRegularizacaoCusto({ ...base, valorCentavos: 10.5 })).toMatchObject({ ok: false, code: "VALOR_OBRIGATORIO" })
    expect(parseRegularizacaoCusto({ ...base, justificativa: "curta" })).toMatchObject({ ok: false, code: "JUSTIFICATIVA_OBRIGATORIA" })
    expect(parseRegularizacaoCusto({ ...base, operationId: "x" })).toMatchObject({ ok: false, code: "OPERACAO_INVALIDA" })
  })

  it("produto usa o valor UNITÁRIO", () => {
    const { valorCentavos: _v, ...semValor } = base
    expect(parseRegularizacaoCusto({ ...semValor, valorUnitarioCentavos: 800 }, "valorUnitarioCentavos")).toMatchObject({ ok: true, input: { valorCentavos: 800 } })
    expect(parseRegularizacaoCusto(semValor, "valorUnitarioCentavos")).toMatchObject({ ok: false, field: "valorUnitarioCentavos" })
  })
})

describe("recusa de reversão de custo — orientação acionável", () => {
  it("mantém o código e acrescenta o próximo passo uma única vez", () => {
    const f = { ok: false as const, status: 409, code: "CUSTO_JA_CONGELADO", message: "A unidade já foi vendida: o custo histórico da venda não é alterado." }
    const r = orientarRecusaCusto(f)
    expect(r.code).toBe("CUSTO_JA_CONGELADO")
    expect(r.message).toBe(`${f.message} ${ORIENTACAO_RECUSA_CUSTO.CUSTO_JA_CONGELADO}`)
    expect(r.message).toContain("Próximo passo")
    expect(orientarRecusaCusto(r)).toEqual(r)
  })
  it("sucesso e outras recusas passam intactos", () => {
    const sucesso = { ok: true as const, replay: false }
    expect(orientarRecusaCusto(sucesso)).toBe(sucesso)
    const outra = { ok: false as const, code: "MOTIVO_OBRIGATORIO", message: "Informe o motivo." }
    expect(orientarRecusaCusto(outra)).toBe(outra)
  })
})
