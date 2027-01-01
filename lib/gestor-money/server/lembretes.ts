import "server-only"
import { requireFinanceiroPerfilAccessPorPrincipal, type VerificadorPrincipalFinanceiro } from "@/lib/gastos/access"
import { gerarRecorrenciasPendentes } from "@/lib/gastos/recorrencias"
import { listarPerfisDoUsuario } from "@/lib/gestor-money-assistente/adaptador-servidor"
import type { ProximoVencimentoItem } from "@/lib/gestor-money/contracts"
import { lembreteDeContas } from "@/lib/gestor-money/inicio"
import { obterSnapshotReal } from "./snapshot-adapter"

/** As contas que pedem atenção em todos os perfis que a pessoa pode ver. Nulo quando não há nenhuma. */
export async function lembreteDoUsuario(userId: string, verificar: VerificadorPrincipalFinanceiro) {
  const proximosVencimentos: ProximoVencimentoItem[] = []
  for (const { ref } of await listarPerfisDoUsuario(userId)) {
    // Quem só consulta também é avisado; as contas fixas do mês só entram na lista por quem pode lançar.
    const edicao = await requireFinanceiroPerfilAccessPorPrincipal(verificar, ref, "edit")
    const acesso = edicao.ok ? edicao : await requireFinanceiroPerfilAccessPorPrincipal(verificar, ref, "view")
    if (!acesso.ok) continue
    if (edicao.ok) await gerarRecorrenciasPendentes(edicao.contexto).catch(() => undefined)
    proximosVencimentos.push(...(await obterSnapshotReal(acesso.contexto, {})).proximosVencimentos)
  }
  const resumo = lembreteDeContas({ proximosVencimentos })
  return resumo && { titulo: resumo.titulo, texto: resumo.detalhe }
}
