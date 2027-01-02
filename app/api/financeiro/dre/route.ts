import { requireModuleApi } from "@/lib/auth/module-access"
import { apiGuardLeituraFinanceira, respostaFinanceiraPrivada } from "@/lib/gastos/read-scope"
import { NextRequest, NextResponse } from "next/server"
import { getDREMensal } from "@/lib/financeiro/services/dre-service"
import { alertasComLucro, getLucroGerencial } from "@/lib/financeiro/services/lucro-service"
import { opsLojaIdFromRequest } from "@/lib/ops-api-gate"
import { intervaloConsulta } from "@/lib/gastos/query-calculo"
import { prisma } from "@/lib/prisma"
import { ticketMedioDasVendas } from "@/lib/vendas/ticket-medio"

function err(msg: string, code: string, status = 400) {
  return NextResponse.json({ ok: false, error: msg, code }, { status })
}

/** Meta mensal gravada em Configurações → Financeiro. Zero = sem meta. */
async function metaDoMes(storeId: string): Promise<number> {
  const s = await prisma.storeSettings.findUnique({ where: { storeId }, select: { cardFees: true } })
  const meta = Number((s?.cardFees as { metaFaturamento?: unknown } | null)?.metaFaturamento)
  return Number.isFinite(meta) && meta > 0 ? meta : 0
}

// ─── GET /api/financeiro/dre?mes=5&ano=2026 ───────────────────────────────────

export async function GET(req: NextRequest) {
  const moduleDenied = await requireModuleApi(req, "finance")
  if (moduleDenied) return moduleDenied

  const storeId = opsLojaIdFromRequest(req)
  if (!storeId) return respostaFinanceiraPrivada(err("Loja não identificada.", "STORE_REQUIRED", 400))
  const denied = await apiGuardLeituraFinanceira(storeId, undefined, req)
  if (denied) return respostaFinanceiraPrivada(denied)
  const params = req.nextUrl.searchParams

  const mesRaw = params.get("mes")
  const anoRaw = params.get("ano")

  const mes = mesRaw ? parseInt(mesRaw, 10) : undefined
  const ano = anoRaw ? parseInt(anoRaw, 10) : undefined

  if (mes !== undefined && (isNaN(mes) || mes < 1 || mes > 12)) {
    return respostaFinanceiraPrivada(err("Parâmetro 'mes' inválido (1-12).", "INVALID_MES"))
  }
  if (ano !== undefined && (isNaN(ano) || ano < 2000 || ano > 2100)) {
    return respostaFinanceiraPrivada(err("Parâmetro 'ano' inválido.", "INVALID_ANO"))
  }

  try {
    const dre = await getDREMensal(storeId, mes, ano)
    // O lucro é um complemento: se falhar, o resultado de caixa continua aparecendo.
    const lucro = await getLucroGerencial(storeId, dre.periodo.mes, dre.periodo.ano).catch((e: unknown) => {
      console.error("[financeiro/dre] lucro indisponível:", e instanceof Error ? e.name : "erro")
      return null
    })
    const { mes: m, ano: a } = dre.periodo
    const primeiro = `${a}-${String(m).padStart(2, "0")}-01`
    const ultimo = new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10)
    const [vendas, metaFaturamento] = await Promise.all([
      ticketMedioDasVendas(storeId, intervaloConsulta(primeiro, ultimo)),
      metaDoMes(storeId),
    ])
    const alertas = lucro ? alertasComLucro(dre.alertas, lucro.atual, dre.periodo.label) : dre.alertas
    return respostaFinanceiraPrivada(NextResponse.json({ ok: true, dre: { ...dre, ticketMedio: vendas.ticketMedio, totalTransacoes: vendas.vendas, metaFaturamento, lucro, alertas } }))
  } catch {
    return respostaFinanceiraPrivada(NextResponse.json({ ok: false, error: "Não foi possível consultar os dados financeiros." }, { status: 503 }))
  }
}
