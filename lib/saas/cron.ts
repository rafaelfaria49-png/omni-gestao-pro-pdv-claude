import { randomUUID } from "node:crypto"
import { resolverConfiguracaoEmail, type ModoEmail } from "@/lib/saas/email/config"
import { processarOutbox, type OutboxDb, type ResumoOutbox } from "@/lib/saas/outbox"
import { manutencaoCadastros, type ResumoManutencaoCadastro } from "@/lib/saas/cadastro/servico"
import { limparLimitesAntigos } from "@/lib/saas/rate-limit"
import { materializarTransicoes, type ResumoTransicoes } from "@/lib/saas/transicoes"
import { conciliarCobrancas, type ResumoCronCobranca } from "@/lib/saas/billing/cron-cobranca"
import { obterCobranca } from "@/lib/saas/billing/servidor"
import {
  avaliarElegibilidadeOutbox,
  resolverAmbienteComunicacao,
  type DbElegibilidade,
} from "@/lib/saas/comunicacao/elegibilidade"
import { enfileirarReguaComercial, type ResumoReguaComercial } from "@/lib/saas/comunicacao/regua"
import {
  avaliarAlertasOperacionaisSaas,
  registrarTelemetriaCronSaas,
  type AlertaOperacionalSaas,
} from "@/lib/saas/observabilidade"
import type { PrismaClient } from "@/generated/prisma"

/**
 * Tarefas do cron comercial (`/api/cron/saas`, `maxDuration = 60`).
 *
 * SAAS-005 (§10) — ORÇAMENTO GLOBAL DE EXECUÇÃO:
 * - Limite global rigoroso de 45 s (`CRON_ORCAMENTO_GLOBAL_MS = 45_000`), mantendo 15 s de margem
 *   segura abaixo do timeout serverless de 60 s.
 * - Sub-orçamentos limitados por etapa evitam starvation: a outbox nunca consome o orçamento inteiro
 *   impedindo manutenção, transições, cobrança ou régua — e nenhuma etapa excede o prazo global.
 * - Ordem otimizada:
 *   1. Manutenção de cadastros/tokens/rate-limits (SAAS-001B, até 5 s)
 *   2. Materialização de transições de assinatura (SAAS-002, até 6 s)
 *   3. Conciliação de cobrança (SAAS-003, até 12 s)
 *   4. Ponte de eventos internos + régua de comunicação por cursor (SAAS-005, até 8 s)
 *   5. Despacho da outbox com revalidação dinâmica de elegibilidade antes do envio (restante, até 14 s)
 * - Duas invocações simultâneas continuam 100% seguras (`FOR UPDATE SKIP LOCKED` + lease + `dedupeKey` UNIQUE).
 * - O acesso NUNCA depende da frequência do cron (arquitetura §6.2): funciona tanto em 1×/dia (Hobby)
 *   quanto a cada 15 min (Pro).
 */

/** Limite global seguro abaixo de `maxDuration = 60` da rota `/api/cron/saas`. */
export const CRON_ORCAMENTO_GLOBAL_MS = 45_000
export const CRON_ORCAMENTO_ETAPAS_MS = Object.freeze({
  cadastros: 5_000,
  transicoes: 6_000,
  cobranca: 12_000,
  regua: 8_000,
  outbox: 14_000,
})
/** Mantido para compatibilidade com chamadores/testes existentes; agora limitado ao sub-orçamento da outbox. */
export const CRON_PRAZO_MS = CRON_ORCAMENTO_ETAPAS_MS.outbox
export const CRON_LIMITE_TOTAL = 50
export const CRON_LOTE = 10

export type ResumoOrcamentoCron = {
  limiteGlobalMs: number
  decorridoMs: number
  restanteMs: number
  etapasExecutadas: string[]
  etapasPuladasPorPrazo: string[]
}

