import { describe, expect, it } from "vitest"
import { centavosConsulta, saldoTituloConsulta, reaisConsulta, dataCivilConsulta, diaNoFusoConsulta, diaVencimentoConsulta, intervaloConsulta, inicioDiaConsulta, validarCompensacaoLegada, type MovimentoCompensacaoLegada } from "./query-calculo"

describe("G005 precisão e saldo restante", () => {
  it.each([[0.01,"1"],[80.20,"8020"],[1234.56,"123456"],[365.01,"36501"],[90000000000,"9000000000000"]])("representa %s exatamente", (v, c) => {
    expect(centavosConsulta(v)).toBe(BigInt(c)); expect(reaisConsulta(c)).toBe(v)
  })
  it.each([NaN,Infinity,1.001,0.0001,90000000000.01])("recusa precisão/limite %s sem arredondar", v => expect(() => centavosConsulta(v)).toThrow())
  it("recusa divergência Float/centavos", () => expect(() => centavosConsulta(20,"2001")).toThrow())
  it("parciais e estorno legados conservam eventos individuais", () => {
    const payload={historico:[{tipo:"pagamento",valor:200},{tipo:"pagamento",valor:40},{tipo:"estorno_pagamento",valor:40,refHistoricoIndex:1}]}
    expect(saldoTituloConsulta({valor:365.01,status:"parcial",payload})).toMatchObject({pago:BigInt(20000),restante:BigInt(16501)})
  })
  it("espelho JSON não duplica pagamentos estruturados", () => {
    const row={valor:365.01,status:"parcial",payload:{historico:[{tipo:"pagamento",valor:200,pagamentoId:"p1"}]},alocacoesPagamento:[{pagamentoId:"p1",valorCentavos:"20000",pagamento:{tipo:"PAGAMENTO"}}]}
    expect(saldoTituloConsulta(row).restante).toBe(BigInt(16501))
    expect(() => saldoTituloConsulta({...row,alocacoesPagamento:[]})).toThrow()
  })
  it("compensação estruturada reduz o pagamento da obrigação original", () => {
    expect(saldoTituloConsulta({valor:100,status:"parcial",alocacoesPagamento:[{pagamentoId:"p1",valorCentavos:"10000",pagamento:{tipo:"PAGAMENTO"}},{pagamentoId:"p2",valorCentavos:"2000",pagamento:{tipo:"ESTORNO"}}]})).toMatchObject({pago:BigInt(8000),restante:BigInt(2000)})
  })
  it.each([-10,200])("não mascara histórico inválido %s", v => expect(()=>saldoTituloConsulta({valor:100,status:"parcial",payload:{historico:[{tipo:"pagamento",valor:v}]}})).toThrow())
  it("posição quitada legada sem histórico não inventa movimento de caixa", () => expect(saldoTituloConsulta({valor:365.01,status:"pago"}).restante).toBe(BigInt(0)))
  it("parcial sem cobertura exige revisão", () => expect(()=>saldoTituloConsulta({valor:365.01,status:"parcial"})).toThrow())
  it("estorno legado sem vínculo individual exige revisão", () => expect(()=>saldoTituloConsulta({valor:100,status:"parcial",payload:{historico:[{tipo:"pagamento",valor:80},{tipo:"estorno_pagamento",valor:20}]}})).toThrow())
  it("cancelamento/inativação não deixam dívida exigível", () => expect(saldoTituloConsulta({valor:100,status:"pendente",ativo:false}).restante).toBe(BigInt(0)))
})
describe("G005 datas civis e IANA", () => {
  it.each([
    ["20/12/2026", "2026-12-20"], [" 2026-12-20 ", "2026-12-20"],
    ["2026-12-20T00:00:00.000Z", "2026-12-20"], ["2026-12-20T00:00:00", "2026-12-20"],
    ["2026-12-27T04:57:13.344Z", "2026-12-27"], ["2026-12-27T01:10:00.000Z", "2026-12-26"],
  ])("vencimento %s vira o dia %s da loja", (v, dia) => expect(diaVencimentoConsulta(v)).toBe(dia))
  it.each(["", "a combinar", "2026-13-40", "2026-13-40T10:00:00Z"])("vencimento ilegível %s volta como estava", v => expect(diaVencimentoConsulta(v)).toBe(v))
  it.each(["2026-02-30","2026-13-01","00/10/2026","20/20/2026","ontem",""])("recusa data %s", d => expect(()=>dataCivilConsulta(d)).toThrow())
  it("preserva dia civil e fronteira de mês SP, independente do timezone do host", () => {
    expect(dataCivilConsulta("30/09/2026")).toBe("2026-09-30")
    expect(diaNoFusoConsulta(new Date("2026-10-01T02:59:00Z"))).toBe("2026-09-30")
    expect(diaNoFusoConsulta(new Date("2026-10-01T03:01:00Z"))).toBe("2026-10-01")
    expect(intervaloConsulta("2026-09-01","2026-09-30")).toEqual({gte:new Date("2026-09-01T03:00:00Z"),lt:new Date("2026-10-01T03:00:00Z")})
  })
  it("intervalo é semiaberto e não depende de UTC como data da loja", () => expect(intervaloConsulta("2026-10-01","2026-10-01").lt.toISOString()).toBe("2026-10-02T03:00:00.000Z"))
  it("trata início civil histórico com horário de verão", () => expect(inicioDiaConsulta("2018-11-04").toISOString()).toBe("2018-11-04T03:00:00.000Z"))
  it("recusa período invertido e timezone inválido", () => {
    expect(()=>intervaloConsulta("2026-10-02","2026-10-01")).toThrow()
    expect(()=>inicioDiaConsulta("2026-10-01","invalido")).toThrow()
  })
  it("virada UTC (00:00Z) vs virada brasileira (03:00Z) em America/Sao_Paulo: regressão determinística", () => {
    // 2026-11-28T00:00:00Z = 2026-11-27 21:00 BRT; 2026-11-28T03:00:00Z = 2026-11-28 00:00 BRT
    const viradaUtc = new Date("2026-11-28T00:00:00.000Z")
    const incidenteCi = new Date("2026-11-28T01:11:21.000Z")
    const ultimoMsBr = new Date("2026-11-28T02:59:59.999Z")
    const viradaBr = new Date("2026-11-28T03:00:00.000Z")

    expect(diaNoFusoConsulta(viradaUtc)).toBe("2026-11-27")
    expect(diaNoFusoConsulta(incidenteCi)).toBe("2026-11-27")
    expect(diaNoFusoConsulta(ultimoMsBr)).toBe("2026-11-27")
    expect(diaNoFusoConsulta(viradaBr)).toBe("2026-11-28")

    const dia27 = intervaloConsulta("2026-11-27", "2026-11-27")
    const dia28 = intervaloConsulta("2026-11-28", "2026-11-28")
    const contem = (iv: { gte: Date; lt: Date }, d: Date) => d.getTime() >= iv.gte.getTime() && d.getTime() < iv.lt.getTime()

    expect(contem(dia27, viradaUtc)).toBe(true)
    expect(contem(dia27, incidenteCi)).toBe(true)
    expect(contem(dia27, ultimoMsBr)).toBe(true)
    expect(contem(dia27, viradaBr)).toBe(false)

    expect(contem(dia28, viradaUtc)).toBe(false)
    expect(contem(dia28, incidenteCi)).toBe(false)
    expect(contem(dia28, ultimoMsBr)).toBe(false)
    expect(contem(dia28, viradaBr)).toBe(true)

    // Virada de mês e ano entre 00:00Z e 03:00Z
    expect(diaNoFusoConsulta(new Date("2026-12-01T00:00:00.000Z"))).toBe("2026-11-30")
    expect(diaNoFusoConsulta(new Date("2026-12-01T02:59:59.999Z"))).toBe("2026-11-30")
    expect(diaNoFusoConsulta(new Date("2026-12-01T03:00:00.000Z"))).toBe("2026-12-01")
    expect(diaNoFusoConsulta(new Date("2027-01-01T00:00:00.000Z"))).toBe("2026-12-31")
    expect(diaNoFusoConsulta(new Date("2027-01-01T03:00:00.000Z"))).toBe("2027-01-01")
  })
})

