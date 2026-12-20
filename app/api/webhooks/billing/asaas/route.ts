import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { resolverAmbienteCobranca, tokenWebhookValido } from "@/lib/saas/billing/ambiente"
import { processarEventosPendentes, registrarEvento } from "@/lib/saas/billing/conciliacao"
import { obterCobranca } from "@/lib/saas/billing/servidor"
import { LIMITE_CORPO_WEBHOOK, tokenConfere, validarEventoAsaas } from "@/lib/saas/billing/webhook"

/**
 * POST /api/webhooks/billing/asaas — eventos de cobrança da MENSALIDADE (SAAS-003 · SAAS-ADR-05).
 *
 *  1. falha fechado: cobrança desligada ou token não configurado → 503, sem ler o corpo;
 *  2. token `asaas-access-token` comparado em tempo constante → 401 se errado;
 *  3. tamanho (64 KiB), JSON e formato/tipo do evento validados;
 *  4. evento gravado de forma DURÁVEL (único por provedor+id) — repetição devolve 200 sem efeito;
 *  5. processamento imediato com lease; o efeito vem da RECONSULTA ao provedor, nunca do corpo.
 *     Falha depois do registro → 200 (o evento fica pendente e o worker do cron recupera).
 * Resposta só com códigos; nada do corpo vai para log.
 */

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 30

const NO_STORE = { "Cache-Control": "no-store" }
const resp = (status: number, corpo: Record<string, unknown>) => NextResponse.json(corpo, { status, headers: NO_STORE })

export async function POST(req: Request) {
  const amb = resolverAmbienteCobranca()
  if (!amb.ok || !tokenWebhookValido(amb.ambiente.webhookToken)) return resp(503, { ok: false, erro: "cobranca_indisponivel" })
  if (!tokenConfere(req.headers.get("asaas-access-token"), amb.ambiente.webhookToken)) return resp(401, { ok: false, erro: "nao_autorizado" })
  const declarado = Number(req.headers.get("content-length") ?? "0")
  if (Number.isFinite(declarado) && declarado > LIMITE_CORPO_WEBHOOK) return resp(413, { ok: false, erro: "corpo_grande" })
  let bruto: string
  try {
    bruto = await req.text()
  } catch {
    return resp(400, { ok: false, erro: "corpo_ilegivel" })
  }
  if (bruto.length > LIMITE_CORPO_WEBHOOK) return resp(413, { ok: false, erro: "corpo_grande" })
  let json: unknown
  try {
    json = JSON.parse(bruto)
  } catch {
    return resp(400, { ok: false, erro: "json_invalido" })
  }
  const v = validarEventoAsaas(json)
  if (!v.ok) return resp(400, { ok: false, erro: v.erro })
  if ("ignorar" in v) return resp(200, { ok: true, ignorado: v.motivo })

  const cobranca = await obterCobranca(prisma)
  if (!cobranca.ok) return resp(503, { ok: false, erro: "cobranca_indisponivel" })
  let registro: { id: string; novo: boolean }
  try {
    registro = await registrarEvento(prisma, cobranca.adaptador, v.evento)
  } catch {
    console.error(JSON.stringify({ event: "saas_billing_webhook_registro_falhou", v: 1, tipo: v.evento.tipo }))
    return resp(500, { ok: false, erro: "falha_interna" })
  }
  if (!registro.novo) return resp(200, { ok: true, duplicado: true })
  try {
    const r = await processarEventosPendentes(prisma, cobranca.adaptador, { id: registro.id, limite: 1 })
    console.info(JSON.stringify({ event: "saas_billing_webhook", v: 1, tipo: v.evento.tipo, ...r }))
  } catch {
    // Evento já está gravado: o worker do cron reprocessa (lease vencido / pendente).
    console.error(JSON.stringify({ event: "saas_billing_webhook_processamento_adiado", v: 1, tipo: v.evento.tipo }))
  }
  return resp(200, { ok: true })
}
