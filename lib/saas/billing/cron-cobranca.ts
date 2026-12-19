import { randomUUID } from "node:crypto"
import { Prisma, type PrismaClient } from "@/generated/prisma"
import { conciliarOrganizacao, processarEventosPendentes, type ResumoEventos } from "@/lib/saas/billing/conciliacao"
import { cancelarRenovacao, contratarAssinatura, VALIDADE_CHECKOUT_MS } from "@/lib/saas/billing/contratacao"
import { concluirOperacao, ESPACO_CONCILIACAO_MS, executarCriacao, reservarOperacao, type TipoOperacao } from "@/lib/saas/billing/operacoes"
import type { AdaptadorCobranca } from "@/lib/saas/billing/tipos"

/**
 * Conciliação periódica da cobrança — SAAS-003 (cron protegido `/api/cron/saas`).
 *
 * O ACESSO não depende disto: as datas gravadas (`graceEndsAt`, `currentPeriodEnd`) já decidem na
 * leitura. O cron só recupera o que a entrega do provedor perdeu:
 *   1. eventos registrados e não processados (worker com lease + cerca);
 *   2. operações com resultado DESCONHECIDO (ou lease vencido): criação só concilia pela busca (nunca
 *      recria) e a assinatura Pix conciliada é VINCULADA (validada contra o contrato); checkout incerto
 *      (sem busca) vai para revisão depois da validade; cancelamento incerto é retomado (DELETE é
 *      idempotente) e, sem prova, vai para revisão;
 *   3. assinaturas vinculadas sem conciliação recente, em atraso ou aguardando pagamento: reconsulta
 *      todas as cobranças (webhook perdido, pagamento atrasado, estado divergente).
 */

export const LIMITE_ORGANIZACOES_CRON = 20
export const LIMITE_OPERACOES_CRON = 10

export type ResumoCronCobranca = { eventos: ResumoEventos; operacoes: { conciliadas: number; semProva: number; vinculadas: number }; organizacoes: { conciliadas: number; comErro: number; transicoes: number } }
const CTX_CRON = (organizationId: string) => ({ organizationId, adminUserId: "sistema", ator: "sistema:cron-cobranca" })

type Db = PrismaClient

