import { randomUUID } from "node:crypto"
import { Prisma, type PrismaClient } from "@/generated/prisma"
import { decidirEfeitoCobranca, statusCobrancaObsoleto, type AssinaturaCobravel, type CamposTransicao, type EfeitoCobranca } from "@/lib/saas/billing/maquina"
import type { AdaptadorCobranca, CobrancaProvedor } from "@/lib/saas/billing/tipos"
import { enfileirarNotificacao } from "@/lib/saas/outbox"

/**
 * Conciliação da cobrança — SAAS-003 (SAAS-ADR-05). Toda mudança de acesso passa por aqui:
 *   reconsulta no provedor (fora de transação) → transação curta: trava a assinatura (FOR UPDATE),
 *   decide (`maquina.ts`), grava a cobrança, aplica a transição com compare-and-set em `version`,
 *   `subscription_history` e evento na outbox (canal interno, SAAS-005). Relógio = `now()` do banco.
 *
 * Chamadores: webhook (por evento), worker de eventos (recuperação), cron (webhook perdido) e o botão
 * "Verificar pagamento" da tela. Todos convergem no MESMO estado: o efeito é idempotente.
 */

export const LEASE_EVENTO_MS = 60_000
export const MAX_TENTATIVAS_EVENTO = 8

export type DbCobranca = Pick<PrismaClient, "$transaction" | "$queryRaw" | "$executeRaw">
type Tx = Prisma.TransactionClient

export class ConflitoConciliacao extends Error {
  constructor() {
    super("CONFLITO_VERSAO")
    this.name = "ConflitoConciliacao"
  }
}

type LinhaAssinatura = AssinaturaCobravel & { id: string; organizationId: string; version: number; agora: Date }

export async function travarAssinaturaCobranca(tx: Tx, organizationId: string): Promise<LinhaAssinatura | null> {
  const [l] = await tx.$queryRaw<LinhaAssinatura[]>(Prisma.sql`
    SELECT "id", "organizationId", "status", "statusAntesSuspensao", "trialEndsAt", "currentPeriodStart", "currentPeriodEnd", "graceEndsAt",
           "precoContratadoCentavos", "provedor", "provedorAmbiente", "provedorCustomerId", "provedorSubscriptionId", "version", now() AS "agora"
      FROM "subscriptions" WHERE "organizationId" = ${organizationId} FOR UPDATE`)
  return l ?? null
}

