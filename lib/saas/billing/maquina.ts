import { fimDaCarencia, inicioDoDia, periodoDaCobranca, somarUmMes } from "@/lib/saas/billing/datas"
import type { CobrancaProvedor, ModoAmbienteCobranca, ProvedorCobranca, StatusCobrancaNormalizado } from "@/lib/saas/billing/tipos"

/**
 * Máquina de estados da COBRANÇA — SAAS-003 (arquitetura §6.1). Função pura: recebe a assinatura
 * (linha travada) e a cobrança RECONSULTADA no provedor e decide o efeito. Quem chama grava com
 * compare-and-set em `version` + `subscription_history` (mesma autoridade do SAAS-002).
 *
 * Princípios:
 *   · a prova é o estado reconsultado, nunca o corpo do webhook nem o callback do navegador;
 *   · antes de qualquer efeito: mesmo provedor e ambiente, mesmo cliente, assinatura conhecida da
 *     organização, moeda BRL e valor IGUAL ao contratado — senão `revisao`, sem acesso;
 *   · o período só AVANÇA (evento antigo ou repetido não regride uma assinatura conciliada);
 *   · estorno, contestação, estorno parcial e valor divergente NUNCA concedem acesso;
 *   · suspensão administrativa PREVALECE: com `suspended`, o efeito vai para
 *     `statusAntesSuspensao` e às datas — o status continua `suspended` (pagamento não levanta
 *     suspensão) e `limitedSince` não é tocado;
 *   · acesso é decidido por DATAS na leitura (`resolverEntitlement`): `graceEndsAt` gravado aqui
 *     corta o acesso no instante certo mesmo sem webhook nem cron.
 */

export type StatusCobrancaGravado = StatusCobrancaNormalizado | "divergente"

export type AssinaturaCobravel = {
  status: string
  statusAntesSuspensao: string | null
  trialEndsAt: Date | null
  currentPeriodStart: Date | null
  currentPeriodEnd: Date | null
  graceEndsAt: Date | null
  precoContratadoCentavos: number
  provedor: string | null
  provedorAmbiente: string | null
  provedorCustomerId: string | null
  provedorSubscriptionId: string | null
}

export type ModeloNotificacaoCobranca =
  | "cobranca_pagamento_confirmado"
  | "cobranca_pagamento_pendente"
  | "cobranca_renovacao"
  | "cobranca_cancelamento"
  | "cobranca_reativacao"
  | "assinatura_teste_vencido"

export type CamposTransicao = {
  status?: string
  statusAntesSuspensao?: string
  currentPeriodStart?: Date
  currentPeriodEnd?: Date
  graceEndsAt?: Date
  limitedSince?: Date | null
  cancelAtPeriodEnd?: false
}

export type EfeitoCobranca = {
  /** false = não gravar a cobrança nesta organização (pode ser de outra). */
  gravar: boolean
  status: StatusCobrancaGravado
  divergencia: string | null
  periodo: { inicio: Date; fim: Date } | null
  transicao: { de: string; para: string; campos: CamposTransicao; motivo: string } | null
  notificacao: ModeloNotificacaoCobranca | null
  revisao: string | null
}

export type ContextoCobranca = {
  provedor: ProvedorCobranca
  ambiente: ModoAmbienteCobranca
  agora: Date
  /** Assinaturas do provedor que JÁ pertenceram a esta organização (operações concluídas). */
  assinaturasDaOrg: ReadonlySet<string>
  /** Período já aplicado por esta cobrança (linha existente), se houver. */
  periodoAplicadoFim: Date | null
  /** A revogação por estorno/contestação desta cobrança JÁ foi aplicada (não repetir nem empurrar `limitedSince`). */
  estornoJaRegistrado?: boolean
  /** Há cobrança ANTERIOR da mesma assinatura ainda em aberto (pagar a mais nova não pula um mês). */
  cobrancaAnteriorEmAberto?: boolean
}

/**
 * Precedência do status gravado (monotonia): um snapshot reconsultado ANTES de outro (worker lento)
 * nunca rebaixa a cobrança — paga não volta a pendente/vencida; estornada/contestada não volta a paga.
 */
const RANK_STATUS: Record<string, number> = { pendente: 0, vencida: 0, em_analise: 0, divergente: 0, removida: 0, paga: 1, estorno_parcial: 2, contestada: 2, estornada: 3 }
export function statusCobrancaObsoleto(gravado: string, reconsultado: string): boolean {
  return (RANK_STATUS[reconsultado] ?? 0) < (RANK_STATUS[gravado] ?? 0)
}

const STATUS_PAGOS_BASE = new Set(["active", "past_due"])

function semEfeito(status: StatusCobrancaGravado, extra: Partial<EfeitoCobranca> = {}): EfeitoCobranca {
  return { gravar: true, status, divergencia: null, periodo: null, transicao: null, notificacao: null, revisao: null, ...extra }
}

/** Aplica a transição comercial respeitando a suspensão (efeito vai para `statusAntesSuspensao`). */
function transicionar(sub: AssinaturaCobravel, para: string, campos: CamposTransicao, motivo: string): EfeitoCobranca["transicao"] {
  if (sub.status === "suspended") {
    const { limitedSince: _ignorado, ...semLimite } = campos
    return { de: "suspended", para: "suspended", campos: { ...semLimite, statusAntesSuspensao: para }, motivo: `${motivo}_durante_suspensao` }
  }
  return { de: sub.status, para, campos: { ...campos, status: para }, motivo }
}

