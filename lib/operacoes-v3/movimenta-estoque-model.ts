// ============================================================================
// OPS-V3-PRODUCT-CLOSURE-A3-001 · D-ESTOQUE (aprovada pelo Founder)
// ----------------------------------------------------------------------------
// Escolha EXPLÍCITA, por peça, de movimentar ou não o estoque físico:
//   • "sim"   → baixa real pelo ledger oficial (consumo, delta, restauração);
//   • "nao"   → nenhuma movimentação física; o custo comercial da peça continua na linha
//               (`custoUnitario`), como custo sem estoque;
//   • ausente → comportamento LEGADO (peça que casa com o catálogo baixa).
// O antigo `baixaEstoqueV3` NÃO é escolha explícita (o checkbox da Nova OS nascia desmarcado)
// e continua ignorado. Nada aqui reprocessa estoque histórico: a regra só vale para o que
// for consumido/revisado daqui em diante, e a restauração sempre parte do que foi baixado.
// Puro (sem Prisma): usado pelo adapter de estoque e pelas telas.
// ============================================================================

export type MovimentaEstoqueV3 = "sim" | "nao";

/** Escolha explícita gravada na peça; `null` = ausente (legado). */
export function movimentaEstoqueDaPecaV3(peca: unknown): MovimentaEstoqueV3 | null {
  if (!peca || typeof peca !== "object") return null;
  const v = (peca as { movimentaEstoqueV3?: unknown }).movimentaEstoqueV3;
  return v === "sim" || v === "nao" ? v : null;
}

/** A peça pode gerar movimento físico? Só "nao" explícito impede; ausente segue o legado. */
export function pecaPodeMovimentarEstoqueV3(peca: unknown): boolean {
  return movimentaEstoqueDaPecaV3(peca) !== "nao";
}
