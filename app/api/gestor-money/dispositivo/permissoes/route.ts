import type { NextRequest } from "next/server"
import { prisma } from "@/lib/prisma"
import { respostaPrivadaJson } from "@/lib/gestor-money/server/auth-boundary"
import { erro, exigirDispositivo, lerJson } from "@/lib/gestor-money/dispositivos/http"
import { permissoesDispositivoSchema } from "@/lib/gestor-money/dispositivos/captura"
import { registrarPermissoes } from "@/lib/gestor-money/dispositivos/servico"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

/** O app informa o que o usuário autorizou (captura ligada e quais apps). Só para exibição e auditoria. */
export async function PUT(req: NextRequest) {
  const a = await exigirDispositivo(req)
  if (!a.ok) return a.response
  const p = permissoesDispositivoSchema.safeParse(await lerJson(req, 16 * 1024))
  if (!p.success) return erro(422, "corpo_invalido", "Pedido inválido.")
  try {
    return respostaPrivadaJson({ ok: true, ...(await registrarPermissoes(prisma, a.dispositivo, p.data)) })
  } catch {
    return erro(503, "indisponivel", "Não foi possível salvar agora.")
  }
}
