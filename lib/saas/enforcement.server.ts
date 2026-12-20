import "server-only"
import { NextResponse } from "next/server"
import type { Session } from "next-auth"
import { prisma } from "@/lib/prisma"
import { CODIGO_ENTITLEMENT_INDISPONIVEL, decidirPorModo, modoDoClaim, type ClasseEscrita, type DecisaoAcesso } from "@/lib/saas/enforcement"
import { entitlementDaLojaNaTx } from "@/lib/saas/escrita-permitida"
import { lerSaasFlags } from "@/lib/saas/flags"
import type { StoreEntitlementClaim } from "@/lib/saas/entitlement"

/**
 * Aplicação do modo de acesso nos GATES (rotas, Server Actions, gates de domínio) — SAAS-002.
 *
 * Fonte: o claim `storeEntitlements` da sessão, recalculado pelo callback `jwt` a cada `auth()` (lê
 * a assinatura no banco por operação — não é um valor congelado no login). Quando o claim não pôde
 * ser calculado (falha/tempo limite), consulta o banco aqui; erro do banco = 503 (nunca libera).
 * As escritas críticas (venda, caixa, estoque, usuários) ainda rechecam dentro da transação.
 *
 * Flag desligada: nada é recusado; decisões que seriam recusa viram uma linha de log estruturada
 * (`saas_entitlement_gate_shadow`, sem PII), base da medição por entrada antes de ligar.
 */

type SessaoComClaim = Pick<Session, "user"> | null | undefined

async function claimDaLoja(session: SessaoComClaim, storeId: string): Promise<StoreEntitlementClaim | null> {
  const mapa = (session?.user as { storeEntitlements?: Record<string, StoreEntitlementClaim> } | undefined)?.storeEntitlements
  const doClaim = modoDoClaim(mapa, storeId)
  if (doClaim) return doClaim
  try {
    const lido = await entitlementDaLojaNaTx(prisma, storeId)
    if (!lido) return { modo: "pleno", motivo: "legado" }
    return { modo: lido.entitlement.modo, motivo: lido.entitlement.motivo }
  } catch {
    return null
  }
}

export async function decidirEntitlementLojas(
  session: SessaoComClaim,
  storeIds: readonly (string | null | undefined)[],
  classe: ClasseEscrita,
  entrada: string,
  env: Record<string, string | undefined> = process.env,
): Promise<DecisaoAcesso> {
  const efetivo = lerSaasFlags(env).entitlementEnforceEfetivo
  const lojas = [...new Set(storeIds.filter((s): s is string => typeof s === "string" && !!s.trim()))]
  for (const storeId of lojas) {
    if (!efetivo) {
      // Sombra: só o claim (zero consulta extra); nunca recusa.
      const c = modoDoClaim((session?.user as { storeEntitlements?: Record<string, StoreEntitlementClaim> } | undefined)?.storeEntitlements, storeId)
      if (c && !decidirPorModo(c.modo, classe, c.motivo).permitido) registrarSombraGate(storeId, classe, entrada, c)
      continue
    }
    const c = await claimDaLoja(session, storeId)
    if (!c) {
      return { permitido: false, status: 503, codigo: CODIGO_ENTITLEMENT_INDISPONIVEL, mensagem: "Não foi possível confirmar a assinatura agora. Tente novamente em instantes." }
    }
    const d = decidirPorModo(c.modo, classe, c.motivo)
    if (!d.permitido) {
      registrarRecusaGate(storeId, classe, entrada, c)
      return d
    }
  }
  return { permitido: true }
}

/** Para Route Handlers: `null` = segue; senão a resposta de recusa. */
export async function respostaEntitlement(
  session: SessaoComClaim,
  storeIds: readonly (string | null | undefined)[],
  classe: ClasseEscrita,
  entrada: string,
): Promise<NextResponse | null> {
  const d = await decidirEntitlementLojas(session, storeIds, classe, entrada)
  if (d.permitido) return null
  return NextResponse.json({ ok: false, error: d.mensagem, code: d.codigo }, { status: d.status, headers: { "Cache-Control": "no-store" } })
}

/** Para Server Actions / gates que lançam. */
export class AcessoRecusadoPorAssinatura extends Error {
  constructor(readonly codigo: string, mensagem: string, readonly status: number) {
    super(mensagem)
    this.name = "AcessoRecusadoPorAssinatura"
  }
}

export async function exigirEntitlementLojas(
  session: SessaoComClaim,
  storeIds: readonly (string | null | undefined)[],
  classe: ClasseEscrita,
  entrada: string,
): Promise<void> {
  const d = await decidirEntitlementLojas(session, storeIds, classe, entrada)
  if (!d.permitido) throw new AcessoRecusadoPorAssinatura(d.codigo, d.mensagem, d.status)
}

// ─── Observabilidade (sem PII: id interno da loja, classe, entrada, modo/motivo) ──────────────
const JANELA_MS = 15 * 60 * 1000
const ultimo = new Map<string, number>()

function linha(evento: string, storeId: string, classe: ClasseEscrita, entrada: string, c: StoreEntitlementClaim) {
  const chave = `${evento}|${storeId}|${classe}|${entrada}|${c.modo}`
  const agora = Date.now()
  const anterior = ultimo.get(chave)
  if (anterior !== undefined && agora - anterior < JANELA_MS) return
  if (ultimo.size > 5000) ultimo.clear()
  ultimo.set(chave, agora)
  console.info(JSON.stringify({ event: evento, v: 1, storeId, classe, entrada, modo: c.modo, motivo: c.motivo }))
}

function registrarSombraGate(storeId: string, classe: ClasseEscrita, entrada: string, c: StoreEntitlementClaim) {
  linha("saas_entitlement_gate_shadow", storeId, classe, entrada, c)
}

function registrarRecusaGate(storeId: string, classe: ClasseEscrita, entrada: string, c: StoreEntitlementClaim) {
  linha("saas_entitlement_gate_denied", storeId, classe, entrada, c)
}
