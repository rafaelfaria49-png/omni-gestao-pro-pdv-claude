import { Prisma } from "@/generated/prisma"
import { resolverEntitlement } from "@/lib/saas/entitlement"
import { obterPlanoSaas } from "@/lib/saas/planos"
import { registrarAuditoriaPlataforma, type AcaoPlataforma } from "@/lib/saas/platform-audit"
import {
  PRECO_MAXIMO_POR_LOJA_CENTAVOS,
  PRECO_MINIMO_CENTAVOS,
  calcularPrecoEfetivoAssinatura,
  montarDescontoDeColunas,
  type EscopoDescontoComercial,
  type TipoDescontoComercial,
} from "@/lib/saas/preco-comercial"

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
  statusAntesSuspensao: string | null
  graceEndsAt: Date | null
  currentPeriodEnd: Date | null
  limitedSince: Date | null
  planoId: string
  planoVersao: number
  precoContratadoCentavos: number
  precoPersonalizadoPorLojaCentavos: number | null
  descontoTipo: string | null
  descontoValor: number | null
  descontoEscopo: string | null
  descontoValidoAte: Date | null
  descontoMotivo: string | null
  provedorSubscriptionId: string | null
  geracaoCobranca: number
  limiteUsuariosPorLoja: number
  agora: Date
}

export type AtorPlataformaAssinatura = {
  adminUserId: string
  motivo: string
  /** SAAS-004B: versão esperada da assinatura, conferida DENTRO da transação após FOR UPDATE. */
  expectedVersion?: number
  ipHash?: string | null
}
type Ator = AtorPlataformaAssinatura

async function travar(tx: Prisma.TransactionClient, organizationId: string, expectedVersion?: number): Promise<Linha> {
  const [l] = await tx.$queryRaw<Linha[]>(Prisma.sql`
    SELECT "id", "organizationId", "status", "version", "trialStartedAt", "trialEndsAt", "cortesiaAte", "suspendedMode",
           "statusAntesSuspensao", "graceEndsAt", "currentPeriodEnd", "limitedSince", "planoId", "planoVersao",
           "precoContratadoCentavos", "precoPersonalizadoPorLojaCentavos", "descontoTipo", "descontoValor",
           "descontoEscopo", "descontoValidoAte", "descontoMotivo", "provedorSubscriptionId", "geracaoCobranca", "limiteUsuariosPorLoja",
           now() AS "agora"
      FROM "subscriptions" WHERE "organizationId" = ${organizationId} FOR UPDATE`)
  if (!l) throw new OperacaoAssinaturaRecusada("ASSINATURA_INEXISTENTE", "A organização não tem assinatura.")
  if (expectedVersion !== undefined && l.version !== expectedVersion) {
    throw new OperacaoAssinaturaRecusada("CONFLITO_VERSAO", "A assinatura mudou durante a operação. Recarregue e tente de novo.")
  }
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
    antes: {
      status: l.status,
      version: l.version,
      precoContratadoCentavos: l.precoContratadoCentavos,
      precoPersonalizadoPorLojaCentavos: l.precoPersonalizadoPorLojaCentavos,
      descontoTipo: l.descontoTipo,
      descontoValor: l.descontoValor,
      descontoEscopo: l.descontoEscopo,
      descontoValidoAte: l.descontoValidoAte,
      cortesiaAte: l.cortesiaAte,
      trialEndsAt: l.trialEndsAt,
      suspendedMode: l.suspendedMode,
    },
    depois: { ...depois, status: para, version: l.version + 1 },
    ipHash: ator.ipHash ?? null,
  })
}

/**
 * Instante em que o acesso pleno JÁ tinha acabado (teste vencido, cortesia encerrada) ou `now()`.
 * Suspender/reativar nunca empurra `limitedSince` para frente: isso reabriria a janela de 24 h do
 * caixa aberto antes do limite (P2-01 da revisão). SAAS-003: estendido aos status pagos — o limite já
 * atingido é o fim da carência (active/past_due e teste contratado), o fim do período (canceled) ou o
 * fim do teste (pending_payment); cortesia encerrada depois disso empurra o instante para o fim dela.
 */
