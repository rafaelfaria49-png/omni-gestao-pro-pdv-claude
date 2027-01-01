import { describe, expect, it } from "vitest";
import type { OrdemServico } from "@/types/os";
import { aprovacaoDaOSV3, dataCurtaV3, deixouJuntoV3, faltaParaPrazoV3, passosDaOSV3, pendenciasDaOSV3, propostaDaOSV3, recebimentosDaOSV3, textoDoEventoV3 } from "./os-abas-model";

const ANO = new Date().getFullYear();
const ev = (tipo: string, criadoEm: string, metadata?: Record<string, unknown>) => ({ id: `${tipo}-${criadoEm}`, tipo, autor: "Ana", autorTipo: "usuario", conteudo: "", criadoEm, metadata });
const os = (status: string, extra: Record<string, unknown> = {}) =>
  ({ id: "os-1", codigo: "OS-1", status, operacaoStatusV3: status, criadoEm: `${ANO}-12-26T12:40:00Z`, equipamento: {}, timeline: [], ...extra }) as unknown as OrdemServico;
const estados = (o: OrdemServico) => passosDaOSV3(o).map((p) => p.estado[0]).join("");

describe("caminho da O.S.", () => {
  it("acende os 7 passos visuais incluindo Recebimento entre Pronta e Entregue", () => {
    expect(passosDaOSV3(os("aberta")).map((p) => p.id)).toEqual([
      "aberta",
      "diagnostico",
      "aprovada",
      "em_execucao",
      "pronta",
      "recebimento",
      "entregue",
    ]);
    expect(estados(os("aberta"))).toBe("affffff");
    expect(estados(os("aguardando_aprovacao"))).toBe("fafffff");
    expect(estados(os("em_execucao"))).toBe("fffafff");
    expect(estados(os("pronta"))).toBe("ffffaff");
    expect(estados(os("recebida"))).toBe("fffffaf");
    expect(estados(os("entregue"))).toBe("fffffff");
  });

  it("data só aparece com registro real; prazo aparece no passo Pronta e situação real em Recebimento", () => {
    const o = os("em_execucao", {
      sla: { prazo: `${ANO}-12-29T21:00:00Z` },
      orcamento: { id: "o1", status: "aprovado", servicos: [], pecas: [], desconto: 0, total: 280 },
      timeline: [ev("servico_iniciado", `${ANO}-12-26T17:02:00Z`)],
    });
    const [aberta, diagnostico, , execucao, pronta, recebimento, entregue] = passosDaOSV3(o);
    expect(aberta.detalhe).toBe("26/12, 09:40");
    expect(diagnostico).toMatchObject({ estado: "feito", detalhe: "" });
    expect(execucao.detalhe).toBe("desde 26/12, 14:02");
    expect(pronta.detalhe).toBe("prazo 29/12, 18:00");
    expect(recebimento).toMatchObject({ id: "recebimento", estado: "falta", detalhe: "" });
    expect(entregue.detalhe).toBe("");

    const prontaPendente = os("pronta", {
      orcamento: { id: "o1b", status: "aprovado", servicos: [{ id: "s1", descricao: "Tela", valor: 280 }], pecas: [], desconto: 0, total: 280 },
    });
    expect(passosDaOSV3(prontaPendente)[5]).toMatchObject({ id: "recebimento", estado: "falta", detalhe: "pendente" });

    const prontaParcial = os("pronta", {
      orcamento: { id: "o1c", status: "aprovado", servicos: [], pecas: [], desconto: 0, total: 280 },
      pagamentoV3: { status: "parcial", total: 280, recebido: 100, saldo: 180 },
    });
    expect(passosDaOSV3(prontaParcial)[5]).toMatchObject({ id: "recebimento", estado: "falta", detalhe: "parcial" });

    const quitada = os("recebida", {
      orcamento: { id: "o2", status: "aprovado", servicos: [], pecas: [], desconto: 0, total: 280 },
      pagamentoV3: { status: "quitado", total: 280, recebido: 280, saldo: 0 },
      timeline: [ev("operacao_cobranca_gerada", `${ANO}-12-29T18:10:00Z`)],
    });
    expect(passosDaOSV3(quitada)[5]).toMatchObject({ id: "recebimento", estado: "atual", detalhe: "29/12, 15:10" });
  });

  it("prazo combinado só pelo dia não inventa horário", () => {
    const o = os("aberta", { aberturaV3: { recepcao: { previsaoEntrega: `${ANO}-12-29T15:00:00.000Z`, previsaoEntregaMeta: { precisao: "dia", dia: `${ANO}-12-29` } } } });
    expect(passosDaOSV3(o)[4]!.detalhe).toBe("prazo 29/12");
  });

  it("cancelada não tem passo atual e só acende o que aconteceu", () => {
    const passos = passosDaOSV3(os("cancelada", { timeline: [ev("diagnostico_registrado", `${ANO}-12-26T13:00:00Z`)] }));
    expect(passos.map((p) => p.estado)).toEqual(["feito", "feito", "falta", "falta", "falta", "falta", "falta"]);
  });

  it("mostra o ano quando não é o atual", () => {
    expect(dataCurtaV3(`${ANO - 1}-10-03T13:00:00Z`, true)).toBe(`03/10/${ANO - 1}`);
    expect(dataCurtaV3("sem data")).toBe("");
  });
});

