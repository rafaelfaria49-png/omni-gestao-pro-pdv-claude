import { prisma } from "@/lib/prisma"
import { respostaPrivadaJson } from "@/lib/gestor-money/server/auth-boundary"
import { erro, exigirUsuarioWeb } from "@/lib/gestor-money/dispositivos/http"
import { urlPareamento } from "@/lib/gestor-money/dispositivos/codigo"
import { cancelarPareamentoPendente, DispositivoError, gerarPareamento } from "@/lib/gestor-money/dispositivos/servico"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

function servidorPublico(): string {
  const raw = process.env.NEXT_PUBLIC_APP_URL?.trim() || "https://app.omnigestaopro.tech"
  try {
    return new URL(raw).origin
  } catch {
    return "https://app.omnigestaopro.tech"
  }
}

/** Gera o código temporário (exibido uma única vez) e o conteúdo do QR Code. */
export async function POST() {
  const u = await exigirUsuarioWeb()
  if (!u.ok) return u.response
  try {
    const r = await gerarPareamento(prisma, u.userId)
    return respostaPrivadaJson({
      ok: true,
      codigo: r.codigoFormatado,
      expiraEm: r.expiraEm.toISOString(),
      qr: urlPareamento(r.codigo, servidorPublico()),
    }, 201)
  } catch (e) {
    if (e instanceof DispositivoError && e.codigo === "LIMITE_CODIGOS") {
      return erro(429, "limite_codigos", "Muitos códigos gerados na última hora. Tente mais tarde.")
    }
    if (e instanceof DispositivoError && e.codigo === "USUARIO_INATIVO") return erro(403, "acesso_negado", "Conta sem acesso.")
    return erro(503, "indisponivel", "Não foi possível gerar o código agora.")
  }
}

export async function DELETE() {
  const u = await exigirUsuarioWeb()
  if (!u.ok) return u.response
  try {
    return respostaPrivadaJson({ ok: true, ...(await cancelarPareamentoPendente(prisma, u.userId)) })
  } catch {
    return erro(503, "indisponivel", "Não foi possível cancelar agora.")
  }
}
