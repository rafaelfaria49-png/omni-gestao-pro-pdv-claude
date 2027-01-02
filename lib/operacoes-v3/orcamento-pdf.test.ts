import { describe, expect, it } from "vitest";
import { gerarPdfOrcamentoV3, sanitizarTextoPdfV3 } from "./orcamento-pdf";
import type { OrcamentoClienteViewV4 } from "@/lib/operacoes-v4/orcamento-cliente-view";

describe("orcamento-pdf", () => {
  it("sanitiza emojis e caracteres fora de WinAnsi preservando acentos pt-BR", () => {
    expect(sanitizarTextoPdfV3("Olá 👋 — Atenção ⭐ 2× preço")).toBe("Olá - Atenção 2x preço");
  });

  it("gera PDF válido para orçamento simples com garantia e prazo", async () => {
    const view: OrcamentoClienteViewV4 = {
      loja: { nome: "RafaCell Assistência", documento: "12.345.678/0001-90", contato: "(11) 99999-8888" },
      osNumero: "OS-0101",
      dataCriacao: "2026-12-28T12:00:00.000Z",
      dataPropostaTexto: "28/12/2026",
      validade: { validoAte: "2027-01-04T23:59:59.000Z", validoAteTexto: "04/01/2027", vencida: false },
      cliente: { nome: "Ana Paula" },
      aparelho: { marca: "Apple", modelo: "iPhone 13" },
      defeitoRelatado: "Tela trincada após queda 👋",
      itensFixosVisiveis: [
        {
          descricao: "Troca de tela OLED",
          quantidade: 1,
          valorCliente: 650,
          garantiaDias: 90,
          garantiaRotulo: "90 dias (prazo legal)",
          prazoTexto: "2 horas",
        },
        {
          descricao: "Película 3D",
          quantidade: 1,
          valorCliente: 0,
          cortesia: true,
        },
      ],
      grupos: [],
      totais: { exato: 620, desconto: 30 },
      observacoesAoCliente: "Parcelamento em até 3× sem juros ⭐",
    };

    const bytes = await gerarPdfOrcamentoV3(view);
    expect(bytes.length).toBeGreaterThan(800);
    const header = Buffer.from(bytes.slice(0, 5)).toString("ascii");
    expect(header).toBe("%PDF-");
  });

  it("gera PDF válido para orçamento com grupo de alternativas e faixa de preço", async () => {
    const view: OrcamentoClienteViewV4 = {
      loja: { nome: "RafaCell", documento: "", contato: "" },
      osNumero: "OS-0202",
      dataCriacao: "2026-12-28T12:00:00.000Z",
      validade: { politicaTexto: "Validade de 7 dias." },
      cliente: { nome: "João Silva" },
      aparelho: { marca: "Samsung", modelo: "Galaxy S22" },
      defeitoRelatado: "Display sem imagem",
      itensFixosVisiveis: [{ descricao: "Mão de obra", quantidade: 1, valorCliente: 80 }],
      grupos: [
        {
          rotulo: "Escolha a qualidade da tela",
          variantes: [
            {
              rotulo: "Incell",
              descricaoCurta: "Boa nitidez para uso diário",
              garantiaDias: 90,
              garantiaRotulo: "90 dias (prazo legal)",
              prazoTexto: "Mesmo dia",
              valorVariante: 300,
              totalComOpcao: 380,
              selecionada: false,
            },
            {
              rotulo: "Original Nacional",
              descricaoCurta: "Peça genuína com brilho máximo",
              garantiaDias: 180,
              garantiaRotulo: "Legal 90 dias + contratual 90 dias",
              prazoTexto: "2 horas",
              badge: "Recomendada",
              valorVariante: 700,
              totalComOpcao: 780,
              selecionada: false,
            },
          ],
        },
      ],
      totais: { faixa: { min: 380, max: 780 } },
    };

    const bytes = await gerarPdfOrcamentoV3(view);
    expect(Buffer.from(bytes.slice(0, 5)).toString("ascii")).toBe("%PDF-");
  });

  it("gera PDF válido com 2 grupos de alternativas e ignora opções vazias", async () => {
    const view: OrcamentoClienteViewV4 = {
      loja: { nome: "RafaCell", documento: "", contato: "" },
      osNumero: "OS-0303",
      dataCriacao: "2026-12-28T12:00:00.000Z",
      validade: { politicaTexto: "Validade de 7 dias." },
      cliente: { nome: "Lucas" },
      aparelho: { marca: "Apple", modelo: "iPhone 15" },
      defeitoRelatado: "Tela e bateria",
      itensFixosVisiveis: [],
      grupos: [
        {
          rotulo: "Troca de tela",
          variantes: [
            { rotulo: "Incell", garantiaDias: 90, valorVariante: 350, totalComOpcao: 550, selecionada: false },
            { rotulo: "Original", garantiaDias: 180, valorVariante: 500, totalComOpcao: 700, selecionada: false },
            { rotulo: "Opção", garantiaDias: 90, valorVariante: 0, totalComOpcao: 0, selecionada: false },
          ],
        },
        {
          rotulo: "Troca de bateria",
          variantes: [
            { rotulo: "Premium", garantiaDias: 90, valorVariante: 200, totalComOpcao: 550, selecionada: false },
            { rotulo: "Original", garantiaDias: 180, valorVariante: 320, totalComOpcao: 670, selecionada: false },
          ],
        },
      ],
      totais: { faixa: { min: 550, max: 820 } },
    };

    const bytes = await gerarPdfOrcamentoV3(view);
    expect(bytes.length).toBeGreaterThan(800);
    expect(Buffer.from(bytes.slice(0, 5)).toString("ascii")).toBe("%PDF-");
  });
});