/** Assinaturas do provedor que pertencem (ou pertenceram) à organização — prova de propriedade. */
export async function assinaturasDaOrganizacao(tx: Tx | Pick<PrismaClient, "$queryRaw">, organizationId: string): Promise<Set<string>> {
  const linhas = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT "resultadoId" AS "id" FROM "billing_operations"
     WHERE "organizationId" = ${organizationId} AND "tipo" = 'criar_assinatura' AND "status" = 'concluida' AND "resultadoId" IS NOT NULL
    UNION SELECT "provedorSubscriptionId" FROM "subscriptions" WHERE "organizationId" = ${organizationId} AND "provedorSubscriptionId" IS NOT NULL`)
  return new Set(linhas.map((l) => l.id))
}

/** Organização dona de uma assinatura do provedor (pelo vínculo gravado, nunca pelo payload). */
export async function organizacaoDaAssinaturaProvedor(db: Pick<PrismaClient, "$queryRaw">, provedor: string, ambiente: string, assinaturaId: string): Promise<string | null> {
  const [l] = await db.$queryRaw<{ organizationId: string }[]>(Prisma.sql`
    SELECT "organizationId" FROM "subscriptions" WHERE "provedorSubscriptionId" = ${assinaturaId} AND "provedor" = ${provedor} AND "provedorAmbiente" = ${ambiente}
    UNION SELECT "organizationId" FROM "billing_operations"
     WHERE "tipo" = 'criar_assinatura' AND "status" = 'concluida' AND "resultadoId" = ${assinaturaId} AND "provedor" = ${provedor} AND "ambiente" = ${ambiente}`)
  return l?.organizationId ?? null
}

function setTransicao(c: CamposTransicao): Prisma.Sql[] {
  const partes: Prisma.Sql[] = []
  if (c.status !== undefined) partes.push(Prisma.sql`"status" = ${c.status}`)
  if (c.statusAntesSuspensao !== undefined) partes.push(Prisma.sql`"statusAntesSuspensao" = ${c.statusAntesSuspensao}`)
  if (c.currentPeriodStart !== undefined) partes.push(Prisma.sql`"currentPeriodStart" = ${c.currentPeriodStart}`)
  if (c.currentPeriodEnd !== undefined) partes.push(Prisma.sql`"currentPeriodEnd" = ${c.currentPeriodEnd}`)
  if (c.graceEndsAt !== undefined) partes.push(Prisma.sql`"graceEndsAt" = ${c.graceEndsAt}`)
  // Limpar é explícito; marcar NUNCA avança um `limitedSince` já gravado (janelas contadas a partir dele).
  if (c.limitedSince === null) partes.push(Prisma.sql`"limitedSince" = NULL`)
  else if (c.limitedSince !== undefined) partes.push(Prisma.sql`"limitedSince" = COALESCE("limitedSince", ${c.limitedSince})`)
  if (c.cancelAtPeriodEnd !== undefined) partes.push(Prisma.sql`"cancelAtPeriodEnd" = false, "canceledAt" = NULL`)
  return partes
}

/** Grava transição comercial com CAS + histórico. Lança `ConflitoConciliacao` se a versão mudou. */
export async function gravarTransicaoCobranca(
  tx: Tx,
  l: { id: string; version: number; status: string },
  t: { para: string; campos: CamposTransicao; motivo: string },
  ator: string,
  eventoId: string | null,
  extra: Prisma.Sql[] = [],
) {
  const sets = [...setTransicao(t.campos), ...extra]
  const n = await tx.$executeRaw(Prisma.sql`
    UPDATE "subscriptions" SET ${Prisma.join(sets, ", ")}, "version" = "version" + 1, "updatedAt" = now()
     WHERE "id" = ${l.id} AND "version" = ${l.version}`)
  if (n !== 1) throw new ConflitoConciliacao()
  await tx.subscriptionHistory.create({
    data: { subscriptionId: l.id, de: l.status, para: t.para, motivo: t.motivo.slice(0, 500), ator, eventoId, versao: l.version + 1 },
  })
}

export type ResultadoAplicacao = { efeito: EfeitoCobranca | null; revisao: string | null }

/**
 * Aplica UMA cobrança reconsultada. `organizationId` foi resolvido pelo vínculo gravado; a função
 * revalida cliente, assinatura, ambiente, moeda e valor contra a linha travada.
 */
export async function aplicarCobrancaReconsultada(
  db: DbCobranca,
  adaptador: Pick<AdaptadorCobranca, "provedor" | "ambiente">,
  organizationId: string,
  cob: CobrancaProvedor,
  origem: { ator: string; eventoId?: string | null },
): Promise<ResultadoAplicacao> {
  return db.$transaction(async (tx) => {
    const l = await travarAssinaturaCobranca(tx, organizationId)
    if (!l) return { efeito: null, revisao: "organizacao_sem_assinatura" }
    const [existente] = await tx.$queryRaw<{ organizationId: string; periodoFim: Date | null; status: string; estornadoEm: Date | null }[]>(Prisma.sql`
      SELECT "organizationId", "periodoFim", "status", "estornadoEm" FROM "billing_charges"
       WHERE "provedor" = ${adaptador.provedor} AND "provedorChargeId" = ${cob.id} FOR UPDATE`)
    if (existente && existente.organizationId !== organizationId) return { efeito: null, revisao: "cobranca_de_outra_organizacao" }
    // Snapshot mais antigo que o gravado (outro worker já aplicou um estado posterior): nada a fazer.
    // Sem efeito, mas sinalizado: pode ser um worker lento OU uma reversão real no provedor (ex.:
    // contestação ganha pelo lojista: contestada → paga) — a equipe decide, o acesso não muda sozinho.
    if (existente && statusCobrancaObsoleto(existente.status, cob.status)) return { efeito: null, revisao: "status_regrediu_no_provedor" }
    const venceEm = new Date(`${cob.vencimento}T03:00:00.000Z`)
    const [{ anterior }] = await tx.$queryRaw<{ anterior: boolean }[]>(Prisma.sql`
      SELECT EXISTS (SELECT 1 FROM "billing_charges"
                      WHERE "organizationId" = ${organizationId} AND "provedor" = ${adaptador.provedor} AND "provedorSubscriptionId" = ${cob.assinaturaId}
                        AND "provedorChargeId" <> ${cob.id} AND "status" IN ('pendente', 'vencida') AND "venceEm" < ${venceEm}) AS "anterior"`)
    const efeito = decidirEfeitoCobranca(l, cob, {
      provedor: adaptador.provedor,
      ambiente: adaptador.ambiente,
      agora: l.agora,
      assinaturasDaOrg: await assinaturasDaOrganizacao(tx, organizationId),
      periodoAplicadoFim: existente?.periodoFim ?? null,
      estornoJaRegistrado: existente?.estornadoEm != null,
      cobrancaAnteriorEmAberto: anterior,
    })
    if (efeito.gravar) {
      const aplicouPeriodo = efeito.transicao !== null && efeito.periodo !== null
      const estornou = efeito.status === "estornada" || efeito.status === "estorno_parcial" || efeito.status === "contestada"
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO "billing_charges" ("id", "organizationId", "subscriptionId", "provedor", "ambiente", "provedorChargeId", "provedorSubscriptionId",
                                       "metodo", "valorCentavos", "status", "statusProvedor", "venceEm", "pagoEm", "estornadoEm",
                                       "periodoInicio", "periodoFim", "divergencia", "reconsultadaEm", "updatedAt")
        VALUES (${`bch_${randomUUID()}`}, ${organizationId}, ${l.id}, ${adaptador.provedor}, ${adaptador.ambiente}, ${cob.id}, ${cob.assinaturaId},
                ${cob.metodo}, ${cob.valorCentavos}, ${efeito.status}, ${cob.statusProvedor}, ${venceEm},
                ${cob.pagoEm}, ${estornou ? l.agora : null},
                ${aplicouPeriodo ? efeito.periodo!.inicio : null}, ${aplicouPeriodo ? efeito.periodo!.fim : null}, ${efeito.divergencia}, now(), now())
        ON CONFLICT ("provedor", "provedorChargeId") DO UPDATE SET
          "status" = EXCLUDED."status", "statusProvedor" = EXCLUDED."statusProvedor", "valorCentavos" = EXCLUDED."valorCentavos",
          "venceEm" = EXCLUDED."venceEm", "pagoEm" = COALESCE(EXCLUDED."pagoEm", "billing_charges"."pagoEm"),
          "estornadoEm" = COALESCE("billing_charges"."estornadoEm", EXCLUDED."estornadoEm"),
          "periodoInicio" = COALESCE("billing_charges"."periodoInicio", EXCLUDED."periodoInicio"),
          "periodoFim" = COALESCE("billing_charges"."periodoFim", EXCLUDED."periodoFim"),
          "divergencia" = COALESCE(EXCLUDED."divergencia", "billing_charges"."divergencia"),
          "reconsultadaEm" = now(), "updatedAt" = now()`)
    }
    if (efeito.transicao) await gravarTransicaoCobranca(tx, l, efeito.transicao, origem.ator, origem.eventoId ?? null)
    if (efeito.notificacao) {
      await enfileirarNotificacao(tx, {
        dedupeKey: `cobranca:${efeito.notificacao}:${adaptador.provedor}:${cob.id}`,
        canal: "interno",
        modelo: efeito.notificacao,
        destino: `organizacao:${organizationId}`,
        organizationId,
        dados: { cobranca: cob.id, vencimento: cob.vencimento, valorCentavos: cob.valorCentavos },
      })
    }
    await tx.$executeRaw(Prisma.sql`UPDATE "subscriptions" SET "ultimaConciliacaoEm" = now() WHERE "id" = ${l.id}`)
    return { efeito, revisao: efeito.revisao }
  })
}

