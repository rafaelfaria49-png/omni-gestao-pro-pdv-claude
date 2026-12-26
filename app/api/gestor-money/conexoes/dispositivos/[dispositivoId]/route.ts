import type { NextRequest } from "next/server"
import { prisma } from "@/lib/prisma"
import { respostaPrivadaJson } from "@/lib/gestor-money/server/auth-boundary"
import { erro, exigirUsuarioWeb } from "@/lib/gestor-money/dispositivos/http"
import { revogarDispositivo } from "@/lib/gestor-money/dispositivos/servico"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

/** Desconecta (revoga) um aparelho do próprio usuário. Efeito imediato e definitivo. */
export async function DELETE(_req: NextRequest, ctx: { params: Promise<{ dispositivoId: string }> }) {
  const u = await exigirUsuarioWeb()
  if (!u.ok) return u.response
  const { dispositivoId } = await ctx.params
  if (!/^[0-9a-f-]{36}$/.test(dispositivoId)) return erro(404, "nao_encontrado", "Aparelho não encontrado.")
  try {
    const r = await revogarDispositivo(prisma, u.userId, dispositivoId, "USUARIO")
    if (!r.revogado) return erro(404, "nao_encontrado", "Aparelho não encontrado ou já desconectado.")
    return respostaPrivadaJson({ ok: true, revogado: true })
  } catch {
    return erro(503, "indisponivel", "Não foi possível desconectar agora.")
  }
}
