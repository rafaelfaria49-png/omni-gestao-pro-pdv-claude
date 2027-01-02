import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { OrcamentoClienteViewV4 } from "@/lib/operacoes-v4/orcamento-cliente-view";
import { montarMensagemOrcamentoDiretoV3 } from "./orcamento-mensagem-v3";

const TERMOS_PROIBIDOS = [
  "custoV3",
  "custoUnitario",
  "pecaCusto",
  "servicoCusto",
  "lucro",
  "margem",
  "fornecedor",
  "senha",
  "credencial",
  "provaEntradaV3",
  ".payload",
  "observacoesInternas",
];

function viewBase(over: Partial<OrcamentoClienteViewV4> = {}): OrcamentoClienteViewV4 {
  return {
    loja: { nome: "RafaCell", documento: "", contato: "" },
    osNumero: "OS-0001",
    dataCriacao: "2026-12-28T10:00:00.000Z",
    validade: { validoAte: "2027-01-04T23:59:59.000Z", validoAteTexto: "04/01/2027" },
    cliente: { nome: "Rafael Faria" },
    aparelho: { marca: "Apple", modelo: "iPhone 15" },
    defeitoRelatado: "",
    itensFixosVisiveis: [],
    grupos: [],
    totais: { exato: 0 },
    ...over,
  };
}

describe("montarMensagemOrcamentoDiretoV3", () => {
  it("guard estático: não referencia nenhum termo interno proibido", () => {
    const src = readFileSync(join(__dirname, "orcamento-mensagem-v3.ts"), "utf8");
    expect(TERMOS_PROIBIDOS.filter((t) => src.includes(t))).toEqual([]);
  });

  it("exemplo canônico: Troca de tela (350/420/500) + Troca de bateria (200) mostra combinações 550 / 620 / 700 sem repetições", () => {
    const msg = montarMensagemOrcamentoDiretoV3(
      viewBase({
        itensFixosVisiveis: [
          {
            descricao: "Troca de bateria (Premium)",
            quantidade: 1,
            valorCliente: 200,
            garantiaDias: 90,
            garantiaRotulo: "90 dias (prazo legal)",
          },
        ],
        grupos: [
          {
            rotulo: "Troca de tela",
            variantes: [
              { rotulo: "Incell", valorVariante: 350, totalComOpcao: 550, garantiaDias: 90, garantiaRotulo: "90 dias (prazo legal)", selecionada: false },
              { rotulo: "Premium", valorVariante: 420, totalComOpcao: 620, garantiaDias: 90, garantiaRotulo: "90 dias (prazo legal)", selecionada: false },
              { rotulo: "Original", valorVariante: 500, totalComOpcao: 700, garantiaDias: 90, garantiaRotulo: "90 dias (prazo legal)", selecionada: false },
            ],
          },
        ],
        totais: { faixa: { min: 550, max: 700 } },
      }),
    );

    expect(msg).toContain("*Troca de tela* (escolha 1 opção):");
    expect(msg).toContain("1) *Incell* — R$ 350,00");
    expect(msg).toContain("2) *Premium* — R$ 420,00");
    expect(msg).toContain("3) *Original* — R$ 500,00");
    expect(msg).toContain("*Serviços incluídos:*");
    expect(msg).toContain("• Troca de bateria (Premium) — R$ 200,00");
    expect(msg).toContain("*Totais combinados:*");
    expect(msg).toContain("• Incell + Troca de bateria (Premium): *R$ 550,00*");
    expect(msg).toContain("• Premium + Troca de bateria (Premium): *R$ 620,00*");
    expect(msg).toContain("• Original + Troca de bateria (Premium): *R$ 700,00*");
    expect(msg).toContain("*Investimento: de R$ 550,00 a R$ 700,00*");
    expect(msg).not.toContain("_Todas as opções incluem:");
    expect(msg).not.toContain("Total com esta opção:");
  });

  it("múltiplos serviços com alternativas: identifica cada grupo com valor da própria opção e NUNCA imprime subtotal condicional enganoso", () => {
    const msg = montarMensagemOrcamentoDiretoV3(
      viewBase({
        grupos: [
          {
            rotulo: "Troca de tela",
            variantes: [
              { rotulo: "Incell", valorVariante: 350, totalComOpcao: 500, selecionada: false },
              { rotulo: "Original", valorVariante: 500, totalComOpcao: 650, selecionada: false },
            ],
          },
          {
            rotulo: "Troca de bateria",
            variantes: [
              { rotulo: "Compatível", valorVariante: 150, totalComOpcao: 500, selecionada: false },
              { rotulo: "Original", valorVariante: 250, totalComOpcao: 600, selecionada: false },
            ],
          },
        ],
        totais: { faixa: { min: 500, max: 750 } },
      }),
    );

    expect(msg).toContain("*Troca de tela* (escolha 1 opção):");
    expect(msg).toContain("1) *Incell* — R$ 350,00");
    expect(msg).toContain("2) *Original* — R$ 500,00");
    expect(msg).toContain("*Troca de bateria* (escolha 1 opção):");
    expect(msg).toContain("1) *Compatível* — R$ 150,00");
    expect(msg).toContain("2) *Original* — R$ 250,00");
    expect(msg).toContain("*Investimento estimado: de R$ 500,00 a R$ 750,00*");
    expect(msg).not.toContain("Total com esta opção:");
    expect(msg).not.toContain("*Totais combinados:*");
  });

  it("nunca renderiza opções vazias nem fallback '*Opção*'", () => {
    const msg = montarMensagemOrcamentoDiretoV3(
      viewBase({
        grupos: [
          {
            rotulo: "Troca de tela",
            variantes: [
              { rotulo: "Original", valorVariante: 500, totalComOpcao: 500, selecionada: false },
              { rotulo: "Opção", valorVariante: 0, totalComOpcao: 0, selecionada: false },
              { rotulo: "   ", valorVariante: 0, totalComOpcao: 0, selecionada: false },
            ],
          },
        ],
        totais: { exato: 500 },
      }),
    );

    expect(msg).toContain("1) *Original* — R$ 500,00");
    expect(msg).not.toContain("*Opção*");
    expect(msg).not.toContain("2)");
  });
});
