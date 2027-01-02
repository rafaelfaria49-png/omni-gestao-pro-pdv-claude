/**
 * Custo das peças da OS LIDO do razão de estoque (VC-08 · ADR-0025). Somente leitura.
 *
 * O adapter oficial `consumeEstoqueFromOS` / `applyEstoqueDelta` / `restoreEstoqueFromOS`
 * (lib/operacoes/adapters/os-estoque.ts) já baixa as peças do orçamento com `origem = os` e chaves
 * `os:{osId}:consumo|delta|estorno:…` (StockIdempotency). Aqui NADA é baixado de novo: o custo é a
 * soma das saídas (custo médio histórico gravado em cada saída) menos as restaurações, por produto.
 *
 * - Saída sem custo médio (custoUnitario 0) ou produto com saldo de implantação de custo desconhecido
 *   ⇒ custo DESCONHECIDO (nunca zero silencioso).
 * - OS ainda não baixada ⇒ peças do orçamento ligadas ao catálogo entram como PREVISTAS (custo médio
 *   atual, status "estimado"); a baixa real substitui a previsão.
 * - Baixa antiga sem chave de idempotência (antes do CAD-R2-009) ⇒ componente desconhecido.
 */
import type { Prisma } from "@/generated/prisma"
import type { OrdemServico } from "@/types/os"
import { buildEstoqueMovimentosFromOS } from "@/lib/operacoes/adapters/os-estoque"
import { custoEstoqueDesconhecidoEm, temCustoDesconhecidoNoEstoque } from "@/lib/comercial/custos/contracts"
import type { MaterialDaOS } from "./os-custos-composicao"
import { selectEstoquePecaSource } from "@/lib/operacoes/services/orcamento-builder"
import { movimentaEstoqueDaPecaV3 } from "@/lib/operacoes-v3/movimenta-estoque-model"

type Leitor = Pick<Prisma.TransactionClient, "$queryRaw" | "produto">

const s = (v: unknown, max = 60) => (typeof v === "string" ? v.trim().slice(0, max) : "")

/** Rótulo da OS para documento de estoque / Contas a Pagar ("OS OS-2026-00012"). */
export function documentoDaOS(os: { id: string; numero: string | null; payload: unknown }): string {
  const codigo = s((os.payload as { codigo?: unknown } | null)?.codigo, 40) || s(os.numero, 40) || os.id
  return codigo.toUpperCase().startsWith("OS") ? codigo : `OS ${codigo}`
}

/** Prefixo das chaves do adapter oficial para ESTA OS (StockIdempotency.osConsumo/osDelta/osEstorno). */
export function prefixoChaveEstoqueOS(osId: string): string {
  return `os:${osId}:`
}

type MovRow = { produtoId: string | null; produtoNome: string; tipo: string; quantidade: number; custoUnitario: number; metadata: unknown; createdAt: Date }

async function movimentosDaOS(db: Leitor, storeId: string, osId: string): Promise<MovRow[]> {
  const prefixo = prefixoChaveEstoqueOS(osId)
  return db.$queryRaw<MovRow[]>`
    SELECT m."produtoId", m."produtoNome", m."tipo", m."quantidade", m."custoUnitario", p."metadata", m."createdAt"
    FROM "movimentacoes_estoque" m
    LEFT JOIN "estoque_produtos" p ON p."id" = m."produtoId" AND p."storeId" = m."storeId"
    WHERE m."storeId" = ${storeId} AND m."origem" = 'os'
      AND starts_with(coalesce(m."idempotencyKey", ''), ${prefixo})
    ORDER BY m."createdAt" ASC`
}

function payloadDaOS(osId: string, storeId: string, payload: unknown): OrdemServico & Record<string, unknown> {
  const p = (payload && typeof payload === "object" && !Array.isArray(payload) ? payload : {}) as Record<string, unknown>
  return { ...p, id: osId, storeId } as unknown as OrdemServico & Record<string, unknown>
}

function cancelada(p: Record<string, unknown>): boolean {
  return [p.status, p.operacaoStatusV3].some((v) => typeof v === "string" && v.toLowerCase().startsWith("cancel"))
}

/** Produtos que o ADAPTER da OS baixa (ou já baixou): base da recusa de peça extra duplicada. */
export async function produtosDaOSTx(db: Leitor, storeId: string, osId: string, payload: unknown): Promise<Set<string>> {
  const ids = new Set<string>()
  for (const m of await movimentosDaOS(db, storeId, osId)) if (m.produtoId) ids.add(m.produtoId)
  const { items } = await buildEstoqueMovimentosFromOS(payloadDaOS(osId, storeId, payload))
  for (const it of items) ids.add(it.produtoId)
  return ids
}

export type MateriaisDaOSLidos = { materiais: MaterialDaOS[]; pecasSemVinculo: number; baixaPendente: boolean }