/** Repete em conflito de versão (outra transição concorrente): o estado reconsultado continua válido. */
async function comRetentativa<T>(f: () => Promise<T>, vezes = 3): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await f()
    } catch (e) {
      if (!(e instanceof ConflitoConciliacao) || i >= vezes) throw e
    }
  }
}

export type ResumoConciliacao = { cobrancas: number; transicoes: number; revisoes: string[]; erro: string | null }

/**
 * Concilia a organização inteira com o provedor: vincula a assinatura criada por checkout (cartão)
 * e reaplica todas as cobranças da assinatura vinculada (ordem de vencimento). Webhook perdido,
 * pagamento atrasado e estado divergente convergem aqui.
 */
export async function conciliarOrganizacao(db: DbCobranca, adaptador: AdaptadorCobranca, organizationId: string, ator: string, eventoId: string | null = null): Promise<ResumoConciliacao> {
  const resumo: ResumoConciliacao = { cobrancas: 0, transicoes: 0, revisoes: [], erro: null }
  const [sub] = await db.$queryRaw<{ provedorSubscriptionId: string | null; provedor: string | null; provedorAmbiente: string | null }[]>(Prisma.sql`
    SELECT "provedorSubscriptionId", "provedor", "provedorAmbiente" FROM "subscriptions" WHERE "organizationId" = ${organizationId}`)
  if (!sub) return { ...resumo, erro: "sem_assinatura" }
  if (sub.provedor !== null && (sub.provedor !== adaptador.provedor || sub.provedorAmbiente !== adaptador.ambiente)) return { ...resumo, erro: "ambiente_divergente" }
  let assinaturaId = sub.provedorSubscriptionId
  if (!assinaturaId) {
    const vinculo = await vincularAssinaturaDeCheckout(db, adaptador, organizationId, ator, eventoId)
    if (vinculo.erro) return { ...resumo, erro: vinculo.erro }
    assinaturaId = vinculo.assinaturaId
  }
  if (!assinaturaId) return resumo
  const cobs = await adaptador.listarCobrancasDaAssinatura(assinaturaId)
  if (!cobs.ok) return { ...resumo, erro: `provedor:${cobs.codigo}` }
  for (const c of [...cobs.valor].sort((a, b) => (a.vencimento < b.vencimento ? -1 : a.vencimento > b.vencimento ? 1 : 0))) {
    // Uma cobrança que falha não impede as demais; o erro é devolvido (quem chama reagenda).
    try {
      const r = await comRetentativa(() => aplicarCobrancaReconsultada(db, adaptador, organizationId, c, { ator, eventoId }))
      resumo.cobrancas += 1
      if (r.efeito?.transicao) resumo.transicoes += 1
      if (r.revisao) resumo.revisoes.push(r.revisao)
    } catch {
      resumo.erro ??= "falha_ao_aplicar_cobranca"
    }
  }
  return resumo
}

