import "server-only"
import bcrypt from "bcryptjs"
import { randomUUID } from "node:crypto"
import { Prisma, type PrismaClient } from "@/generated/prisma"
import { resolveStoreModules } from "@/lib/auth/access-policy"
import { generateTemporaryPassword } from "@/lib/auth/password-policy"
import type { RamoProvisionamento } from "@/lib/auth/provision-core"
import { conciliarOrganizacao } from "@/lib/saas/billing/conciliacao"
import { obterCobranca } from "@/lib/saas/billing/servidor"
import { VALIDADE_VERIFICACAO_HORAS, normalizarEmail, normalizarWhatsapp } from "@/lib/saas/cadastro/contrato"
import { atestarBancoLaboratorio } from "@/lib/saas/cadastro/laboratorio"
import { lerRelogioBanco } from "@/lib/saas/cadastro/provisionar"
import { lerSaasFlags } from "@/lib/saas/flags"
import { ambienteDeploySaas } from "@/lib/saas/ambiente-deploy"
import { enfileirarNotificacao, type OutboxDb } from "@/lib/saas/outbox"
import { condicoesContratadas, PLANO_VENDAS_E_ESTOQUE } from "@/lib/saas/planos"
import { registrarAuditoriaPlataforma } from "@/lib/saas/platform-audit"
import { provisionarComercialAssistido } from "@/lib/saas/provisionamento-comercial"
import { cifrarToken, gerarTokenBruto, hashToken } from "@/lib/saas/tokens"
import type { OperadorPlataforma } from "@/lib/saas/plataforma/rbac"

/**
 * Serviços de escrita administrativa do Painel Comercial (OMNI-SAAS-004B §7–§10).
 *
 * Princípios:
 * - Motivo obrigatório entre 10 e 500 caracteres em TODA ação administrativa.
 * - Confirmação explícita obrigatória.
 * - Operações locais: mutação + SubscriptionHistory + PlatformAuditLog na MESMA transação
 *   (falha de auditoria desfaz tudo atomicamente).
 * - Conciliação manual: I/O externo fora de transação; auditoria gravada com resultado real.
 * - Vinculação de piloto: somente em laboratório (bloqueado em Production e sem migrar lojas reais),
 *   com prévia de impacto e preservação integral dos dados operacionais e usuários existentes.
 * - Reenvio de comunicação: idempotente via `dedupeKey`, nunca copia link expirado, nenhum envio real.
 */

type Db = PrismaClient

export class AcaoPlataformaRecusada extends Error {
  constructor(
    readonly codigo: string,
    mensagem: string,
    readonly status: 400 | 403 | 404 | 409 | 422 | 502 | 503 = 409,
  ) {
    super(mensagem)
    this.name = "AcaoPlataformaRecusada"
  }
}

export const MOTIVO_MIN = 10
export const MOTIVO_MAX = 500

export function validarMotivoAdministrativo(motivo: unknown): string {
  const limpo = typeof motivo === "string" ? motivo.trim() : ""
  if (limpo.length < MOTIVO_MIN || limpo.length > MOTIVO_MAX) {
    throw new AcaoPlataformaRecusada(
      "MOTIVO_OBRIGATORIO",
      `Informe um motivo entre ${MOTIVO_MIN} e ${MOTIVO_MAX} caracteres.`,
      422,
    )
  }
  return limpo
}

/**
 * 1) Criar cliente comercial manualmente (reusa `provisionarComercialAssistido`).
 */
