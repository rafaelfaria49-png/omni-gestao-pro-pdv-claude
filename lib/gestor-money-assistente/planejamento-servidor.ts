import "server-only"
/** Contas fixas, limites e previsão do assistente: os mesmos serviços e números das telas do Gestor Money. */
import { definirLimiteCategoriaGasto } from "@/lib/gastos/categorias"
import { FinanceiroScopeError } from "@/lib/gastos/financeiro-scope"
import { criarRecorrencia, gerarRecorrenciasPendentes, listarRecorrencias } from "@/lib/gastos/recorrencias"
import { comLeituraFinanceira } from "@/lib/gastos/read-scope"
import type { FinanceiroContextoAutorizado } from "@/lib/gastos/types"
import { limitesDoMes } from "@/lib/gestor-money/limites"
import { previsaoDosMeses } from "@/lib/gestor-money/previsao"
import { obterSnapshotReal } from "@/lib/gestor-money/server/snapshot-adapter"
import type { PortaPlanejamento } from "./tipos"

/** Quem só usa a conversa nunca abre a tela: as contas do mês precisam entrar na lista por aqui também. */
export async function trazerContasFixas(ctx: unknown) {
  await gerarRecorrenciasPendentes(ctx).catch((e: unknown) => console.error("[gestor-money] contas_fixas", e instanceof Error ? e.name : "erro"))
}

const snapshot = (ctx: unknown) => obterSnapshotReal(ctx as FinanceiroContextoAutorizado, {})

export const planejamentoServidor: PortaPlanejamento = {
  async aplicar(ctx, { chave, proposta }) {
    try {
      if (proposta.tipo === "LIMITE_CATEGORIA") {
        const c = await definirLimiteCategoriaGasto(ctx, { id: proposta.categoriaId, limiteMensalCentavos: proposta.valorCentavos })
        return { ok: true, operacaoId: c.id, valorCentavos: proposta.valorCentavos }
      }
      const { tipo: _, ...dados } = proposta
      const r = await criarRecorrencia(ctx, { ...dados, chave })
      return { ok: true, operacaoId: r.id, valorCentavos: proposta.valorCentavos }
    } catch (e) {
      // A conta fixa se encontra pela chave e o limite é sempre o mesmo valor: reenviar é seguro.
      if (!(e instanceof FinanceiroScopeError) || e.status >= 500) return { ok: false, tipo: "INCERTO", codigo: "indisponivel" }
      if (e.status === 403) return { ok: false, tipo: "DEFINITIVO", codigo: "acesso_negado" }
      return { ok: false, tipo: "DEFINITIVO", codigo: "planejamento_recusado", ...(e.status === 422 ? { mensagem: e.message } : {}) }
    }
  },
  async limites(ctx) {
    const algum = await comLeituraFinanceira(ctx, (db, c) => db.categoriaGasto.findFirst({
      where: { perfilId: c.perfilId, ativo: true, limiteMensalCentavos: { not: null } }, select: { id: true } }))
    if (!algum) return []
    return limitesDoMes((await snapshot(ctx)).categorias).map(({ categoria, situacao }) => ({ ...situacao, categoriaId: categoria.id, categoria: categoria.nome }))
  },
  contasFixas: ctx => listarRecorrencias(ctx),
  async previsao(ctx) {
    await trazerContasFixas(ctx)
    return previsaoDosMeses(await snapshot(ctx), 2)
  },
}