const depoisDaCortesia = (x: Prisma.Sql) => Prisma.sql`GREATEST(${x}, LEAST(COALESCE("cortesiaAte", ${x}), now()))`
const LIMITE_JA_ATINGIDO = Prisma.sql`LEAST(
  now(),
  COALESCE("limitedSince", now()),
  CASE
    WHEN "status" = 'trialing' AND "trialEndsAt" IS NOT NULL AND "graceEndsAt" > "trialEndsAt" AND "graceEndsAt" <= now()
      THEN ${depoisDaCortesia(Prisma.sql`"graceEndsAt"`)}
    WHEN "status" = 'trialing' AND "graceEndsAt" > "trialEndsAt" THEN now()
    WHEN "status" IN ('trialing', 'trial_expired', 'pending_payment') AND "trialEndsAt" IS NOT NULL AND "trialEndsAt" <= now()
      THEN ${depoisDaCortesia(Prisma.sql`"trialEndsAt"`)}
    WHEN "status" IN ('active', 'past_due') AND "graceEndsAt" IS NOT NULL AND "graceEndsAt" <= now()
      THEN ${depoisDaCortesia(Prisma.sql`"graceEndsAt"`)}
    WHEN "status" = 'canceled' AND "currentPeriodEnd" IS NOT NULL AND "currentPeriodEnd" <= now()
      THEN ${depoisDaCortesia(Prisma.sql`"currentPeriodEnd"`)}
    ELSE now() END)`

export async function suspenderAssinatura(tx: Prisma.TransactionClient, organizationId: string, modo: "limitado" | "bloqueado", ator: Ator) {
  exigirMotivo(ator)
  const l = await travar(tx, organizationId, ator.expectedVersion)
  if (l.status === "suspended") throw new OperacaoAssinaturaRecusada("JA_SUSPENSA", "A assinatura já está suspensa.")
  await gravar(tx, l, ator, "assinatura.suspender",
    // SAAS-003: o estado comercial (pago, em carência, cancelado…) é PRESERVADO para a reativação.
    Prisma.sql`"status" = 'suspended', "statusAntesSuspensao" = ${l.status}, "suspendedAt" = now(), "suspendedMode" = ${modo}, "suspendedReason" = ${ator.motivo.trim().slice(0, 500)}, "limitedSince" = ${LIMITE_JA_ATINGIDO}`,
    "suspended", { modo, statusAntesSuspensao: l.status })
}

/**
 * Reativação administrativa: recalcula a partir das EVIDÊNCIAS e DATAS, sem teste novo.
 *   · SAAS-003: com `statusAntesSuspensao` (estado comercial preservado, incluindo pagamentos
 *     conciliados durante a suspensão), volta a ele; o resolvedor decide o modo pelas datas;
 *   · sem estado preservado (suspensões anteriores ao SAAS-003): teste ainda válido → `trialing`,
 *     senão `trial_expired`;
 *   · `limitedSince`: NULL se o estado recalculado é pleno; senão nunca avança (a janela do caixa
 *     aberto não reabre com a reativação).
 */
