import { z } from "zod"
import { requireEnterpriseSession } from "@/lib/auth/guard-enterprise"
import {
  exigirGestorMoneyHabilitado,
  requireGestorMoneyApiContext,
  respostaPrivadaJson,
  seletorPerfilApiSchema,
} from "@/lib/gestor-money/server/auth-boundary"
import { vincularComprovantePrivadoReal } from "@/lib/gestor-money/server/documents-adapter"
import { mapearErroIntegracaoReal } from "@/lib/gestor-money/server/operations-adapter"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

const vinculoBodySchema = z
  .object({
    seletor: seletorPerfilApiSchema,
    alvo: z
      .object({
        tipo: z.enum(["PAGAR", "RECEBER", "CONTA", "MOVIMENTACAO"]),
        id: z.string().regex(/^[a-zA-Z0-9_-]{1,191}$/),
      })
      .strict(),
  })
  .strict()

/** Liga um comprovante já guardado a um lançamento do mesmo perfil. Não altera valores nem o arquivo. */
export async function POST(req: Request, { params }: { params: Promise<{ documentoId: string }> }) {
  const disabled = exigirGestorMoneyHabilitado()
  if (disabled) return disabled
  const session = await requireEnterpriseSession()
  if (!session.ok) {
    return respostaPrivadaJson(
      { ok: false, code: session.status === 401 ? "nao_autenticado" : "acesso_negado", error: session.error },
      session.status === 401 ? 401 : 403
    )
  }
  let raw: unknown
  try {
    raw = await req.json()
  } catch {
    return respostaPrivadaJson({ ok: false, code: "invalid_json", error: "JSON inválido." }, 400)
  }
  const parsed = vinculoBodySchema.safeParse(raw)
  if (!parsed.success) {
    return respostaPrivadaJson({ ok: false, code: "validation_error", error: "Escolha um lançamento válido." }, 422)
  }
  const authRes = await requireGestorMoneyApiContext(parsed.data.seletor, "edit")
  if (!authRes.ok) return authRes.response

  try {
    const { documentoId } = await params
    await vincularComprovantePrivadoReal(authRes.contexto, documentoId, parsed.data.alvo)
    return respostaPrivadaJson({ ok: true }, 200)
  } catch (error) {
    const mapped = mapearErroIntegracaoReal(error)
    return respostaPrivadaJson({ ok: false, code: mapped.code, error: mapped.message }, mapped.status)
  }
}