describe("falta fazer", () => {
  const ids = (o: OrdemServico, saldo = 0) => pendenciasDaOSV3(o, saldo).map((p) => p.id);

  it("cobra lista, foto e assinatura enquanto o conserto não terminou e aponta receber para aba recebimento", () => {
    expect(ids(os("em_execucao"), 280)).toEqual(["lista", "foto", "assinatura", "receber"]);
    const pPronta = pendenciasDaOSV3(os("pronta"), 280);
    expect(pPronta.map((p) => p.id)).toEqual(["receber"]);
    expect(pPronta[0]?.aba).toBe("recebimento");
    expect(ids(os("cancelada"), 280)).toEqual([]);
  });

  it("some o que já foi feito", () => {
    const o = os("aprovado", {
      checklist: [{ id: "liga", label: "Liga", estado: "ok" }],
      provaEntradaV3: { versao: 1, criadoEm: "x", fotos: [{ id: "f", categoria: "frontal", dataUrl: "data:image/jpeg;base64,AA", criadoEm: "x" }], assinaturaCliente: { dataUrl: "data:image/png;base64,AA", em: "x" } },
    });
    expect(ids(o)).toEqual([]);
  });

  it("pede o orçamento e depois a resposta do cliente; antes de aprovar não cobra saldo", () => {
    expect(ids(os("diagnostico"), 100)).toContain("orcamento");
    expect(ids(os("aguardando_aprovacao"), 100)).toEqual(["lista", "foto", "assinatura", "orcamento"]);
  });
});

describe("orçamento recusado", () => {
  const recusada = (status: string) => os(status, { orcamento: { id: "o", status: "recusado", servicos: [{ id: "s", descricao: "Tela", valor: 180 }], pecas: [], desconto: 0, total: 180 } });
  it("só falta devolver o aparelho, em qualquer etapa, e o valor recusado nunca vira saldo", () => {
    for (const s of ["diagnostico", "aguardando_aprovacao", "aprovado", "pronta"]) {
      expect(pendenciasDaOSV3(recusada(s), 180).map((p) => [p.id, p.aba]), s).toEqual([["devolver", "entrega"]]);
      expect(propostaDaOSV3(recusada(s), 0), s).toBe("recusada");
    }
    for (const s of ["entregue", "cancelada"]) expect(pendenciasDaOSV3(recusada(s), 0), s).toEqual([]);
  });
});

describe("quanto falta para o prazo", () => {
  const agora = new Date("2026-12-27T12:00:00Z");
  const com = (prazo: string, status = "em_execucao") => faltaParaPrazoV3(os(status, { sla: { prazo } }), agora);
  it("conta em dias ou horas e avisa atraso", () => {
    expect(com("2026-12-29T21:00:00Z")).toEqual({ texto: "2 dias", atrasado: false });
    expect(com("2026-12-27T13:30:00Z").texto).toBe("1 hora");
    expect(com("2026-12-26T10:00:00Z")).toEqual({ texto: "atrasado há 1 dia", atrasado: true });
    expect(com("2026-12-26T10:00:00Z", "entregue").texto).toBe("");
  });
});