describe("G005 compensação legada com devolução PDV e múltiplos recebimentos parciais", () => {
  const mk = (
    id: string,
    tipo: "entrada" | "saida",
    origem: string,
    referenciaId: string | null,
  ): MovimentoCompensacaoLegada => ({
    id,
    tipo,
    origem,
    referenciaId,
    compensaMovimentacaoId: null,
    ehTransferencia: origem === "transferencia",
    ehEstornoPagar: origem === "estorno_pagar",
    ehEstornoReceber: origem === "estorno_receber",
    ehDevolucaoPdv: origem === "devolucao_pdv",
  })

  it("aceita devolucao_pdv cujo devolucaoVenda.id resolve para vendaLocalId com lastro suficiente", () => {
    const venda = mk("m-venda", "entrada", "venda", "VDA-2026-0005")
    const devol = mk("m-dev", "saida", "devolucao_pdv", "dev-id-1")
    const valores = new Map([["m-venda", BigInt(6000)], ["m-dev", BigInt(6000)]])
    const devRef = new Map([["dev-id-1", "VDA-2026-0005"]])
    expect(() => validarCompensacaoLegada(devol, [venda, devol], valores, new Map(), devRef)).not.toThrow()
  })

  it("aceita estorno_receber sobre título que possui múltiplos recebimentos (receber_parcial + receber)", () => {
    const r1 = mk("m-r1", "entrada", "receber_parcial", "tit-1")
    const est = mk("m-est", "saida", "estorno_receber", "tit-1")
    const r2 = mk("m-r2", "entrada", "receber", "tit-1")
    const valores = new Map([["m-r1", BigInt(11010)], ["m-est", BigInt(11010)], ["m-r2", BigInt(14990)]])
    expect(() => validarCompensacaoLegada(est, [r1, est, r2], valores, new Map(), new Map())).not.toThrow()
  })

  it("recusa estorno/devolução sem lastro no ledger (fail-closed)", () => {
    const devol = mk("m-dev-orfa", "saida", "devolucao_pdv", "dev-orfa")
    const valores = new Map([["m-dev-orfa", BigInt(6000)]])
    expect(() => validarCompensacaoLegada(devol, [devol], valores, new Map(), new Map())).toThrow("Não foi possível apurar os dados financeiros com segurança.")
  })

  it("recusa estorno acumulado acima do lastro (fail-closed)", () => {
    const venda = mk("m-venda", "entrada", "venda", "VDA-2026-0005")
    const d1 = mk("m-dev1", "saida", "devolucao_pdv", "dev-1")
    const d2 = mk("m-dev2", "saida", "devolucao_pdv", "dev-2")
    const valores = new Map([["m-venda", BigInt(6000)], ["m-dev1", BigInt(4000)], ["m-dev2", BigInt(3000)]])
    const devRef = new Map([["dev-1", "VDA-2026-0005"], ["dev-2", "VDA-2026-0005"]])
    expect(() => validarCompensacaoLegada(d2, [venda, d1, d2], valores, new Map(), devRef)).toThrow("Não foi possível apurar os dados financeiros com segurança.")
  })

  it("recusa combinação de compensação estruturada + estorno legado acima do lastro", () => {
    const r1 = mk("m-r1", "entrada", "receber", "tit-2")
    const est = mk("m-est", "saida", "estorno_receber", "tit-2")
    const valores = new Map([["m-r1", BigInt(10000)], ["m-est", BigInt(6000)]])
    const compensacoes = new Map([["m-r1", BigInt(5000)]])
    expect(() => validarCompensacaoLegada(est, [r1, est], valores, compensacoes, new Map())).toThrow("Não foi possível apurar os dados financeiros com segurança.")
  })

  it("aceita estorno_pagar sobre título com múltiplos pagamentos parciais dentro do lastro", () => {
    const p1 = mk("m-p1", "saida", "pagar", "pag-1")
    const p2 = mk("m-p2", "saida", "pagar", "pag-1")
    const est = mk("m-ep", "entrada", "estorno_pagar", "pag-1")
    const valores = new Map([["m-p1", BigInt(5000)], ["m-p2", BigInt(7000)], ["m-ep", BigInt(5000)]])
    expect(() => validarCompensacaoLegada(est, [p1, p2, est], valores, new Map(), new Map())).not.toThrow()
  })
})
