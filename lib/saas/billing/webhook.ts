import { createHash, timingSafeEqual } from "node:crypto"
import type { EventoValidado } from "@/lib/saas/billing/conciliacao"

/**
 * Validação do webhook de cobrança — SAAS-003 (§8 do GOAL). Funções puras.
 *
 * O Asaas autentica o webhook só com um token estático no cabeçalho `asaas-access-token` (sem HMAC
 * — documentação oficial). Por isso o token é só a PORTA: nenhum efeito nasce do corpo; o evento é
 * registrado e o recurso é RECONSULTADO na API do provedor antes de qualquer mudança de acesso.
 */

export const LIMITE_CORPO_WEBHOOK = 64 * 1024
const ID_EVENTO_RE = /^[A-Za-z0-9_.:-]{1,128}$/
const TIPO_RE = /^[A-Z][A-Z0-9_]{2,79}$/
const ID_RECURSO_RE = /^[A-Za-z0-9_-]{1,100}$/

/** Comparação em tempo constante (hash de tamanho fixo dos dois lados: o tamanho não vaza). */
export function tokenConfere(recebido: string | null | undefined, esperado: string): boolean {
  if (typeof recebido !== "string" || !recebido || !esperado) return false
  const a = createHash("sha256").update(recebido, "utf8").digest()
  const b = createHash("sha256").update(esperado, "utf8").digest()
  return timingSafeEqual(a, b) && recebido.length === esperado.length
}

export type ValidacaoEvento = { ok: true; evento: EventoValidado } | { ok: true; ignorar: true; motivo: string } | { ok: false; erro: string }

function idRecurso(obj: unknown): string | null | false {
  if (obj === undefined || obj === null) return null
  if (typeof obj !== "object" || Array.isArray(obj)) return false
  const id = (obj as { id?: unknown }).id
  if (id === undefined || id === null) return null
  return typeof id === "string" && ID_RECURSO_RE.test(id) ? id : false
}

/** Valida formato e tipo; NÃO interpreta status, valor ou datas do corpo (não são prova). */
export function validarEventoAsaas(corpo: unknown): ValidacaoEvento {
  if (!corpo || typeof corpo !== "object" || Array.isArray(corpo)) return { ok: false, erro: "corpo_invalido" }
  const c = corpo as Record<string, unknown>
  if (typeof c.id !== "string" || !ID_EVENTO_RE.test(c.id)) return { ok: false, erro: "id_invalido" }
  if (typeof c.event !== "string" || !TIPO_RE.test(c.event)) return { ok: false, erro: "tipo_invalido" }
  const tipo = c.event
  const recurso: { tipo: EventoValidado["recursoTipo"]; obj: unknown } | null =
    tipo.startsWith("PAYMENT_") ? { tipo: "payment", obj: c.payment }
      : tipo.startsWith("SUBSCRIPTION_") ? { tipo: "subscription", obj: c.subscription }
        : tipo.startsWith("CHECKOUT_") ? { tipo: "checkout", obj: c.checkout }
          : tipo.startsWith("PIX_AUTOMATIC_") ? { tipo: "pix_automatico", obj: c.pixAutomaticAuthorization ?? c.authorization ?? null }
            : null
  if (!recurso) return { ok: true, ignorar: true, motivo: "tipo_nao_tratado" }
  const id = idRecurso(recurso.obj)
  if (id === false) return { ok: false, erro: "recurso_invalido" }
  if (id === null && recurso.tipo !== "pix_automatico") return { ok: false, erro: "recurso_ausente" }
  return { ok: true, evento: { eventoId: c.id, tipo, recursoTipo: recurso.tipo, recursoId: id } }
}
