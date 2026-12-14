import { Prisma, type PrismaClient } from "@/generated/prisma"
import { resolverEntitlement, type AssinaturaEntitlementInput } from "@/lib/saas/entitlement"

/**
 * Materialização de estado pelo cron comercial — SAAS-002.
 *
 * O ACESSO NUNCA depende disto (arquitetura §6.2): o resolvedor já trata `trialing` vencido como
 * limitado no instante exato, com ou sem cron. Aqui só se grava o que o resolvedor já decide, para
 * relatório, histórico e para fixar `limitedSince`:
 *   · `trialing` com `trialEndsAt <= now()` → `trial_expired`, `limitedSince = trialEndsAt`
 *     (o instante efetivo, NÃO a hora em que o cron rodou — cron atrasado não muda nada);
 *   · demais assinaturas em modo não-pleno sem `limitedSince` → grava o instante derivado
 *     (suspensão: `suspendedAt`).
 * Cada linha: `FOR UPDATE SKIP LOCKED` (duas execuções dividem o trabalho), compare-and-set por
 * `version` e uma linha em `subscription_history`. Relógio: `now()` do banco.
 */

export const TRANSICOES_LOTE = 50
export const ATOR_CRON = "sistema:cron-saas"

type Linha = AssinaturaEntitlementInput & { id: string; version: number; suspendedAt: Date | null; agora: Date }

export type ResumoTransicoes = { expirados: number; limitedSinceFixados: number }

export async function materializarTransicoes(
  db: Pick<PrismaClient, "$transaction">,
  opcoes: { lote?: number } = {},
): Promise<ResumoTransicoes> {
  const lote = Math.max(1, Math.min(opcoes.lote ?? TRANSICOES_LOTE, 500))
  return db.$transaction(async (tx) => {
    const linhas = await tx.$queryRaw<Linha[]>(Prisma.sql`
      SELECT "id", "organizationId", "planoId", "status", "trialEndsAt", "currentPeriodEnd", "graceEndsAt",
             "suspendedMode", "suspendedAt", "limitedSince", "limiteUsuariosPorLoja", "cortesiaAte", "version",
             now() AS "agora"
        FROM "subscriptions"
       WHERE ("status" = 'trialing' AND "trialEndsAt" IS NOT NULL AND "trialEndsAt" <= now())
          OR ("limitedSince" IS NULL AND (
                "status" IN ('trial_expired', 'pending_payment', 'suspended')
             OR ("status" = 'past_due' AND "graceEndsAt" IS NOT NULL AND "graceEndsAt" <= now())
             OR ("status" = 'canceled' AND "currentPeriodEnd" IS NOT NULL AND "currentPeriodEnd" <= now())))
       ORDER BY "id"
       LIMIT ${lote}
       FOR UPDATE SKIP LOCKED`)
    const resumo: ResumoTransicoes = { expirados: 0, limitedSinceFixados: 0 }
    for (const l of linhas) {
      const expira = l.status === "trialing" && l.trialEndsAt !== null && l.trialEndsAt.getTime() <= l.agora.getTime()
      const para = expira ? "trial_expired" : l.status
      let limitedSince = l.limitedSince
      if (!limitedSince) {
        if (l.status === "suspended") limitedSince = l.suspendedAt ?? l.agora
        else {
          // Mesmo instante que o resolvedor usa (sem a cortesia: ela é aplicada na leitura).
          const e = resolverEntitlement({ organizationId: l.organizationId }, { ...l, cortesiaAte: null, status: para }, l.agora)
          limitedSince = e.limitedSince ? new Date(e.limitedSince) : null
        }
      }
      if (!expira && !limitedSince) continue
      const n = await tx.$executeRaw(Prisma.sql`
        UPDATE "subscriptions"
           SET "status" = ${para}, "limitedSince" = ${limitedSince}, "version" = "version" + 1, "updatedAt" = now()
         WHERE "id" = ${l.id} AND "version" = ${l.version}`)
      if (n !== 1) continue
      await tx.subscriptionHistory.create({
        data: {
          subscriptionId: l.id, de: l.status, para, ator: ATOR_CRON, versao: l.version + 1,
          motivo: expira ? "teste_vencido_materializado" : "limited_since_materializado",
        },
      })
      if (expira) resumo.expirados += 1
      else resumo.limitedSinceFixados += 1
    }
    return resumo
  })
}
