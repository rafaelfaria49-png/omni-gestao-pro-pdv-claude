import { Prisma } from "@/generated/prisma"
import { registrarAuditoriaPlataforma, type AcaoPlataforma } from "@/lib/saas/platform-audit"

/**
 * Operações administrativas da PLATAFORMA sobre a assinatura — SAAS-002.
 *
 * Contrato (todas):
 *   · rodam DENTRO da transação do chamador (rota da plataforma ou teste), com a linha da assinatura
 *     travada (`FOR UPDATE`) e compare-and-set por `version`;
 *   · relógio = `now()` do banco;
 *   · cada mudança grava `subscription_history` (ator `plataforma:<id>`) e `platform_audit_logs`
 *     com motivo obrigatório;
 *   · nada aqui apaga dado, desativa usuário ou cobra.
 *
 * Regras comerciais:
 *   · suspensão administrativa PREVALECE sobre cortesia e extensão (aprovada 2026-11-24): com a
 *     assinatura suspensa, conceder cortesia ou estender teste é recusado (reative antes);
 *   · extensão do teste: teto de 30 dias corridos contados de `trialStartedAt` (D-05 — PROPOSTA ao
 *     Founder); estender limpa `limitedSince` e volta para `trialing`;
 *   · cortesia: até uma data futura; revogar = encerrar agora (o limite passa a contar do fim dela).
 *
 * Exposição em tela da plataforma fica para o SAAS-004 (console comercial). Aqui: serviço + testes.
 */

export const TETO_TESTE_TOTAL_DIAS = 30
const DIA_MS = 24 * 60 * 60 * 1000

export class OperacaoAssinaturaRecusada extends Error {
  constructor(readonly codigo: string, mensagem: string) {
    super(mensagem)
    this.name = "OperacaoAssinaturaRecusada"
  }
}

type Linha = {
  id: string
  organizationId: string
  status: string
  version: number
  trialStartedAt: Date | null
  trialEndsAt: Date | null
  cortesiaAte: Date | null
  suspendedMode: string | null
  agora: Date
}

type Ator = { adminUserId: string; motivo: string }

async function travar(tx: Prisma.TransactionClient, organizationId: string): Promise<Linha> {
  const [l] = await tx.$queryRaw<Linha[]>(Prisma.sql`
    SELECT "id", "organizationId", "status", "version", "trialStartedAt", "trialEndsAt", "cortesiaAte", "suspendedMode", now() AS "agora"
      FROM "subscriptions" WHERE "organizationId" = ${organizationId} FOR UPDATE`)
  if (!l) throw new OperacaoAssinaturaRecusada("ASSINATURA_INEXISTENTE", "A organização não tem assinatura.")
  return l
}

function exigirMotivo(a: Ator) {
  if (!a.adminUserId?.trim()) throw new OperacaoAssinaturaRecusada("ATOR_OBRIGATORIO", "Ator da plataforma obrigatório.")
  if (!a.motivo?.trim() || a.motivo.trim().length < 5) throw new OperacaoAssinaturaRecusada("MOTIVO_OBRIGATORIO", "Informe o motivo (mínimo 5 caracteres).")
}

async function gravar(
  tx: Prisma.TransactionClient,
  l: Linha,
  ator: Ator,
  acao: AcaoPlataforma,
  set: Prisma.Sql,
  para: string,
  depois: Record<string, unknown>,
) {
  const n = await tx.$executeRaw(Prisma.sql`
    UPDATE "subscriptions" SET ${set}, "version" = "version" + 1, "updatedAt" = now()
     WHERE "id" = ${l.id} AND "version" = ${l.version}`)
  if (n !== 1) throw new OperacaoAssinaturaRecusada("CONFLITO_VERSAO", "A assinatura mudou durante a operação. Recarregue e tente de novo.")
  await tx.subscriptionHistory.create({
    data: { subscriptionId: l.id, de: l.status, para, ator: `plataforma:${ator.adminUserId}`, versao: l.version + 1, motivo: `${acao}: ${ator.motivo.trim()}`.slice(0, 500) },
  })
  await registrarAuditoriaPlataforma(tx, {
    atorId: ator.adminUserId, acao, motivo: ator.motivo.trim(), organizationId: l.organizationId,
    antes: { status: l.status, version: l.version }, depois: { ...depois, status: para, version: l.version + 1 },
  })
}

/**
 * Instante em que o acesso pleno JÁ tinha acabado (teste vencido, cortesia encerrada) ou `now()`.
 * Suspender/reativar nunca empurra `limitedSince` para frente: isso reabriria a janela de 24 h do
 * caixa aberto antes do limite (P2-01 da revisão). Status pagos (active/past_due/canceled) não são
 * gravados por nenhum caminho no SAAS-002 — o SAAS-003 deve estender esta derivação a eles.
 */
const LIMITE_JA_ATINGIDO = Prisma.sql`LEAST(
  now(),
  COALESCE("limitedSince", now()),
  CASE WHEN "status" IN ('trialing', 'trial_expired') AND "trialEndsAt" IS NOT NULL AND "trialEndsAt" <= now()
       THEN GREATEST("trialEndsAt", LEAST(COALESCE("cortesiaAte", "trialEndsAt"), now()))
       ELSE now() END)`

