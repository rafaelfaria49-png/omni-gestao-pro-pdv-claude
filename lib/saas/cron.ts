import { randomUUID } from "node:crypto"
import { resolverConfiguracaoEmail, type ModoEmail } from "@/lib/saas/email/config"
import { processarOutbox, type OutboxDb, type ResumoOutbox } from "@/lib/saas/outbox"
import { manutencaoCadastros, type ResumoManutencaoCadastro } from "@/lib/saas/cadastro/servico"
import { limparLimitesAntigos } from "@/lib/saas/rate-limit"
import { materializarTransicoes, type ResumoTransicoes } from "@/lib/saas/transicoes"
import { conciliarCobrancas, type ResumoCronCobranca } from "@/lib/saas/billing/cron-cobranca"
import { obterCobranca } from "@/lib/saas/billing/servidor"
import type { PrismaClient } from "@/generated/prisma"

/**
 * Tarefas do cron comercial (`/api/cron/saas`).
 *
 * SAAS-001A: processamento da outbox. SAAS-001B: + manutenção de cadastros/tokens/limites.
 * SAAS-002: + materialização de estado (`trialing → trial_expired`, `limitedSince`) — só registro.
 * Em modo registro (padrão) nenhum email é enviado; nenhuma tarefa aqui cobra nada, e o acesso NUNCA
 * depende do cron (arquitetura §6.2): o resolvedor já decide no instante exato.
 * SAAS-003: + conciliação da cobrança (eventos pendentes, operações incertas, webhooks perdidos) —
 * só quando a cobrança está ligada num ambiente válido (laboratório atestado ou Sandbox).
 *
 * Concorrência entre execuções: duas invocações simultâneas são seguras porque a outbox
 * reivindica linhas com FOR UPDATE SKIP LOCKED + lease — elas dividem o trabalho, nunca o
 * duplicam. Não há trava de sessão (advisory lock de sessão não é confiável atrás de pooler).
 */

export const CRON_PRAZO_MS = 40_000
export const CRON_LIMITE_TOTAL = 50
export const CRON_LOTE = 10

export type ResumoCronSaas = {
  execucao: string
  emailModo: ModoEmail
  outbox: ResumoOutbox
  /** SAAS-001B: expira/apaga cadastros e tokens vencidos; null = falhou (registrado sem detalhe). */
  cadastros?: (ResumoManutencaoCadastro & { limitesApagados: number }) | null
  /** SAAS-002: transições materializadas; null = falhou ou indisponível (o acesso não depende disto). */
  transicoes?: ResumoTransicoes | null
  /** SAAS-003: null = cobrança desligada ou falhou (o acesso não depende disto). */
  cobranca?: ResumoCronCobranca | null
}

export async function executarCronSaas(db: OutboxDb & Partial<Pick<PrismaClient, "$transaction">>, env: Record<string, string | undefined> = process.env): Promise<ResumoCronSaas> {
  const execucao = `cron-${randomUUID()}`
  const email = resolverConfiguracaoEmail(env)
  const outbox = await processarOutbox(db, email.adaptador, {
    workerId: execucao,
    lote: CRON_LOTE,
    limiteTotal: CRON_LIMITE_TOTAL,
    prazoMs: CRON_PRAZO_MS,
  })
  // Manutenção do SAAS-001B depois da outbox: falha aqui não impede o envio de emails.
  let cadastros: ResumoCronSaas["cadastros"] = null
  try {
    cadastros = { ...(await manutencaoCadastros(db)), limitesApagados: await limparLimitesAntigos(db) }
  } catch {
    console.error(JSON.stringify({ event: "saas_cron_manutencao_cadastros_failed", v: 1 }))
  }
  let transicoes: ResumoCronSaas["transicoes"] = null
  if (typeof db.$transaction === "function") {
    try {
      transicoes = await materializarTransicoes(db as Pick<PrismaClient, "$transaction">)
    } catch {
      console.error(JSON.stringify({ event: "saas_cron_transicoes_failed", v: 1 }))
    }
  }
  let cobranca: ResumoCronSaas["cobranca"] = null
  if (typeof db.$transaction === "function") {
    try {
      const c = await obterCobranca(db as unknown as PrismaClient)
      if (c.ok) cobranca = await conciliarCobrancas(db as unknown as PrismaClient, c.adaptador)
    } catch {
      console.error(JSON.stringify({ event: "saas_cron_cobranca_failed", v: 1 }))
    }
  }
  return { execucao, emailModo: email.modo, outbox, cadastros, transicoes, cobranca }
}