export async function criarClienteComercialManual(
  db: Db,
  dados: {
    storeName: string
    name: string
    email: string
    whatsapp: string
    documento?: string | null
    branch: RamoProvisionamento
    motivo: string
    ipHash?: string | null
  },
  operador: OperadorPlataforma,
  env: Record<string, string | undefined> = process.env,
) {
  const motivo = validarMotivoAdministrativo(dados.motivo)
  const flags = lerSaasFlags(env)
  if (!flags.provisionamentoComercial) {
    throw new AcaoPlataformaRecusada(
      "PROVISIONAMENTO_COMERCIAL_DESLIGADO",
      "Provisionamento comercial desligado neste ambiente (SAAS_PROVISIONAMENTO_COMERCIAL). Nada foi criado.",
      403,
    )
  }
  if (!flags.entitlementEnforceEfetivo) {
    throw new AcaoPlataformaRecusada(
      "ENFORCEMENT_DESLIGADO",
      "Provisionamento comercial exige controle de assinatura ativo (SAAS_ENTITLEMENT_ENFORCE). Nada foi criado.",
      403,
    )
  }
  const temporaryPassword = generateTemporaryPassword()
  const passwordHash = await bcrypt.hash(temporaryPassword, 12)
  const criado = await db.$transaction(async (tx) => {
    const r = await provisionarComercialAssistido(
      tx,
      {
        storeName: dados.storeName,
        name: dados.name,
        email: dados.email,
        whatsapp: dados.whatsapp,
        documento: dados.documento ?? null,
        branch: dados.branch,
        passwordHash,
      },
      { por: operador.adminUserId },
    )
    // Registra o motivo específico do operador no log de auditoria da plataforma.
    await registrarAuditoriaPlataforma(tx, {
      atorId: operador.adminUserId,
      acao: "assinatura.criar",
      motivo,
      organizationId: r.organizationId,
      storeId: r.storeId,
      ipHash: dados.ipHash ?? null,
      depois: { origem: "assistido", status: r.status, planoId: PLANO_VENDAS_E_ESTOQUE.id },
    })
    return r
  })
  return { ...criado, temporaryPassword }
}

export type PreviaVinculacaoPiloto = {
  storeId: string
  storeName: string
  jaVinculada: boolean
  modulosAtuais: string[]
  modulosDoPlano: string[]
  modulosRestringidos: string[]
  modulosPreservados: string[]
  usuariosAtivosAtuais: number
  limiteUsuariosPlano: number
  excedenteUsuarios: number
  caixasAbertosAgora: number
  vendasUltimos30Dias: number
  exigeConfirmacaoImpacto: boolean
  statusAssinaturaSugerido: "trialing" | "trial_expired"
  observacao: string
}

const LOJAS_LEGADAS_PROTEGIDAS = new Set(["loja-1", "loja-2"])

export function vinculacaoPilotoPermitidaNoAmbiente(env: Record<string, string | undefined> = process.env): boolean {
  if (ambienteDeploySaas(env).producao) return false
  return (env.SAAS_VINCULAR_PILOTO_LABORATORIO ?? "").trim().toLowerCase() === "on"
}

type DbLeituraPrevia = Pick<PrismaClient, "store" | "$queryRaw">

/**
 * 2A) Prévia de impacto para vinculação de piloto (somente leitura, sem efeito colateral).
 * Aceita tanto `PrismaClient` quanto `Prisma.TransactionClient` (após `FOR UPDATE`).
 */