export async function materiaisDaOS(db: Leitor, storeId: string, osId: string, payload: unknown): Promise<MateriaisDaOSLidos> {
  const os = payloadDaOS(osId, storeId, payload)
  const movs = await movimentosDaOS(db, storeId, osId)
  const porProduto = new Map<string, { nome: string; saidaQtd: number; saidaCentavos: number; semCusto: boolean; entradaQtd: number; desconhecido: boolean }>()
  for (const m of movs) {
    if (!m.produtoId) continue
    const g = porProduto.get(m.produtoId) ?? { nome: m.produtoNome, saidaQtd: 0, saidaCentavos: 0, semCusto: false, entradaQtd: 0, desconhecido: false }
    const qtd = Math.abs(Math.trunc(Number(m.quantidade) || 0))
    if (m.tipo === "saida") {
      const unit = Math.round((Number(m.custoUnitario) || 0) * 100)
      g.saidaQtd += qtd
      g.saidaCentavos += unit * qtd
      if (unit <= 0) g.semCusto = true
    } else if (m.tipo === "entrada") {
      g.entradaQtd += qtd
    }
    // Revisão final P2-A: saída ocorrida até a regularização (`desconhecidoAte`) continua desconhecida.
    if (m.tipo === "saida" && custoEstoqueDesconhecidoEm(m.metadata, m.createdAt)) g.desconhecido = true
    porProduto.set(m.produtoId, g)
  }
  const materiais: MaterialDaOS[] = []
  for (const [produtoId, g] of porProduto) {
    const liquido = g.saidaQtd - g.entradaQtd
    if (liquido <= 0 || g.saidaQtd <= 0) continue // devolvido ao estoque (cancelamento/revisão)
    const desconhecido = g.semCusto || g.desconhecido
    materiais.push({
      produtoId, descricao: g.nome, quantidade: liquido, fonte: "consumo_os",
      valorCentavos: desconhecido ? null : Math.round((g.saidaCentavos * liquido) / g.saidaQtd),
      custoStatus: desconhecido ? "desconhecido" : "conhecido",
    })
  }

  const consumida = (os as { estoqueConsumido?: unknown }).estoqueConsumido === true
  const legado = Array.isArray((os as { estoqueMovimentos?: unknown }).estoqueMovimentos) ? ((os as { estoqueMovimentos: unknown[] }).estoqueMovimentos.length) : 0
  if (consumida && movs.length === 0 && legado > 0) {
    materiais.push({ produtoId: "", descricao: "Baixa de estoque da OS anterior ao razão com chave", quantidade: legado, fonte: "consumo_legado", valorCentavos: null, custoStatus: "desconhecido" })
  }

  const { items, ignored } = await buildEstoqueMovimentosFromOS(os)
  const pecasSemVinculo = ignored.filter((i) => i.reason === "no_produto_match").length
  const baixaPendente = !consumida && !cancelada(os) && items.length > 0
  if (baixaPendente) {
    const produtos = await db.produto.findMany({ where: { storeId, id: { in: items.map((i) => i.produtoId) } }, select: { id: true, precoCusto: true, metadata: true } })
    const porId = new Map(produtos.map((p) => [p.id, p]))
    for (const it of items) {
      const p = porId.get(it.produtoId)
      const unit = Math.round((Number(p?.precoCusto) || 0) * 100)
      const desconhecido = !p || unit <= 0 || temCustoDesconhecidoNoEstoque(p.metadata)
      materiais.push({
        produtoId: it.produtoId, descricao: it.nome, quantidade: it.quantidade, fonte: "previsto_os",
        valorCentavos: desconhecido ? null : unit * it.quantidade, custoStatus: desconhecido ? "desconhecido" : "estimado",
      })
    }
  }
  // A3 · D-ESTOQUE: custo comercial separado da movimentação física. A peça marcada para NÃO
  // movimentar o estoque continua custando — pelo custo da própria linha (`custoUnitario`), sem
  // ledger. Cancelada não custa (mesma regra da baixa prevista).
  const orc = (os as { orcamento?: { pecas?: unknown; status?: unknown } }).orcamento
  if (!cancelada(os) && orc?.status !== "recusado") {
    const arr = (v: unknown) => (Array.isArray(v) ? v : [])
    const fonte = selectEstoquePecaSource(arr((os as { pecas?: unknown }).pecas), arr(orc?.pecas))
    for (const p of fonte.rows as unknown as Array<Record<string, unknown>>) {
      if (movimentaEstoqueDaPecaV3(p) !== "nao") continue
      const quantidade = Math.trunc(Number(p.quantidade) || 0)
      if (quantidade < 1) continue
      const unit = Math.round((Number(p.custoUnitario) || 0) * 100)
      materiais.push({
        produtoId: typeof p.produtoId === "string" ? p.produtoId : "",
        descricao: typeof p.nome === "string" && p.nome.trim() ? p.nome : "Peça",
        quantidade,
        fonte: "sem_movimento_os",
        valorCentavos: unit > 0 ? unit * quantidade : null,
        custoStatus: unit > 0 ? "estimado" : "desconhecido",
      })
    }
  }
  return { materiais, pecasSemVinculo, baixaPendente }
}
