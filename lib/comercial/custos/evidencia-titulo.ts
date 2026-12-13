/**
 * Título de Contas a Pagar como EVIDÊNCIA de regularização de custo desconhecido × título como ORIGEM de
 * rateio (ADR-0025 §2.1 — revisão final P2-B). O mesmo dinheiro só pode comprovar/apropriar custo UMA vez:
 * - um título já rateado (origem comercial) não serve de evidência;
 * - a soma já citada como evidência (unidades + produtos) nunca passa do valor do título;
 * - um título já citado como evidência não vira origem de rateio.
 * Ambos os caminhos usam a MESMA trava consultiva da origem.
 */
import type { Prisma } from "@/generated/prisma"

/** Mesma chave da trava de origem em `travarOrigemFinanceiraTx` (service.ts). */
export function chaveTravaOrigemContaPagar(storeId: string, tituloId: string): string {
  return `comercial-origem:${storeId}:conta_pagar:${tituloId}`
}

export async function travarTituloComoOrigemTx(tx: Prisma.TransactionClient, storeId: string, tituloId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${chaveTravaOrigemContaPagar(storeId, tituloId)}))`
}

/** Centavos já citados deste título como evidência de regularização (eventos de unidade + marcadores de produto). */
export async function valorCitadoComoEvidenciaTx(tx: Prisma.TransactionClient, storeId: string, tituloId: string): Promise<number> {
  const [r] = await tx.$queryRaw<Array<{ unidade: number; produto: number }>>`
    SELECT
      coalesce((SELECT sum((e."dados"->'custo'->>'paraCentavos')::bigint) FROM "aparelhos_eventos" e
        WHERE e."storeId" = ${storeId} AND e."tipo" = 'custo_aquisicao_regularizado'
          AND e."dados"->'evidencia'->>'contaPagarTituloId' = ${tituloId}), 0)::float8 AS unidade,
      coalesce((SELECT sum((r->>'valorUnitarioCentavos')::bigint * coalesce((r->>'quantidadeImplantacao')::bigint, 1))
        FROM "estoque_produtos" p
        CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(p."metadata"->'comercialCustoEstoque'->'regularizacoes') = 'array'
          THEN p."metadata"->'comercialCustoEstoque'->'regularizacoes' ELSE '[]'::jsonb END) r
        WHERE p."storeId" = ${storeId} AND r->'evidencia'->>'contaPagarTituloId' = ${tituloId}), 0)::float8 AS produto`
  return Number(r?.unidade ?? 0) + Number(r?.produto ?? 0)
}
