import type { ModoAcesso, MotivoEntitlement, StoreEntitlementClaim } from "@/lib/saas/entitlement"
import { obterPlanoSaas } from "@/lib/saas/planos"
import type { AccessModule } from "@/lib/auth/access-policy"

/**
 * Política de acesso por MODO do entitlement (SAAS-002 · arquitetura §4/§6.3). Pura, sem I/O.
 *
 * Toda entrada de escrita do sistema tem uma CLASSE no inventário (`lib/saas/inventario-escritas.ts`):
 *
 * | classe              | pleno | limitado                                  | bloqueado |
 * |---------------------|-------|-------------------------------------------|-----------|
 * | leitura             | sim   | sim                                       | não       |
 * | escrita_operacional | sim   | NÃO                                       | não       |
 * | operacao_caixa      | sim   | decide a transação (janela do caixa §6.3) | decide a transação (só fechamento) |
 * | regularizacao       | sim   | sim                                       | sim       |
 * | assinatura          | sim   | sim                                       | sim       |
 * | conta               | sim   | sim                                       | sim       |
 * | plataforma / infraestrutura / externo | — fora do entitlement da loja (outros controles) |
 *
 * - `operacao_caixa`: venda, recebimento, sangria, suprimento, devolução no caixa e fechamento. O
 *   gate deixa passar e a decisão final é tomada DENTRO da transação por `assertEscritaPermitida`
 *   (lê a assinatura e a sessão de caixa no banco) — sem segundo motor de caixa.
 * - Lojas legadas nunca chegam aqui com modo diferente de `pleno`.
 * - RBAC e isolamento multiloja continuam independentes: esta política só RESTRINGE, nunca libera.
 */

export const CLASSES_ESCRITA = [
  "leitura",
  "escrita_operacional",
  "operacao_caixa",
  "regularizacao",
  "assinatura",
  "conta",
  "plataforma",
  "infraestrutura",
  "externo",
] as const
export type ClasseEscrita = (typeof CLASSES_ESCRITA)[number]

/** Classes cujo entitlement é o da loja do lojista. */
const CLASSES_DA_LOJA = new Set<ClasseEscrita>(["leitura", "escrita_operacional", "operacao_caixa", "regularizacao", "assinatura", "conta"])

export const CODIGO_MODO_LIMITADO = "ASSINATURA_MODO_LIMITADO"
export const CODIGO_MODO_BLOQUEADO = "ASSINATURA_BLOQUEADA"
export const CODIGO_ENTITLEMENT_INDISPONIVEL = "ASSINATURA_NAO_VERIFICADA"

export type DecisaoAcesso =
  | { permitido: true }
  | { permitido: false; status: 403 | 503; codigo: string; mensagem: string }

const PROXIMO_PASSO = "Fale com a equipe OmniGestão para contratar ou regularizar a assinatura."

export function mensagemRestricao(modo: ModoAcesso, motivo?: MotivoEntitlement | string): string {
  if (modo === "bloqueado") {
    return motivo === "suspenso"
      ? `O acesso desta loja está suspenso pela equipe OmniGestão. ${PROXIMO_PASSO}`
      : `O acesso desta loja está bloqueado até a regularização da assinatura. ${PROXIMO_PASSO}`
  }
  const porque: Record<string, string> = {
    teste_vencido: "O período gratuito de 7 dias terminou.",
    pagamento_pendente: "O pagamento da assinatura ainda não foi confirmado.",
    inadimplente: "A assinatura está com pagamento em atraso.",
    cancelado: "A assinatura foi cancelada.",
    suspenso: "O acesso desta loja foi suspenso pela equipe OmniGestão.",
    inconsistente: "Não foi possível confirmar a situação da assinatura.",
  }
  return `${porque[String(motivo)] ?? "A loja está em modo limitado."} Consultas, relatórios, exportações e o fechamento do caixa continuam disponíveis; novas operações estão pausadas. ${PROXIMO_PASSO}`
}

/** Decisão do GATE (antes de qualquer I/O de negócio). */
export function decidirPorModo(modo: ModoAcesso, classe: ClasseEscrita, motivo?: MotivoEntitlement | string): DecisaoAcesso {
  if (modo === "pleno" || !CLASSES_DA_LOJA.has(classe)) return { permitido: true }
  if (classe === "assinatura" || classe === "conta" || classe === "regularizacao" || classe === "operacao_caixa") return { permitido: true }
  if (modo === "limitado" && classe === "leitura") return { permitido: true }
  return {
    permitido: false,
    status: 403,
    codigo: modo === "bloqueado" ? CODIGO_MODO_BLOQUEADO : CODIGO_MODO_LIMITADO,
    mensagem: mensagemRestricao(modo, motivo),
  }
}

/**
 * Modo de cada loja a partir do claim do JWT (recalculado pelo callback `jwt` a cada `auth()`).
 * `undefined` = não sabemos (claim ausente por falha/tempo limite) → o chamador consulta o banco.
 * Mapa presente + loja ausente = legado (pleno).
 */
export function modoDoClaim(
  mapa: Record<string, StoreEntitlementClaim> | undefined,
  storeId: string,
): StoreEntitlementClaim | undefined {
  if (!mapa || typeof mapa !== "object") return undefined
  const c = mapa[storeId]
  if (!c) return { modo: "pleno", motivo: "legado" }
  return c
}

/**
 * Módulos efetivos de uma loja COM organização: interseção de `Store.moduleAccess` com os módulos do
 * plano contratado. Sem plano conhecido, nenhum módulo (falha fechado). Loja legada não passa aqui.
 */
export function modulosDoPlano(planoId: string | null, modulosDaLoja: readonly AccessModule[]): AccessModule[] {
  const plano = planoId ? obterPlanoSaas(planoId) : null
  if (!plano) return []
  const permitidos = new Set<string>(plano.modulos)
  return modulosDaLoja.filter((m) => permitidos.has(m))
}

/** Teto da continuidade operacional do caixa aberto antes do vencimento (D-09 — PROPOSTA: 24 h). */
export const TETO_CAIXA_APOS_LIMITE_MS = 24 * 60 * 60 * 1000
