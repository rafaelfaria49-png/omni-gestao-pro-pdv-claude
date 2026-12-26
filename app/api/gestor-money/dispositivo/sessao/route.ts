import type { NextRequest } from "next/server"
import { prisma } from "@/lib/prisma"
import { respostaPrivadaJson } from "@/lib/gestor-money/server/auth-boundary"
import { erro, exigirDispositivo } from "@/lib/gestor-money/dispositivos/http"
import { revogarDispositivo } from "@/lib/gestor-money/dispositivos/servico"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

/** O app consulta ao abrir e antes de sincronizar: 401 = revogado (o app apaga o token e para a captura). */
export async function GET(req: NextRequest) {
  const a = await exigirDispositivo(req)
  if (!a.ok) return a.response
  return respostaPrivadaJson({ ok: true, dispositivoId: a.dispositivo.id, nome: a.dispositivo.nome })
}

/** "Desconectar este celular" pelo próprio app. */
export async function DELETE(req: NextRequest) {
  const a = await exigirDispositivo(req)
  if (!a.ok) return a.response
  try {
    await revogarDispositivo(prisma, a.dispositivo.adminUserId, a.dispositivo.id, "APARELHO")
    return respostaPrivadaJson({ ok: true, revogado: true })
  } catch {
    return erro(503, "indisponivel", "Não foi possível desconectar agora.")
  }
}
