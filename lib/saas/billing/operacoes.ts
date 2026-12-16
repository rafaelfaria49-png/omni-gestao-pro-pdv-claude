import { randomUUID } from "node:crypto"
import { Prisma, type PrismaClient } from "@/generated/prisma"
import type { ModoAmbienteCobranca, ProvedorCobranca, ResultadoProvedor } from "@/lib/saas/billing/tipos"

/**
 * Intenção DURÁVEL de efeito externo — SAAS-003 (§7 do GOAL).
 *
 * Fluxo de toda operação que cria/cancela algo no provedor:
 *   1. `reservarOperacao` (transação CURTA): grava a intenção com chave única ANTES da chamada
 *      externa e a reivindica com lease + cerca (fencing). Dois cliques, duas abas ou duas
 *      instâncias disputando a mesma chave: só uma executa; as outras recebem `ocupada`.
 *   2. Chamada ao provedor SEM transação aberta. Antes de CRIAR, sempre se procura pelo
 *      `externalReference` (o provedor aceita duplicados; a referência não é tratada como
 *      idempotência, só como meio de conciliar).
 *   3. `concluirOperacao` só grava se a cerca ainda é a nossa (worker que perdeu o lease não
 *      sobrescreve quem o assumiu).
 *   4. Resultado incerto (timeout/5xx/resposta perdida) → `desconhecida`. Uma operação incerta NUNCA
 *      volta a criar: cada nova tentativa (do usuário ou do cron, espaçadas por
 *      `ESPACO_CONCILIACAO_MS`) só concilia pela busca. Achou → concluída. Ausência não é prova: depois
 *      de `MAX_CONCILIACOES` buscas vazias ou falhas → `revisao` (bloqueia novos efeitos desta
 *      organização até a plataforma conferir no painel do provedor).
 */

export const LEASE_OPERACAO_MS = 60_000
export const MAX_CONCILIACOES = 3
export const ESPACO_CONCILIACAO_MS = 30_000

export type TipoOperacao = "criar_cliente" | "criar_assinatura" | "criar_checkout" | "cancelar_assinatura"

export type OperacaoReservada = {
  id: string
  organizationId: string
  tipo: TipoOperacao
  chave: string
  referenciaExterna: string
  status: string
  tentativas: number
  conciliacoes: number
  cerca: number
  resultadoId: string | null
  resultado: Record<string, unknown>
  /** A tentativa anterior pode ter tido efeito: concilie antes de criar. */
  incerta: boolean
}

export type Reserva =
  | { estado: "reservada"; op: OperacaoReservada; workerId: string }
  | { estado: "concluida"; op: OperacaoReservada }
  | { estado: "ocupada" }
  | { estado: "revisao"; op: OperacaoReservada }

type DbOp = Pick<PrismaClient, "$transaction">

