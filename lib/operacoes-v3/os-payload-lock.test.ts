// OPS-V3-CRITICAL-INTEGRITY-HARDENING-A1-001 (F04) — o patch genérico (`updateOSPayload`)
// nunca troca estado de domínio que só o servidor grava. Antes da correção só
// `pagamentoV3`/`aPrazoV3`/`recebimentoMistoRecusasV3`/`termosGarantiaV3` eram removidos:
// um perfil com `editarOs` forjava `entregaSemCobrancaV3` (dispensa de cobrança na entrega),
// `operacaoStatusV3` (status autoritativo) ou `estoqueConsumido` (marcador de baixa).

import { describe, expect, it } from "vitest";
import { campoDoServidorNoPatchGenericoV3, semCamposFinanceirosDoServidorV3 } from "./os-payload-lock";

const FORJADOS = {
  pagamentoV3: { status: "pago" },
  aPrazoV3: { valor: 1 },
  recebimentoMistoRecusasV3: [],
  termosGarantiaV3: { dias: 999 },
  entregaSemCobrancaV3: { autorizadoPor: "forjado", motivo: "x", em: "2026-01-01T00:00:00Z" },
  operacaoStatusV3: "entregue",
  entregaV3: { entregueEm: "2026-01-01T00:00:00Z" },
  confirmacaoRecebimentoPendenteV3: null,
  recebimentoImediatoRecusasV3: [],
  edicoesCompletasV3: [],
  atendimentoRapidoV3: { operacaoId: "forjado" },
  comercialV4: { aprovado: true },
  estoqueConsumido: true,
  estoqueMovimentos: [],
};

const LEGITIMOS = {
  defeitoRelatado: "Tela trincada",
  observacoes: "cliente aguarda",
  tecnico: "Ana",
  status: "Em reparo",
  operacaoStatus: "em_execucao",
  checklist: [{ item: "liga", ok: true }],
  estoque: "campo sem prefixo de marcador",
};

describe("A1-001 · F04 · patch genérico não troca estado do servidor", () => {
  it("remove todo campo de domínio V3/V4 e todo marcador de estoque forjado", () => {
    const limpo = semCamposFinanceirosDoServidorV3({ ...LEGITIMOS, ...FORJADOS }) as Record<string, unknown>;
    for (const campo of Object.keys(FORJADOS)) expect(limpo, campo).not.toHaveProperty(campo);
  });

  it("preserva os campos operacionais legítimos do patch", () => {
    const limpo = semCamposFinanceirosDoServidorV3({ ...LEGITIMOS, ...FORJADOS });
    expect(limpo).toEqual(LEGITIMOS);
  });

  it("aberturaV3 continua no merge guardado: campos novos entram, garantias do servidor não são trocadas", () => {
    const current = { aberturaV3: { canal: "balcao", garantiaPrevista: { dias: 90 } } };
    const limpo = semCamposFinanceirosDoServidorV3(
      { aberturaV3: { prioridade: "alta", garantiaPrevista: { dias: 999 }, garantiasServicosV3: [{ dias: 999 }] } },
      current,
    ) as { aberturaV3: Record<string, unknown> };
    expect(limpo.aberturaV3).toEqual({ canal: "balcao", prioridade: "alta", garantiaPrevista: { dias: 90 } });
  });

  it("classificador: sufixo V<n> e prefixo estoque<Maiúscula> são do servidor; aberturaV3 não", () => {
    expect(campoDoServidorNoPatchGenericoV3("entregaSemCobrancaV3")).toBe(true);
    expect(campoDoServidorNoPatchGenericoV3("comercialV4")).toBe(true);
    expect(campoDoServidorNoPatchGenericoV3("estoqueConsumido")).toBe(true);
    expect(campoDoServidorNoPatchGenericoV3("aberturaV3")).toBe(false);
    expect(campoDoServidorNoPatchGenericoV3("estoque")).toBe(false);
    expect(campoDoServidorNoPatchGenericoV3("observacoes")).toBe(false);
  });

  it("não altera o objeto recebido", () => {
    const patch = { ...FORJADOS, observacoes: "x" };
    semCamposFinanceirosDoServidorV3(patch);
    expect(patch).toHaveProperty("entregaSemCobrancaV3");
  });
});
