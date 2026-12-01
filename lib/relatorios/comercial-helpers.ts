/** Helpers puros do relatório comercial (sem servidor/DB): testáveis sem PostgreSQL. */

/** Centavos inteiros → reais (2 casas). NULL permanece NULL: custo desconhecido nunca vira zero. */
export function centavosParaReais(value: number | string | bigint | null | undefined): number | null {
  if (value === null || value === undefined) return null
  const n = Number(value)
  return Number.isFinite(n) ? Math.round(n) / 100 : null
}

/** Dias (fracionários, 1 casa) entre dois instantes; NULL se qualquer um faltar ou a ordem for inválida. */
export function diasEntre(inicio: Date | null | undefined, fim: Date | null | undefined): number | null {
  if (!inicio || !fim) return null
  const ms = fim.getTime() - inicio.getTime()
  return Number.isFinite(ms) && ms >= 0 ? Math.round((ms / 86_400_000) * 10) / 10 : null
}

/** Margem bruta histórica: só com preço e custo total CONHECIDOS e completos. */
export function margemHistorica(precoCentavos: number | null, custoTotalCentavos: number | null, completo: boolean): { valor: number; percentual: number | null } | null {
  if (!completo || precoCentavos === null || custoTotalCentavos === null) return null
  const valor = (precoCentavos - custoTotalCentavos) / 100
  return { valor, percentual: precoCentavos > 0 ? Math.round(((precoCentavos - custoTotalCentavos) / precoCentavos) * 10000) / 100 : null }
}

/** Custo total da unidade: nulo (incompleto) se a aquisição ou qualquer lançamento for desconhecido. */
export function custoTotalUnidadeCentavos(a: { aquisicaoCentavos: number | null; despesasCentavos: number; aplicadoCentavos: number; desconhecidos: number }): number | null {
  if (a.aquisicaoCentavos === null || a.desconhecidos > 0) return null
  return a.aquisicaoCentavos + a.despesasCentavos + a.aplicadoCentavos
}

export const ESTOQUE_PARADO_DIAS = 60

export const ROTULO_MODO_RETROATIVA: Record<string, string> = {
  pagamento_hoje: "A — Pagamento recebido hoje",
  regularizacao: "B — Regularização em sessão de caixa fechada",
  pagamento_existente: "C — Pagamento já registrado vinculado",
}
export const ROTULO_TIPO_REGULARIZACAO: Record<string, string> = {
  venda_retroativa_sessao_fechada: "B — Venda retroativa em sessão fechada",
  pagamento_existente_vinculado: "C — Pagamento existente vinculado",
}
export const ROTULO_ORIGEM_CUSTO: Record<string, string> = {
  estoque: "Material do estoque",
  preexistente: "Custo preexistente",
  vinculo_financeiro: "Vínculo com compra já lançada",
  nova_compra: "Nova compra/serviço",
  gerencial: "Lançamento gerencial",
}
/** Só "nova compra/serviço" gera NOVA saída de caixa; as demais origens apropriam custo sem novo desembolso. */
export function geraNovaSaidaDeCaixa(origem: string): boolean {
  return origem === "nova_compra"
}
/** Rótulo seguro: valor desconhecido nunca quebra a tela, apenas aparece como veio. */
export function rotulo(tabela: Record<string, string>, chave: string): string {
  return tabela[chave] ?? (chave || "Não informado")
}
/** Participação percentual (1 casa); NULL quando não há base. */
export function participacaoPct(parte: number, total: number): number | null {
  return total > 0 ? Math.round((parte / total) * 1000) / 10 : null
}
