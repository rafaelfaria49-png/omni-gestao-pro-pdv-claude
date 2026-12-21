/**
 * OMNI LOYALTY · GOAL 003 — fixtures das suítes PostgreSQL REAIS (C2/C3).
 *
 * Banco descartável LOCAL obrigatório (`LOYALTY_TEST_DATABASE_URL`, loopback, nome `loyalty_*`),
 * preparado com a migration real (`scripts/loyalty/prepare-pg.mjs` ou o preparo "aparelhos" do
 * runner da raiz: CHECKs e gatilhos não estão no datamodel). Sem ambiente = falha explícita.
 * Cada suíte cria as próprias lojas/clientes com sufixo único: nada é compartilhado entre testes.
 */
import { PrismaClient } from "@/generated/prisma"
import { PILOT_DEFAULT_RULES, type LoyaltyRulesV1 } from "@/lib/loyalty/contracts/rules"
import { createDraft, createProgram, publishDraft, setProgramState, simulateDraft } from "@/lib/loyalty/server/program"
import { enrollMember } from "@/lib/loyalty/server/members"
import { lockMember, TX_OPTIONS } from "@/lib/loyalty/server/db"
import { creditMember } from "@/lib/loyalty/server/wallet"
import { dayKey } from "@/lib/loyalty/engine/time"

export function exigirBancoLocal(): string {
  const raw = (process.env.LOYALTY_TEST_DATABASE_URL ?? "").trim()
  if (!raw) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: defina LOYALTY_TEST_DATABASE_URL (PostgreSQL descartável local, banco loyalty_*). Ausência de ambiente é impedimento, não aprovação.")
  }
  const u = new URL(raw)
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(u.hostname.toLowerCase())) throw new Error(`BLOQUEIO_EXPLICITO_PG: URL deve ser local (recebido: ${u.hostname}).`)
  if (!/^loyalty_[a-z0-9_]+$/.test(u.pathname.slice(1))) throw new Error("BLOQUEIO_EXPLICITO_PG: o banco precisa se chamar loyalty_* (descartável).")
  return raw
}

export function newPrisma(): PrismaClient {
  return new PrismaClient({ datasources: { db: { url: exigirBancoLocal() } } })
}

const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4).toString(36)}`
let seq = 0
export const uid = (p: string) => `qa-loy-${p}-${RUN}-${(seq += 1)}`

export const ACTOR = "qa-operador"
export const SUPERVISOR = "qa-supervisor"
export const REG = "REG-2026-1"

export type StoreFixture = Awaited<ReturnType<typeof setupStore>>

/** Loja + programa LIGADO + versão vigente (simulada e publicada) + allowlist da flag. */
export async function setupStore(prisma: PrismaClient, opts: { rules?: Partial<LoyaltyRulesV1>; now?: Date } = {}) {
  const now = opts.now ?? new Date()
  const storeId = uid("loja")
  await prisma.store.create({ data: { id: storeId, name: "Loja QA Clube" } })
  const rules: LoyaltyRulesV1 = { ...PILOT_DEFAULT_RULES, ...(opts.rules ?? {}) }
  const program = await createProgram(prisma, { storeId, name: "Clube QA", regulamentoVersion: REG, actorUserId: ACTOR })
  await setProgramState(prisma, { storeId, programId: program.id, enabled: true, actorUserId: ACTOR, reason: "ativação de teste" })
  const draft = await createDraft(prisma, { storeId, programId: program.id, rules, actorUserId: ACTOR })
  await simulateDraft(prisma, { storeId, programId: program.id, versionId: draft.id, now, actorUserId: ACTOR })
  const version = await publishDraft(prisma, { storeId, programId: program.id, versionId: draft.id, now, effectiveFrom: new Date(now.getTime() - 1_000 + 1_000), actorUserId: ACTOR })
  const env = { LOYALTY_ENABLED_STORE_IDS: storeId }
  async function newCliente(data: { phone?: string; documentKey?: string } = {}) {
    const c = await prisma.cliente.create({ data: { storeId, name: "Cliente QA", phone: data.phone ?? null, documentKey: data.documentKey ?? null } })
    return c.id
  }
  async function newMember(o: { staffUserId?: string; referralCode?: string; phone?: string; documentKey?: string; at?: Date } = {}) {
    const clienteId = await newCliente({ phone: o.phone, documentKey: o.documentKey })
    const r = await enrollMember(prisma, { storeId, clienteId, channel: "PDV", acceptedRegulamentoVersion: REG, whatsappPromocional: false, referralCode: o.referralCode ?? null, actorUserId: ACTOR, staffUserId: o.staffUserId ?? null, now: o.at ?? now, env })
    return r.member
  }
  /** Crédito direto em lote (libera em `releaseAt`, vence em `expiresAt`). */
  async function credit(memberId: string, centavos: number, o: { key?: string; releaseAt?: Date; expiresAt?: Date; points?: number; kind?: "CASHBACK" | "CAMPANHA"; at?: Date } = {}) {
    const at = o.at ?? now
    const key = o.key ?? uid("venda")
    await prisma.$transaction(async (tx) => {
      const m = await lockMember(tx, storeId, memberId)
      await creditMember(tx, m, {
        idempotencyKey: key, sourceKey: key, kind: o.kind ?? "CASHBACK", origin: o.kind === "CAMPANHA" ? "CAMPANHA" : "VENDA", centavos, points: o.points ?? 0, dayKey: dayKey(at, rules.timezone),
        dates: { releaseAt: (o.releaseAt ?? new Date(at.getTime() - 60_000)).toISOString(), expiresAt: (o.expiresAt ?? new Date(at.getTime() + 30 * 86_400_000)).toISOString() }, rulesVersionId: version.id, now: at,
      })
    }, TX_OPTIONS)
    return key
  }
  return { storeId, programId: program.id, versionId: version.id, rules, env, now, newCliente, newMember, credit }
}

/** Soma do saldo restante dos lotes do membro (fonte de verdade da carteira). */
export async function remaining(prisma: PrismaClient, memberId: string): Promise<number> {
  const r = await prisma.loyaltyLot.aggregate({ where: { memberId }, _sum: { remainingCentavos: true } })
  return r._sum.remainingCentavos ?? 0
}

export async function settle<T>(ps: Promise<T>[]): Promise<{ ok: T[]; errors: { code?: string; message?: string }[] }> {
  const rs = await Promise.allSettled(ps)
  return {
    ok: rs.flatMap((r) => (r.status === "fulfilled" ? [r.value as T] : [])),
    errors: rs.filter((r): r is PromiseRejectedResult => r.status === "rejected").map((r) => r.reason as { code?: string; message?: string }),
  }
}