/** Checkout de cartão aprovado: o provedor cria a assinatura; aqui ela é vinculada à organização. */
async function vincularAssinaturaDeCheckout(db: DbCobranca, adaptador: AdaptadorCobranca, organizationId: string, ator: string, eventoId: string | null): Promise<{ assinaturaId: string | null; erro: string | null }> {
  const [op] = await db.$queryRaw<{ resultadoId: string; referenciaExterna: string }[]>(Prisma.sql`
    SELECT "resultadoId", "referenciaExterna" FROM "billing_operations"
     WHERE "organizationId" = ${organizationId} AND "tipo" = 'criar_checkout' AND "status" = 'concluida' AND "resultadoId" IS NOT NULL
       AND "provedor" = ${adaptador.provedor} AND "ambiente" = ${adaptador.ambiente}
     ORDER BY "createdAt" DESC LIMIT 1`)
  if (!op) return { assinaturaId: null, erro: null }
  const r = await adaptador.buscarAssinaturaDoCheckout(op.resultadoId, op.referenciaExterna)
  if (!r.ok) return { assinaturaId: null, erro: `provedor:${r.codigo}` }
  if (!r.valor) return { assinaturaId: null, erro: null }
  const a = r.valor
  const vinculada = await comRetentativa(() =>
    db.$transaction(async (tx) => {
      const l = await travarAssinaturaCobranca(tx, organizationId)
      if (!l) return null
      if (l.provedorSubscriptionId) return l.provedorSubscriptionId
      if (a.clienteId !== l.provedorCustomerId || a.referenciaExterna !== op.referenciaExterna || a.valorCentavos !== l.precoContratadoCentavos) return null
      await tx.$executeRaw(Prisma.sql`
        INSERT INTO "billing_operations" ("id", "organizationId", "tipo", "chave", "provedor", "ambiente", "referenciaExterna", "status", "resultadoId", "resultado", "concluidaEm", "updatedAt")
        VALUES (${`bop_${randomUUID()}`}, ${organizationId}, 'criar_assinatura', ${`assinatura-checkout:${adaptador.ambiente}:${op.resultadoId}`}, ${adaptador.provedor}, ${adaptador.ambiente},
                ${op.referenciaExterna}, 'concluida', ${a.id}, ${JSON.stringify({ checkout: op.resultadoId })}::jsonb, now(), now())
        ON CONFLICT ("chave") DO NOTHING`)
      await gravarTransicaoCobranca(tx, l, { para: l.status, campos: {}, motivo: "assinatura_cartao_vinculada" }, ator, eventoId, [Prisma.sql`"provedorSubscriptionId" = ${a.id}`])
      return a.id
    }),
  )
  return vinculada ? { assinaturaId: vinculada, erro: null } : { assinaturaId: null, erro: "checkout_divergente" }
}

