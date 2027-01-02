import { describe, expect, it } from "vitest";
import type { OrdemServico } from "@/types/os";
import { agruparPorOrcamento, isAtrasada, isEmRisco, orcamentoStatusDe, pagamentoEstado } from "./os-derive";

const DIA = 86_400_000;
const daqui = (ms: number) => new Date(Date.now() + ms).toISOString();
const os = (p: Record<string, unknown>) => ({ id: "os-1", status: "aberta", ...p }) as unknown as OrdemServico;
const previa = { id: "orc_1", status: "aprovado", sintetizado: true, total: 300, pecas: [], servicos: [] };
const real = (status: string, extra: Record<string, unknown> = {}) => ({ ...previa, status, sintetizado: false, ...extra });

describe("situação do orçamento", () => {
  it("prévia montada pelo sistema não é aprovação: orçamento novo fica em rascunho", () => {
    expect(orcamentoStatusDe(os({ orcamento: previa }))).toBe("rascunho");
    expect(orcamentoStatusDe(os({ status: "aguardando_aprovacao", orcamento: previa }))).toBe("rascunho");
  });

  it("prévia conta como aprovada quando a própria OS já andou, e some quando ela foi cancelada", () => {
    for (const status of ["aprovado", "em_execucao", "aguardando_peca", "pronta", "entregue"]) {
      expect(orcamentoStatusDe(os({ status, orcamento: previa })), status).toBe("aprovado");
    }
    expect(orcamentoStatusDe(os({ status: "cancelada", orcamento: previa }))).toBe("sem-orcamento");
  });

  it("orçamento registrado vale pelo que foi gravado, com a validade vencida", () => {
    expect(orcamentoStatusDe(os({ orcamento: real("aprovado") }))).toBe("aprovado");
    expect(orcamentoStatusDe(os({ status: "pronta", orcamento: real("recusado") }))).toBe("recusado");
    expect(orcamentoStatusDe(os({ orcamento: real("enviado", { validoAte: "2020-01-01T00:00:00Z" }) }))).toBe("expirado");
    expect(orcamentoStatusDe(os({}))).toBe("sem-orcamento");
  });

  it("respeita a situação comercial de quem ainda não virou OS", () => {
    const comercialV4 = (statusComercial: string) => ({ tipo: "orcamento_pre_os", statusComercial });
    expect(orcamentoStatusDe(os({ orcamento: previa, comercialV4: comercialV4("enviado") }))).toBe("enviado");
    expect(orcamentoStatusDe(os({ orcamento: previa, comercialV4: comercialV4("aprovado") }))).toBe("aprovado");
    expect(orcamentoStatusDe(os({ orcamento: previa, comercialV4: comercialV4("vencido") }))).toBe("expirado");
  });

  it("cada OS cai em um grupo só", () => {
    const g = agruparPorOrcamento([os({ orcamento: previa }), os({ orcamento: real("aprovado") }), os({})]);
    expect([g.rascunho.length, g.aprovado.length, g["sem-orcamento"].length]).toEqual([1, 1, 1]);
  });
});

describe("pagamento da O.S.", () => {
  const espelho = (total: number, recebido: number) => ({ orcamento: real("aprovado"), pagamentoV3: { total, recebido } });

  it("segue o que foi recebido, com os mesmos nomes em todas as telas", () => {
    expect(pagamentoEstado(os(espelho(300, 300)))).toBe("quitado");
    expect(pagamentoEstado(os(espelho(300, 100)))).toBe("parcial");
    expect(pagamentoEstado(os(espelho(300, 0)))).toBe("aberto");
    expect(pagamentoEstado(os({}))).toBe("sem-cobranca");
  });

  it("O.S. cancelada só não tem cobrança quando nada foi recebido", () => {
    expect(pagamentoEstado(os({ status: "cancelada", ...espelho(300, 0) }))).toBe("sem-cobranca");
    expect(pagamentoEstado(os({ status: "cancelada", ...espelho(300, 100) }))).toBe("parcial");
  });
});

describe("O.S. atrasada", () => {
  it("prazo vencido é atraso mesmo com o SLA gravado como ok", () => {
    const vencida = os({ sla: { prazo: daqui(-DIA), status: "ok" } });
    expect([isAtrasada(vencida), isEmRisco(vencida)]).toEqual([true, false]);
  });

  it("entregue ou cancelada nunca está atrasada; prazo chegando é risco", () => {
    for (const status of ["entregue", "cancelada"]) expect(isAtrasada(os({ status, sla: { prazo: daqui(-DIA), status: "estourado" } }))).toBe(false);
    expect(isEmRisco(os({ sla: { prazo: daqui(DIA / 2), status: "ok" } }))).toBe(true);
    expect(isEmRisco(os({ sla: { prazo: daqui(5 * DIA), status: "ok" } }))).toBe(false);
  });

  it("orçamento sem resposta não atrasa pelo prazo automático; com previsão combinada ou já em conserto, atrasa", () => {
    const comercialV4 = { tipo: "orcamento_pre_os", statusComercial: "rascunho" };
    const sla = { prazo: daqui(-DIA), status: "ok", origemV3: "automatico" };
    expect(isAtrasada(os({ comercialV4, sla }))).toBe(false);
    expect(isAtrasada(os({ comercialV4, sla: { ...sla, origemV3: "informada" } }))).toBe(true);
    expect(isAtrasada(os({ status: "em_execucao", comercialV4, sla }))).toBe(true);
    expect(isAtrasada(os({ sla }))).toBe(true);
  });

  it("OS antiga sem prazo gravado não vira atrasada por causa da última alteração", () => {
    const ultimaAlteracao = daqui(-3 * DIA);
    expect(isAtrasada(os({ atualizadoEm: ultimaAlteracao, sla: { prazo: ultimaAlteracao, status: "ok" } }))).toBe(false);
  });
});
