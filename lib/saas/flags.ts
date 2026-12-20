/**
 * Flags do programa SaaS. Contrato: valor ausente ou diferente de `on` (após trim, sem diferenciar
 * maiúsculas) = DESLIGADO.
 *
 * - `SAAS_ENTITLEMENT_ENFORCE` (SAAS-002): liga a RECUSA de escrita por modo limitado/bloqueado e o
 *   limite de usuários para lojas com organização. Desligada, o resolvedor continua em modo sombra
 *   (só registra) e nenhum comportamento muda. Lojas legadas (`organizationId = NULL`) nunca são
 *   afetadas, com ou sem a flag (SAAS-ADR-07).
 * - `SAAS_EMAIL_ENVIO`: liga o adaptador real de email (Resend) — e, ainda assim, só para os
 *   destinos de teste de `SAAS_EMAIL_DESTINOS_TESTE` (ver lib/saas/email/config.ts).
 * - `SAAS_CADASTRO_PUBLICO`: pedido de abertura do cadastro público. NÃO abre nada sozinho: exige
 *   enforcement efetivo E a ativação comercial (gate do SAAS-006, abaixo).
 * - `SAAS_PROVISIONAMENTO_COMERCIAL`: o provisionamento assistido da plataforma passa a criar
 *   Organization + Subscription(trialing) + TrialGrant (SAAS-002). Desligada = provisionamento
 *   administrativo de sempre (loja legada).
 *
 * GATE DE ATIVAÇÃO COMERCIAL (reservado ao SAAS-006): `ATIVACAO_COMERCIAL_LIBERADA` é um LITERAL
 * `false` no código. Nenhuma variável de ambiente o liga — abrir o cadastro público exige uma
 * mudança de código revisada no SAAS-006, com aprovação explícita do proprietário. Assim, mesmo
 * com `SAAS_CADASTRO_PUBLICO=on` e `SAAS_ENTITLEMENT_ENFORCE=on` configuradas por engano, o
 * cadastro público continua fechado.
 *
 * PRÉ-REQUISITOS DE ABERTURA (`pendenciasAberturaPublica`) — todos obrigatórios, além do literal:
 *   · enforcement efetivo;
 *   · proxy confiável DECLARADO (F-07 da revisão do 001B): `SAAS_PROXY_CONFIAVEL=vercel` E ambiente
 *     hospedado na Vercel (`VERCEL=1`), OU `SAAS_PROXY_CONFIAVEL=nginx` no self-host AWS (Nginx
 *     sobrescreve X-Real-IP). Sem isso o limite por IP cai num balde único (restritivo).
 */

import { proxyConfiavel } from "@/lib/saas/ambiente-deploy"

type Env = Record<string, string | undefined>

export const ATIVACAO_COMERCIAL_LIBERADA = false as const

export function flagLigada(valor: string | undefined): boolean {
  return (valor ?? "").trim().toLowerCase() === "on"
}

export type PendenciaAbertura = "ativacao_comercial" | "enforcement" | "proxy_confiavel"

/** O que ainda impede a abertura do cadastro público (vazio = nada impede). */
export function pendenciasAberturaPublica(env: Env = process.env): PendenciaAbertura[] {
  const p: PendenciaAbertura[] = []
  if (!ATIVACAO_COMERCIAL_LIBERADA) p.push("ativacao_comercial")
  if (!flagLigada(env.SAAS_ENTITLEMENT_ENFORCE)) p.push("enforcement")
  const declarado = (env.SAAS_PROXY_CONFIAVEL ?? "").trim().toLowerCase()
  const proxy = proxyConfiavel(env)
  const vercelOk = declarado === "vercel" && env.VERCEL === "1" && proxy === "vercel"
  const nginxOk = declarado === "nginx" && proxy === "nginx"
  if (!vercelOk && !nginxOk) p.push("proxy_confiavel")
  return p
}

export type SaasFlags = {
  /** A flag de enforcement foi configurada como `on`. */
  readonly entitlementEnforceSolicitado: boolean
  /** Recusa real de escrita para lojas com organização (SAAS-002). */
  readonly entitlementEnforceEfetivo: boolean
  readonly emailEnvio: boolean
  /** Cadastro público aberto: só com enforcement efetivo E ativação comercial (sempre false até o SAAS-006). */
  readonly cadastroPublico: boolean
  /** Provisionamento assistido comercial (Organization + teste). */
  readonly provisionamentoComercial: boolean
  readonly ativacaoComercialLiberada: typeof ATIVACAO_COMERCIAL_LIBERADA
}

export function lerSaasFlags(env: Env = process.env): SaasFlags {
  const enforce = flagLigada(env.SAAS_ENTITLEMENT_ENFORCE)
  return {
    entitlementEnforceSolicitado: enforce,
    entitlementEnforceEfetivo: enforce,
    emailEnvio: flagLigada(env.SAAS_EMAIL_ENVIO),
    cadastroPublico: flagLigada(env.SAAS_CADASTRO_PUBLICO) && pendenciasAberturaPublica(env).length === 0,
    provisionamentoComercial: flagLigada(env.SAAS_PROVISIONAMENTO_COMERCIAL),
    ativacaoComercialLiberada: ATIVACAO_COMERCIAL_LIBERADA,
  }
}
