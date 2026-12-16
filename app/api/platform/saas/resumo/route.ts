import { prisma } from "@/lib/prisma"
import type { PeriodoVisaoGeral } from "@/components/platform/comercial/contratos"
import { consultarResumoComercial, type AmbienteKpi } from "@/lib/saas/plataforma/consultas"
import { tratarErroPlataforma } from "@/lib/saas/plataforma/http"
import { exigirOperadorPlataforma, respostaJsonPlataforma } from "@/lib/saas/plataforma/rbac"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const PERIODOS = new Set<PeriodoVisaoGeral>(["7d", "30d", "90d", "mes_atual"])
const AMBIENTES = new Set<AmbienteKpi>(["laboratorio", "sandbox", "producao"])

export async function GET(req: Request) {
  const gate = await exigirOperadorPlataforma(req, "consulta")
  if (!gate.ok) return gate.resposta

  const url = new URL(req.url)
  const periodoParam = (url.searchParams.get("periodo") ?? "30d").trim() as PeriodoVisaoGeral
  if (!PERIODOS.has(periodoParam)) {
    return respostaJsonPlataforma(
      { ok: false, codigo: "PERIODO_INVALIDO", error: "Período inválido. Use 7d, 30d, 90d ou mes_atual." },
      422,
    )
  }

  const ambienteParam = url.searchParams.get("ambiente")?.trim() as AmbienteKpi | undefined
  if (ambienteParam && !AMBIENTES.has(ambienteParam)) {
    return respostaJsonPlataforma(
      { ok: false, codigo: "AMBIENTE_INVALIDO", error: "Ambiente inválido." },
      422,
    )
  }

  try {
    const resumo = await consultarResumoComercial(prisma, {
      periodo: periodoParam,
      ambiente: ambienteParam,
    })
    return respostaJsonPlataforma({
      ok: true,
      operador: { papel: gate.operador.papel, nome: gate.operador.nome },
      resumo,
    })
  } catch (erro) {
    return tratarErroPlataforma(erro)
  }
}
