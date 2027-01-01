/**
 * Lucro da loja: o que entrou − o custo do que saiu − as despesas.
 *
 * Não substitui o resultado de caixa (entrou − saiu), que continua no DRE, no fechamento e na exportação.
 * Diferenças em relação ao caixa:
 *  - o custo é o do produto vendido e da peça usada na O.S., no mês em que saíram;
 *  - a compra de mercadoria não é despesa: ela vira custo quando o produto é vendido;
 *  - sangria e suprimento só mudam o dinheiro de lugar.
 * Produto sem custo cadastrado não é estimado: entra como zero e é contado em `itensSemCusto`.
 */
import { Prisma } from "@/generated/prisma"
import { gestorMoneyAtivoParaLoja } from "@/lib/gastos/ativacao"
import { consultarEventosFinanceirosEmpresaNaTransacao, diaNoFusoConsulta, intervaloConsulta, reaisConsulta } from "@/lib/gastos/query"
import { computeTotaisV3, pecaCusto, type PecaV3, type ServicoV3 } from "@/lib/operacoes-v3/orcamento-model"
import { selectEstoquePecaSource } from "@/lib/operacoes/services/orcamento-builder"
import { prisma } from "@/lib/prisma"
import type { AlertaDRE, DREMensal } from "./dre-service"
import {
  isOrigemCancelamentoVenda,
  isOrigemDevolucaoPdv,
  isOrigemEstornoPagar,
  isOrigemEstornoReceber,
  isOrigemSangriaPdv,
  isOrigemSuprimentoPdv,
  isOrigemTransferenciaInterna,
} from "./movimentacao-financeira-classify"

export type ApuracaoLucro = {
  /** Dinheiro que entrou de clientes, já sem estornos, devoluções e cancelamentos. */
  receita: number
  /** Custo dos produtos vendidos e das peças e serviços das O.S. entregues, já sem o que voltou. */
  custo: number
  despesas: number
  /** Compras de mercadoria pagas no período: informativo, fora da conta do lucro. */
  comprasMercadoria: number
  lucro: number
  margem: number
  itensSemCusto: number
}

export type LucroGerencial = {
  atual: ApuracaoLucro
  anterior: ApuracaoLucro
  receitaCrescimento: number
  lucroCrescimento: number
  tendencia: DREMensal["tendencia"]
  historico6Meses: { mes: string; receita: number; despesa: number; lucro: number }[]
}

type Linha = Pick<ApuracaoLucro, "receita" | "custo" | "despesas" | "comprasMercadoria" | "itensSemCusto">
type Mes = string // AAAA-MM

export type MovimentoDoLucro = { mes: Mes; origem: string; categoria: string | null; receita: number; despesa: number }
export type CustoDoMes = { mes: Mes; custo: number; semCusto: number }

const dinheiro = (v: number) => Math.round((Number.isFinite(v) ? v : 0) * 100) / 100
const semAcento = (v: string) => v.normalize("NFD").replace(/\p{M}/gu, "").trim().toLowerCase()

/** Categorias que são compra de mercadoria: as de custo do DRE mais as que o sistema grava sozinho. */
const COMPRAS = new Set([
  "pecas", "insumos", "material", "materiais", "compras", "estoque", "mercadoria", "mercadorias", "custo", "custos",
  "produto", "produtos", "reposicao", "componente", "componentes", "fornecedor", "fornecedores", "compra de aparelhos (estoque)",
])
export function ehCompraDeMercadoria(categoria: string | null | undefined): boolean {
  return COMPRAS.has(semAcento(categoria ?? ""))
}

/** Saldo do sistema e dinheiro que só mudou de lugar: nem receita nem despesa. */
function foraDoLucro(origem: string): boolean {
  const o = origem.trim().toLowerCase()
  return o === "ajuste" || o === "sistema" || isOrigemTransferenciaInterna(o) || isOrigemSangriaPdv(o) || isOrigemSuprimentoPdv(o)
}

const vazia = (): Linha => ({ receita: 0, custo: 0, despesas: 0, comprasMercadoria: 0, itensSemCusto: 0 })

export function fecharLucro(linhas: readonly Linha[]): ApuracaoLucro {
  const soma = (campo: keyof Linha) => dinheiro(linhas.reduce((s, l) => s + l[campo], 0))
  const receita = soma("receita"), custo = soma("custo"), despesas = soma("despesas")
  const lucro = dinheiro(receita - custo - despesas)
  return { receita, custo, despesas, comprasMercadoria: soma("comprasMercadoria"), lucro,
    margem: receita > 0 ? dinheiro((lucro / receita) * 100) : 0, itensSemCusto: Math.max(0, Math.round(soma("itensSemCusto"))) }
}