export async function calcularPreviaVinculacaoPiloto(db: DbLeituraPrevia, storeId: string): Promise<PreviaVinculacaoPiloto> {
  const loja = await db.store.findUnique({
    where: { id: storeId },
    select: { id: true, name: true, organizationId: true, moduleAccess: true },
  })
  if (!loja) throw new AcaoPlataformaRecusada("LOJA_INEXISTENTE", "Loja não encontrada.", 404)

  const modulosAtuais = resolveStoreModules(loja.moduleAccess)
  const modulosDoPlano = [...PLANO_VENDAS_E_ESTOQUE.modulos]
  const setPlano = new Set<string>(modulosDoPlano)
  const modulosRestringidos = modulosAtuais.filter((m) => !setPlano.has(m))
  const modulosPreservados = modulosAtuais.filter((m) => setPlano.has(m))

  const [contagens] = await db.$queryRaw<{ usuariosAtivos: number; caixasAbertos: number; vendas30d: number }[]>(Prisma.sql`
    SELECT
      (SELECT COUNT(DISTINCT u."id")::int FROM "admin_users" u
        WHERE u."active" = true AND u."accessScope" = 'STORE'
          AND (u."lojaId" = ${storeId} OR EXISTS (SELECT 1 FROM "admin_user_stores" aus WHERE aus."adminUserId" = u."id" AND aus."storeId" = ${storeId}))) AS "usuariosAtivos",
      (SELECT COUNT(*)::int FROM "sessoes_caixa" WHERE "storeId" = ${storeId} AND "status" = 'ABERTA') AS "caixasAbertos",
      (SELECT COUNT(*)::int FROM "vendas" WHERE "storeId" = ${storeId} AND "at" >= now() - interval '30 days') AS "vendas30d"`)

  const usuariosAtivosAtuais = contagens?.usuariosAtivos ?? 0
  const limiteUsuariosPlano = PLANO_VENDAS_E_ESTOQUE.limiteUsuariosPorLoja
  const excedenteUsuarios = Math.max(0, usuariosAtivosAtuais - limiteUsuariosPlano)
  const exigeConfirmacaoImpacto = modulosRestringidos.length > 0 || excedenteUsuarios > 0 || (contagens?.caixasAbertos ?? 0) > 0

  return {
    storeId: loja.id,
    storeName: loja.name,
    jaVinculada: loja.organizationId !== null,
    modulosAtuais,
    modulosDoPlano,
    modulosRestringidos,
    modulosPreservados,
    usuariosAtivosAtuais,
    limiteUsuariosPlano,
    excedenteUsuarios,
    caixasAbertosAgora: contagens?.caixasAbertos ?? 0,
    vendasUltimos30Dias: contagens?.vendas30d ?? 0,
    exigeConfirmacaoImpacto,
    statusAssinaturaSugerido: "trialing",
    observacao:
      "Nenhum dado operacional é apagado e nenhum usuário existente é desativado. Módulos fora do plano deixam de ser concedidos sob enforcement comercial.",
  }
}

/**
 * 2B) Vinculação explícita de uma loja piloto por vez — SOMENTE EM LABORATÓRIO (§9).
 */