// ─── Eventos do webhook ────────────────────────────────────────────────────────────────────────

export type EventoValidado = {
  eventoId: string
  tipo: string
  recursoTipo: "payment" | "subscription" | "checkout" | "pix_automatico"
  recursoId: string | null
}

/** Registra o evento (durável) ANTES de qualquer efeito. Repetição → `novo: false`, nenhum efeito. */
export async function registrarEvento(db: Pick<PrismaClient, "$queryRaw">, adaptador: Pick<AdaptadorCobranca, "provedor" | "ambiente">, ev: EventoValidado): Promise<{ id: string; novo: boolean }> {
  const resumo = { tipo: ev.tipo, recurso: ev.recursoTipo, recursoId: ev.recursoId }
  const [novo] = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
    INSERT INTO "billing_events" ("id", "provedor", "ambiente", "eventoId", "tipo", "recursoTipo", "recursoId", "resumo", "updatedAt")
    VALUES (${`bev_${randomUUID()}`}, ${adaptador.provedor}, ${adaptador.ambiente}, ${ev.eventoId}, ${ev.tipo}, ${ev.recursoTipo}, ${ev.recursoId}, ${JSON.stringify(resumo)}::jsonb, now())
    ON CONFLICT ("provedor", "eventoId") DO NOTHING RETURNING "id"`)
  if (novo) return { id: novo.id, novo: true }
  const [existente] = await db.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT "id" FROM "billing_events" WHERE "provedor" = ${adaptador.provedor} AND "eventoId" = ${ev.eventoId}`)
  return { id: existente.id, novo: false }
}

type EventoReivindicado = { id: string; tipo: string; recursoTipo: string; recursoId: string | null; cerca: number; tentativas: number }