export function somarPorMes(movimentos: readonly MovimentoDoLucro[], custos: readonly CustoDoMes[]): Map<Mes, Linha> {
  const meses = new Map<Mes, Linha>()
  const linha = (mes: Mes) => {
    const atual = meses.get(mes) ?? vazia()
    meses.set(mes, atual)
    return atual
  }
  for (const m of movimentos) {
    if (foraDoLucro(m.origem)) continue
    const l = linha(m.mes)
    l.receita += m.receita
    if (ehCompraDeMercadoria(m.categoria)) l.comprasMercadoria += m.despesa
    else l.despesas += m.despesa
  }
  for (const c of custos) {
    const l = linha(c.mes)
    l.custo += c.custo
    l.itensSemCusto += c.semCusto
  }
  return meses
}

type OsEntregue = { entregue: string; orcamento: unknown; pecas: unknown; movimentos: unknown }
const lista = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : [])

/** Mão de obra com custo e peça que não passou pelo estoque; a que passou já está no movimento de estoque. */
export function custoOsForaDoEstoque(os: OsEntregue): { custo: number; semCusto: number } {
  const bruto = os.orcamento && typeof os.orcamento === "object" ? (os.orcamento as { pecas?: unknown; servicos?: unknown; sintetizado?: unknown; status?: unknown }) : null
  // Devolvida com o orçamento recusado: nada foi feito nem usado.
  if (bruto?.status === "recusado") return { custo: 0, semCusto: 0 }
  const orcamento = bruto?.sintetizado === true ? null : bruto
  const doEstoque = new Set(lista<{ produtoId?: string; nome?: string }>(os.movimentos).flatMap((m) => [m.produtoId, m.nome]).filter(Boolean))
  const pecas = selectEstoquePecaSource(lista<PecaV3>(os.pecas), lista<PecaV3>(orcamento?.pecas)).rows
    .map((p) => p as PecaV3)
    .filter((p) => !doEstoque.has(p.produtoId) && !doEstoque.has(p.id) && !doEstoque.has(p.nome))
  const usadas = pecas.filter((p) => !(p.grupoId ?? "").trim() || p.selecionadaV3 === true)
  return { custo: computeTotaisV3({ pecas, servicos: lista<ServicoV3>(orcamento?.servicos), desconto: 0 }).custo,
    semCusto: usadas.reduce((s, p) => s + (pecaCusto(p) > 0 ? 0 : p.quantidade || 0), 0) }
}

type Intervalo = { gte: Date; lt: Date }
const instante = (d: Date) => Prisma.sql`${d.toISOString()}::text::timestamp`
const mesDaLoja = (coluna: Prisma.Sql) => Prisma.sql`to_char((${coluna} AT TIME ZONE 'UTC') AT TIME ZONE 'America/Sao_Paulo','YYYY-MM')`
const mesDe = (d: Date) => diaNoFusoConsulta(d).slice(0, 7)

/** Saída gravada com o custo médio do dia; o retorno volta pelo mesmo custo. Sem custo no dia, vale o do cadastro. */
async function custoDoEstoque(storeId: string, { gte, lt }: Intervalo): Promise<CustoDoMes[]> {
  return prisma.$queryRaw<CustoDoMes[]>(Prisma.sql`
    SELECT ${mesDaLoja(Prisma.sql`m."createdAt"`)} AS mes, coalesce(sum(-m.quantidade * c.unitario),0)::float8 AS custo,
      coalesce(sum(-m.quantidade) FILTER (WHERE c.unitario = 0),0)::float8 AS "semCusto"
    FROM movimentacoes_estoque m
    LEFT JOIN estoque_produtos p ON p.id = m."produtoId" AND p."storeId" = m."storeId"
    CROSS JOIN LATERAL (SELECT coalesce(nullif(m."custoUnitario",0), nullif(m."custoMedioAntes",0), nullif(p.price_cost,0), 0) AS unitario) c
    WHERE m."storeId" = ${storeId} AND m."createdAt" >= ${instante(gte)} AND m."createdAt" < ${instante(lt)}
      AND m.origem IN ('pdv','os','cancelamento_pdv','correcao_pdv','devolucao','troca_entrada')
    GROUP BY 1`)
}