export async function vincularPilotoComercial(
  db: Db,
  dados: {
    storeId: string
    contatoEmail: string
    contatoWhatsapp: string
    motivo: string
    cortesiaAte?: Date | null
    confirmacaoImpacto: boolean
    ipHash?: string | null
  },
  operador: OperadorPlataforma,
  env: Record<string, string | undefined> = process.env,
) {
  const motivo = validarMotivoAdministrativo(dados.motivo)
  if (!vinculacaoPilotoPermitidaNoAmbiente(env)) {
    throw new AcaoPlataformaRecusada(
      "VINCULACAO_PILOTO_DESLIGADA",
      "A vinculação de pilotos está restrita ao laboratório homologado (SAAS_VINCULAR_PILOTO_LABORATORIO=on, fora de Production).",
      403,
    )
  }
  // Defesa em profundidade (P1-6): exige banco atestado como laboratório (impede túnel acidental para banco real).
  if (!(await atestarBancoLaboratorio(db, env))) {
    throw new AcaoPlataformaRecusada(
      "LABORATORIO_NAO_ATESTADO",
      "O banco conectado não possui atestação de laboratório. A vinculação de pilotos é recusada por segurança.",
      403,
    )
  }
  if (LOJAS_LEGADAS_PROTEGIDAS.has(dados.storeId)) {
    throw new AcaoPlataformaRecusada(
      "LOJA_LEGADA_PROTEGIDA",
      "Lojas legadas protegidas (RafaCell/loja-1/loja-2) não podem ser vinculadas automaticamente.",
      403,
    )
  }

  const email = normalizarEmail(dados.contatoEmail)
  const whatsapp = normalizarWhatsapp(dados.contatoWhatsapp)
  if (whatsapp.length < 10) {
    throw new AcaoPlataformaRecusada("WHATSAPP_INVALIDO", "Informe um WhatsApp válido com DDD (10 a 15 dígitos).", 422)
  }
  const plano = PLANO_VENDAS_E_ESTOQUE

  return db.$transaction(async (tx) => {
    const [lojaTravada] = await tx.$queryRaw<{ id: string; name: string; organizationId: string | null }[]>(Prisma.sql`
      SELECT "id", "name", "organizationId" FROM "stores" WHERE "id" = ${dados.storeId} FOR UPDATE`)
    if (!lojaTravada) throw new AcaoPlataformaRecusada("LOJA_INEXISTENTE", "Loja não encontrada.", 404)
    if (lojaTravada.organizationId !== null) {
      throw new AcaoPlataformaRecusada("LOJA_JA_VINCULADA", "Esta loja já pertence a uma organização comercial.", 409)
    }

    // Recalcula a prévia de impacto DENTRO da transação após o lock FOR UPDATE (elimina TOCTOU — P1-6).
    const previa = await calcularPreviaVinculacaoPiloto(tx, dados.storeId)
    if (previa.exigeConfirmacaoImpacto && !dados.confirmacaoImpacto) {
      throw new AcaoPlataformaRecusada(
        "CONFIRMACAO_IMPACTO_OBRIGATORIA",
        "A loja possui módulos fora do plano, usuários acima do limite ou caixa aberto. Confirme explicitamente a prévia de impacto.",
        422,
      )
    }

    const agora = await lerRelogioBanco(tx)
    if (dados.cortesiaAte && dados.cortesiaAte.getTime() <= agora.getTime()) {
      throw new AcaoPlataformaRecusada("DATA_INVALIDA", "A cortesia inicial precisa terminar no futuro.", 422)
    }
    const trialEndsAt = new Date(agora.getTime() + plano.diasTeste * 86_400_000)

    const org = await tx.organization.create({
      data: {
        nome: lojaTravada.name,
        contatoEmail: email,
        contatoWhatsapp: whatsapp,
        origem: "legado_migrado",
      },
      select: { id: true },
    })

    // Vincula exclusivamente `organizationId` — NÃO sobrescreve `moduleAccess` silenciosamente,
    // NÃO desativa usuários, NÃO toca dados operacionais.
    await tx.store.update({
      where: { id: lojaTravada.id },
      data: { organizationId: org.id },
    })

    // Vincula ADMIN existente da loja como OWNER (se existir), sem criar/desativar usuário.
    const adminLoja = await tx.adminUser.findFirst({
      where: {
        active: true,
        accessScope: "STORE",
        role: "ADMIN",
        OR: [{ lojaId: lojaTravada.id }, { adminUserStores: { some: { storeId: lojaTravada.id } } }],
      },
      select: { id: true },
      orderBy: { createdAt: "asc" },
    })
    if (adminLoja) {
      await tx.organizationMember.create({
        data: { organizationId: org.id, adminUserId: adminLoja.id, papel: "OWNER" },
      })
    }

    const sub = await tx.subscription.create({
      data: {
        organizationId: org.id,
        status: "trialing",
        trialStartedAt: agora,
        trialEndsAt,
        cortesiaAte: dados.cortesiaAte ?? null,
        ...condicoesContratadas(plano),
      },
      select: { id: true, version: true },
    })

    await tx.subscriptionHistory.create({
      data: {
        subscriptionId: sub.id,
        de: null,
        para: "trialing",
        ator: `plataforma:${operador.adminUserId}`,
        versao: sub.version,
        motivo: `organizacao.vincular_loja: ${motivo}`.slice(0, 500),
      },
    })

    await registrarAuditoriaPlataforma(tx, {
      atorId: operador.adminUserId,
      acao: "organizacao.vincular_loja",
      motivo,
      organizationId: org.id,
      storeId: lojaTravada.id,
      ipHash: dados.ipHash ?? null,
      antes: { organizationId: null, modulosAtuais: previa.modulosAtuais, usuariosAtivos: previa.usuariosAtivosAtuais },
      depois: {
        organizationId: org.id,
        status: "trialing",
        cortesiaAte: dados.cortesiaAte?.toISOString() ?? null,
        modulosRestringidosSobEnforcement: previa.modulosRestringidos,
        excedenteUsuariosPreservados: previa.excedenteUsuarios,
      },
    })

    return { organizationId: org.id, storeId: lojaTravada.id, subscriptionId: sub.id, previa }
  })
}

