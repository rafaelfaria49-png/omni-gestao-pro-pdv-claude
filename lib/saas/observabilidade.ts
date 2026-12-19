/**
 * Observabilidade comercial sem PII e matriz de limiares de alerta — OMNI-SAAS-006A (§12).
 *
 * Registra apenas contadores, durações e códigos sanitizados (nunca email, CPF, token,
 * payload de webhook ou dados de cartão). Permite avaliação determinística em testes e
 * emissão estruturada em JSON pelo cron `/api/cron/saas` e rotas comerciais.
 */

export type SeveridadeAlertaSaas = "info" | "aviso" | "critico"

export type AlertaOperacionalSaas = {
  codigo:
    | "CRON_INTERROMPIDO_POR_PRAZO"
    | "CRON_LATENCIA_ALTA"
    | "OUTBOX_FALHAS_ELEVADAS"
    | "OUTBOX_RESULTADOS_DESCONHECIDOS"
    | "COBRANCA_DIVERGENCIAS_OU_REVISOES"
    | "WEBHOOK_FALHAS_REAGENDADAS"
    | "CADASTRO_ERROS_ELEVADOS"
    | "PROVISIONAMENTO_FALHAS"
    | "AUTORIZACAO_RECUSAS_ELEVADAS"
  severidade: SeveridadeAlertaSaas
  valor: number
  limiar: number
  descricao: string
}

export type LimiaresObservabilidadeSaas = {
  cronDuracaoAlertaMs: number
  outboxFalhasPorExecucao: number
  outboxDesconhecidosPorExecucao: number
  cobrancaErrosPorExecucao: number
  webhookReagendadosPorExecucao: number
  cadastroErrosPorHora: number
  provisionamentoFalhasPorHora: number
  autorizacaoRecusasPorHora: number
}

export const LIMIARES_OBSERVABILIDADE_SAAS: Readonly<LimiaresObservabilidadeSaas> = Object.freeze({
  cronDuracaoAlertaMs: 35_000,
  outboxFalhasPorExecucao: 3,
  outboxDesconhecidosPorExecucao: 1,
  cobrancaErrosPorExecucao: 1,
  webhookReagendadosPorExecucao: 3,
  cadastroErrosPorHora: 10,
  provisionamentoFalhasPorHora: 1,
  autorizacaoRecusasPorHora: 20,
})

export type SnapshotMetricasSaas = {
  cronDecorridoMs: number
  cronInterrompidoPorPrazo: boolean
  outboxFalhas: number
  outboxDesconhecidos: number
  cobrancaErrosOuRevisoes: number
  webhookReagendados: number
  cadastroErros?: number
  provisionamentoFalhas?: number
  autorizacaoRecusas?: number
}

