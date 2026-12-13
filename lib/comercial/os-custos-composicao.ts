/**
 * Composição de custo e margem de UMA Ordem de Serviço (VC-08 · ADR-0025). Puro (sem I/O).
 *
 * Seis números: receita do serviço · custo dos materiais · custo dos serviços (terceirizado, frete,
 * outros) · custo gerencial (mão de obra interna) · margem bruta · margem estimada.
 *
 * Regras de honestidade (as mesmas de `custos/composicao.ts`):
 * - custo desconhecido NUNCA vira zero: o grupo e o total ficam `null`, sem margem;
 * - custo estimado entra, mas a margem passa a ser ESTIMADA;
 * - receita só orçada/aprovada (ainda sem Conta a Receber) também torna a margem ESTIMADA;
 * - margem bruta não é lucro líquido (tributos e despesas fixas fora).
 * Centavos inteiros.
 */
import type { FinancialProjectionOSV4 } from "@/lib/operacoes-v4/financial-projection"
import type { CustoStatus } from "./custos/contracts"

export type SituacaoReceitaOS = "faturada" | "sem_cobranca" | "aprovada" | "orcada" | "desconhecida"

export const SITUACAO_RECEITA_LABEL: Record<SituacaoReceitaOS, string> = {
  faturada: "Faturada (Conta a Receber da OS)",
  sem_cobranca: "Entrega sem cobrança autorizada",
  aprovada: "Orçamento aprovado — ainda não faturado",
  orcada: "Somente orçada — sem aprovação",
  desconhecida: "Desconhecida",
}

export type ReceitaOS = { valorCentavos: number | null; situacao: SituacaoReceitaOS; detalhe: string }

/** `sem_movimento_os` (A3 · D-ESTOQUE): peça com `movimentaEstoqueV3: "nao"` — custo comercial da linha, sem baixa física. */
export type FonteMaterialOS = "consumo_os" | "previsto_os" | "consumo_legado" | "sem_movimento_os"

/** Peça do orçamento baixada (ou a baixar) pelo adapter oficial — custo lido do razão. */
export type MaterialDaOS = {
  produtoId: string
  descricao: string
  quantidade: number
  valorCentavos: number | null
  custoStatus: CustoStatus
  fonte: FonteMaterialOS
}

export type LancamentoOSParaComposicao = {
  id: string
  origem: string
  categoria: string
  descricao: string
  quantidade: number
  valorCentavos: number | null
  custoStatus: string
  status: string
  /** Produto consumido (origem estoque) — usado para avisar peça extra que também está no orçamento. */
  produtoId?: string | null
}

export type GrupoCustoOS = "materiais" | "servicos" | "gerencial"

export type ComponenteCustoOS = {
  grupo: GrupoCustoOS
  fonte: FonteMaterialOS | "lancamento"
  lancamentoId?: string
  origem?: string
  categoria?: string
  descricao: string
  quantidade: number
  valorCentavos: number | null
  custoStatus: CustoStatus
}

export type TotalGrupoOS = {
  /** null quando há componente desconhecido no grupo (não inventa custo). */
  valorCentavos: number | null
  /** Soma só dos conhecidos/estimados (mínimo, exibido como parcial). */
  conhecidoCentavos: number
  desconhecidos: number
  estimados: number
}

export type ComposicaoCustosOS = {
  receita: ReceitaOS
  materiais: TotalGrupoOS
  servicos: TotalGrupoOS
  gerencial: TotalGrupoOS
  custoTotalCentavos: number | null
  completo: boolean
  /** Algum componente de custo é estimado (ex.: peça ainda não baixada). */
  custoEstimado: boolean
  /** Margem com receita FATURADA (ou sem cobrança) e custos todos conhecidos. */
  margemBrutaCentavos: number | null
  margemBrutaPercent: number | null
  /** Margem quando há custo estimado ou a receita ainda é só orçada/aprovada. */
  margemEstimadaCentavos: number | null
  margemEstimadaPercent: number | null
  componentes: ComponenteCustoOS[]
  avisos: string[]
}

