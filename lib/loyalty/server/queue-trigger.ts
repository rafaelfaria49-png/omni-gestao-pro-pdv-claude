/**
 * C3 — acionamento oportunístico e recuperação da fila de acúmulo/estorno do Omni Loyalty.
 *
 * Sem dependência obrigatória de cron externo:
 * - Chamado após commits reais (venda, cancelamento, devolução, entrega/recebimento de OS)
 *   de forma best-effort: uma falha transitória NUNCA reverte a operação operacional já commitada;
 *   o pedido permanece persistido em `loyalty_accrual_requests` para a próxima execução ou reconciliação.
 * - `processAccrualQueue` usa `FOR UPDATE SKIP LOCKED` e recupera automaticamente itens
 *   `PROCESSANDO` travados por worker encerrado (`recoverStuck`), garantindo idempotência total.
 */
import "server-only"

import { randomUUID } from "node:crypto"
import { prisma } from "@/lib/prisma"
import { isLoyaltyEnabledForStore } from "../flags"
import { processAccrualQueue, type ProcessSummary } from "./accrual"
import type { Db } from "./db"
import { loyaltyLog } from "./events"

export async function runLoyaltyQueueForStore(
  storeId: string,
  opts?: {
    db?: Db
    limit?: number
    now?: Date
    staleMs?: number
    workerTag?: string
    env?: Record<string, string | undefined>
  },
): Promise<ProcessSummary | null> {
  const env = opts?.env ?? process.env
  if (!isLoyaltyEnabledForStore(storeId, env)) return null
  const db = opts?.db ?? prisma
  const workerId = `${opts?.workerTag ?? "loyalty-hook"}:${randomUUID().slice(0, 8)}`
  return processAccrualQueue(db, {
    workerId,
    storeId,
    limit: opts?.limit ?? 15,
    now: opts?.now ?? new Date(),
    staleMs: opts?.staleMs,
    env,
  })
}

/**
 * Processa a fila oportunisticamente após commit, engolindo falhas transitórias com log estruturado
 * para nunca afetar a resposta HTTP da venda, devolução, cancelamento ou OS.
 */
export async function triggerLoyaltyQueueBestEffort(
  storeId: string,
  opts?: {
    db?: Db
    limit?: number
    workerTag?: string
    env?: Record<string, string | undefined>
  },
): Promise<ProcessSummary | null> {
  try {
    return await runLoyaltyQueueForStore(storeId, opts)
  } catch (err) {
    loyaltyLog("warn", "accrual_queue_trigger_failed", {
      storeId,
      workerTag: opts?.workerTag ?? "loyalty-hook",
      error: err instanceof Error ? err.message : String(err),
    })
    return null
  }
}
