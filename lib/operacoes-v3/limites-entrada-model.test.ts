import { describe, expect, it } from "vitest";
import {
  LIMITES_ENTRADA_V3 as L,
  checklistEntradaSchemaV3,
  checklistTecnicoSchemaV3,
  diagnosticoSchemaV3,
  exigirEntradaValidaV3,
  salvarOrcamentoSchemaV3,
  senhaAcessoriosSchemaV3,
  tecnicoSchemaV3,
} from "./limites-entrada-model";

const longo = (n: number) => "x".repeat(n);

describe("F18b · limites de entrada das actions da V3", () => {
  it("aceita o uso real das telas (inclusive campos ausentes/nulos que a action já trata)", () => {
    expect(() =>
      exigirEntradaValidaV3(checklistEntradaSchemaV3, [{ id: "liga", label: "Liga", estado: "ok" }], "checklist"),
    ).not.toThrow();
    expect(() => exigirEntradaValidaV3(senhaAcessoriosSchemaV3, { senha: "1234", senhaTipo: "numerica", acessorios: ["Capa"] }, "senha")).not.toThrow();
    expect(() => exigirEntradaValidaV3(senhaAcessoriosSchemaV3, { senha: null, senhaTipo: "numerica", acessorios: null }, "senha")).not.toThrow();
    expect(() => exigirEntradaValidaV3(diagnosticoSchemaV3, { inicial: "Não liga", final: "", causa: "", solucao: "" }, "diag")).not.toThrow();
    expect(() => exigirEntradaValidaV3(diagnosticoSchemaV3, {}, "diag")).not.toThrow();
    expect(() => exigirEntradaValidaV3(tecnicoSchemaV3, null, "técnico")).not.toThrow();
    expect(() => exigirEntradaValidaV3(tecnicoSchemaV3, { nome: "Ana", id: "tec-ana" }, "técnico")).not.toThrow();
    expect(() => exigirEntradaValidaV3(checklistTecnicoSchemaV3, [{ id: "c1", label: "Teste", ok: true }], "chk")).not.toThrow();
    expect(() =>
      exigirEntradaValidaV3(
        salvarOrcamentoSchemaV3,
        {
          servicos: [{ id: "s1", descricao: "Troca de tela", valor: 350, desconto: 0, termoGarantia: longo(5000) }],
          pecas: [{ id: "p1", nome: "Tela", quantidade: 1, valorUnitario: 200 }],
          desconto: 0,
          observacao: "Cliente ciente",
          gruposV3: [],
        },
        "orçamento",
      ),
    ).not.toThrow();
    // Orçamento legado: linha com descrição nula ou longa (catálogo) continua salvável.
    expect(() =>
      exigirEntradaValidaV3(
        salvarOrcamentoSchemaV3,
        { servicos: [{ id: "s1", descricao: null, valor: 10 }], pecas: [{ id: "p1", nome: longo(300), descricao: null, quantidade: 1 }] },
        "orçamento",
      ),
    ).not.toThrow();
  });

  it("recusa texto, lista e valores absurdos com mensagem operacional (Error simples)", () => {
    const tentar = (fn: () => unknown) => {
      try {
        fn();
      } catch (e) {
        expect(Object.getPrototypeOf(e)).toBe(Error.prototype);
        return (e as Error).message;
      }
      return null;
    };
    expect(tentar(() => exigirEntradaValidaV3(diagnosticoSchemaV3, { inicial: longo(L.textoLongo + 1) }, "diagnóstico"))).toBe(
      "Dados de diagnóstico com campo acima do limite (inicial).",
    );
    expect(tentar(() => exigirEntradaValidaV3(senhaAcessoriosSchemaV3, { senha: longo(L.senha + 1), acessorios: [] }, "senha"))).toMatch(
      /acima do limite \(senha\)/,
    );
    const muitos = Array.from({ length: L.itensChecklist + 1 }, (_, i) => ({ id: String(i), label: "x", estado: "ok" }));
    expect(tentar(() => exigirEntradaValidaV3(checklistEntradaSchemaV3, muitos, "checklist"))).toMatch(/acima do limite/);
    for (const ruim of [Number.NaN, Number.POSITIVE_INFINITY, L.valorMaximo + 1]) {
      expect(tentar(() => exigirEntradaValidaV3(salvarOrcamentoSchemaV3, { servicos: [{ descricao: "S", valor: ruim }], pecas: [] }, "orçamento"))).toMatch(
        /acima do limite \(servicos\.0\.valor\)/,
      );
    }
    expect(
      tentar(() => exigirEntradaValidaV3(salvarOrcamentoSchemaV3, { servicos: [], pecas: [{ nome: "P", quantidade: L.quantidadeMaxima + 1 }] }, "orçamento")),
    ).toMatch(/pecas\.0\.quantidade/);
    expect(
      tentar(() => exigirEntradaValidaV3(salvarOrcamentoSchemaV3, { servicos: [{ descricao: longo(L.textoLongo + 1), valor: 1 }], pecas: [] }, "orçamento")),
    ).toMatch(/acima do limite \(servicos\.0\.descricao\)/);
    expect(tentar(() => exigirEntradaValidaV3(tecnicoSchemaV3, { nome: 42 }, "técnico"))).toBe("Dados de técnico com campo inválido (nome).");
  });

  it("recusa payload inteiro grande demais antes de validar a forma", () => {
    const enorme = { servicos: [{ descricao: "S", valor: 1, observacao: longo(L.bytesEntrada) }], pecas: [] };
    expect(() => exigirEntradaValidaV3(salvarOrcamentoSchemaV3, enorme, "orçamento")).toThrow("Dados de orçamento grandes demais. Reduza o conteúdo e tente de novo.");
  });
});
