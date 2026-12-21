import { prisma } from "@/lib/prisma"
import { respostaPrivadaJson } from "@/lib/gestor-money/server/auth-boundary"
import { erro, exigirUsuarioWeb } from "@/lib/gestor-money/dispositivos/http"
import { listarConexoes } from "@/lib/gestor-money/dispositivos/servico"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

/** Central de Conexões: aparelhos, código pendente, histórico e contagem de capturas a revisar. */
export async function GET() {
  const u = await exigirUsuarioWeb()
  if (!u.ok) return u.response
  try {
    return respostaPrivadaJson({ ok: true, ...(await listarConexoes(prisma, u.userId)) })
  } catch {
    return erro(503, "indisponivel", "Não foi possível carregar as conexões agora.")
  }
}