export async function reservarOperacao(
  db: DbOp,
  dados: { organizationId: string; tipo: TipoOperacao; chave: string; referenciaExterna: string; provedor: ProvedorCobranca; ambiente: ModoAmbienteCobranca; workerId: string },
): Promise<Reserva> {
  return db.$transaction(async (tx) => {
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "billing_operations" ("id", "organizationId", "tipo", "chave", "provedor", "ambiente", "referenciaExterna", "updatedAt")
      VALUES (${`bop_${randomUUID()}`}, ${dados.organizationId}, ${dados.tipo}, ${dados.chave}, ${dados.provedor}, ${dados.ambiente}, ${dados.referenciaExterna}, now())
      ON CONFLICT ("chave") DO NOTHING`)
    const [l] = await tx.$queryRaw<(OperacaoReservada & { lockedUntil: Date | null; updatedAt: Date; agora: Date; donoOrg: string; ambienteOp: string })[]>(Prisma.sql`
      SELECT "id", "organizationId", "organizationId" AS "donoOrg", "tipo", "chave", "referenciaExterna", "status", "tentativas", "conciliacoes",
             "cerca", "resultadoId", "resultado", "lockedUntil", "updatedAt", "ambiente" AS "ambienteOp", now() AS "agora"
        FROM "billing_operations" WHERE "chave" = ${dados.chave} FOR UPDATE`)
    if (!l || l.donoOrg !== dados.organizationId || l.ambienteOp !== dados.ambiente) {
      // Chave de outra organização/ambiente: nunca reaproveitar.
      throw new Error("OPERACAO_CHAVE_CONFLITANTE")
    }
    // Mesma geração de contrato já reservada por OUTRA modalidade (Pix × cartão): uma só por geração.
    if (l.tipo !== dados.tipo) return { estado: "ocupada" }
    const op: OperacaoReservada = { ...l, incerta: false }
    if (l.status === "concluida") return { estado: "concluida", op }
    if (l.status === "revisao") return { estado: "revisao", op }
    if (l.status === "executando" && l.lockedUntil && l.lockedUntil.getTime() > l.agora.getTime()) return { estado: "ocupada" }
    // Conciliações espaçadas: várias tentativas seguidas não esgotam o limite em segundos.
    if (l.status === "desconhecida" && l.agora.getTime() - l.updatedAt.getTime() < ESPACO_CONCILIACAO_MS) return { estado: "ocupada" }
    // pendente | falhou (recusa determinística: pode repetir) | desconhecida | executando com lease vencido.
    const incerta = l.status === "desconhecida" || l.status === "executando"
    const [r] = await tx.$queryRaw<{ cerca: number; tentativas: number }[]>(Prisma.sql`
      UPDATE "billing_operations"
         SET "status" = 'executando', "lockedBy" = ${dados.workerId},
             "lockedUntil" = now() + make_interval(secs => ${LEASE_OPERACAO_MS / 1000}::double precision),
             "cerca" = "cerca" + 1, "tentativas" = "tentativas" + 1, "updatedAt" = now()
       WHERE "id" = ${l.id}
   RETURNING "cerca", "tentativas"`)
    return { estado: "reservada", workerId: dados.workerId, op: { ...op, status: "executando", cerca: r.cerca, tentativas: r.tentativas, incerta } }
  })
}

type DbExec = Pick<PrismaClient, "$executeRaw"> | Prisma.TransactionClient

/** Grava o desfecho SE a cerca ainda for a nossa. Retorna false quando o lease foi perdido. */
export async function concluirOperacao(
  db: DbExec,
  op: { id: string; cerca: number },
  workerId: string,
  desfecho:
    | { status: "concluida"; resultadoId: string | null; resultado?: Record<string, unknown> }
    | { status: "desconhecida" | "falhou" | "revisao"; erro: string; conciliou?: boolean },
): Promise<boolean> {
  const n =
    desfecho.status === "concluida"
      ? await db.$executeRaw(Prisma.sql`
          UPDATE "billing_operations"
             SET "status" = 'concluida', "resultadoId" = ${desfecho.resultadoId}, "resultado" = ${JSON.stringify(desfecho.resultado ?? {})}::jsonb,
                 "ultimoErro" = NULL, "lockedBy" = NULL, "lockedUntil" = NULL, "concluidaEm" = now(), "updatedAt" = now()
           WHERE "id" = ${op.id} AND "cerca" = ${op.cerca} AND "lockedBy" = ${workerId} AND "status" = 'executando'`)
      : await db.$executeRaw(Prisma.sql`
          UPDATE "billing_operations"
             SET "status" = ${desfecho.status}, "ultimoErro" = ${desfecho.erro.slice(0, 120)},
                 "conciliacoes" = "conciliacoes" + ${desfecho.conciliou ? 1 : 0},
                 "lockedBy" = NULL, "lockedUntil" = NULL, "updatedAt" = now()
           WHERE "id" = ${op.id} AND "cerca" = ${op.cerca} AND "lockedBy" = ${workerId} AND "status" = 'executando'`)
  return n === 1
}

/**
 * Executa uma operação de CRIAÇÃO com conciliação prévia:
 *   · `buscar` (pela referência externa) roda SEMPRE antes de `criar`;
 *   · 1 encontrado → conclui com ele (resposta perdida antes / outra instância criou);
 *   · >1 encontrados → `revisao` (duplicidade no provedor: decisão humana);
 *   · busca inconclusiva → não cria (desconhecida + conta conciliação);
 *   · criação com resultado incerto → `desconhecida` (a próxima tentativa concilia primeiro).
 */
export async function executarCriacao<T extends { id: string }>(
  db: DbOp & DbExec,
  reserva: Extract<Reserva, { estado: "reservada" }>,
  passos: { buscar: () => Promise<ResultadoProvedor<T[]>>; criar: () => Promise<ResultadoProvedor<T>>; resultado?: (v: T) => Record<string, unknown> },
): Promise<{ ok: true; valor: T } | { ok: false; estado: "desconhecida" | "falhou" | "revisao" | "lease_perdido"; codigo: string }> {
  const { op, workerId } = reserva
  const semProva = async (codigo: string): Promise<{ ok: false; estado: "revisao" | "desconhecida" | "lease_perdido"; codigo: string }> => {
    const estado: "revisao" | "desconhecida" = op.conciliacoes + 1 >= MAX_CONCILIACOES ? "revisao" : "desconhecida"
    const ok = await concluirOperacao(db, op, workerId, { status: estado, erro: codigo, conciliou: true })
    return { ok: false, estado: ok ? estado : "lease_perdido", codigo }
  }
  const achados = await passos.buscar()
  if (!achados.ok) {
    if (op.incerta) return semProva(`busca:${achados.codigo}`)
    // Primeira tentativa: nada foi pedido ao provedor ainda — falha simples, repetível.
    const ok = await concluirOperacao(db, op, workerId, { status: "falhou", erro: `busca:${achados.codigo}` })
    return { ok: false, estado: ok ? "falhou" : "lease_perdido", codigo: achados.codigo }
  }
  if (achados.valor.length > 1) {
    await concluirOperacao(db, op, workerId, { status: "revisao", erro: "duplicidade_no_provedor", conciliou: true })
    return { ok: false, estado: "revisao", codigo: "duplicidade_no_provedor" }
  }
  if (achados.valor.length === 1) {
    const ok = await concluirOperacao(db, op, workerId, { status: "concluida", resultadoId: achados.valor[0].id, resultado: { conciliada: true } })
    return ok ? { ok: true, valor: achados.valor[0] } : { ok: false, estado: "lease_perdido", codigo: "lease_perdido" }
  }
  // Operação incerta nunca recria: ausência na busca não prova que o efeito não aconteceu.
  if (op.incerta) return semProva("busca:ausente_apos_resultado_incerto")
  const criado = await passos.criar()
  if (criado.ok) {
    const ok = await concluirOperacao(db, op, workerId, { status: "concluida", resultadoId: criado.valor.id, resultado: passos.resultado?.(criado.valor) })
    return ok ? { ok: true, valor: criado.valor } : { ok: false, estado: "lease_perdido", codigo: "lease_perdido" }
  }
  const estado: "desconhecida" | "falhou" = criado.tipo === "desconhecido" ? "desconhecida" : "falhou"
  const ok = await concluirOperacao(db, op, workerId, { status: estado, erro: `criar:${criado.codigo}` })
  return { ok: false, estado: ok ? estado : "lease_perdido", codigo: criado.codigo }
}

/** Operação concluída cujo resultado não confere com o contrato → revisão (sai das provas de propriedade). */
export async function marcarOperacaoEmRevisao(db: DbExec, id: string, erro: string): Promise<void> {
  await db.$executeRaw(Prisma.sql`
    UPDATE "billing_operations" SET "status" = 'revisao', "ultimoErro" = ${erro.slice(0, 120)}, "updatedAt" = now()
     WHERE "id" = ${id} AND "status" = 'concluida'`)
}

/** Há operação sem desfecho provado nesta organização? (bloqueia novos efeitos) */
export async function operacaoPendenteDaOrganizacao(db: Pick<PrismaClient, "$queryRaw"> | Prisma.TransactionClient, organizationId: string) {
  const [l] = await db.$queryRaw<{ status: string; tipo: string }[]>(Prisma.sql`
    SELECT "status", "tipo" FROM "billing_operations"
     WHERE "organizationId" = ${organizationId} AND "status" IN ('revisao', 'desconhecida')
     ORDER BY CASE "status" WHEN 'revisao' THEN 0 ELSE 1 END, "updatedAt" DESC LIMIT 1`)
  return l ?? null
}