export type ResumoCronSaas = {
  execucao: string
  emailModo: ModoEmail
  outbox: ResumoOutbox
  /** SAAS-001B: expira/apaga cadastros e tokens vencidos; null = falhou ou pulado por prazo. */
  cadastros?: (ResumoManutencaoCadastro & { limitesApagados: number }) | null
  /** SAAS-002: transições materializadas; null = falhou ou pulado por prazo. */
  transicoes?: ResumoTransicoes | null
  /** SAAS-003: null = cobrança desligada, falhou ou pulado por prazo. */
  cobranca?: ResumoCronCobranca | null
  /** SAAS-005: ponte de eventos internos + régua de comunicação; null = indisponível ou pulado. */
  regua?: ResumoReguaComercial | null
  /** SAAS-005 (§10): telemetria do orçamento global de execução. */
  orcamento: ResumoOrcamentoCron
  /** SAAS-006A (§12): alertas operacionais avaliados sem PII. */
  alertas: AlertaOperacionalSaas[]
}

export function calcularPrazoEtapa(agoraMs: number, fimGlobalMs: number, tetoEtapaMs: number): number {
  const restante = Math.max(0, fimGlobalMs - agoraMs)
  return agoraMs + Math.min(restante, tetoEtapaMs)
}

export async function executarCronSaas(
  db: OutboxDb & Partial<Pick<PrismaClient, "$transaction" | "communicationPreference">>,
  env: Record<string, string | undefined> = process.env,
  opcoes: { orcamentoGlobalMs?: number; relogioMs?: () => number; agoraOverride?: Date } = {},
): Promise<ResumoCronSaas> {
  const execucao = `cron-${randomUUID()}`
  const relogio = opcoes.relogioMs ?? Date.now
  const inicioMs = relogio()
  const limiteGlobalMs = Math.max(1_000, Math.min(opcoes.orcamentoGlobalMs ?? CRON_ORCAMENTO_GLOBAL_MS, 55_000))
  const fimGlobalMs = inicioMs + limiteGlobalMs
  const etapasExecutadas: string[] = []
  const etapasPuladasPorPrazo: string[] = []
  const ambienteAtual = resolverAmbienteComunicacao(env)

  const email = resolverConfiguracaoEmail(env)

  // 1. Manutenção de cadastros/tokens/rate-limits (SAAS-001B)
  let cadastros: ResumoCronSaas["cadastros"] = null
  if (relogio() < fimGlobalMs) {
    etapasExecutadas.push("cadastros")
    try {
      cadastros = { ...(await manutencaoCadastros(db)), limitesApagados: await limparLimitesAntigos(db) }
    } catch {
      console.error(JSON.stringify({ event: "saas_cron_manutencao_cadastros_failed", v: 1 }))
    }
  } else {
    etapasPuladasPorPrazo.push("cadastros")
  }

  // 2. Materialização de transições (SAAS-002)
  let transicoes: ResumoCronSaas["transicoes"] = null
  if (typeof db.$transaction === "function") {
    if (relogio() < fimGlobalMs) {
      etapasExecutadas.push("transicoes")
      try {
        transicoes = await materializarTransicoes(db as Pick<PrismaClient, "$transaction">)
      } catch {
        console.error(JSON.stringify({ event: "saas_cron_transicoes_failed", v: 1 }))
      }
    } else {
      etapasPuladasPorPrazo.push("transicoes")
    }
  }

  // 3. Conciliação de cobrança (SAAS-003) — reserva margem mínima para régua + outbox (anti-starvation P1-8)
  let cobranca: ResumoCronSaas["cobranca"] = null
  const reservaPosCobrancaMs = Math.min(12_000, Math.floor(limiteGlobalMs * 0.35))
  if (typeof db.$transaction === "function") {
    if (relogio() < fimGlobalMs - reservaPosCobrancaMs) {
      etapasExecutadas.push("cobranca")
      try {
        const c = await obterCobranca(db as unknown as PrismaClient)
        if (c.ok) {
          const tetoCobranca = Math.min(fimGlobalMs - reservaPosCobrancaMs, relogio() + CRON_ORCAMENTO_ETAPAS_MS.cobranca)
          cobranca = await conciliarCobrancas(db as unknown as PrismaClient, c.adaptador, { ate: tetoCobranca, relogioMs: relogio })
        }
      } catch {
        console.error(JSON.stringify({ event: "saas_cron_cobranca_failed", v: 1 }))
      }
    } else {
      etapasPuladasPorPrazo.push("cobranca")
    }
  }

  // 4. Ponte de eventos internos + régua de comunicação (SAAS-005) — reserva margem para outbox
  let regua: ResumoCronSaas["regua"] = null
  const reservaOutboxMs = Math.min(6_000, Math.floor(limiteGlobalMs * 0.2))
  if (db.communicationPreference) {
    if (relogio() < fimGlobalMs - reservaOutboxMs) {
      etapasExecutadas.push("regua")
      try {
        const ateRegua = calcularPrazoEtapa(relogio(), fimGlobalMs - reservaOutboxMs, CRON_ORCAMENTO_ETAPAS_MS.regua)
        regua = await enfileirarReguaComercial(db as OutboxDb & Pick<PrismaClient, "communicationPreference">, {
          prazoAteMs: ateRegua,
          relogioMs: relogio,
          agoraOverride: opcoes.agoraOverride,
          ambienteAtual,
        })
      } catch {
        console.error(JSON.stringify({ event: "saas_cron_regua_failed", v: 1 }))
      }
    } else {
      etapasPuladasPorPrazo.push("regua")
    }
  }

  // 5. Despacho da outbox com revalidação dinâmica antes do envio (SAAS-001A + 005)
  let outbox: ResumoOutbox = {
    reivindicadas: 0,
    enviadas: 0,
    registradas: 0,
    reagendadas: 0,
    falhas: 0,
    suprimidas: 0,
    leasesPerdidos: 0,
    resultadosDesconhecidosEncerrados: 0,
    devolvidosSemTentativa: 0,
    interrompidoPorPrazo: false,
  }
  if (relogio() < fimGlobalMs) {
    etapasExecutadas.push("outbox")
    const restanteOutbox = Math.max(1, fimGlobalMs - relogio())
    const validarAntesEnvio = db.communicationPreference
      ? (item: { modelo: string; destino: string; organizationId: string | null; dados: unknown }) =>
          avaliarElegibilidadeOutbox(db as DbElegibilidade, item, {
            agora: opcoes.agoraOverride,
            ambienteAtual,
          })
      : undefined
    try {
      outbox = await processarOutbox(db, email.adaptador, {
        workerId: execucao,
        lote: CRON_LOTE,
        limiteTotal: CRON_LIMITE_TOTAL,
        prazoMs: Math.min(CRON_ORCAMENTO_ETAPAS_MS.outbox, restanteOutbox),
        prazoAteMs: fimGlobalMs,
        relogioMs: relogio,
        validarAntesEnvio,
      })
    } catch {
      console.error(JSON.stringify({ event: "saas_cron_outbox_failed", v: 1 }))
    }
  } else {
    etapasPuladasPorPrazo.push("outbox")
    outbox.interrompidoPorPrazo = true
  }

  const decorridoMs = Math.max(0, relogio() - inicioMs)
  const restanteMs = Math.max(0, fimGlobalMs - relogio())
  const interrompido =
    etapasPuladasPorPrazo.length > 0 ||
    outbox.interrompidoPorPrazo ||
    Boolean(regua?.interrompidoPorPrazo)
  const metricas = {
    cronDecorridoMs: decorridoMs,
    cronInterrompidoPorPrazo: interrompido,
    outboxFalhas: outbox.falhas,
    outboxDesconhecidos: outbox.resultadosDesconhecidosEncerrados,
    cobrancaErrosOuRevisoes:
      (cobranca?.organizacoes.comErro ?? 0) +
      (cobranca?.eventos.revisao ?? 0) +
      (cobranca?.operacoes.semProva ?? 0),
    webhookReagendados: cobranca?.eventos.reagendados ?? 0,
  }
  const alertas = avaliarAlertasOperacionaisSaas(metricas)
  registrarTelemetriaCronSaas(execucao, ambienteAtual, metricas, alertas)

  return {
    execucao,
    emailModo: email.modo,
    outbox,
    cadastros,
    transicoes,
    cobranca,
    regua,
    orcamento: {
      limiteGlobalMs,
      decorridoMs,
      restanteMs,
      etapasExecutadas,
      etapasPuladasPorPrazo,
    },
    alertas,
  }
}
