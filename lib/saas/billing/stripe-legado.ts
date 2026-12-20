import { Prisma, type PrismaClient } from "@/generated/prisma"

/**
 * Contenção do Stripe legado — SAAS-003 (R-P1-07).
 *
 * As rotas Stripe (`/api/billing/checkout`, `/portal`, `/api/webhooks/stripe`) são de planos
 * antigos por USUÁRIO (Bronze/Prata/Ouro/Diamante, teste de 14 dias com cartão) e gravam só em
 * `admin_users`. A oferta nova é por ORGANIZAÇÃO, cobrada pelo Asaas, e o direito de uso vem de
 * `subscriptions` — que nenhuma rota Stripe lê ou grava.
 *
 * Regra: quem pertence a uma organização comercial (membro, ou com loja vinculada a organização)
 * NÃO abre checkout Stripe novo (410). Usuário legado continua como sempre; o portal continua
 * disponível para quem já tem assinatura Stripe (gerenciar/cancelar o que já existe).
 */

export const CODIGO_OFERTA_ASAAS = "OFERTA_COMERCIAL_USA_ASSINATURA_DA_ORGANIZACAO"

export async function usuarioDaOfertaComercial(
  db: Pick<PrismaClient, "$queryRaw">,
  adminUserId: string,
  storeIds: readonly string[],
): Promise<boolean> {
  const lojas = [...new Set(storeIds.filter((s) => typeof s === "string" && s.trim()))]
  const [r] = await db.$queryRaw<{ comercial: boolean }[]>(Prisma.sql`
    SELECT (EXISTS (SELECT 1 FROM "organization_members" WHERE "adminUserId" = ${adminUserId})
         OR EXISTS (SELECT 1 FROM "stores" WHERE "id" = ANY(${lojas}::text[]) AND "organizationId" IS NOT NULL)
         OR EXISTS (SELECT 1 FROM "admin_users" u JOIN "stores" s ON s."id" = u."lojaId" WHERE u."id" = ${adminUserId} AND s."organizationId" IS NOT NULL)
         OR EXISTS (SELECT 1 FROM "admin_user_stores" aus JOIN "stores" s ON s."id" = aus."storeId" WHERE aus."adminUserId" = ${adminUserId} AND s."organizationId" IS NOT NULL)) AS "comercial"`)
  return r?.comercial === true
}
