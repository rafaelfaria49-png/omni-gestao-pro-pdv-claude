import "server-only"

const failures = {
  commercial_revision_limit: { status: 409, message: "O histórico atingiu o limite de revisões do laboratório. Preserve a auditoria antes de preparar outro banco descartável." },
  commercial_catalog_limit: { status: 409, message: "O produto excede o limite de vínculos do laboratório. Revise os vínculos antes de continuar." },
  commercial_cost_missing: { status: 422, message: "Cadastre um custo de referência para este produto ou variante." },
  commercial_target_unsupported: { status: 422, message: "Este vínculo exige um contrato de precificação próprio." },
  commercial_conflict: { status: 409, message: "A revisão mudou ou a operação já foi concluída. Atualize a fila." },
  commercial_missing: { status: 404, message: "Proposta não encontrada nesta unidade." },
  commercial_validation: { status: 422, message: "Corrija as pendências desta revisão antes da aprovação." },
  lifecycle_claims_limit: { status: 409, message: "Volume de reclamações acima do limite de leitura. Confira o pós-venda no canal." },
  lifecycle_stock_conflict: { status: 409, message: "Não foi possível aplicar o movimento. Concilie o estoque e reprocese." },
  lifecycle_shadow_limit: { status: 409, message: "O conjunto de vínculos excede o limite de reconciliação do laboratório." },
  not_configured: { status: 403, message: "Mercado Livre não configurado para esta unidade." },
  invalid_state: { status: 400, message: "Autorização inválida ou expirada. Inicie a conexão novamente." },
  invalid_seller_id: { status: 400, message: "Informe o ID numérico do vendedor do Mercado Livre." },
  denied: { status: 400, message: "Autorização cancelada no Mercado Livre." },
  account_mismatch: { status: 409, message: "Use a conta autorizada para esta unidade. A conta informada não pode ser vinculada aqui." },
  test_seller_required: { status: 403, message: "Este Preview exige um vendedor oficial de teste do Mercado Livre." },
  insufficient_permissions: { status: 403, message: "Permissão insuficiente no Mercado Livre. Confira o acesso de leitura e o acesso offline e reconecte." },
  reconnect_required: { status: 409, message: "Reconecte a conta do Mercado Livre para continuar." },
  disconnected: { status: 409, message: "A conta Mercado Livre está desconectada." },
  operation_in_progress: { status: 409, message: "Há uma autorização ou renovação em andamento. Aguarde um instante ou conclua a autorização." },
  invalid_cursor: { status: 400, message: "A página expirou. Volte à primeira página de anúncios." },
  rate_limited: { status: 429, message: "O Mercado Livre limitou as consultas. Aguarde e tente novamente." },
  communication_error: { status: 502, message: "Não foi possível consultar o Mercado Livre. Tente novamente." },
  invalid_request: { status: 400, message: "Requisição inválida." },
  import_in_progress: { status: 409, message: "Já existe uma importação em andamento nesta unidade." },
  import_not_running: { status: 409, message: "Esta importação não está mais em andamento. Inicie uma nova importação." },
  import_interrupted: { status: 409, message: "A importação foi interrompida. Inicie novamente a partir da primeira página." },
  listing_not_found: { status: 404, message: "Anúncio importado não encontrado nesta unidade." },
  listing_changed: { status: 409, message: "O anúncio mudou desde a última consulta. Revise e confirme novamente." },
  listing_not_active: { status: 409, message: "O anúncio não apareceu na última importação completa. Importe novamente antes de vincular." },
  listing_already_linked: { status: 409, message: "Este anúncio já está vinculado. Desfaça o vínculo atual antes de escolher outro produto." },
  target_already_linked: { status: 409, message: "Este produto já está vinculado a outro anúncio do vendedor. Confirme se deseja manter os dois vínculos." },
  product_not_found: { status: 404, message: "Produto não encontrado nesta unidade." },
  variant_required: { status: 422, message: "Este produto tem grade. Escolha a variante correspondente ao anúncio." },
  variant_invalid: { status: 422, message: "A variante escolhida não pertence a este produto ou está inativa." },
} as const

export type MeliFailureCode = keyof typeof failures

export class MeliFailure extends Error {
  readonly status: number

  constructor(readonly code: MeliFailureCode, readonly retryAfter?: number) {
    super(failures[code].message)
    this.status = failures[code].status
  }
}

export function meliFailure(error: unknown) {
  return error instanceof MeliFailure ? error : new MeliFailure("communication_error")
}