export function avaliarAlertasOperacionaisSaas(
  m: SnapshotMetricasSaas,
  limiares: LimiaresObservabilidadeSaas = LIMIARES_OBSERVABILIDADE_SAAS,
): AlertaOperacionalSaas[] {
  const alertas: AlertaOperacionalSaas[] = []

  if (m.cronInterrompidoPorPrazo) {
    alertas.push({
      codigo: "CRON_INTERROMPIDO_POR_PRAZO",
      severidade: "aviso",
      valor: m.cronDecorridoMs,
      limiar: limiares.cronDuracaoAlertaMs,
      descricao: "Cron comercial interrompeu etapa(s) para preservar o teto global de 45s.",
    })
  }
  if (m.cronDecorridoMs >= limiares.cronDuracaoAlertaMs) {
    alertas.push({
      codigo: "CRON_LATENCIA_ALTA",
      severidade: "aviso",
      valor: m.cronDecorridoMs,
      limiar: limiares.cronDuracaoAlertaMs,
      descricao: "Duração do cron comercial próxima do teto global; avaliar volume ou plano Pro (D-14).",
    })
  }
  if (m.outboxFalhas >= limiares.outboxFalhasPorExecucao) {
    alertas.push({
      codigo: "OUTBOX_FALHAS_ELEVADAS",
      severidade: "critico",
      valor: m.outboxFalhas,
      limiar: limiares.outboxFalhasPorExecucao,
      descricao: "Falhas definitivas de entrega na outbox acima do limiar operacional.",
    })
  }
  if (m.outboxDesconhecidos >= limiares.outboxDesconhecidosPorExecucao) {
    alertas.push({
      codigo: "OUTBOX_RESULTADOS_DESCONHECIDOS",
      severidade: "critico",
      valor: m.outboxDesconhecidos,
      limiar: limiares.outboxDesconhecidosPorExecucao,
      descricao: "Notificações encerradas com resultado externo desconhecido exigem conferência manual.",
    })
  }
  if (m.cobrancaErrosOuRevisoes >= limiares.cobrancaErrosPorExecucao) {
    alertas.push({
      codigo: "COBRANCA_DIVERGENCIAS_OU_REVISOES",
      severidade: "critico",
      valor: m.cobrancaErrosOuRevisoes,
      limiar: limiares.cobrancaErrosPorExecucao,
      descricao: "Divergências ou operações de cobrança pendentes de revisão humana.",
    })
  }
  if (m.webhookReagendados >= limiares.webhookReagendadosPorExecucao) {
    alertas.push({
      codigo: "WEBHOOK_FALHAS_REAGENDADAS",
      severidade: "aviso",
      valor: m.webhookReagendados,
      limiar: limiares.webhookReagendadosPorExecucao,
      descricao: "Acúmulo de eventos de webhook reagendados por instabilidade do provedor.",
    })
  }
  if ((m.cadastroErros ?? 0) >= limiares.cadastroErrosPorHora) {
    alertas.push({
      codigo: "CADASTRO_ERROS_ELEVADOS",
      severidade: "aviso",
      valor: m.cadastroErros ?? 0,
      limiar: limiares.cadastroErrosPorHora,
      descricao: "Taxa de erros de cadastro acima do limiar na janela horária.",
    })
  }
  if ((m.provisionamentoFalhas ?? 0) >= limiares.provisionamentoFalhasPorHora) {
    alertas.push({
      codigo: "PROVISIONAMENTO_FALHAS",
      severidade: "critico",
      valor: m.provisionamentoFalhas ?? 0,
      limiar: limiares.provisionamentoFalhasPorHora,
      descricao: "Falha no provisionamento atômico de organização self-service.",
    })
  }
  if ((m.autorizacaoRecusas ?? 0) >= limiares.autorizacaoRecusasPorHora) {
    alertas.push({
      codigo: "AUTORIZACAO_RECUSAS_ELEVADAS",
      severidade: "aviso",
      valor: m.autorizacaoRecusas ?? 0,
      limiar: limiares.autorizacaoRecusasPorHora,
      descricao: "Recusas de autorização comercial/plataforma acima do limiar (possível abuso ou erro de papel).",
    })
  }

  return alertas
}

/** Emite telemetria estruturada 100% livre de PII em stdout/stderr (observabilidade serverless). */
export function registrarTelemetriaCronSaas(
  execucao: string,
  ambiente: string,
  metricas: SnapshotMetricasSaas,
  alertas: AlertaOperacionalSaas[],
): void {
  const payload = {
    event: "saas_cron_telemetria",
    v: 1,
    execucao,
    ambiente,
    cronDecorridoMs: metricas.cronDecorridoMs,
    cronInterrompidoPorPrazo: metricas.cronInterrompidoPorPrazo,
    outboxFalhas: metricas.outboxFalhas,
    outboxDesconhecidos: metricas.outboxDesconhecidos,
    cobrancaErrosOuRevisoes: metricas.cobrancaErrosOuRevisoes,
    webhookReagendados: metricas.webhookReagendados,
    alertas: alertas.map((a) => ({ codigo: a.codigo, severidade: a.severidade, valor: a.valor })),
  }
  if (alertas.some((a) => a.severidade === "critico")) {
    console.error(JSON.stringify(payload))
  } else {
    console.info(JSON.stringify(payload))
  }
}