export async function reativarAssinatura(tx: Prisma.TransactionClient, organizationId: string, ator: Ator) {
  exigirMotivo(ator)
  const l = await travar(tx, organizationId, ator.expectedVersion)
  if (l.status !== "suspended") throw new OperacaoAssinaturaRecusada("NAO_SUSPENSA", "A assinatura não está suspensa.")
  const testeValido = l.trialEndsAt !== null && l.agora.getTime() < l.trialEndsAt.getTime()
  const contratadoNoTeste = l.graceEndsAt !== null && l.trialEndsAt !== null && l.graceEndsAt.getTime() > l.trialEndsAt.getTime()
  let para = l.statusAntesSuspensao ?? (testeValido ? "trialing" : "trial_expired")
  if (para === "trialing" && !testeValido && !contratadoNoTeste) para = "trial_expired"
  const e = resolverEntitlement(
    { organizationId: l.organizationId },
    { ...l, status: para, suspendedMode: null, limitedSince: null },
    l.agora,
  )
  const derivado = e.limitedSince ? new Date(e.limitedSince) : l.agora
  const limitedSince = e.modo === "pleno" ? null : l.limitedSince && l.limitedSince.getTime() < derivado.getTime() ? l.limitedSince : derivado
  await gravar(tx, l, ator, "assinatura.reativar",
    Prisma.sql`"status" = ${para}, "statusAntesSuspensao" = NULL, "suspendedAt" = NULL, "suspendedMode" = NULL, "suspendedReason" = NULL, "limitedSince" = ${limitedSince}`,
    para, { modo: e.modo })
}

export async function concederCortesia(tx: Prisma.TransactionClient, organizationId: string, ate: Date, ator: Ator) {
  exigirMotivo(ator)
  const l = await travar(tx, organizationId, ator.expectedVersion)
  if (l.status === "suspended") throw new OperacaoAssinaturaRecusada("SUSPENSA", "Assinatura suspensa: a suspensão prevalece sobre cortesia. Reative antes.")
  if (!(ate instanceof Date) || !Number.isFinite(ate.getTime()) || ate.getTime() <= l.agora.getTime()) {
    throw new OperacaoAssinaturaRecusada("DATA_INVALIDA", "A cortesia precisa terminar no futuro.")
  }
  await gravar(tx, l, ator, "cortesia.conceder", Prisma.sql`"cortesiaAte" = ${ate}`, l.status, { cortesiaAte: ate.toISOString() })
}

export async function revogarCortesia(tx: Prisma.TransactionClient, organizationId: string, ator: Ator) {
  exigirMotivo(ator)
  const l = await travar(tx, organizationId, ator.expectedVersion)
  if (!l.cortesiaAte || l.cortesiaAte.getTime() <= l.agora.getTime()) throw new OperacaoAssinaturaRecusada("SEM_CORTESIA", "Não há cortesia vigente.")
  // Encerra agora: o resolvedor passa a contar o limite do fim da cortesia (janela do caixa preservada).
  await gravar(tx, l, ator, "cortesia.revogar", Prisma.sql`"cortesiaAte" = now()`, l.status, {})
}

export async function estenderTeste(tx: Prisma.TransactionClient, organizationId: string, dias: number, ator: Ator) {
  exigirMotivo(ator)
  if (!Number.isInteger(dias) || dias < 1 || dias > TETO_TESTE_TOTAL_DIAS) {
    throw new OperacaoAssinaturaRecusada("DIAS_INVALIDOS", `Informe de 1 a ${TETO_TESTE_TOTAL_DIAS} dias.`)
  }
  const l = await travar(tx, organizationId, ator.expectedVersion)
  if (l.status === "suspended") throw new OperacaoAssinaturaRecusada("SUSPENSA", "Assinatura suspensa: a suspensão prevalece sobre a extensão. Reative antes.")
  if (l.status !== "trialing" && l.status !== "trial_expired") throw new OperacaoAssinaturaRecusada("FORA_DO_TESTE", "Só é possível estender o teste de uma conta em teste.")
  if (!l.trialStartedAt) throw new OperacaoAssinaturaRecusada("SEM_TESTE", "Esta conta não teve teste gratuito.")
  // SAAS-003: teste já contratado (1º vencimento fixado no provedor, sinalizado por carência após o
  // fim do teste). Estender deixaria a cobrança ANTES do novo fim do teste.
  if (l.status === "trialing" && l.graceEndsAt && l.trialEndsAt && l.graceEndsAt.getTime() > l.trialEndsAt.getTime()) {
    throw new OperacaoAssinaturaRecusada("TESTE_JA_CONTRATADO", "O teste já foi contratado com 1º vencimento definido. Cancele a contratação antes de estender o teste.")
  }
  const base = l.trialEndsAt && l.trialEndsAt.getTime() > l.agora.getTime() ? l.trialEndsAt : l.agora
  const novoFim = new Date(base.getTime() + dias * DIA_MS)
  const teto = new Date(l.trialStartedAt.getTime() + TETO_TESTE_TOTAL_DIAS * DIA_MS)
  if (novoFim.getTime() > teto.getTime()) {
    throw new OperacaoAssinaturaRecusada("TETO_TESTE", `O teste não pode passar de ${TETO_TESTE_TOTAL_DIAS} dias no total (até ${teto.toISOString()}).`)
  }
  await gravar(tx, l, ator, "teste.estender", Prisma.sql`"status" = 'trialing', "trialEndsAt" = ${novoFim}, "limitedSince" = NULL`, "trialing", { trialEndsAt: novoFim.toISOString(), dias })
}

