import type { Prisma } from "@/generated/prisma"
import { criarLojaEAdministrador, type RamoProvisionamento } from "@/lib/auth/provision-core"
import { chaveTesteEmail, normalizarEmail, normalizarWhatsapp } from "@/lib/saas/cadastro/contrato"
import { lerRelogioBanco, testeJaUsado } from "@/lib/saas/cadastro/provisionar"
import { registrarAuditoriaPlataforma } from "@/lib/saas/platform-audit"
import { condicoesContratadas, PLANO_VENDAS_E_ESTOQUE, type PlanoSaas } from "@/lib/saas/planos"
import { assertVagaUsuario } from "@/lib/saas/vagas"

/**
 * Provisionamento ASSISTIDO COMERCIAL — SAAS-002.
 *
 * Diferente do provisionamento assistido comum (`provisionClient`, que segue criando loja SEM
 * organização = legado/pleno, sem limite novo), este cria a conta COMERCIAL completa, na MESMA
 * transação: Organization(origem "assistido") → Store + AdminUser ADMIN (núcleo compartilhado) →
 * OrganizationMember OWNER → Subscription (plano oficial, condições copiadas) → SubscriptionHistory
 * → TrialGrant (se o teste ainda não foi usado) → PlatformAuditLog.
 *
 * Só é chamado quando a plataforma pede explicitamente (`modalidade: "comercial"`) E a flag
 * `SAAS_PROVISIONAMENTO_COMERCIAL=on`. Não vincula loja existente (RafaCell, pilotos…) — sempre cria
 * loja nova. Não envia email (a senha temporária volta só para a operadora, como no assistido).
 *
 * Teste: um por email (chave anti-alias), WhatsApp ou documento — mesma regra e mesma trava do
 * self-service. Já usado → a conta nasce SEM teste (`trial_expired`, modo limitado), nunca recusada.
 * Relógio: `clock_timestamp()` do banco, lido depois de criar loja e usuário.
 */

export type DadosProvisionamentoComercial = {
  storeName: string
  name: string
  email: string
  whatsapp: string
  documento?: string | null
  branch: RamoProvisionamento
  passwordHash: string
}

export const ATOR_PROVISIONAMENTO_COMERCIAL_PREFIXO = "plataforma:"

export async function provisionarComercialAssistido(
  tx: Prisma.TransactionClient,
  dados: DadosProvisionamentoComercial,
  opcoes: { por: string; plano?: PlanoSaas },
): Promise<{ organizationId: string; storeId: string; userId: string; status: "trialing" | "trial_expired"; trialEndsAt: Date | null }> {
  const plano = opcoes.plano ?? PLANO_VENDAS_E_ESTOQUE
  const email = normalizarEmail(dados.email)
  const whatsapp = normalizarWhatsapp(dados.whatsapp)
  const documento = dados.documento?.replace(/\D/g, "") || null
  const comTeste = !(await testeJaUsado(tx, { chaveTesteEmail: chaveTesteEmail(email), whatsapp, documento }))

  const org = await tx.organization.create({
    data: { nome: dados.storeName, documento: null, contatoEmail: email, contatoWhatsapp: whatsapp, origem: "assistido" },
    select: { id: true },
  })
  const { store, user } = await criarLojaEAdministrador(tx, {
    storeName: dados.storeName, name: dados.name, email, branch: dados.branch,
    // O plano define os módulos da loja comercial (nunca módulo fora do plano).
    modules: plano.modulos, passwordHash: dados.passwordHash, mustChangePassword: true, organizationId: org.id,
  })
  await tx.organizationMember.create({ data: { organizationId: org.id, adminUserId: user.id, papel: "OWNER" } })

  const agora = await lerRelogioBanco(tx)
  const trialEndsAt = comTeste ? new Date(agora.getTime() + plano.diasTeste * 24 * 60 * 60 * 1000) : null
  const status = comTeste ? "trialing" : "trial_expired"
  const sub = await tx.subscription.create({
    data: {
      organizationId: org.id, status, trialStartedAt: comTeste ? agora : null, trialEndsAt,
      limitedSince: comTeste ? null : agora, ...condicoesContratadas(plano),
    },
    select: { id: true, version: true },
  })
  await tx.subscriptionHistory.create({
    data: {
      subscriptionId: sub.id, de: null, para: status, ator: `${ATOR_PROVISIONAMENTO_COMERCIAL_PREFIXO}${opcoes.por}`, versao: sub.version,
      motivo: comTeste ? "provisionamento_assistido_comercial" : "provisionamento_assistido_comercial_teste_ja_usado",
    },
  })
  if (comTeste) {
    await tx.trialGrant.create({ data: { organizationId: org.id, emailNormalizado: chaveTesteEmail(email), whatsappNormalizado: whatsapp, documento } })
  }
  // O administrador recém-criado ocupa a 1ª vaga da loja (prova o contrato do limite no fluxo).
  await assertVagaUsuario(tx, [store.id], { adminUserId: user.id, titularDaLoja: true })
  await registrarAuditoriaPlataforma(tx, {
    atorId: opcoes.por,
    acao: "organizacao.criar",
    motivo: "provisionamento assistido comercial",
    organizationId: org.id,
    storeId: store.id,
    depois: { origem: "assistido", status, comTeste, planoId: plano.id, planoVersao: plano.versao },
  })
  return { organizationId: org.id, storeId: store.id, userId: user.id, status, trialEndsAt }
}