export async function reivindicarEventos(db: Pick<PrismaClient, "$queryRaw">, adaptador: Pick<AdaptadorCobranca, "provedor" | "ambiente">, workerId: string, opcoes: { limite: number; id?: string }): Promise<EventoReivindicado[]> {
  const limite = Math.max(1, Math.min(50, Math.floor(opcoes.limite)))
  return db.$queryRaw<EventoReivindicado[]>(Prisma.sql`
    WITH alvo AS (
      SELECT "id" FROM "billing_events"
       WHERE "provedor" = ${adaptador.provedor} AND "ambiente" = ${adaptador.ambiente}
         AND (${opcoes.id ?? null}::text IS NULL OR "id" = ${opcoes.id ?? null}::text)
         AND (("status" = 'pendente' AND "proximaTentativaEm" <= now()::timestamptz(3)) OR ("status" = 'processando' AND "lockedUntil" < now()))
       ORDER BY "recebidoEm", "id"
       LIMIT ${limite}::int
       FOR UPDATE SKIP LOCKED)
    UPDATE "billing_events" e
       SET "status" = 'processando', "lockedBy" = ${workerId},
           "lockedUntil" = now() + make_interval(secs => ${LEASE_EVENTO_MS / 1000}::double precision),
           "cerca" = e."cerca" + 1, "tentativas" = e."tentativas" + 1, "updatedAt" = now()
      FROM alvo WHERE e."id" = alvo."id"
  RETURNING e."id", e."tipo", e."recursoTipo", e."recursoId", e."cerca", e."tentativas"`)
}

type Desfecho = { status: "processado" | "ignorado" | "revisao"; resultado: string; organizationId: string | null }

/** Decide e aplica o efeito de um evento RECONSULTANDO o provedor (o corpo não é prova). */
export async function processarEvento(db: DbCobranca, adaptador: AdaptadorCobranca, ev: { tipo: string; recursoTipo: string; recursoId: string | null }, eventoId: string): Promise<Desfecho> {
  const ator = "webhook"
  if (ev.recursoTipo === "pix_automatico") return { status: "ignorado", resultado: "pix_automatico_desligado", organizationId: null }
  if (!ev.recursoId) return { status: "ignorado", resultado: "sem_recurso", organizationId: null }
  if (ev.recursoTipo === "payment") {
    const c = await adaptador.consultarCobranca(ev.recursoId)
    if (!c.ok) throw new Error(`PROVEDOR_${c.codigo}`)
    if (!c.valor) return { status: "revisao", resultado: "cobranca_inexistente_no_provedor", organizationId: null }
    const org = c.valor.assinaturaId ? await organizacaoDaAssinaturaProvedor(db, adaptador.provedor, adaptador.ambiente, c.valor.assinaturaId) : null
    if (!org) return { status: "revisao", resultado: "cobranca_sem_organizacao", organizationId: null }
    const r = await comRetentativa(() => aplicarCobrancaReconsultada(db, adaptador, org, c.valor!, { ator, eventoId }))
    if (r.revisao) return { status: "revisao", resultado: r.revisao, organizationId: org }
    return { status: "processado", resultado: r.efeito?.transicao ? r.efeito.transicao.motivo : "sem_transicao", organizationId: org }
  }
  if (ev.recursoTipo === "subscription") {
    const a = await adaptador.consultarAssinatura(ev.recursoId)
    if (!a.ok) throw new Error(`PROVEDOR_${a.codigo}`)
    if (!a.valor) return { status: "revisao", resultado: "assinatura_inexistente_no_provedor", organizationId: null }
    const org = await organizacaoDaAssinaturaProvedor(db, adaptador.provedor, adaptador.ambiente, a.valor.id)
    if (!org) return { status: "revisao", resultado: "assinatura_sem_organizacao", organizationId: null }
    const r = await conciliarOrganizacao(db, adaptador, org, ator, eventoId)
    if (r.erro) throw new Error(`CONCILIACAO_${r.erro}`)
    return { status: r.revisoes.length ? "revisao" : "processado", resultado: r.revisoes[0] ?? "conciliada", organizationId: org }
  }
  // checkout: a organização vem da NOSSA operação que criou o checkout.
  const [op] = await db.$queryRaw<{ organizationId: string }[]>(Prisma.sql`
    SELECT "organizationId" FROM "billing_operations"
     WHERE "tipo" = 'criar_checkout' AND "resultadoId" = ${ev.recursoId} AND "provedor" = ${adaptador.provedor} AND "ambiente" = ${adaptador.ambiente}`)
  if (!op) return { status: "revisao", resultado: "checkout_sem_organizacao", organizationId: null }
  const r = await conciliarOrganizacao(db, adaptador, op.organizationId, ator, eventoId)
  if (r.erro) throw new Error(`CONCILIACAO_${r.erro}`)
  return { status: r.revisoes.length ? "revisao" : "processado", resultado: r.revisoes[0] ?? "conciliada", organizationId: op.organizationId }
}