/**
 * SAAS-004B (§7): altera o preço base personalizado por loja (centavos inteiros).
 * Bloqueado quando há recorrência ativa no provedor (`provedorSubscriptionId !== null`):
 * a atualização remota de valor de assinatura recorrente ainda não foi homologada no Sandbox Asaas,
 * e alterar localmente dessincronizaria a validação de valor em `decidirEfeitoCobranca`.
 * Faturas históricas nunca são tocadas.
 */
const VALIDADE_CHECKOUT_MS_ADMIN = 70 * 60 * 1000

async function exigirSemOperacaoCobrancaEmAndamento(tx: Prisma.TransactionClient, l: Linha) {
  const ops = await tx.$queryRaw<{ tipo: string; status: string; chave: string; createdAt: Date }[]>(Prisma.sql`
    SELECT "tipo", "status", "chave", "createdAt"
      FROM "billing_operations"
     WHERE "organizationId" = ${l.organizationId}
       AND (
         "status" IN ('executando', 'desconhecida', 'revisao')
         OR ("tipo" = 'criar_assinatura' AND "status" = 'concluida' AND "chave" = ${`contrato:${l.organizationId}:${l.geracaoCobranca}`})
         OR ("tipo" = 'criar_checkout' AND "status" = 'concluida')
       )
     ORDER BY "createdAt" DESC
     LIMIT 5`)
  for (const op of ops) {
    if (op.status === "executando" || op.status === "desconhecida" || op.status === "revisao") {
      throw new OperacaoAssinaturaRecusada(
        "OPERACAO_COBRANCA_EM_ANDAMENTO",
        "Há uma operação de cobrança em andamento ou em revisão para esta organização. Aguarde a conciliação antes de alterar preço ou desconto.",
      )
    }
    if (op.tipo === "criar_assinatura" && op.status === "concluida") {
      throw new OperacaoAssinaturaRecusada(
        "OPERACAO_COBRANCA_EM_ANDAMENTO",
        "Há uma assinatura já criada no provedor aguardando vinculação. Concilie antes de alterar preço ou desconto.",
      )
    }
    if (op.tipo === "criar_checkout" && op.status === "concluida" && l.agora.getTime() - op.createdAt.getTime() < VALIDADE_CHECKOUT_MS_ADMIN) {
      throw new OperacaoAssinaturaRecusada(
        "OPERACAO_COBRANCA_EM_ANDAMENTO",
        "Há um checkout de cartão ainda dentro da janela de validade (70 min). Aguarde a expiração ou conciliação antes de alterar preço ou desconto.",
      )
    }
  }
}