export const MODELOS_REENVIO_PERMITIDOS = [
  "verificacao_cadastro",
  "aviso_teste_vencendo",
  "cobranca_pagamento_pendente",
] as const
export type ModeloReenvioPlataforma = (typeof MODELOS_REENVIO_PERMITIDOS)[number]

/**
 * 3) Reenvio idempotente e auditado de comunicação (sem enviar email/WhatsApp real nesta etapa,
 * e NUNCA copiando link expirado da outbox antiga!).
 */
export async function reenviarComunicacaoPlataforma(
  db: Db,
  dados: {
    organizationId?: string | null
    signupRequestId?: string | null
    modelo: ModeloReenvioPlataforma
    motivo: string
    idempotencyKey?: string | null
    ipHash?: string | null
  },
  operador: OperadorPlataforma,
  segredoTokens: string,
) {
  const motivo = validarMotivoAdministrativo(dados.motivo)
  const chaveIdem = (dados.idempotencyKey ?? "").trim().replace(/[^A-Za-z0-9_:-]/g, "").slice(0, 64) || randomUUID()

  if (dados.modelo === "verificacao_cadastro") {
    if (!dados.signupRequestId) {
      throw new AcaoPlataformaRecusada(
        "CADASTRO_OBRIGATORIO",
        "Informe o cadastro pendente (signupRequestId) para emitir um novo link de verificação.",
        422,
      )
    }
    if (!segredoTokens || segredoTokens.length < 16) {
      throw new AcaoPlataformaRecusada("SEGREDO_INDISPONIVEL", "Chave de assinatura de tokens indisponível.", 503)
    }
    return db.$transaction(async (tx) => {
      // Lock exclusivo em `signup_requests` serializa reenvios concorrentes com a mesma chave (P2-2).
      const [cad] = await tx.$queryRaw<{
        id: string
        status: string
        nome: string
        nomeLoja: string
        emailNormalizado: string
        envios: number
        tokenHash: string
      }[]>(Prisma.sql`
        SELECT "id", "status", "nome", "nomeLoja", "emailNormalizado", "envios", "tokenHash"
          FROM "signup_requests"
         WHERE "id" = ${dados.signupRequestId!}
         FOR UPDATE`)
      if (!cad) throw new AcaoPlataformaRecusada("CADASTRO_INEXISTENTE", "Cadastro pendente não encontrado.", 404)

      const dedupeKey = `reenvio-plataforma:signup:${dados.signupRequestId}:${chaveIdem}`
      const existente = await tx.notificationOutbox.findUnique({ where: { dedupeKey }, select: { id: true } })
      if (existente) {
        return { outboxId: existente.id, criada: false, canal: "email" as const, nota: "Reenvio já registrado com esta chave de idempotência." }
      }
      if (cad.status !== "pendente") {
        throw new AcaoPlataformaRecusada("CADASTRO_ENCERRADO", "Apenas cadastros pendentes podem receber novo link de verificação.", 409)
      }
      // SAAS-005 (§9 / P1-11): nunca reenviar cegamente quando há envio em curso (`enviando`)
      // ou tentativa anterior com resultado externo desconhecido.
      const incerta = await tx.notificationOutbox.findFirst({
        where: {
          destino: cad.emailNormalizado,
          modelo: "saas.cadastro.verificacao",
          OR: [{ ultimoErroTipo: "desconhecido" }, { status: "enviando" }],
        },
        select: { id: true },
      })
      if (incerta) {
        throw new AcaoPlataformaRecusada(
          "RESULTADO_DESCONHECIDO_REQUER_REVISAO",
          "Existe uma tentativa anterior em curso ou com resultado externo desconhecido. Confirme o status no provedor antes de reenviar.",
          409,
        )
      }
      const agora = await lerRelogioBanco(tx)
      // Cancela envios pendentes anteriores com token antigo antes de emitir o novo link (P2-2).
      await tx.notificationOutbox.updateMany({
        where: { destino: cad.emailNormalizado, modelo: "saas.cadastro.verificacao", status: "pendente" },
        data: { status: "cancelado", ultimoErro: "substituido_por_reenvio_plataforma" },
      })
      // SEMPRE gera token novo (nunca reutiliza link expirado ou anterior!).
      const novoToken = gerarTokenBruto()
      const novoHash = hashToken(novoToken)
      const novaExpiracao = new Date(agora.getTime() + VALIDADE_VERIFICACAO_HORAS * 3_600_000)
      await tx.signupRequest.update({
        where: { id: cad.id },
        data: { tokenHash: novoHash, expiraEm: novaExpiracao, envios: cad.envios + 1, ultimoEnvioEm: agora },
      })
      const enq = await enfileirarNotificacao(tx as unknown as OutboxDb, {
        dedupeKey,
        canal: "email",
        modelo: "saas.cadastro.verificacao",
        destino: cad.emailNormalizado,
        dados: { nome: cad.nome, nomeLoja: cad.nomeLoja, linkCifrado: cifrarToken(novoToken, segredoTokens) },
        maxTentativas: 5,
      })
      await registrarAuditoriaPlataforma(tx, {
        atorId: operador.adminUserId,
        acao: "notificacao.reenviar",
        motivo,
        ipHash: dados.ipHash ?? null,
        depois: { signupRequestId: cad.id, outboxId: enq.id, modelo: dados.modelo, novoTokenGerado: true },
      })
      return {
        outboxId: enq.id,
        criada: enq.criada,
        canal: "email" as const,
        nota: "Novo token gerado e enfileirado na outbox (envios anteriores pendentes cancelados; disparo segue a política de entrega do ambiente).",
      }
    })
  }

  // Reenvio para organização existente: canal interno (nenhum email/WhatsApp real nesta rodada).
  if (!dados.organizationId) {
    throw new AcaoPlataformaRecusada("ORGANIZACAO_OBRIGATORIA", "Informe a organização de destino.", 422)
  }
  return db.$transaction(async (tx) => {
    const org = await tx.organization.findUnique({ where: { id: dados.organizationId! }, select: { id: true } })
    if (!org) throw new AcaoPlataformaRecusada("ORGANIZACAO_NAO_ENCONTRADA", "Organização não encontrada.", 404)
    // SAAS-005 (§9 / P1-11): nunca reenviar cegamente quando há entrega em curso (`enviando`)
    // ou resultado externo desconhecido no conjunto de modelos equivalente ao solicitado.
    const modelosRelacionados =
      dados.modelo === "aviso_teste_vencendo"
        ? ["aviso_teste_vencendo", "saas.regua.teste_vencendo_48h", "saas.regua.teste_vencido"]
        : ["cobranca_pagamento_pendente", "saas.regua.pagamento_pendente", "saas.regua.mensalidade_vencida"]
    const incerta = await tx.notificationOutbox.findFirst({
      where: {
        organizationId: org.id,
        modelo: { in: modelosRelacionados },
        OR: [
          { status: "enviando" },
          { ultimoErroTipo: "desconhecido", status: { in: ["pendente", "enviando", "falhou"] } },
        ],
      },
      select: { id: true, modelo: true },
    })
    if (incerta) {
      throw new AcaoPlataformaRecusada(
        "RESULTADO_DESCONHECIDO_REQUER_REVISAO",
        "Há uma notificação desta organização em curso ou com resultado externo desconhecido. Revise antes de disparar reenvio.",
        409,
      )
    }
    const anterior = await tx.notificationOutbox.findFirst({
      where: { organizationId: org.id, modelo: { in: modelosRelacionados } },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    })
    const dedupeKey = `reenvio-plataforma:org:${org.id}:${dados.modelo}:${chaveIdem}`
    const enq = await enfileirarNotificacao(tx as unknown as OutboxDb, {
      dedupeKey,
      canal: "interno",
      modelo: dados.modelo,
      destino: `organizacao:${org.id}`,
      organizationId: org.id,
      origemNotificacaoId: anterior?.id ?? null,
      dados: { solicitadoPor: operador.adminUserId },
    })
    if (enq.criada) {
      await registrarAuditoriaPlataforma(tx, {
        atorId: operador.adminUserId,
        acao: "notificacao.reenviar",
        motivo,
        organizationId: org.id,
        ipHash: dados.ipHash ?? null,
        depois: { outboxId: enq.id, modelo: dados.modelo, canal: "interno" },
      })
    }
    return {
      outboxId: enq.id,
      criada: enq.criada,
      canal: "interno" as const,
      nota: enq.criada
        ? "Intenção de comunicação registrada na outbox (canal interno; nenhum envio externo real)."
        : "Reenvio idempotente já registrado com esta chave.",
    }
  })
}