export type ResumoEventos = { processados: number; revisao: number; ignorados: number; reagendados: number; leasePerdido: number }

/** Worker recuperável: reivindica (lease + cerca), processa e encerra SÓ se a cerca ainda é a sua. */
export async function processarEventosPendentes(
  db: DbCobranca,
  adaptador: AdaptadorCobranca,
  opcoes: { workerId?: string; limite?: number; id?: string; prazoAteMs?: number; relogioMs?: () => number } = {},
): Promise<ResumoEventos> {
  const workerId = opcoes.workerId ?? `bev-${randomUUID()}`
  const relogio = opcoes.relogioMs ?? Date.now
  const resumo: ResumoEventos = { processados: 0, revisao: 0, ignorados: 0, reagendados: 0, leasePerdido: 0 }
  const lote = await reivindicarEventos(db, adaptador, workerId, { limite: opcoes.limite ?? 20, id: opcoes.id })
  for (const [idx, ev] of lote.entries()) {
    if (opcoes.prazoAteMs !== undefined && relogio() >= opcoes.prazoAteMs) {
      // Devolve eventos reivindicados ainda não tentados para a fila sem estourar o prazo global (P1-8).
      const restantes = lote.slice(idx)
      for (const r of restantes) {
        await db.$executeRaw(Prisma.sql`
          UPDATE "billing_events"
             SET "status" = 'pendente', "tentativas" = GREATEST(0, "tentativas" - 1),
                 "lockedBy" = NULL, "lockedUntil" = NULL, "updatedAt" = now()
           WHERE "id" = ${r.id} AND "cerca" = ${r.cerca} AND "lockedBy" = ${workerId} AND "status" = 'processando'`).catch(() => 0)
      }
      break
    }
    let d: Desfecho | null = null
    let erro: string | null = null
    try {
      d = await processarEvento(db, adaptador, ev, ev.id)
    } catch (e) {
      erro = (e instanceof Error ? e.message : "erro").replace(/[^A-Za-z0-9_:.-]/g, "_").slice(0, 120)
    }
    let n: number
    if (d) {
      n = await db.$executeRaw(Prisma.sql`
        UPDATE "billing_events" SET "status" = ${d.status}, "resultado" = ${d.resultado}, "organizationId" = ${d.organizationId},
               "processadoEm" = now(), "lockedBy" = NULL, "lockedUntil" = NULL, "ultimoErro" = NULL, "updatedAt" = now()
         WHERE "id" = ${ev.id} AND "cerca" = ${ev.cerca} AND "lockedBy" = ${workerId} AND "status" = 'processando'`)
      if (n === 1) resumo[d.status === "processado" ? "processados" : d.status === "revisao" ? "revisao" : "ignorados"] += 1
    } else {
      const esgotou = ev.tentativas >= MAX_TENTATIVAS_EVENTO
      n = await db.$executeRaw(Prisma.sql`
        UPDATE "billing_events" SET "status" = ${esgotou ? "revisao" : "pendente"}, "ultimoErro" = ${erro},
               "proximaTentativaEm" = now() + make_interval(secs => ${Math.min(3600, 30 * 2 ** Math.min(ev.tentativas, 7))}::double precision),
               "lockedBy" = NULL, "lockedUntil" = NULL, "updatedAt" = now()
         WHERE "id" = ${ev.id} AND "cerca" = ${ev.cerca} AND "lockedBy" = ${workerId} AND "status" = 'processando'`)
      if (n === 1) resumo[esgotou ? "revisao" : "reagendados"] += 1
    }
    if (n !== 1) resumo.leasePerdido += 1
  }
  return resumo
}
