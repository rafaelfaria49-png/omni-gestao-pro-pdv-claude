import { z } from "zod"
import {
  exigirGestorMoneyHabilitado, requireGestorMoneyApiContext, respostaPrivadaJson, seletorPerfilApiSchema,
} from "@/lib/gestor-money/server/auth-boundary"
import {
  alternarContaFixaReal, cancelarContaReal, criarContaFixaReal, editarContaFixaReal, informarValorContaReal, receberContaReal,
} from "@/lib/gestor-money/server/contas-fixas-adapter"
import { mapearErroIntegracaoReal } from "@/lib/gestor-money/server/operations-adapter"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

const ACOES = {
  criar: criarContaFixaReal, editar: editarContaFixaReal, alternar: alternarContaFixaReal,
  informar_valor: informarValorContaReal, cancelar_conta: cancelarContaReal, receber: receberContaReal,
}
const corpoSchema = z.object({
  seletor: seletorPerfilApiSchema,
  acao: z.enum(Object.keys(ACOES) as [keyof typeof ACOES, ...Array<keyof typeof ACOES>]),
  chave: z.string().trim().min(1).max(160).optional(),
  payload: z.unknown(),
}).strict()

export async function POST(req: Request) {
  const disabled = exigirGestorMoneyHabilitado()
  if (disabled) return disabled
  const parsed = corpoSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return respostaPrivadaJson({ ok: false, code: "validation_error", error: "Confira os dados e tente novamente." }, 422)
  const { seletor, acao, chave, payload } = parsed.data
  const acesso = await requireGestorMoneyApiContext(seletor, "edit")
  if (!acesso.ok) return acesso.response
  try {
    return respostaPrivadaJson({ ok: true, feedback: await ACOES[acao](acesso.contexto, payload, chave) })
  } catch (erro) {
    const m = mapearErroIntegracaoReal(erro)
    return respostaPrivadaJson({ ok: false, code: m.code, error: m.message }, m.status)
  }
}
