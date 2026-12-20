// SEC-02 (C6) — custo de peça do CATÁLOGO resolvido no servidor.
//
// Quem não tem `operacoes.verCustos` recebe o catálogo (`listProdutos`) sem custo; a peça
// escolhida chega ao writer com custo 0/ausente. Para o custo interno não ser gravado errado
// (lucro inflado), o writer completa o custo a partir do cadastro do produto DA MESMA LOJA.
// Peça manual (sem `produtoId`) fica como veio. Uso exclusivo no servidor.
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma";

type DbCatalogo = Pick<Prisma.TransactionClient, "produto"> | typeof prisma;
type PecaComCusto = { produtoId?: unknown; custoUnitario?: unknown };

/** Peça sem custo informado (0, negativo ou ausente). */
export function pecaSemCustoV3(p: PecaComCusto): boolean {
  return !(typeof p.custoUnitario === "number" && Number.isFinite(p.custoUnitario) && p.custoUnitario > 0);
}

/**
 * Devolve a lista com `custoUnitario` = `Produto.precoCusto` (mesma loja) nas peças de catálogo
 * para as quais `precisa(p)` é verdadeiro. Produto inexistente na loja: custo 0 (o valor vindo da
 * tela nunca é aceito para quem não vê custos — revisão final C6, P2-1).
 */
export async function completarCustosDoCatalogoV3<T extends PecaComCusto>(
  db: DbCatalogo,
  storeId: string,
  pecas: readonly T[],
  precisa: (p: T) => boolean = pecaSemCustoV3,
): Promise<T[]> {
  const alvo = pecas.filter((p) => typeof p.produtoId === "string" && p.produtoId.trim() && precisa(p));
  if (alvo.length === 0) return [...pecas];
  const ids = [...new Set(alvo.map((p) => String(p.produtoId).trim()))];
  const rows = await db.produto.findMany({ where: { storeId, id: { in: ids } }, select: { id: true, precoCusto: true } });
  const custo = new Map(rows.map((r) => [r.id, Math.max(0, Number(r.precoCusto ?? 0))]));
  return pecas.map((p) => {
    if (!alvo.includes(p)) return p;
    const c = custo.get(String(p.produtoId).trim());
    return { ...p, custoUnitario: c ?? 0 };
  });
}

/** SEC-02 (C6): a sessão atual vê custos internos nesta loja? Sem acesso = não. */
export async function podeVerCustosV3(storeId: string): Promise<boolean> {
  const { requireEnterpriseWith } = await import("@/lib/auth/guard-enterprise");
  const g = await requireEnterpriseWith((storeId ?? "").trim(), () => true, "Sem acesso à unidade.");
  return g.ok ? g.permissions?.operacoes?.verCustos === true : false;
}
