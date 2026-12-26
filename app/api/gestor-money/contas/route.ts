import { z } from "zod"
import {
  exigirGestorMoneyHabilitado,
  requireGestorMoneyApiContext,
  respostaPrivadaJson,
  seletorPerfilApiSchema,
} from "@/lib/gestor-money/server/auth-boundary"
import {
  acertarSaldoReal,
  alternarContaAtivaReal,
  criarContaReal,
  mapearErroIntegracaoReal,
  salvarRecebimentosReal,
} from "@/lib/gestor-money/server/operations-adapter"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

const criarBodySchema = z
  .object({
    seletor: seletorPerfilApiSchema,
    payload: z.unknown(),
  })
  .strict()

const alvo = { seletor: seletorPerfilApiSchema, contaId: z.string().trim().min(1).max(191) }
const centavos = z.string().regex(/^-?\d{1,13}$/)
/** Ligar ou desligar a conta, ou acertar o saldo dela. */
const patchBodySchema = z.union([
  z.object({ ...alvo, ativo: z.boolean() }).strict(),
  z.object({ ...alvo, saldoCentavos: centavos, saldoVistoCentavos: centavos }).strict(),
])

const putBodySchema = z.object({ seletor: seletorPerfilApiSchema, recebimentos: z.unknown() }).strict()

export async function POST(req: Request) {
  const disabled = exigirGestorMoneyHabilitado()
  if (disabled) return disabled
  let raw: unknown
  try {
    raw = await req.json()
  } catch {
    return respostaPrivadaJson({ ok: false, code: "invalid_json", error: "JSON inválido." }, 400)
  }
  const parsed = criarBodySchema.safeParse(raw)
  if (!parsed.success) {
    return respostaPrivadaJson({ ok: false, code: "validation_error", error: "Payload inválido." }, 422)
  }
  const authRes = await requireGestorMoneyApiContext(parsed.data.seletor, "edit")
  if (!authRes.ok) return authRes.response

  try {
    const feedback = await criarContaReal(
      authRes.contexto,
      parsed.data.payload as Parameters<typeof criarContaReal>[1]
    )
    return respostaPrivadaJson({ ok: true, feedback }, 201)
  } catch (error) {
    const mapped = mapearErroIntegracaoReal(error)
    return respostaPrivadaJson({ ok: false, code: mapped.code, error: mapped.message }, mapped.status)
  }
}

export async function PATCH(req: Request) {
  const disabled = exigirGestorMoneyHabilitado()
  if (disabled) return disabled
  let raw: unknown
  try {
    raw = await req.json()
  } catch {
    return respostaPrivadaJson({ ok: false, code: "invalid_json", error: "JSON inválido." }, 400)
  }
  const parsed = patchBodySchema.safeParse(raw)
  if (!parsed.success) {
    return respostaPrivadaJson({ ok: false, code: "validation_error", error: "Payload inválido." }, 422)
  }
  const authRes = await requireGestorMoneyApiContext(parsed.data.seletor, "edit")
  if (!authRes.ok) return authRes.response

  try {
    const feedback = "ativo" in parsed.data
      ? await alternarContaAtivaReal(authRes.contexto, parsed.data.contaId, parsed.data.ativo)
      : await acertarSaldoReal(authRes.contexto, parsed.data)
    return respostaPrivadaJson({ ok: true, feedback }, 200)
  } catch (error) {
    const mapped = mapearErroIntegracaoReal(error)
    return respostaPrivadaJson({ ok: false, code: mapped.code, error: mapped.message }, mapped.status)
  }
}

/** Em que conta cai cada forma de pagamento da loja, com a taxa e o prazo. */
export async function PUT(req: Request) {
  const disabled = exigirGestorMoneyHabilitado()
  if (disabled) return disabled
  let raw: unknown
  try {
    raw = await req.json()
  } catch {
    return respostaPrivadaJson({ ok: false, code: "invalid_json", error: "JSON inválido." }, 400)
  }
  const parsed = putBodySchema.safeParse(raw)
  if (!parsed.success) {
    return respostaPrivadaJson({ ok: false, code: "validation_error", error: "Payload inválido." }, 422)
  }
  const authRes = await requireGestorMoneyApiContext(parsed.data.seletor, "edit")
  if (!authRes.ok) return authRes.response

  try {
    const feedback = await salvarRecebimentosReal(authRes.contexto, parsed.data.recebimentos)
    return respostaPrivadaJson({ ok: true, feedback }, 200)
  } catch (error) {
    const mapped = mapearErroIntegracaoReal(error)
    return respostaPrivadaJson({ ok: false, code: mapped.code, error: mapped.message }, mapped.status)
  }
}
