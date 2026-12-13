import { NextResponse } from "next/server"
import { badJson, jsonResult, readJson } from "@/lib/aparelhos/api-gate"
import { resolveComercialApi } from "@/lib/comercial/api-gate"
import { negociarUsadoComoPagamento } from "@/lib/comercial/negociacao/service"

export const dynamic = "force-dynamic"
export const runtime = "nodejs"

/**
 * Usado como parte do pagamento (VC-06): aquisição do usado + crédito canônico + venda pelo motor,
 * numa única transação. Falhas de negócio do motor (estoque, caixa, linhas) voltam como 409 com código.
 */
export async function POST(req: Request): Promise<NextResponse> {
  const gate = await resolveComercialApi(req, true, "sales.tradeIn")
  if (!gate.ok) return gate.response
  const body = await readJson(req, 4_000_000)
  if (body === null) return badJson()
  try {
    return jsonResult(await negociarUsadoComoPagamento(gate.ctx, body))
  } catch (e) {
    const code = (e as { deviceCode?: unknown; code?: unknown })?.deviceCode ?? (e as { code?: unknown })?.code
    if (typeof code === "string" && /^[A-Z][A-Z0-9_]{2,80}$/.test(code)) {
      return NextResponse.json({ ok: false, code, error: e instanceof Error ? e.message : "Negociação recusada." }, { status: 409 })
    }
    throw e
  }
}
