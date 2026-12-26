import "server-only"
import type { Prisma } from "@/generated/prisma"
import { lerConfigRecebimentos } from "@/lib/gastos/recebimentos-contas"

/**
 * Dinheiro que saiu da conta do caixa por lançamento no Gestor Money ou no Financeiro durante a sessão
 * (gasto pago, conta paga, transferência; estorno e transferência recebida voltam). Negativo quando entrou
 * mais do que saiu. `null` quando a loja não ligou o dinheiro das vendas a uma conta.
 *
 * Ficam de fora vendas e recebimentos (a sessão já conta) e o acerto de saldo (não mexe na gaveta).
 * Com mais de um caixa aberto, vale o aberto por último — sessão esquecida aberta não leva o gasto.
 * As datas vêm da própria sessão no banco: `Date` em SQL cru sofreria o fuso da conexão.
 */
export async function gastosDinheiroDaSessao(
  db: Prisma.TransactionClient,
  storeId: string,
  sessaoId: string,
): Promise<number | null> {
  const ajustes = await db.storeSettings.findUnique({ where: { storeId }, select: { cardFees: true } })
  let conta: string | null | undefined
  try {
    conta = lerConfigRecebimentos(ajustes?.cardFees)?.versoes.at(-1)?.formas.dinheiro.contaId
  } catch {
    // Cadastro ilegível já é avisado no Gestor Money; o caixa não para por causa dele.
    return null
  }
  if (!conta) return null
  const [linha] = await db.$queryRaw<Array<{ centavos: bigint | null }>>`
    SELECT SUM(CASE WHEN m.tipo='saida' THEN 1 ELSE -1 END * COALESCE(m."valorCentavos", ROUND(m.valor::numeric*100)))::bigint AS centavos
    FROM sessoes_caixa c JOIN movimentacoes_financeiras m ON m."storeId"=c."storeId"
      AND m."createdAt">=c."abertaEm" AND m."createdAt"<=COALESCE(c."fechadaEm", 'infinity')
    WHERE c.id=${sessaoId} AND c."storeId"=${storeId} AND m."carteiraId"=${conta}
      AND (m.origem='transferencia' OR m.origem='estorno_pagar' OR m.origem LIKE 'pagar%')
      -- Gasto de outro dia lançado hoje não saiu da gaveta de hoje.
      AND (m."ocorridoEm" IS NULL OR (m."ocorridoEm" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Sao_Paulo')::date
        >= (c."abertaEm" AT TIME ZONE 'UTC' AT TIME ZONE 'America/Sao_Paulo')::date)
      AND NOT EXISTS (SELECT 1 FROM sessoes_caixa s WHERE s."storeId"=c."storeId" AND (s."abertaEm", s.id) > (c."abertaEm", c.id)
        AND s."abertaEm"<=m."createdAt" AND (s."fechadaEm" IS NULL OR s."fechadaEm">=m."createdAt"))`
  return Number(linha?.centavos ?? 0) / 100
}
