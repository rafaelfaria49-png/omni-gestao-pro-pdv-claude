// OPS-V3-PRODUCT-CLOSURE-A3-001 · D-ESTOQUE (revisão): a Edição completa só aceita a
// escolha explícita de movimentação nos valores do contrato (ou ausente = legado).
import { describe, expect, it } from "vitest";
import { edicaoCompletaSchemaV3 } from "./edicao-completa-model";

const base = {
  cliente: { id: "c1", nome: "Cliente", documento: "", telefone: "", email: "" },
  equipamento: { tipo: "Smartphone", marca: "", modelo: "Moto G", numeroSerie: "" },
  recepcao: { recebidoPor: "", localFisico: "" },
  problema: "Tela",
  observacaoCliente: "",
  servicos: [],
  desconto: 0,
  pagamento: { vencimento: "", formaPreferida: "" },
  garantias: [],
};
const peca = (extra: Record<string, unknown>) => ({ id: "p1", nome: "Tela", quantidade: 1, valorUnitario: 100, ...extra });

describe("edicaoCompletaSchemaV3 · movimentaEstoqueV3", () => {
  it("aceita sim, nao e ausente", () => {
    for (const extra of [{ movimentaEstoqueV3: "sim" }, { movimentaEstoqueV3: "nao" }, {}]) {
      expect(edicaoCompletaSchemaV3.safeParse({ ...base, pecas: [peca(extra)] }).success).toBe(true);
    }
  });
  it("recusa qualquer outro valor", () => {
    for (const v of ["talvez", "", true, 1, null]) {
      expect(edicaoCompletaSchemaV3.safeParse({ ...base, pecas: [peca({ movimentaEstoqueV3: v })] }).success).toBe(false);
    }
  });
});
