/**
 * Webhook Meta do canal de GESTÃO do Gestor Money (G007). DESLIGADO por padrão (404).
 * Lógica em `lib/gestor-money-assistente/whatsapp/webhook.ts`; o webhook comercial das lojas
 * (`/api/whatsapp/webhook`) não é alterado. Conexão SÓ com o papel `omni_gastos_ingress`.
 */
import { NextResponse } from "next/server"
import { canalGestaoLigado, handshakeGestao, processarWebhookGestao } from "@/lib/gestor-money-assistente/whatsapp/webhook"
import { clienteIngressGestorMoney } from "@/lib/gestor-money-assistente/whatsapp/ingress-db"
import { META_WEBHOOK_MAX_BODY_BYTES } from "@/lib/whatsapp-meta-webhook-signature"
import { telefoneLiberado } from "@/lib/gestor-money/liberacao/telefones"
import { avisarWorker } from "@/workers/gastos/sinal-trabalho"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const WEBHOOK_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
} as const

export async function GET(req: Request) {
  const r = handshakeGestao(new URL(req.url), process.env)
  return new Response(r.body, {
    status: r.status,
    headers: { "content-type": "text/plain; charset=utf-8", ...WEBHOOK_HEADERS },
  })
}

async function lerCorpoLimitado(req: Request, maxBytes: number): Promise<Buffer | null> {
  const contentLength = req.headers.get("content-length")
  if (contentLength !== null && Number(contentLength) > maxBytes) return null
  if (!req.body) return Buffer.alloc(0)
  const reader = req.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        return null
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks, total)
}

export async function POST(req: Request) {
  if (!canalGestaoLigado(process.env)) {
    return NextResponse.json({ ok: false }, { status: 404, headers: WEBHOOK_HEADERS })
  }
  const rawBody = await lerCorpoLimitado(req, META_WEBHOOK_MAX_BODY_BYTES)
  if (rawBody === null) {
    return NextResponse.json({ ok: false, error: "payload_too_large" }, { status: 413, headers: WEBHOOK_HEADERS })
  }
  const r = await processarWebhookGestao({
    rawBody, assinatura: req.headers.get("x-hub-signature-256"), env: process.env,
    ingress: clienteIngressGestorMoney(),
    appPiloto: async () => (await import("@/lib/prisma")).prisma,
    telefoneLiberado: async telefone => telefoneLiberado((await import("@/lib/prisma")).prisma, process.env, telefone),
  })
  // Também num 500: parte do lote pode ter sido gravada antes da falha.
  if (r.status === 500 || ("persistidas" in r.body && (r.body.persistidas ?? 0) > 0)) avisarWorker()
  if ("motivos" in r && r.motivos) console.warn("[gestor-money-webhook] descartadas", JSON.stringify(r.motivos.slice(0, 20)))
  return NextResponse.json(r.body, { status: r.status, headers: WEBHOOK_HEADERS })
}