export function decidirEfeitoCobranca(sub: AssinaturaCobravel, cob: CobrancaProvedor, ctx: ContextoCobranca): EfeitoCobranca {
  // ── Validação de pertencimento (antes de qualquer efeito) ──────────────────────────────────
  if (sub.provedorCustomerId === null || cob.clienteId !== sub.provedorCustomerId) {
    return { ...semEfeito("divergente"), gravar: false, divergencia: "cliente_divergente", revisao: "cliente_divergente" }
  }
  if (!cob.assinaturaId || !ctx.assinaturasDaOrg.has(cob.assinaturaId)) {
    return { ...semEfeito("divergente"), gravar: false, divergencia: "assinatura_desconhecida", revisao: "assinatura_desconhecida" }
  }
  if (sub.provedor !== ctx.provedor || sub.provedorAmbiente !== ctx.ambiente) {
    return semEfeito("divergente", { divergencia: "ambiente_divergente", revisao: "ambiente_divergente" })
  }
  if (cob.moeda !== "BRL") return semEfeito("divergente", { divergencia: "moeda_divergente", revisao: "moeda_divergente" })
  if (!Number.isInteger(cob.valorCentavos) || cob.valorCentavos !== sub.precoContratadoCentavos) {
    // Inclui pagamento parcial: valor diferente do contratado nunca libera acesso.
    return semEfeito("divergente", { divergencia: "valor_divergente", revisao: "valor_divergente" })
  }
  if (cob.assinaturaId !== sub.provedorSubscriptionId) {
    // Cobrança de um contrato já encerrado desta organização (ex.: pago no mesmo instante do cancelamento).
    return semEfeito(cob.status, cob.status === "paga" ? { revisao: "pagamento_em_assinatura_encerrada" } : {})
  }

  const base = sub.status === "suspended" ? (sub.statusAntesSuspensao ?? "trial_expired") : sub.status
  const venceInicio = inicioDoDia(cob.vencimento)
  const descoberta = sub.currentPeriodEnd === null || venceInicio.getTime() >= sub.currentPeriodEnd.getTime()

  switch (cob.status) {
    case "paga": {
      const periodo = periodoDaCobranca(cob.vencimento)
      if (ctx.periodoAplicadoFim !== null) return semEfeito("paga", { periodo })
      if (sub.currentPeriodEnd !== null && periodo.fim.getTime() <= sub.currentPeriodEnd.getTime()) {
        // Período já coberto por outra cobrança: pagamento em duplicidade → revisão (estorno é decisão humana).
        return semEfeito("paga", { revisao: "pagamento_de_periodo_ja_coberto" })
      }
      if (base === "canceled") return semEfeito("paga", { revisao: "pagamento_apos_cancelamento" })
      // Pagar a cobrança mais nova com uma anterior em aberto não avança o período (senão um mês
      // ficaria sem pagamento). Reavaliado a cada conciliação: paga a anterior, esta é aplicada.
      if (ctx.cobrancaAnteriorEmAberto) return semEfeito("paga", { revisao: "pagamento_com_cobranca_anterior_em_aberto" })
      const renovacao = STATUS_PAGOS_BASE.has(base) && sub.currentPeriodEnd !== null
      return {
        ...semEfeito("paga", { periodo }),
        transicao: transicionar(
          sub,
          "active",
          {
            currentPeriodStart: periodo.inicio,
            currentPeriodEnd: periodo.fim,
            graceEndsAt: fimDaCarencia(somarUmMes(cob.vencimento)),
            limitedSince: null,
            cancelAtPeriodEnd: false,
          },
          renovacao ? "pagamento_renovacao" : "pagamento_confirmado",
        ),
        notificacao: renovacao ? "cobranca_renovacao" : "cobranca_pagamento_confirmado",
      }
    }
    case "vencida": {
      if (!descoberta || ctx.periodoAplicadoFim !== null) return semEfeito("vencida")
      if (base !== "active" && base !== "trialing") return semEfeito("vencida")
      return {
        ...semEfeito("vencida"),
        transicao: transicionar(sub, "past_due", { graceEndsAt: fimDaCarencia(cob.vencimento) }, "cobranca_vencida"),
        notificacao: "cobranca_pagamento_pendente",
      }
    }
    case "pendente":
      return semEfeito("pendente", { notificacao: descoberta ? "cobranca_pagamento_pendente" : null })
    case "estornada":
    case "estorno_parcial":
    case "contestada": {
      // Revogação já aplicada por esta cobrança: repetir empurraria `limitedSince` a cada conciliação.
      if (ctx.estornoJaRegistrado) return semEfeito(cob.status)
      const cobriaPeriodoAtual =
        ctx.periodoAplicadoFim !== null && sub.currentPeriodEnd !== null && ctx.periodoAplicadoFim.getTime() === sub.currentPeriodEnd.getTime()
      if (!cobriaPeriodoAtual || !STATUS_PAGOS_BASE.has(base)) return semEfeito(cob.status, { revisao: `cobranca_${cob.status}` })
      // Sem carência nova: o acesso pago é retirado agora (ou ao fim do teste ainda vigente).
      const fimTeste = sub.trialEndsAt && sub.trialEndsAt.getTime() > ctx.agora.getTime() ? sub.trialEndsAt : ctx.agora
      return {
        ...semEfeito(cob.status, { revisao: `cobranca_${cob.status}` }),
        transicao: transicionar(sub, "past_due", { graceEndsAt: fimTeste, ...(fimTeste === ctx.agora ? { limitedSince: ctx.agora } : {}) }, `acesso_revogado_${cob.status}`),
      }
    }
    case "removida":
      return semEfeito("removida")
    default:
      return semEfeito("em_analise", { revisao: "status_nao_conclusivo" })
  }
}
