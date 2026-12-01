import { z } from "zod"
import { dataCivil } from "@/lib/gastos/operacao-schema"
import { erroConsultaFinanceira } from "@/lib/gastos/query"
import { exigirGestorMoneyHabilitado, requireGestorMoneyApiContext, respostaPrivadaJson, seletorPerfilApiSchema } from "@/lib/gestor-money/server/auth-boundary"
import { mapearErroIntegracaoReal } from "@/lib/gestor-money/server/operations-adapter"
import {
  ajusteMovimentacaoSchema,
  aplicarAjusteMovimentacao,
  obterHistoricoMovimentacoes,
} from "@/lib/gestor-money/server/transactions-adapter"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

const periodoSchema = z.object({ dataInicio: dataCivil, dataFim: dataCivil })
  .refine(periodo => periodo.dataInicio <= periodo.dataFim)
const mutacaoSchema = z.object({ seletor: seletorPerfilApiSchema, ajuste: ajusteMovimentacaoSchema }).strict()

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url)
  const tipo = searchParams.get("tipo")
  const perfilId = searchParams.get("perfilId")
  const storeId = searchParams.get("storeId")
  const acesso = await requireGestorMoneyApiContext({ tipo, perfilId, ...(storeId === null ? {} : { storeId }) }, "view")
  if (!acesso.ok) return acesso.response

  const periodo = periodoSchema.safeParse({
    dataInicio: searchParams.get("dataInicio"),
    dataFim: searchParams.get("dataFim"),
  })
  if (!periodo.success) {
    return respostaPrivadaJson({ ok: false, code: "periodo_invalido", error: "Informe um intervalo válido." }, 422)
  }

  try {
    const movimentacoes = await obterHistoricoMovimentacoes(acesso.contexto, periodo.data)
    return respostaPrivadaJson({ ok: true, movimentacoes })
  } catch (erro) {
    const mapeado = erroConsultaFinanceira(erro)
    return respostaPrivadaJson(mapeado.body, mapeado.status)
  }
}

export async function POST(req: Request) {
  const disabled = exigirGestorMoneyHabilitado()
  if (disabled) return disabled
  if (req.headers.get("x-gestor-money-ajuste") !== "1" ||
      req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return respostaPrivadaJson({ ok: false, code: "origem_invalida", error: "Não foi possível verificar a origem do ajuste." }, 403)
  }
  const parsed = mutacaoSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) {
    return respostaPrivadaJson({ ok: false, code: "ajuste_invalido", error: "Confira os dados do ajuste e tente novamente." }, 422)
  }
  const acesso = await requireGestorMoneyApiContext(parsed.data.seletor, "edit")
  if (!acesso.ok) return acesso.response

  try {
    const feedback = await aplicarAjusteMovimentacao(acesso.contexto, parsed.data.ajuste)
    return respostaPrivadaJson({ ok: true, feedback })
  } catch (erro) {
    const mapeado = mapearErroIntegracaoReal(erro)
    const mensagem = mapeado.message === mapeado.code
      ? "O lançamento mudou ou este ajuste não está mais disponível. Atualize o histórico antes de tentar novamente."
      : mapeado.message
    return respostaPrivadaJson({ ok: false, code: mapeado.code, error: mensagem }, mapeado.status)
  }
}