/**
 * 4) Conciliação manual — restrita a PLATFORM_ADMIN (§4).
 * I/O externo ocorre FORA de transação; auditoria grava resultado real sem declarar sucesso em erro.
 */
export async function conciliarOrganizacaoManualPlataforma(
  db: Db,
  dados: { organizationId: string; motivo: string; ipHash?: string | null },
  operador: OperadorPlataforma,
) {
  const motivo = validarMotivoAdministrativo(dados.motivo)
  const org = await db.organization.findUnique({ where: { id: dados.organizationId }, select: { id: true } })
  if (!org) throw new AcaoPlataformaRecusada("ORGANIZACAO_NAO_ENCONTRADA", "Organização não encontrada.", 404)

  const cobranca = await obterCobranca(db)
  if (!cobranca.ok) {
    throw new AcaoPlataformaRecusada(
      "COBRANCA_DESLIGADA",
      `Ambiente de cobrança indisponível para conciliação (${cobranca.motivo}).`,
      503,
    )
  }

  // Sem transação aberta durante a chamada ao provedor! Registra auditoria inclusive em exceção inesperada (P2-4).
  try {
    const resumo = await conciliarOrganizacao(db, cobranca.adaptador, org.id, `plataforma:${operador.adminUserId}`)
    await registrarAuditoriaPlataforma(db, {
      atorId: operador.adminUserId,
      acao: "cobranca.conciliar_manual",
      motivo,
      organizationId: org.id,
      ipHash: dados.ipHash ?? null,
      depois: {
        ambiente: cobranca.ambiente.modo,
        cobrancas: resumo.cobrancas,
        transicoes: resumo.transicoes,
        revisoes: resumo.revisoes.length,
        erro: resumo.erro,
      },
    })
    return { ambiente: cobranca.ambiente.modo, resumo }
  } catch (erro) {
    await registrarAuditoriaPlataforma(db, {
      atorId: operador.adminUserId,
      acao: "cobranca.conciliar_manual",
      motivo,
      organizationId: org.id,
      ipHash: dados.ipHash ?? null,
      depois: { ambiente: cobranca.ambiente.modo, erroInesperado: true },
    }).catch(() => {})
    throw erro
  }
}
