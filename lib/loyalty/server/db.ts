/**
 * Omni Loyalty · servidor (GOAL 003 · C2) — utilitários de banco.
 *
 * Regras de concorrência do módulo inteiro:
 * - toda operação que mexe em saldo trava a linha do MEMBRO (`SELECT … FOR UPDATE`) antes de ler lotes;
 *   operações do mesmo membro ficam em fila, operações de membros diferentes andam em paralelo;
 * - isolamento READ COMMITTED (padrão) + travas explícitas. Sem SERIALIZABLE (colide sem retry);
 * - toda consulta é filtrada por `storeId` (e `programId` quando houver).
 * Ordem de travas quando o PDV entrar (C4): estoque → ClienteCredito → membro do Clube.
 */
import { Prisma, type PrismaClient } from "@/generated/prisma"
import { LoyaltyError } from "../contracts/errors"
import { canonicalJson, stableHash } from "../engine/hash"

export type Tx = Prisma.TransactionClient
export type Db = PrismaClient

export const TX_OPTIONS = { maxWait: 10_000, timeout: 20_000 } as const

/** Executa em transação própria, ou reaproveita a transação recebida. */
export async function inTx<T>(db: Db | Tx, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if ("$transaction" in db && typeof (db as Db).$transaction === "function") return (db as Db).$transaction(fn, TX_OPTIONS)
  return fn(db as Tx)
}

export function payloadHash(value: unknown): string {
  return stableHash(JSON.parse(canonicalJson(value)))
}

export function asJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue
}

/** Código de erro do Prisma por `code` (nunca `instanceof`: o bundle pode duplicar a classe). */
export function prismaCode(e: unknown): string | null {
  const code = (e as { code?: unknown } | null)?.code
  return typeof code === "string" ? code : null
}

export type LockedMember = {
  id: string
  storeId: string
  programId: string
  clienteId: string
  status: string
  tierCode: string
  tierSince: Date
  tierExpiresAt: Date | null
  staffUserId: string | null
  referredByMemberId: string | null
  enrolledAt: Date
}

/**
 * Trava o membro DENTRO da loja informada (membro de outra loja = não encontrado) e lê pelo ORM
 * (datas sempre em UTC, sem depender do fuso da sessão do banco).
 */
export async function lockMember(tx: Tx, storeId: string, memberId: string): Promise<LockedMember> {
  const rows = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "loyalty_members" WHERE "id" = ${memberId} AND "storeId" = ${storeId} FOR UPDATE`
  if (!rows[0]) throw new LoyaltyError("MEMBER_NOT_FOUND", { memberId })
  const m = await tx.loyaltyMember.findUniqueOrThrow({
    where: { id: memberId },
    select: { id: true, storeId: true, programId: true, clienteId: true, status: true, tierCode: true, tierSince: true, tierExpiresAt: true, staffUserId: true, referredByMemberId: true, enrolledAt: true },
  })
  return m
}

/** Instante para SQL cru em coluna `timestamp(3)` (gravada em UTC pelo Prisma), sem fuso da sessão. */
export function utc(d: Date): Prisma.Sql {
  return Prisma.sql`(${d.toISOString()}::timestamptz AT TIME ZONE 'UTC')`
}

/** Trava o programa (publicação de regras, mudança de estado). */
export async function lockProgram(tx: Tx, storeId: string, programId: string): Promise<void> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "loyalty_programs" WHERE "id" = ${programId} AND "storeId" = ${storeId} FOR UPDATE`
  if (!rows[0]) throw new LoyaltyError("PROGRAM_NOT_ACTIVE", { reason: "PROGRAMA_INEXISTENTE" })
}