export async function conciliarCobrancas(
  db: Db,
  adaptador: AdaptadorCobranca,
  prazo: { ate: number; relogioMs?: () => number } = { ate: Date.now() + 30_000 },
): Promise<ResumoCronCobranca> {
  const relogio = prazo.relogioMs ?? Date.now
  const workerId = `cron-cobranca-${randomUUID()}`
  const eventos = await processarEventosPendentes(db, adaptador, {
    workerId,
    limite: 20,
    prazoAteMs: prazo.ate,
    relogioMs: relogio,
  })
  const operacoes = { conciliadas: 0, semProva: 0, vinculadas: 0 }
  const incertas = await db.$queryRaw<{ organizationId: string; tipo: TipoOperacao; chave: string; referenciaExterna: string }[]>(Prisma.sql`
    SELECT "organizationId", "tipo", "chave", "referenciaExterna" FROM "billing_operations"
     WHERE "provedor" = ${adaptador.provedor} AND "ambiente" = ${adaptador.ambiente}
       AND (("status" = 'desconhecida' AND "updatedAt" < now() - make_interval(secs => ${ESPACO_CONCILIACAO_MS / 1000}::double precision))
            OR ("status" = 'executando' AND "lockedUntil" < now()))
       -- checkout incerto só é tratável depois da validade: não ocupa a fila antes disso.
       AND ("tipo" <> 'criar_checkout' OR "createdAt" < now() - make_interval(secs => ${VALIDADE_CHECKOUT_MS / 1000}::double precision))
     ORDER BY "updatedAt" LIMIT ${LIMITE_OPERACOES_CRON}::int`)
  for (const op of incertas) {
    if (relogio() > prazo.ate) break
    if (op.tipo === "cancelar_assinatura") {
      const c = await cancelarRenovacao(db, adaptador, CTX_CRON(op.organizationId), { chave: op.chave, assinaturaId: op.referenciaExterna }).catch(() => null)
      if (c?.ok && c.estado === "cancelada") operacoes.conciliadas += 1
      else operacoes.semProva += 1
      if ((c?.ok && c.estado !== "cancelada") || (c && !c.ok && ["NADA_A_RETOMAR", "NADA_A_CANCELAR", "AMBIENTE_DIVERGENTE", "SEM_ASSINATURA"].includes(c.codigo))) {
        // A retomada não se aplica mais (a assinatura vinculada mudou): sem prova do DELETE incerto,
        // vai para revisão em vez de ficar no topo da fila para sempre.
        await db.$executeRaw(Prisma.sql`
          UPDATE "billing_operations" SET "status" = 'revisao', "ultimoErro" = 'cancelamento_incerto_nao_retomavel', "lockedBy" = NULL, "lockedUntil" = NULL, "updatedAt" = now()
           WHERE "chave" = ${op.chave} AND "status" IN ('desconhecida', 'executando') AND ("lockedUntil" IS NULL OR "lockedUntil" < now())`)
      }
      continue
    }
    if (op.tipo === "criar_checkout") {
      // Checkout não tem busca: incerto nunca recria. Depois da validade (não pode mais ser pago),
      // vai para revisão humana — a organização fica bloqueada para novos efeitos até a conferência.
      const r = await reservarOperacao(db, { ...op, provedor: adaptador.provedor, ambiente: adaptador.ambiente, workerId })
      if (r.estado !== "reservada") continue
      await concluirOperacao(db, r.op, workerId, { status: "revisao", erro: "checkout_incerto_sem_busca", conciliou: true })
      operacoes.semProva += 1
      continue
    }
    const r = await reservarOperacao(db, { ...op, provedor: adaptador.provedor, ambiente: adaptador.ambiente, workerId })
    if (r.estado !== "reservada") continue
    const c = await executarCriacao<{ id: string }>(db, r, {
      buscar: async () => {
        if (op.tipo === "criar_cliente") {
          const b = await adaptador.buscarClientesPorReferencia(op.referenciaExterna)
          return b.ok ? { ok: true, valor: b.valor.filter((x) => !x.removido) } : b
        }
        return adaptador.buscarAssinaturasPorReferencia(op.referenciaExterna)
      },
      // Operação incerta nunca recria (executarCriacao garante); este passo não é alcançado.
      criar: async () => ({ ok: false, tipo: "recusado", codigo: "cron_nao_cria" }),
    })
    if (!c.ok) {
      operacoes.semProva += 1
      continue
    }
    operacoes.conciliadas += 1
    if (op.tipo === "criar_assinatura") {
      // Conciliada = criada no provedor: vincula (mesma validação do clique) — nunca deixa uma
      // recorrência viva sem dono no OmniGestão. Divergente → revisão dentro de contratarAssinatura.
      const v = await contratarAssinatura(db, adaptador, CTX_CRON(op.organizationId), { metodo: "pix", urlBase: "", apenasVincular: true }).catch(() => null)
      if (v?.ok) operacoes.vinculadas += 1
    }
  }
  const organizacoes = { conciliadas: 0, comErro: 0, transicoes: 0 }
  const alvos = await db.$queryRaw<{ organizationId: string }[]>(Prisma.sql`
    SELECT "organizationId" FROM "subscriptions"
     WHERE "provedor" = ${adaptador.provedor} AND "provedorAmbiente" = ${adaptador.ambiente}
       AND ("provedorSubscriptionId" IS NOT NULL OR "metodoPagamento" = 'cartao')
       AND ("ultimaConciliacaoEm" IS NULL OR "ultimaConciliacaoEm" < now() - interval '6 hours'
            OR ("status" IN ('past_due', 'pending_payment') AND "ultimaConciliacaoEm" < now() - interval '15 minutes')
            OR ("currentPeriodEnd" IS NOT NULL AND "currentPeriodEnd" < now() + interval '6 days' AND "ultimaConciliacaoEm" < now() - interval '1 hour'))
     ORDER BY "ultimaConciliacaoEm" ASC NULLS FIRST LIMIT ${LIMITE_ORGANIZACOES_CRON}::int`)
  for (const a of alvos) {
    if (relogio() > prazo.ate) break
    try {
      const r = await conciliarOrganizacao(db, adaptador, a.organizationId, "sistema:cron-cobranca")
      if (r.erro) organizacoes.comErro += 1
      else organizacoes.conciliadas += 1
      organizacoes.transicoes += r.transicoes
    } catch {
      organizacoes.comErro += 1
    } finally {
      // Toda TENTATIVA conta (com ou sem cobrança aplicada, com ou sem erro): organizações que não
      // progridem vão para o fim da fila e não impedem as demais de serem conciliadas.
      await db.$executeRaw(Prisma.sql`UPDATE "subscriptions" SET "ultimaConciliacaoEm" = now() WHERE "organizationId" = ${a.organizationId}`).catch(() => 0)
    }
  }
  return { eventos, operacoes, organizacoes }
}