export async function alterarPrecoContratado(
  tx: Prisma.TransactionClient,
  organizationId: string,
  precoPorLojaCentavos: number,
  ator: Ator,
): Promise<{ precoBasePorLojaCentavos: number; precoContratadoCentavos: number; version: number }> {
  exigirMotivo(ator)
  if (!Number.isInteger(precoPorLojaCentavos) || precoPorLojaCentavos < PRECO_MINIMO_CENTAVOS || precoPorLojaCentavos > PRECO_MAXIMO_POR_LOJA_CENTAVOS) {
    throw new OperacaoAssinaturaRecusada("PRECO_INVALIDO", "Informe o preço em centavos inteiros entre R$ 1,00 e R$ 100.000,00 por loja.")
  }
  const l = await travar(tx, organizationId, ator.expectedVersion)
  if (l.status === "suspended") {
    throw new OperacaoAssinaturaRecusada("SUSPENSA", "Assinatura suspensa: reative antes de alterar o preço contratado.")
  }
  if (l.provedorSubscriptionId) {
    throw new OperacaoAssinaturaRecusada(
      "RECORRENCIA_ATIVA_NO_PROVEDOR",
      "Esta organização já possui assinatura recorrente ativa no provedor. A atualização remota de valor ainda não foi homologada no Sandbox Asaas; cancele a renovação atual antes de alterar o valor.",
    )
  }
  await exigirSemOperacaoCobrancaEmAndamento(tx, l)
  const [{ lojas }] = await tx.$queryRaw<{ lojas: number }[]>(Prisma.sql`
    SELECT GREATEST(count(*)::int, 1) AS "lojas" FROM "stores" WHERE "organizationId" = ${organizationId}`)
  const plano = obterPlanoSaas(l.planoId, l.planoVersao)
  const calc = calcularPrecoEfetivoAssinatura({
    precoPlanoPorLojaCentavos: plano?.precoMensalCentavos ?? precoPorLojaCentavos,
    lojas,
    precoPersonalizadoPorLojaCentavos: precoPorLojaCentavos,
    desconto: montarDescontoDeColunas(l),
    agora: l.agora,
  })
  if (calc.excedeuMinimo || calc.valorFinalCentavos < PRECO_MINIMO_CENTAVOS) {
    throw new OperacaoAssinaturaRecusada(
      "DESCONTO_EXCEDE_MINIMO",
      "Com o desconto atual, o novo preço deixaria a assinatura abaixo do mínimo de R$ 1,00.",
    )
  }
  await gravar(
    tx,
    l,
    ator,
    "assinatura.alterar_preco",
    Prisma.sql`"precoPersonalizadoPorLojaCentavos" = ${precoPorLojaCentavos}, "precoContratadoCentavos" = ${calc.valorFinalCentavos}`,
    l.status,
    {
      precoPersonalizadoPorLojaCentavos: precoPorLojaCentavos,
      precoContratadoCentavos: calc.valorFinalCentavos,
      lojas,
      descontoAplicadoCentavos: calc.descontoAplicadoCentavos,
    },
  )
  return { precoBasePorLojaCentavos: precoPorLojaCentavos, precoContratadoCentavos: calc.valorFinalCentavos, version: l.version + 1 }
}

export type EntradaDescontoAdministrativo = {
  tipo: TipoDescontoComercial
  valor: number
  escopo: EscopoDescontoComercial
  validoAte: Date | null
}

/**
 * SAAS-004B (§7): concede desconto comercial com escopo, validade e motivo auditado.
 * Também bloqueado quando há recorrência ativa no provedor (`provedorSubscriptionId !== null`)
 * para preservar 100% de paridade entre valor contratado e cobranças do provedor.
 */