export async function suspenderAssinatura(tx: Prisma.TransactionClient, organizationId: string, modo: "limitado" | "bloqueado", ator: Ator) {
  exigirMotivo(ator)
  const l = await travar(tx, organizationId)
  if (l.status === "suspended") throw new OperacaoAssinaturaRecusada("JA_SUSPENSA", "A assinatura já está suspensa.")
  await gravar(tx, l, ator, "assinatura.suspender",
    Prisma.sql`"status" = 'suspended', "suspendedAt" = now(), "suspendedMode" = ${modo}, "suspendedReason" = ${ator.motivo.trim().slice(0, 500)}, "limitedSince" = ${LIMITE_JA_ATINGIDO}`,
    "suspended", { modo })
}

/** Volta ao estado comercial anterior conforme as datas: teste ainda válido → `trialing`; senão `trial_expired`. */
export async function reativarAssinatura(tx: Prisma.TransactionClient, organizationId: string, ator: Ator) {
  exigirMotivo(ator)
  const l = await travar(tx, organizationId)
  if (l.status !== "suspended") throw new OperacaoAssinaturaRecusada("NAO_SUSPENSA", "A assinatura não está suspensa.")
  const testeValido = l.trialEndsAt !== null && l.agora.getTime() < l.trialEndsAt.getTime()
  const para = testeValido ? "trialing" : "trial_expired"
  await gravar(tx, l, ator, "assinatura.reativar",
    testeValido
      ? Prisma.sql`"status" = ${para}, "suspendedAt" = NULL, "suspendedMode" = NULL, "suspendedReason" = NULL, "limitedSince" = NULL`
      // Sem teste válido: o limite NÃO recomeça (a janela do caixa não reabre com a reativação).
      : Prisma.sql`"status" = ${para}, "suspendedAt" = NULL, "suspendedMode" = NULL, "suspendedReason" = NULL, "limitedSince" = LEAST(COALESCE("limitedSince", now()), COALESCE("trialEndsAt", now()))`,
    para, {})
}

export async function concederCortesia(tx: Prisma.TransactionClient, organizationId: string, ate: Date, ator: Ator) {
  exigirMotivo(ator)
  const l = await travar(tx, organizationId)
  if (l.status === "suspended") throw new OperacaoAssinaturaRecusada("SUSPENSA", "Assinatura suspensa: a suspensão prevalece sobre cortesia. Reative antes.")
  if (!(ate instanceof Date) || !Number.isFinite(ate.getTime()) || ate.getTime() <= l.agora.getTime()) {
    throw new OperacaoAssinaturaRecusada("DATA_INVALIDA", "A cortesia precisa terminar no futuro.")
  }
  await gravar(tx, l, ator, "cortesia.conceder", Prisma.sql`"cortesiaAte" = ${ate}`, l.status, { cortesiaAte: ate.toISOString() })
}

export async function revogarCortesia(tx: Prisma.TransactionClient, organizationId: string, ator: Ator) {
  exigirMotivo(ator)
  const l = await travar(tx, organizationId)
  if (!l.cortesiaAte || l.cortesiaAte.getTime() <= l.agora.getTime()) throw new OperacaoAssinaturaRecusada("SEM_CORTESIA", "Não há cortesia vigente.")
  // Encerra agora: o resolvedor passa a contar o limite do fim da cortesia (janela do caixa preservada).
  await gravar(tx, l, ator, "cortesia.revogar", Prisma.sql`"cortesiaAte" = now()`, l.status, {})
}

export async function estenderTeste(tx: Prisma.TransactionClient, organizationId: string, dias: number, ator: Ator) {
  exigirMotivo(ator)
  if (!Number.isInteger(dias) || dias < 1 || dias > TETO_TESTE_TOTAL_DIAS) {
    throw new OperacaoAssinaturaRecusada("DIAS_INVALIDOS", `Informe de 1 a ${TETO_TESTE_TOTAL_DIAS} dias.`)
  }
  const l = await travar(tx, organizationId)
  if (l.status === "suspended") throw new OperacaoAssinaturaRecusada("SUSPENSA", "Assinatura suspensa: a suspensão prevalece sobre a extensão. Reative antes.")
  if (l.status !== "trialing" && l.status !== "trial_expired") throw new OperacaoAssinaturaRecusada("FORA_DO_TESTE", "Só é possível estender o teste de uma conta em teste.")
  if (!l.trialStartedAt) throw new OperacaoAssinaturaRecusada("SEM_TESTE", "Esta conta não teve teste gratuito.")
  const base = l.trialEndsAt && l.trialEndsAt.getTime() > l.agora.getTime() ? l.trialEndsAt : l.agora
  const novoFim = new Date(base.getTime() + dias * DIA_MS)
  const teto = new Date(l.trialStartedAt.getTime() + TETO_TESTE_TOTAL_DIAS * DIA_MS)
  if (novoFim.getTime() > teto.getTime()) {
    throw new OperacaoAssinaturaRecusada("TETO_TESTE", `O teste não pode passar de ${TETO_TESTE_TOTAL_DIAS} dias no total (até ${teto.toISOString()}).`)
  }
  await gravar(tx, l, ator, "teste.estender", Prisma.sql`"status" = 'trialing', "trialEndsAt" = ${novoFim}, "limitedSince" = NULL`, "trialing", { trialEndsAt: novoFim.toISOString(), dias })
}
