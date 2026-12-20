import type { Prisma } from "@/generated/prisma"
import { criarLojaEAdministrador } from "@/lib/auth/provision-core"
import { enfileirarNotificacao, type OutboxDb } from "@/lib/saas/outbox"
import { registrarAuditoriaPlataforma } from "@/lib/saas/platform-audit"
import { condicoesContratadas, PLANO_VENDAS_E_ESTOQUE, type PlanoSaas } from "@/lib/saas/planos"
import { normalizarWhatsapp } from "./contrato"
import { assertVagaUsuario } from "@/lib/saas/vagas"

/**
 * provisionarOrganizacao — SAAS-001B (arquitetura §5.1 passo 6 · handoff do 001A §14).
 *
 * Roda DENTRO da transação que consumiu o token de verificação. Cria, nesta ordem:
 * Organization(self_service, origemCadastroId) → Store + StoreSettings + AdminUser ADMIN +
 * AdminUserStore (núcleo compartilhado com o assistido) → OrganizationMember OWNER →
 * Subscription → SubscriptionHistory → TrialGrant (se houver teste) → PlatformAuditLog →
 * outbox de boas-vindas. Qualquer falha desfaz TUDO (inclusive o consumo do token).
 *
 * Tempo: `agora` vem de `clock_timestamp()` do BANCO, lido aqui, no fim do provisionamento —
 * o teste de 7 dias começa quando a conta efetivamente fica pronta (SAAS-ADR-04).
 *
 * Nada de dado demonstrativo: nenhuma venda, produto, cliente, caixa ou estoque.
 */

export type CadastroParaProvisionar = {
  id: string
  emailNormalizado: string
  chaveTesteEmail: string
  nome: string
  nomeLoja: string
  whatsapp: string
  documento: string | null
  senhaHash: string
}

export type ResultadoProvisionamento = {
  organizationId: string
  storeId: string
  userId: string
  status: "trialing" | "trial_expired"
  trialEndsAt: Date | null
}

/** Ganchos de teste: lançar aqui prova o rollback (falha intermediária). */
export type EtapaProvisionamento = "organizacao" | "loja" | "membro" | "assinatura" | "teste" | "auditoria" | "outbox"

export const ATOR_CADASTRO = "sistema:cadastro-self-service"

export async function lerRelogioBanco(tx: Pick<Prisma.TransactionClient, "$queryRaw">): Promise<Date> {
  const [r] = await tx.$queryRaw<{ agora: Date }[]>`SELECT clock_timestamp() AS agora`
  return new Date(r.agora)
}

/**
 * Elegibilidade do teste (arquitetura §5.2 · R-P1-05): um teste por email normalizado, WhatsApp
 * ou documento. Já usado → a conta nasce SEM teste (`trial_expired`), nunca recusada.
 */
