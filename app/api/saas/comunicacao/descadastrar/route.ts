import { createHmac } from "node:crypto"
import { NextResponse } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { ipDaRequisicao, LIMITE_CORPO_BYTES } from "@/lib/saas/cadastro/http"
import { consumirLimite } from "@/lib/saas/rate-limit"
import { obterSegredoDescadastro, processarDescadastroPorToken } from "@/lib/saas/comunicacao/descadastro"

/**
 * POST /api/saas/comunicacao/descadastrar — Descadastro público sem login por token HMAC (SAAS-005 · §7).
 *
 * Segurança:
 * - Não exige sessão autenticada (o link chega por email).
 * - Rate-limit persistente ANTES do parse do corpo, usando `ipDaRequisicao` (nunca confia em XFF
 *   fora de proxy confiável) + teto de tamanho do corpo (8 KB).
 * - Token vem no corpo JSON (`{ token }`) ou form-urlencoded (RFC 8058 One-Click) — nunca em query string.
 * - Resposta SEMPRE genérica: nunca revela se a conta/organização existe, nem endereço de email ou nome.
 * - Desativa APENAS a categoria opcional inscrita no token; nunca bloqueia segurança, senha ou contrato.
 */

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const HEADERS_SEGUROS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, private",
  Pragma: "no-cache",
  Vary: "Cookie",
}

const bodySchema = z.object({
  token: z.string().trim().min(10).max(512),
}).strict()

const MENSAGEM_GENERICA =
  "Se o link for válido, sua preferência para comunicações opcionais foi atualizada. Avisos essenciais de segurança e da sua conta continuam ativos."

function hmacIp(ip: string, segredo: string): string {
  return createHmac("sha256", segredo).update(`descadastro-ip:${ip}`).digest("hex").slice(0, 48)
}

export async function POST(req: Request) {
  let segredo: string
  try {
    segredo = obterSegredoDescadastro()
  } catch {
    return NextResponse.json({ ok: false, error: "Serviço temporariamente indisponível." }, { status: 503, headers: HEADERS_SEGUROS })
  }

  // Rate-limit ANTES do parse do corpo, com IP confiável (`ipDaRequisicao`, P1-9).
  const ipHashValor = hmacIp(ipDaRequisicao(req.headers), segredo)
  try {
    const taxa = await consumirLimite(prisma, {
      escopo: "saas_descadastro_ip",
      chave: ipHashValor,
      limite: 20,
      janelaSegundos: 600,
    })
    if (!taxa.permitido) {
      return NextResponse.json(
        { ok: false, error: "Muitas tentativas em sequência. Aguarde alguns minutos." },
        { status: 429, headers: HEADERS_SEGUROS },
      )
    }
  } catch {
    return NextResponse.json({ ok: false, error: "Não foi possível processar agora." }, { status: 503, headers: HEADERS_SEGUROS })
  }

  // Teto estrito de tamanho do corpo (8 KB)
  const textoBruto = await req.text().catch(() => "")
  if (!textoBruto || textoBruto.length > LIMITE_CORPO_BYTES) {
    return NextResponse.json({ ok: true, mensagem: MENSAGEM_GENERICA }, { status: 200, headers: HEADERS_SEGUROS })
  }

  let token = ""
  const ct = (req.headers.get("content-type") ?? "").toLowerCase()
  try {
    if (ct.includes("application/x-www-form-urlencoded")) {
      const params = new URLSearchParams(textoBruto)
      token = (params.get("token") ?? "").trim()
    } else {
      const parsed = bodySchema.safeParse(JSON.parse(textoBruto))
      if (!parsed.success) {
        return NextResponse.json({ ok: true, mensagem: MENSAGEM_GENERICA }, { status: 200, headers: HEADERS_SEGUROS })
      }
      token = parsed.data.token
    }
  } catch {
    return NextResponse.json({ ok: true, mensagem: MENSAGEM_GENERICA }, { status: 200, headers: HEADERS_SEGUROS })
  }

  if (!token || token.length < 10 || token.length > 512) {
    return NextResponse.json({ ok: true, mensagem: MENSAGEM_GENERICA }, { status: 200, headers: HEADERS_SEGUROS })
  }

  try {
    await processarDescadastroPorToken(prisma, token, segredo, { ipHash: ipHashValor })
    return NextResponse.json({ ok: true, mensagem: MENSAGEM_GENERICA }, { status: 200, headers: HEADERS_SEGUROS })
  } catch {
    return NextResponse.json({ ok: false, error: "Não foi possível processar agora." }, { status: 503, headers: HEADERS_SEGUROS })
  }
}