describe("leituras do resumo e de valores", () => {
  it("junta o acessório marcado com o que foi escrito à mão, sem repetir", () => {
    const o = os("aberta", { equipamento: { acessorios: ["Capinha azul", "Caneta"] }, provaEntradaV3: { versao: 1, criadoEm: "x", acessorios: [{ id: "chip", presente: true }, { id: "capinha", presente: true }] } });
    expect(deixouJuntoV3(o)).toEqual(["Chip", "Capinha", "Caneta"]);
  });

  it("lista cada recebimento só quando a soma bate com o recebido", () => {
    const pagou = (valor: number, em: string) => ev("operacao_cobranca_gerada", em, { comprovante: { formas: [{ label: "PIX", valor }] } });
    const o = os("em_execucao", { timeline: [pagou(100, `${ANO}-12-26T14:20:00Z`), pagou(50, `${ANO}-12-27T14:20:00Z`)] });
    expect(recebimentosDaOSV3(o, 150).map((r) => [r.label, r.valor])).toEqual([["Pix, 26/12, 11:20", 100], ["Pix, 27/12, 11:20", 50]]);
    expect(recebimentosDaOSV3(o, 100)).toEqual([{ id: "total", label: "Já recebido", valor: 100 }]);
    expect(recebimentosDaOSV3(o, 0)).toEqual([]);
  });

  it("conta o recebimento em uma frase e acerta o valor escrito com ponto", () => {
    const limpo = (t: string) => t.replace(/\u00a0/g, " ");
    const pago = { tipo: "operacao_cobranca_gerada", conteudo: "x", metadata: { comprovante: { formas: [{ forma: "pix", label: "PIX", valor: 100 }, { forma: "dinheiro", label: "Dinheiro", valor: 50 }], saldoRestante: 1198.8 } } };
    expect(limpo(textoDoEventoV3(pago))).toBe("Recebeu R$ 100,00 no Pix e R$ 50,00 em dinheiro, falta R$ 1.198,80");
    expect(limpo(textoDoEventoV3({ tipo: "outro", conteudo: "Estorno de R$ 1198.80, saldo R$ 1,20." }))).toBe("Estorno de R$ 1.198,80, saldo R$ 1,20.");
  });

  it("entrada lançada depois mostra o dia em que o aparelho entrou, sem horário inventado", () => {
    const o = os("aberta", { criadoEm: `${ANO}-12-27T15:00:00.000Z`, aberturaV3: { recepcao: { dataEntrada: `${ANO}-12-20T15:00:00.000Z`, dataEntradaMeta: { precisao: "dia", dia: `${ANO}-12-20` } } } });
    expect(passosDaOSV3(o)[0]).toMatchObject({ id: "aberta", detalhe: "20/12" });
  });

  it("valor ainda sem resposta do cliente é proposta, não dívida", () => {
    const proposta = (status: string, operacaoStatusV3: string) => ({ id: "1", status: operacaoStatusV3, operacaoStatusV3, orcamento: { id: "o", status, servicos: [], pecas: [], desconto: 0, total: 90 } }) as unknown as OrdemServico;
    expect(propostaDaOSV3(proposta("enviado", "diagnostico"), 0)).toBe("aberta");
    expect(propostaDaOSV3(proposta("recusado", "diagnostico"), 0)).toBe("recusada");
    expect(propostaDaOSV3(proposta("enviado", "diagnostico"), 50)).toBeNull();
    expect(propostaDaOSV3(proposta("aprovado", "aprovado"), 0)).toBeNull();
  });

  it("aprovação vem do registro mais recente", () => {
    expect(aprovacaoDaOSV3(os("aprovado", { timeline: [ev("orcamento_aprovado", `${ANO}-12-26T14:15:00Z`)] }))).toEqual({ em: "26/12, 11:15", por: "Ana" });
    expect(aprovacaoDaOSV3(os("aprovado"))).toBeNull();
  });
});