export async function testeJaUsado(tx: Prisma.TransactionClient, c: Pick<CadastroParaProvisionar, "chaveTesteEmail" | "whatsapp" | "documento">): Promise<boolean> {
  const ou: Prisma.TrialGrantWhereInput[] = [
    { emailNormalizado: c.chaveTesteEmail },
    { whatsappNormalizado: normalizarWhatsapp(c.whatsapp) },
  ]
  if (c.documento) ou.push({ documento: c.documento })
  // F-04 (revisão independente): WhatsApp não é UNIQUE em trial_grants — duas confirmações
  // simultâneas com o mesmo número passariam juntas pela contagem. Trava consultiva por chave
  // (ordem fixa, sem deadlock), liberada no fim da transação: a 2ª espera, e a contagem seguinte
  // (READ COMMITTED, snapshot novo) já vê o teste da 1ª.
  const chaves = [`email:${c.chaveTesteEmail}`, `zap:${normalizarWhatsapp(c.whatsapp)}`, ...(c.documento ? [`doc:${c.documento}`] : [])].sort()
  for (const k of chaves) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${"saas-trial|" + k}, 0))`
  return (await tx.trialGrant.count({ where: { OR: ou } })) > 0
}

export async function provisionarOrganizacao(
  tx: Prisma.TransactionClient,
  args: {
    cadastro: CadastroParaProvisionar
    comTeste: boolean
    plano?: PlanoSaas
    aoEtapa?: (etapa: EtapaProvisionamento) => void | Promise<void>
  },
): Promise<ResultadoProvisionamento> {
  const { cadastro, comTeste } = args
  const plano = args.plano ?? PLANO_VENDAS_E_ESTOQUE
  const etapa = async (e: EtapaProvisionamento) => { await args.aoEtapa?.(e) }
  if (!cadastro.senhaHash) throw new Error("PROVISIONAMENTO_SEM_SENHA")

  const org = await tx.organization.create({
    data: {
      nome: cadastro.nomeLoja,
      // Documento fica no cadastro e no TrialGrant; a organização só recebe documento validado
      // comercialmente (SAAS-003), evitando colisão de UNIQUE entre contas do mesmo CNPJ.
      documento: null,
      contatoEmail: cadastro.emailNormalizado,
      contatoWhatsapp: normalizarWhatsapp(cadastro.whatsapp),
      origem: "self_service",
      origemCadastroId: cadastro.id,
    },
    select: { id: true },
  })
  await etapa("organizacao")

  const { store, user } = await criarLojaEAdministrador(tx, {
    storeName: cadastro.nomeLoja,
    name: cadastro.nome,
    email: cadastro.emailNormalizado,
    // Ramo é perguntado no assistente de 1º acesso (já existente); padrão neutro.
    branch: "comercio",
    modules: plano.modulos,
    passwordHash: cadastro.senhaHash,
    // A própria pessoa criou a senha: nada de troca obrigatória nem senha temporária.
    mustChangePassword: false,
    organizationId: org.id,
  })
  await etapa("loja")

  await tx.organizationMember.create({ data: { organizationId: org.id, adminUserId: user.id, papel: "OWNER" } })
  await etapa("membro")

  const agora = await lerRelogioBanco(tx)
  const trialEndsAt = comTeste ? new Date(agora.getTime() + plano.diasTeste * 24 * 60 * 60 * 1000) : null
  const status = comTeste ? "trialing" : "trial_expired"
  const sub = await tx.subscription.create({
    data: {
      organizationId: org.id,
      status,
      trialStartedAt: comTeste ? agora : null,
      trialEndsAt,
      // Sem teste: modo limitado desde já (aplicado só a partir do SAAS-002; hoje é sombra).
      limitedSince: comTeste ? null : agora,
      ...condicoesContratadas(plano),
    },
    select: { id: true, version: true },
  })
  await tx.subscriptionHistory.create({
    data: {
      subscriptionId: sub.id, de: null, para: status, ator: "sistema", versao: sub.version,
      motivo: comTeste ? "cadastro_self_service_verificado" : "cadastro_self_service_teste_ja_usado",
    },
  })
  await etapa("assinatura")

  if (comTeste) {
    await tx.trialGrant.create({
      data: {
        organizationId: org.id,
        emailNormalizado: cadastro.chaveTesteEmail,
        whatsappNormalizado: normalizarWhatsapp(cadastro.whatsapp),
        documento: cadastro.documento,
      },
    })
  }
  await etapa("teste")

  // SAAS-002: o administrador recém-criado ocupa a 1ª vaga da loja nova (contrato do limite no fluxo).
  await assertVagaUsuario(tx, [store.id], { adminUserId: user.id, titularDaLoja: true })

  await registrarAuditoriaPlataforma(tx, {
    atorId: ATOR_CADASTRO,
    acao: "organizacao.criar",
    motivo: "cadastro self-service com email verificado",
    organizationId: org.id,
    storeId: store.id,
    depois: { origem: "self_service", status, comTeste, planoId: plano.id, planoVersao: plano.versao },
  })
  await etapa("auditoria")

  await enfileirarNotificacao(tx as unknown as OutboxDb, {
    dedupeKey: `boas-vindas:${org.id}`,
    canal: "email",
    modelo: "saas.cadastro.boas_vindas",
    destino: cadastro.emailNormalizado,
    organizationId: org.id,
    dados: { nomeLoja: cadastro.nomeLoja, comTeste },
  })
  await etapa("outbox")

  return { organizationId: org.id, storeId: store.id, userId: user.id, status, trialEndsAt }
}