export async function concederDescontoComercial(
  tx: Prisma.TransactionClient,
  organizationId: string,
  entrada: EntradaDescontoAdministrativo,
  ator: Ator,
): Promise<{ precoContratadoCentavos: number; descontoAplicadoCentavos: number; version: number }> {
  exigirMotivo(ator)
  if (entrada.tipo !== "percentual" && entrada.tipo !== "valor_fixo_centavos") {
    throw new OperacaoAssinaturaRecusada("DESCONTO_INVALIDO", "Tipo de desconto inválido.")
  }
  if (entrada.escopo !== "por_loja" && entrada.escopo !== "total_assinatura") {
    throw new OperacaoAssinaturaRecusada("DESCONTO_INVALIDO", "Escopo de desconto inválido.")
  }
  if (!Number.isInteger(entrada.valor) || entrada.valor < 1) {
    throw new OperacaoAssinaturaRecusada("DESCONTO_INVALIDO", "Valor do desconto inválido.")
  }
  if (entrada.tipo === "percentual" && entrada.valor > 99) {
    throw new OperacaoAssinaturaRecusada("DESCONTO_INVALIDO", "Desconto percentual deve estar entre 1% e 99% (para isenção total, use cortesia).")
  }
  const l = await travar(tx, organizationId, ator.expectedVersion)
  if (l.status === "suspended") {
    throw new OperacaoAssinaturaRecusada("SUSPENSA", "Assinatura suspensa: reative antes de conceder desconto.")
  }
  if (l.provedorSubscriptionId) {
    throw new OperacaoAssinaturaRecusada(
      "RECORRENCIA_ATIVA_NO_PROVEDOR",
      "Esta organização já possui assinatura recorrente ativa no provedor. A atualização remota de desconto em recorrência ainda não foi homologada no Sandbox Asaas.",
    )
  }
  await exigirSemOperacaoCobrancaEmAndamento(tx, l)
  if (entrada.validoAte !== null && (!Number.isFinite(entrada.validoAte.getTime()) || entrada.validoAte.getTime() <= l.agora.getTime())) {
    throw new OperacaoAssinaturaRecusada("DATA_INVALIDA", "A validade do desconto precisa estar no futuro.")
  }
  const [{ lojas }] = await tx.$queryRaw<{ lojas: number }[]>(Prisma.sql`
    SELECT GREATEST(count(*)::int, 1) AS "lojas" FROM "stores" WHERE "organizationId" = ${organizationId}`)
  const plano = obterPlanoSaas(l.planoId, l.planoVersao)
  if (!plano && l.precoPersonalizadoPorLojaCentavos === null) {
    throw new OperacaoAssinaturaRecusada("PLANO_INDISPONIVEL", "Plano indisponível para calcular desconto com segurança.")
  }
  const calc = calcularPrecoEfetivoAssinatura({
    precoPlanoPorLojaCentavos: plano?.precoMensalCentavos ?? l.precoPersonalizadoPorLojaCentavos!,
    lojas,
    precoPersonalizadoPorLojaCentavos: l.precoPersonalizadoPorLojaCentavos,
    desconto: { ...entrada, motivo: ator.motivo.trim() },
    agora: l.agora,
  })
  if (calc.excedeuMinimo || calc.valorFinalCentavos < PRECO_MINIMO_CENTAVOS) {
    throw new OperacaoAssinaturaRecusada("DESCONTO_EXCEDE_MINIMO", "O desconto informado deixaria a assinatura abaixo do mínimo de R$ 1,00.")
  }
  await gravar(
    tx,
    l,
    ator,
    "assinatura.conceder_desconto",
    Prisma.sql`"descontoTipo" = ${entrada.tipo}, "descontoValor" = ${entrada.valor}, "descontoEscopo" = ${entrada.escopo}, "descontoValidoAte" = ${entrada.validoAte}, "descontoMotivo" = ${ator.motivo.trim().slice(0, 500)}, "precoContratadoCentavos" = ${calc.valorFinalCentavos}`,
    l.status,
    {
      descontoTipo: entrada.tipo,
      descontoValor: entrada.valor,
      descontoEscopo: entrada.escopo,
      descontoValidoAte: entrada.validoAte?.toISOString() ?? null,
      descontoAplicadoCentavos: calc.descontoAplicadoCentavos,
      precoContratadoCentavos: calc.valorFinalCentavos,
      lojas,
    },
  )
  return { precoContratadoCentavos: calc.valorFinalCentavos, descontoAplicadoCentavos: calc.descontoAplicadoCentavos, version: l.version + 1 }
}