/** Grupo do lançamento: material do estoque e peças são materiais; mão de obra interna é gerencial. */
export function grupoDoLancamentoOS(origem: string, categoria: string): GrupoCustoOS {
  if (categoria === "mao_obra_interna" || origem === "gerencial") return "gerencial"
  if (categoria === "peca" || origem === "estoque") return "materiais"
  return "servicos"
}

function statusOf(s: string): CustoStatus {
  return s === "estimado" || s === "desconhecido" ? s : "conhecido"
}

const cents = (reais: number | null | undefined): number | null =>
  typeof reais === "number" && Number.isFinite(reais) && reais >= 0 ? Math.round(reais * 100) : null

/**
 * Receita do serviço a partir da projeção financeira ÚNICA da V4 (`projectFinancialOSV4`), sem
 * reimplementar o guard: título verificado da OS = faturada; sem cobrança autorizada = zero realizado;
 * senão orçamento aprovado / orçado (estimativa); senão desconhecida.
 */
export function receitaDaProjecaoOS(p: Pick<FinancialProjectionOSV4, "authorizedNoCharge" | "approvedBudgetTotal" | "fatos" | "comercial" | "receivedTotal">): ReceitaOS {
  if (p.authorizedNoCharge) return { valorCentavos: 0, situacao: "sem_cobranca", detalhe: "Entrega sem cobrança autorizada: nenhuma receita do serviço." }
  const fatos = p.fatos
  const titulo = fatos?.verificavel ? cents(fatos.valorTitulo) : null
  if (titulo != null) {
    const recebido = cents(fatos?.recebidoLiquido)
    return { valorCentavos: titulo, situacao: "faturada", detalhe: recebido != null ? `Conta a Receber da OS; recebido até agora: ${(recebido / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}.` : "Conta a Receber da OS." }
  }
  if (fatos?.motivo === "COBRANCA_CANCELADA") return { valorCentavos: null, situacao: "desconhecida", detalhe: "Cobrança da OS cancelada: receita não determinada." }
  const emConferencia = fatos?.tituloEncontrado ? " A Conta a Receber existe mas está em conferência." : ""
  const aprovado = cents(p.approvedBudgetTotal)
  if (aprovado != null) return { valorCentavos: aprovado, situacao: "aprovada", detalhe: `Valor do orçamento aprovado, ainda não faturado.${emConferencia}` }
  const orcado = cents(p.comercial?.totalOrcamento)
  if (orcado != null) return { valorCentavos: orcado, situacao: "orcada", detalhe: `Valor do orçamento ainda não aprovado pelo cliente.${emConferencia}` }
  return { valorCentavos: null, situacao: "desconhecida", detalhe: "OS sem orçamento nem cobrança: receita desconhecida." }
}

function totalGrupo(componentes: readonly ComponenteCustoOS[], grupo: GrupoCustoOS): TotalGrupoOS {
  let conhecido = 0
  let desconhecidos = 0
  let estimados = 0
  for (const c of componentes) {
    if (c.grupo !== grupo) continue
    if (c.custoStatus === "desconhecido" || c.valorCentavos == null) { desconhecidos += 1; continue }
    if (c.custoStatus === "estimado") estimados += 1
    conhecido += c.valorCentavos
  }
  return { valorCentavos: desconhecidos > 0 ? null : conhecido, conhecidoCentavos: conhecido, desconhecidos, estimados }
}

const pct = (margem: number, receita: number) => (receita > 0 ? Math.round((margem / receita) * 10_000) / 100 : null)