/** Item avulso e serviço vendidos no PDV não têm estoque: o custo é o digitado na venda. */
async function custoDosAvulsos(storeId: string, { gte, lt }: Intervalo): Promise<CustoDoMes[]> {
  return prisma.$queryRaw<CustoDoMes[]>(Prisma.sql`
    SELECT ${mesDaLoja(Prisma.sql`v.at`)} AS mes, coalesce(sum(i.qtd * i.custo),0)::float8 AS custo,
      coalesce(sum(i.qtd) FILTER (WHERE i.custo = 0 AND starts_with(i.ref,'__avulso__') AND NOT starts_with(i.ref,'__avulso__svc-')),0)::float8 AS "semCusto"
    FROM vendas v
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(v.payload->'lines') = 'array' THEN v.payload->'lines' ELSE '[]'::jsonb END) l
    CROSS JOIN LATERAL (SELECT coalesce(l->>'inventoryId','') AS ref,
      CASE WHEN jsonb_typeof(l->'quantity') = 'number' THEN greatest((l->>'quantity')::numeric, 0) ELSE 0 END AS qtd,
      CASE WHEN jsonb_typeof(l->'custoUnitario') = 'number' THEN greatest((l->>'custoUnitario')::numeric, 0) ELSE 0 END AS custo) i
    WHERE v."storeId" = ${storeId} AND v.at >= ${instante(gte)} AND v.at < ${instante(lt)}
      AND lower(v.status) NOT IN ('cancelada','cancelado','devolvida') AND (v.payload->>'origem') IS DISTINCT FROM 'os'
      AND (starts_with(i.ref,'__avulso__') OR starts_with(i.ref,'__servico__'))
    GROUP BY 1`)
}

/** O.S. entregues no período. `updatedAt` corta as antigas antes de abrir o payload; o `||` abre cada um só uma vez. */
async function custoDasOs(storeId: string, { gte, lt }: Intervalo): Promise<CustoDoMes[]> {
  const rows = await prisma.$queryRaw<OsEntregue[]>(Prisma.sql`
    SELECT e.entregue, o.p->'orcamento' AS orcamento, o.p->'pecas' AS pecas, o.p->'estoqueMovimentos' AS movimentos
    FROM (SELECT payload || '{}'::jsonb AS p FROM ordens_servico
      WHERE "storeId" = ${storeId} AND "updatedAt" >= ${instante(gte)} AND "createdAt" < ${instante(lt)} AND jsonb_typeof(payload) = 'object' OFFSET 0) o
    CROSS JOIN LATERAL (SELECT coalesce(nullif(o.p->'entregaV3'->>'entregueEm',''), nullif(o.p->>'entregueEm',''), nullif(o.p->'retirada'->>'retiradoEm','')) AS entregue) e
    WHERE e.entregue >= ${gte.toISOString()} AND e.entregue < ${lt.toISOString()} AND lower(coalesce(o.p->>'status','')) NOT LIKE 'cancelad%'`)
  return rows.flatMap((os) => {
    const quando = new Date(os.entregue)
    if (Number.isNaN(quando.getTime())) return []
    return [{ mes: mesDe(quando), ...custoOsForaDoEstoque(os) }]
  })
}

/** Título pago sem categoria cadastrada: usa a que foi escrita nele. */
async function categoriasDosTitulos(storeId: string, referencias: Array<string | null>): Promise<Map<string, string>> {
  const chaves = [...new Set(referencias.filter((r): r is string => Boolean(r)))]
  if (chaves.length === 0) return new Map()
  const titulos = await prisma.contaPagarTitulo.findMany({
    where: { storeId, OR: [{ id: { in: chaves } }, { localKey: { in: chaves } }] },
    select: { id: true, localKey: true, payload: true },
  })
  return new Map(titulos.flatMap((t) => {
    const p = (t.payload && typeof t.payload === "object" ? t.payload : {}) as Record<string, unknown>
    const categoria = String(p.categoria ?? p.category ?? p.planoContas ?? "")
    return [[t.id, categoria], [t.localKey, categoria]] as Array<[string, string]>
  }))
}

