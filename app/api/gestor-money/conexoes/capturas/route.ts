import type { NextRequest } from "next/server"
import { prisma } from "@/lib/prisma"
import { respostaPrivadaJson } from "@/lib/gestor-money/server/auth-boundary"
import { erro, exigirUsuarioWeb } from "@/lib/gestor-money/dispositivos/http"
import { listarCapturas } from "@/lib/gestor-money/dispositivos/servico"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

const ESTADOS = ["PENDENTE", "CONFIRMADA", "REJEITADA"] as const

export async function GET(req: NextRequest) {
  const u = await exigirUsuarioWeb()
  if (!u.ok) return u.response
  const pedido = req.nextUrl.searchParams.get("estado") ?? "PENDENTE"
  const estado = ESTADOS.find((e) => e === pedido)
  if (!estado) return erro(422, "estado_invalido", "Filtro inválido.")
  try {
    return respostaPrivadaJson({ ok: true, itens: await listarCapturas(prisma, u.userId, estado) })
  } catch {
    return erro(503, "indisponivel", "Não foi possível carregar as movimentações capturadas.")
  }
}