export function comporCustosOS(args: {
  receita: ReceitaOS
  materiais: readonly MaterialDaOS[]
  lancamentos: readonly LancamentoOSParaComposicao[]
  /** Peças do orçamento sem produto do catálogo: o custo delas não é conhecido pelo razão. */
  pecasSemVinculo?: number
}): ComposicaoCustosOS {
  const componentes: ComponenteCustoOS[] = args.materiais.map((m) => ({
    grupo: "materiais", fonte: m.fonte, descricao: m.descricao, quantidade: m.quantidade,
    valorCentavos: m.custoStatus === "desconhecido" ? null : m.valorCentavos, custoStatus: statusOf(m.custoStatus),
  }))
  for (const l of args.lancamentos) {
    if (l.status !== "ativo") continue
    const st = statusOf(l.custoStatus)
    componentes.push({
      grupo: grupoDoLancamentoOS(l.origem, l.categoria), fonte: "lancamento", lancamentoId: l.id, origem: l.origem, categoria: l.categoria,
      descricao: l.descricao, quantidade: l.quantidade, valorCentavos: st === "desconhecido" ? null : l.valorCentavos, custoStatus: st,
    })
  }
  const materiais = totalGrupo(componentes, "materiais")
  const servicos = totalGrupo(componentes, "servicos")
  const gerencial = totalGrupo(componentes, "gerencial")
  const completo = materiais.desconhecidos + servicos.desconhecidos + gerencial.desconhecidos === 0
  const custoEstimado = materiais.estimados + servicos.estimados + gerencial.estimados > 0
  const custoTotalCentavos = completo ? materiais.conhecidoCentavos + servicos.conhecidoCentavos + gerencial.conhecidoCentavos : null

  const avisos: string[] = []
  const receita = args.receita
  if (!completo) avisos.push("Custo incompleto: há componente desconhecido. Margem não calculada.")
  if (receita.valorCentavos == null) avisos.push("Receita do serviço desconhecida. Margem não calculada.")
  if (receita.situacao === "aprovada" || receita.situacao === "orcada") avisos.push("Receita ainda não faturada: a margem é uma estimativa sobre o orçamento.")
  if (custoEstimado) avisos.push("Há custo estimado (ex.: peça do orçamento ainda não baixada do estoque): a margem é aproximada.")
  if ((args.pecasSemVinculo ?? 0) > 0) {
    avisos.push(`${args.pecasSemVinculo} peça(s) do orçamento sem produto do estoque: o custo delas só entra se for lançado aqui (material preexistente, compra registrada ou nova compra).`)
  }
  // Caso inverso de PECA_BAIXADA_PELA_OS: peça lançada como extra e DEPOIS incluída no orçamento — o
  // adapter também a baixa. Duas saídas físicas podem ser legítimas (duas peças), mas o operador precisa
  // conferir: se for a mesma peça, estorne o lançamento extra (o estorno devolve a unidade ao estoque).
  const noOrcamento = new Set(args.materiais.map((m) => m.produtoId))
  const extrasDuplicados = args.lancamentos.filter((l) => l.status === "ativo" && l.origem === "estoque" && l.produtoId && noOrcamento.has(l.produtoId))
  if (extrasDuplicados.length > 0) {
    avisos.push(`${extrasDuplicados.length} peça(s) lançada(s) como extra também estão no orçamento da OS e são baixadas por ele. Se for a mesma peça, estorne o lançamento extra.`)
  }
  avisos.push("Margem bruta não é lucro líquido: tributos e despesas fixas não estão incluídos.")

  let margemBrutaCentavos: number | null = null
  let margemEstimadaCentavos: number | null = null
  if (custoTotalCentavos != null && receita.valorCentavos != null) {
    const margem = receita.valorCentavos - custoTotalCentavos
    const estimada = custoEstimado || receita.situacao === "aprovada" || receita.situacao === "orcada"
    if (estimada) margemEstimadaCentavos = margem
    else margemBrutaCentavos = margem
  }
  return {
    receita, materiais, servicos, gerencial, custoTotalCentavos, completo, custoEstimado,
    margemBrutaCentavos, margemBrutaPercent: margemBrutaCentavos == null ? null : pct(margemBrutaCentavos, receita.valorCentavos ?? 0),
    margemEstimadaCentavos, margemEstimadaPercent: margemEstimadaCentavos == null ? null : pct(margemEstimadaCentavos, receita.valorCentavos ?? 0),
    componentes, avisos,
  }
}
