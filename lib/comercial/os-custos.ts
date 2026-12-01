/**
 * Custos e margem da Ordem de Serviço (VC-08 · ADR-0025) — LEITURA.
 *
 * - Receita: projeção financeira única da V4 (`projectFinancialOSV4`, a mesma do Financeiro da OS),
 *   com a Conta a Receber canônica da OS. Nada é recalculado fora dela.
 * - Materiais: peças do orçamento lidas do razão do adapter oficial (`os-custos-estoque.ts`) + peças
 *   extras lançadas aqui. Serviços (terceirizado/frete/outro) e gerencial (mão de obra interna): só
 *   lançamentos de `comercial_custos_lancamentos` com `ordemServicoId`.
 * - Nunca escreve na OS, no Financeiro ou no estoque.
 */
import { prisma } from "@/lib/prisma"
import { leituraEmpresaWhere } from "@/lib/gastos/read-scope"
import { registroFinanceiroDaEmpresa } from "@/lib/gastos/financeiro-scope"
import type { OrdemServico } from "@/types/os"
import { localKeyContaReceberOSV3 } from "@/lib/operacoes-v3/payment-model"
import { projectFinancialOSV4 } from "@/lib/operacoes-v4/financial-projection"
import { comercialInstalado } from "./instalacao"
import { fail, type Fail } from "@/lib/aparelhos/service"
import type { ComercialCtx, FinanceiroAcesso } from "./custos/service"
import type { AlertaApropriacao } from "./custos/contracts"
import { listarAlertasApropriacao } from "./custos/apropriacao-financeira"
import { comporCustosOS, receitaDaProjecaoOS, type ComposicaoCustosOS } from "./os-custos-composicao"
import { documentoDaOS, materiaisDaOS } from "./os-custos-estoque"

type Db = typeof prisma

export type LancamentoOSDto = {
  id: string; categoria: string; origem: string; descricao: string; quantidade: number
  valorCentavos: number | null; custoStatus: string; produtoId: string | null
  origemFinanceiraId: string | null; contaPagarTituloId: string | null; justificativa: string
  status: string; estornadoEm: Date | null; estornadoPor: string | null; motivoEstorno: string | null
  operador: string; createdAt: Date
}

export type CustosOSOk = {
  ok: true
  os: { id: string; codigo: string }
  lancamentos: LancamentoOSDto[]
  alertasApropriacao: AlertaApropriacao[]
  /** null quando o papel não vê custo (técnico/vendedor). */
  composicao: ComposicaoCustosOS | null
  baixaPendente: boolean
  permissoes: { lancarEstoque: boolean; definirCusto: boolean; financeiroView: boolean; financeiroEdit: boolean; verCusto: boolean }
}

export async function obterCustosOS(ctx: ComercialCtx, osIdRaw: string, fin: FinanceiroAcesso, db: Db = prisma): Promise<CustosOSOk | Fail> {
  if (!(await comercialInstalado(db))) {
    return fail(503, "COMERCIAL_NAO_INSTALADO", "Os custos por OS ainda não foram instalados no banco desta implantação. Procure o administrador.")
  }
  const osId = typeof osIdRaw === "string" ? osIdRaw.trim().slice(0, 64) : ""
  if (!osId) return fail(400, "VALIDACAO", "OS inválida.")
  const row = await db.ordemServico.findFirst({
    where: { id: osId, storeId: ctx.storeId },
    select: { id: true, numero: true, status: true, valorTotal: true, payload: true },
  })
  if (!row) return fail(404, "OS_NAO_ENCONTRADA", "OS não encontrada nesta loja.")
  const rawPayload = row.payload && typeof row.payload === "object" && !Array.isArray(row.payload) ? (row.payload as Record<string, unknown>) : {}
  const verCusto = ctx.perms.verCusto

  const [lancamentos, titulo, mat] = await Promise.all([
    db.comercialCustoLancamento.findMany({ where: { storeId: ctx.storeId, ordemServicoId: row.id }, orderBy: { createdAt: "asc" } }),
    // Mesmo escopo de leitura EMPRESA da projeção V4 (#405: título com perfil tem storeId opcional).
    db.contaReceberTitulo.findFirst({
      where: leituraEmpresaWhere(ctx.storeId, { storeId: ctx.storeId, localKey: localKeyContaReceberOSV3(ctx.storeId, row.id) }),
      select: { id: true, storeId: true, localKey: true, valor: true, status: true, payload: true },
    }).then((t) => (t ? registroFinanceiroDaEmpresa(t, ctx.storeId) : null)),
    materiaisDaOS(db, ctx.storeId, row.id, rawPayload),
  ])

  const payload = { ...rawPayload, id: row.id, codigo: rawPayload.codigo ?? row.numero ?? row.id } as OrdemServico & Record<string, unknown>
  const projecao = projectFinancialOSV4({
    storeId: ctx.storeId, osId: row.id, osCode: typeof payload.codigo === "string" ? payload.codigo : row.numero,
    operationalStatus: typeof payload.operacaoStatusV3 === "string" ? payload.operacaoStatusV3 : typeof payload.status === "string" ? payload.status : String(row.status),
    payload, prismaValorTotal: row.valorTotal, titulo, loadedAt: new Date().toISOString(),
  })
  const composicao = comporCustosOS({ receita: receitaDaProjecaoOS(projecao), materiais: mat.materiais, lancamentos, pecasSemVinculo: mat.pecasSemVinculo })
  const alertasApropriacao = verCusto && fin.view ? await listarAlertasApropriacao(db, ctx.storeId, lancamentos) : []

  return {
    ok: true,
    os: { id: row.id, codigo: documentoDaOS({ id: row.id, numero: row.numero, payload: rawPayload }) },
    lancamentos: lancamentos.map((l) => ({
      id: l.id, categoria: l.categoria, origem: l.origem, descricao: l.descricao, quantidade: l.quantidade,
      valorCentavos: verCusto ? l.valorCentavos : null, custoStatus: l.custoStatus, produtoId: l.produtoId,
      origemFinanceiraId: l.origemFinanceiraId, contaPagarTituloId: l.contaPagarTituloId, justificativa: l.justificativa,
      status: l.status, estornadoEm: l.estornadoEm, estornadoPor: l.estornadoPor, motivoEstorno: l.motivoEstorno,
      operador: l.operador, createdAt: l.createdAt,
    })),
    composicao: verCusto ? composicao : null,
    alertasApropriacao,
    baixaPendente: mat.baixaPendente,
    permissoes: {
      lancarEstoque: ctx.perms.editar || ctx.perms.definirCusto, definirCusto: ctx.perms.definirCusto,
      financeiroView: fin.view, financeiroEdit: fin.edit, verCusto,
    },
  }
}