async function movimentosDoPeriodo(storeId: string, periodo: { dataInicio: string; dataFim: string }): Promise<MovimentoDoLucro[]> {
  if (gestorMoneyAtivoParaLoja(storeId)) {
    const { eventos } = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`
      return consultarEventosFinanceirosEmpresaNaTransacao(storeId, tx, periodo)
    }, { isolationLevel: "RepeatableRead", timeout: 20000 })
    // O estorno antigo de um pagamento só guarda a referência do título, não o vínculo.
    const titulo = (e: (typeof eventos)[number]) => (e.categoriaId || e.despesaCentavos === "0" ? null : e.pagarTituloId ?? e.referenciaOrigemId)
    const titulos = await categoriasDosTitulos(storeId, eventos.map(titulo))
    return eventos.map((e) => ({ mes: e.dia.slice(0, 7), origem: e.origem, categoria: e.categoriaId ? e.categoria : titulos.get(titulo(e) ?? "") ?? null,
      receita: reaisConsulta(e.receitaCentavos), despesa: reaisConsulta(e.despesaCentavos) }))
  }
  const { gte, lt } = intervaloConsulta(periodo.dataInicio, periodo.dataFim)
  const movs = await prisma.movimentacaoFinanceira.findMany({
    where: { storeId, createdAt: { gte, lt } },
    select: { tipo: true, origem: true, valor: true, referenciaId: true, createdAt: true },
  })
  const abateReceita = (o: string) => isOrigemEstornoReceber(o) || isOrigemDevolucaoPdv(o) || isOrigemCancelamentoVenda(o)
  const titulos = await categoriasDosTitulos(storeId, movs.map((m) => (m.tipo === "saida" || isOrigemEstornoPagar(m.origem ?? "") ? m.referenciaId : null)))
  return movs.map((m) => {
    const origem = m.origem ?? "manual", valor = dinheiro(m.valor)
    const receita = m.tipo === "entrada" ? (isOrigemEstornoPagar(origem) ? 0 : valor) : abateReceita(origem) ? -valor : 0
    const despesa = m.tipo === "entrada" ? (isOrigemEstornoPagar(origem) ? -valor : 0) : abateReceita(origem) ? 0 : valor
    return { mes: mesDe(m.createdAt), origem, categoria: titulos.get(m.referenciaId ?? "") ?? null, receita, despesa }
  })
}

async function lucroPorMes(storeId: string, periodo: { dataInicio: string; dataFim: string }): Promise<Map<Mes, Linha>> {
  const intervalo = intervaloConsulta(periodo.dataInicio, periodo.dataFim)
  const [movimentos, estoque, avulsos, os] = await Promise.all([
    movimentosDoPeriodo(storeId, periodo), custoDoEstoque(storeId, intervalo), custoDosAvulsos(storeId, intervalo), custoDasOs(storeId, intervalo),
  ])
  return somarPorMes(movimentos, [...estoque, ...avulsos, ...os])
}

/** Só as duas datas seguem adiante: a consulta recusa campo a mais, e o período do resumo traz também `dias`. */
export async function getLucroDoPeriodo(storeId: string, { dataInicio, dataFim }: { dataInicio: string; dataFim: string }): Promise<ApuracaoLucro> {
  return fecharLucro([...(await lucroPorMes(storeId, { dataInicio, dataFim })).values()])
}

const crescimento = (atual: number, anterior: number) =>
  anterior === 0 ? (atual > 0 ? 100 : 0) : dinheiro(((atual - anterior) / Math.abs(anterior)) * 100)

export async function getLucroGerencial(storeId: string, mes: number, ano: number): Promise<LucroGerencial> {
  const meses = [5, 4, 3, 2, 1, 0].map((atras) => new Date(Date.UTC(ano, mes - 1 - atras, 1)).toISOString().slice(0, 7))
  const porMes = await lucroPorMes(storeId, { dataInicio: `${meses[0]}-01`, dataFim: new Date(Date.UTC(ano, mes, 0)).toISOString().slice(0, 10) })
  const apuracoes = meses.map((m) => fecharLucro([porMes.get(m) ?? vazia()]))
  const atual = apuracoes[5], anterior = apuracoes[4]
  return {
    atual, anterior,
    receitaCrescimento: crescimento(atual.receita, anterior.receita),
    lucroCrescimento: crescimento(atual.lucro, anterior.lucro),
    tendencia: atual.lucro > anterior.lucro * 1.05 ? "positiva" : atual.lucro < anterior.lucro * 0.95 ? "negativa" : "estavel",
    historico6Meses: apuracoes.map((a, i) => ({
      mes: new Date(`${meses[i]}-15T12:00:00Z`).toLocaleDateString("pt-BR", { month: "short", year: "2-digit", timeZone: "UTC" }),
      receita: a.receita, despesa: dinheiro(a.custo + a.despesas), lucro: a.lucro,
    })),
  }
}

/** Troca os avisos de resultado do caixa pelos do lucro, para a tela não dizer duas coisas. */
export function alertasComLucro(alertas: readonly AlertaDRE[], { receita, lucro, margem }: ApuracaoLucro, mes: string): AlertaDRE[] {
  const outros = alertas.filter((a) => a.tipo !== "lucro_negativo" && a.tipo !== "margem_baixa")
  const novos: AlertaDRE[] = lucro < 0
    ? [{ tipo: "lucro_negativo", mensagem: `Prejuízo em ${mes}: ${Math.abs(lucro).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} já com o custo das peças`, valor: lucro, urgente: true }]
    : receita > 0 && margem < 10
      ? [{ tipo: "margem_baixa", mensagem: `Margem líquida baixa: ${margem.toFixed(1)}% (abaixo de 10%)`, valor: margem, urgente: margem < 5 }]
      : []
  return [...novos, ...outros].sort((a, b) => Number(b.urgente) - Number(a.urgente))
}
