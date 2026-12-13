/**
 * Regularização AUDITADA de custo desconhecido (P3 residual · ADR-0025).
 *
 * Custo desconhecido nunca vira zero; mas, quando aparece prova (nota, recibo, título em Contas a
 * Pagar…), ele pode ser regularizado — sempre com documento, valor em centavos, justificativa,
 * operador e permissão de definir custo. Histórico append-only: nada anterior é apagado.
 *
 * Dois níveis, cada um com o seu marcador:
 * 1. UNIDADE (`ComercialPerfilUnidade.custoAquisicaoStatus = "desconhecido"`, ou custo 0 nunca
 *    confirmado): grava o custo de aquisição na unidade, marca "conhecido" e acrescenta o evento
 *    `custo_aquisicao_regularizado` (de → para, evidência, quem, quando). Só vale para a composição
 *    ATUAL e para congelamentos FUTUROS: unidade vendida/baixada é recusada (`CUSTO_JA_CONGELADO`) e
 *    `comercial_vendas_custos` (imutável) nunca é tocado. O saldo do ledger da unidade não é
 *    reavaliado (mesma regra da edição de custo do prontuário).
 * 2. PRODUTO de estoque (`Produto.metadata.comercialCustoEstoque.desconhecido`, gravado pelo saldo
 *    inicial de implantação): o StockLedger NÃO tem tipo de ajuste de custo e esta regularização não
 *    inventa movimento. Enquanto o saldo de custo desconhecido ainda compõe o custo médio (o saldo
 *    não zerou desde a implantação), limpar a marcação confirmaria um custo médio DILUÍDO como
 *    conhecido — recusa `CUSTO_MEDIO_DILUIDO`. Depois que o saldo zerou, a marcação é resolvida com
 *    a evidência e o histórico fica no próprio marcador (`regularizacoes[]`, `desconhecidoAte`).
 */
import type { Prisma } from "@/generated/prisma"
import { prisma } from "@/lib/prisma"
import { AparelhoFailError, eventoTx, fail, lockUnitTx, runAparelhoTx, type AparelhoCtx, type Fail } from "@/lib/aparelhos/service"
import { sha256Json } from "@/lib/aparelhos/sale-hook-shared"
import { statusCustoAquisicao } from "./contracts"
import { asCentavos, centavosParaReais, reaisLegadoParaCentavos } from "./money"
import type { FinanceiroAcesso } from "./service"
import { travarTituloComoOrigemTx, valorCitadoComoEvidenciaTx } from "./evidencia-titulo"
import { travarTituloContaPagar } from "@/lib/financeiro/services/contas-pagar-service"
import { leituraEmpresaWhere } from "@/lib/gastos/read-scope"
import { tituloEncerrado, valorLiquidoTitulo } from "./apropriacao-financeira"

type Db = typeof prisma

function stop(status: number, code: string, message: string, field?: string): never {
  throw new AparelhoFailError(fail(status, code, message, field))
}

const OPERATION_ID = /^[A-Za-z0-9_-]{8,100}$/
const JUSTIFICATIVA_MIN = 10
const str = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "")

export const EVIDENCIA_TIPOS = ["nota_fiscal", "recibo", "conta_pagar", "documento"] as const
export type EvidenciaTipo = (typeof EVIDENCIA_TIPOS)[number]
export type EvidenciaCusto = { tipo: EvidenciaTipo; numero: string; contaPagarTituloId: string | null; descricao: string }

export type RegularizacaoCustoInput = {
  operationId: string
  valorCentavos: number
  justificativa: string
  evidencia: EvidenciaCusto
}

/** Validação pura (sem I/O). `campoValor` = nome do campo de valor no corpo da requisição. */
export function parseRegularizacaoCusto(raw: unknown, campoValor: "valorCentavos" | "valorUnitarioCentavos" = "valorCentavos"): { ok: true; input: RegularizacaoCustoInput } | Fail {
  const r = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>
  const operationId = str(r.operationId, 100)
  if (!OPERATION_ID.test(operationId)) return fail(400, "OPERACAO_INVALIDA", "operationId inválido (8–100 caracteres A-Z, 0-9, _ ou -).", "operationId")
  const valor = asCentavos(r[campoValor])
  if (valor === null || valor <= 0) {
    return fail(400, "VALOR_OBRIGATORIO", "Informe o custo comprovado em centavos (inteiro maior que zero). Custo zero se confirma pelo prontuário, com justificativa.", campoValor)
  }
  const justificativa = str(r.justificativa, 500)
  if (justificativa.length < JUSTIFICATIVA_MIN) return fail(400, "JUSTIFICATIVA_OBRIGATORIA", "Justifique a regularização (mínimo 10 caracteres).", "justificativa")
  const e = (r.evidencia && typeof r.evidencia === "object" && !Array.isArray(r.evidencia) ? r.evidencia : null) as Record<string, unknown> | null
  if (!e) return fail(400, "EVIDENCIA_OBRIGATORIA", "Informe a evidência do custo (nota fiscal, recibo, título em Contas a Pagar ou documento).", "evidencia")
  const tipo = e.tipo
  if (typeof tipo !== "string" || !(EVIDENCIA_TIPOS as readonly string[]).includes(tipo)) {
    return fail(400, "EVIDENCIA_OBRIGATORIA", "Tipo de evidência inválido (nota_fiscal, recibo, conta_pagar ou documento).", "evidencia.tipo")
  }
  const contaPagarTituloId = tipo === "conta_pagar" ? str(e.contaPagarTituloId, 64) : ""
  if (tipo === "conta_pagar" && !contaPagarTituloId) return fail(400, "EVIDENCIA_OBRIGATORIA", "Selecione o título de Contas a Pagar que comprova o custo.", "evidencia.contaPagarTituloId")
  const numero = str(e.numero, 60)
  if (tipo !== "conta_pagar" && !numero) return fail(400, "EVIDENCIA_OBRIGATORIA", "Informe o número do documento que comprova o custo.", "evidencia.numero")
  return {
    ok: true,
    input: {
      operationId, valorCentavos: valor, justificativa,
      evidencia: { tipo: tipo as EvidenciaTipo, numero, contaPagarTituloId: contaPagarTituloId || null, descricao: str(e.descricao, 200) },
    },
  }
}

/**
 * Título citado como evidência: mesma loja, não cancelado e com SALDO de evidência que cobre o custo
 * informado (revisão final P2-B · ADR-0025 §2.1). Sob a MESMA trava da origem de rateio: título já rateado,
 * compra do próprio aparelho, título criado por custo comercial ou de gasto do Gestor Money não comprova
 * custo; e a soma já citada (unidades + produtos) + este custo nunca passa do valor do título.
 */
async function conferirEvidenciaTx(tx: Prisma.TransactionClient, storeId: string, ev: EvidenciaCusto, totalCentavos: number, fin: FinanceiroAcesso) {
  if (ev.tipo !== "conta_pagar") return
  if (!fin.view) stop(403, "SEM_PERMISSAO_FINANCEIRO", "Usar um título de Contas a Pagar como evidência exige acesso ao Financeiro.")
  const tituloId = ev.contaPagarTituloId!
  await travarTituloComoOrigemTx(tx, storeId, tituloId)
  await travarTituloContaPagar(tx, storeId, { id: tituloId })
  const t = await tx.contaPagarTitulo.findFirst({ where: leituraEmpresaWhere(storeId, { id: tituloId }) })
  if (!t) stop(404, "TITULO_NAO_ENCONTRADO", "Título de Contas a Pagar não encontrado nesta loja.", "evidencia.contaPagarTituloId")
  if (tituloEncerrado(t)) stop(409, "EVIDENCIA_INVALIDA", "Título cancelado, estornado ou inativo não comprova custo.", "evidencia.contaPagarTituloId")
  const meta = ((t.payload as Record<string, unknown> | null)?.metadata ?? {}) as Record<string, unknown>
  if (meta.aparelhoAquisicaoId || meta.comercialCustoOperationId || (t as { gastoId?: unknown }).gastoId) {
    stop(409, "EVIDENCIA_JA_APROPRIADA", "Este título já é custo de outra operação (compra de aparelho, custo comercial ou gasto do Gestor Money): não comprova outro custo. "
      + "Use a nota/recibo da compra, ou corrija o custo pela operação de origem.", "evidencia.contaPagarTituloId")
  }
  const origem = await tx.comercialCustoOrigem.findFirst({ where: { storeId, tipo: "conta_pagar", referenciaId: tituloId }, select: { id: true } })
  if (origem) {
    stop(409, "EVIDENCIA_JA_APROPRIADA", "Este título já foi rateado como custo (vínculo financeiro): o mesmo dinheiro não comprova outro custo.", "evidencia.contaPagarTituloId")
  }
  const valor = valorLiquidoTitulo(t) ?? 0
  const citado = await valorCitadoComoEvidenciaTx(tx, storeId, tituloId)
  if (citado + totalCentavos > valor) {
    const livre = Math.max(0, valor - citado)
    stop(422, "EVIDENCIA_DIVERGENTE", `O custo informado supera o saldo do título como evidência (disponível: R$ ${(livre / 100).toFixed(2).replace(".", ",")}; já citado em outras regularizações: R$ ${(citado / 100).toFixed(2).replace(".", ",")}).`, "valorCentavos")
  }
  if (!ev.numero) ev.numero = t.numeroDocumento ?? ""
}

// ─── 1. Unidade ──────────────────────────────────────────────────────────────

export function chaveRegularizacaoUnidade(aparelhoId: string, operationId: string): string {
  return `custo-regularizado:${aparelhoId}:${operationId}`
}

export async function regularizarCustoAquisicaoUnidade(ctx: AparelhoCtx, aparelhoId: string, raw: unknown, fin: FinanceiroAcesso, db: Db = prisma) {
  if (!ctx.perms.definirCusto) return fail(403, "SEM_PERMISSAO_CUSTO", "Sem permissão para definir custo.")
  const parsed = parseRegularizacaoCusto(raw)
  if (!parsed.ok) return parsed
  const input = parsed.input
  const hash = sha256Json(["regularizacao-custo-unidade", ctx.storeId, aparelhoId, input])
  return runAparelhoTx(async (tx) => {
    const unit = await lockUnitTx(tx, ctx.storeId, aparelhoId)
    const key = chaveRegularizacaoUnidade(unit.id, input.operationId)
    const anterior = await tx.aparelhoEvento.findUnique({ where: { storeId_idempotencyKey: { storeId: ctx.storeId, idempotencyKey: key } }, select: { dados: true } })
    if (anterior) {
      if ((anterior.dados as { payloadHash?: unknown } | null)?.payloadHash !== hash) {
        stop(409, "OPERACAO_REUTILIZADA", "Esta regularização já foi registrada com outro conteúdo. Recarregue o prontuário.")
      }
      return { ok: true as const, replay: true, aparelhoId: unit.id, custoAquisicaoCentavos: input.valorCentavos, custoStatus: "conhecido" as const }
    }
    if (unit.status === "vendido" || unit.status === "baixado") {
      stop(409, "CUSTO_JA_CONGELADO", "A unidade já foi vendida ou baixada: o custo congelado na venda não é reescrito e nada foi alterado. "
        + "Se o aparelho voltar à loja (troca, devolução ou compra de cliente), regularize o custo então.")
    }
    const perfil = await tx.comercialPerfilUnidade.findUnique({ where: { aparelhoId_storeId: { aparelhoId: unit.id, storeId: ctx.storeId } } })
    const situacao = statusCustoAquisicao(unit.custoAquisicao, perfil)
    if (situacao !== "desconhecido") {
      stop(409, "CUSTO_NAO_DESCONHECIDO", `O custo de aquisição desta unidade não está desconhecido (situação: ${situacao}). Para corrigir um custo informado, edite o prontuário.`)
    }
    await conferirEvidenciaTx(tx, ctx.storeId, input.evidencia, input.valorCentavos, fin)

    const reais = centavosParaReais(input.valorCentavos)
    await tx.aparelhoFisico.update({
      where: { id: unit.id },
      data: { custoAquisicao: reais, custoTotal: Math.round((reais + unit.despesas) * 100) / 100, version: { increment: 1 } },
    })
    const justificativaPerfil = `Regularizado com evidência (${input.evidencia.tipo} ${input.evidencia.numero}): ${input.justificativa}`.slice(0, 500)
    await tx.comercialPerfilUnidade.upsert({
      where: { aparelhoId_storeId: { aparelhoId: unit.id, storeId: ctx.storeId } },
      create: { storeId: ctx.storeId, aparelhoId: unit.id, updatedBy: ctx.actorLabel, custoAquisicaoStatus: "conhecido", custoAquisicaoJustificativa: justificativaPerfil },
      update: { custoAquisicaoStatus: "conhecido", custoAquisicaoJustificativa: justificativaPerfil, updatedBy: ctx.actorLabel, version: { increment: 1 } },
    })
    // Append-only: o estado anterior fica no evento (chaves `custo`/`anterior` são ocultadas de quem não vê custo).
    await eventoTx(tx, ctx, unit.id, "custo_aquisicao_regularizado", unit.status, unit.status, {
      payloadHash: hash,
      statusAnterior: "desconhecido",
      statusNovo: "conhecido",
      anterior: { custoAquisicaoStatus: perfil?.custoAquisicaoStatus ?? null, custoAquisicaoJustificativa: perfil?.custoAquisicaoJustificativa ?? "" },
      custo: { deCentavos: reaisLegadoParaCentavos(unit.custoAquisicao), paraCentavos: input.valorCentavos },
      evidencia: input.evidencia,
      justificativa: input.justificativa,
      registradoEm: new Date().toISOString(),
      efeito: "composicao_atual_e_congelamentos_futuros",
      custoCongeladoAlterado: false,
    }, { idempotencyKey: key })
    return { ok: true as const, replay: false, aparelhoId: unit.id, custoAquisicaoCentavos: input.valorCentavos, custoStatus: "conhecido" as const }
  }, db)
}

// ─── 2. Produto de estoque (marcador do saldo de implantação) ────────────────

type MarcadorCustoEstoque = {
  version?: number
  desconhecido?: boolean
  quantidade?: number
  movimentacaoId?: string
  registradoEm?: string
  desconhecidoAte?: string
  regularizacoes?: Array<Record<string, unknown>>
}

export async function regularizarCustoEstoqueProduto(ctx: AparelhoCtx, produtoId: string, raw: unknown, fin: FinanceiroAcesso, db: Db = prisma) {
  if (!ctx.perms.definirCusto) return fail(403, "SEM_PERMISSAO_CUSTO", "Sem permissão para definir custo.")
  const parsed = parseRegularizacaoCusto(raw, "valorUnitarioCentavos")
  if (!parsed.ok) return parsed
  const input = parsed.input
  const id = str(produtoId, 64)
  const hash = sha256Json(["regularizacao-custo-estoque", ctx.storeId, id, input])
  return runAparelhoTx(async (tx) => {
    const rows = await tx.$queryRaw<Array<{ id: string; stock: number; metadata: unknown }>>`
      SELECT "id", "stock", "metadata" FROM "estoque_produtos" WHERE "id" = ${id} AND "storeId" = ${ctx.storeId} FOR UPDATE`
    const produto = rows[0]
    if (!produto) stop(404, "PRODUTO_NAO_ENCONTRADO", "Produto não encontrado nesta loja.", "produtoId")
    const meta = (produto.metadata && typeof produto.metadata === "object" && !Array.isArray(produto.metadata) ? produto.metadata : {}) as Record<string, unknown>
    const marcador = (meta.comercialCustoEstoque && typeof meta.comercialCustoEstoque === "object" ? meta.comercialCustoEstoque : {}) as MarcadorCustoEstoque
    const historico = Array.isArray(marcador.regularizacoes) ? marcador.regularizacoes : []
    const ja = historico.find((h) => h.operationId === input.operationId)
    if (ja) {
      if (ja.payloadHash !== hash) stop(409, "OPERACAO_REUTILIZADA", "Esta regularização já foi registrada com outro conteúdo. Recarregue o produto.")
      return { ok: true as const, replay: true, produtoId: produto.id, custoEstoqueStatus: "regularizado" as const }
    }
    if (marcador.desconhecido !== true) {
      stop(409, "CUSTO_NAO_DESCONHECIDO", "Este produto não tem saldo de implantação com custo desconhecido a regularizar.")
    }
    // O ledger não tem ajuste de custo: só resolve quando o saldo desconhecido já saiu do custo médio.
    const implantacao = marcador.movimentacaoId
      ? await tx.movimentacaoEstoque.findFirst({ where: { id: marcador.movimentacaoId, storeId: ctx.storeId }, select: { id: true, createdAt: true } })
      : null
    const zerou = produto.stock === 0
      ? { id: null as string | null }
      : implantacao
        ? await tx.movimentacaoEstoque.findFirst({
          where: { storeId: ctx.storeId, produtoId: produto.id, estoqueDepois: 0, createdAt: { gte: implantacao.createdAt }, id: { not: implantacao.id } },
          orderBy: { createdAt: "asc" }, select: { id: true },
        })
        : null
    if (!zerou) {
      stop(409, "CUSTO_MEDIO_DILUIDO", "O saldo de implantação com custo desconhecido ainda compõe o custo médio deste produto (o saldo não zerou desde a implantação). "
        + "O estoque não tem ajuste de custo, e regularizar agora confirmaria um custo médio diluído como conhecido; nada foi alterado. "
        + "Próximo passo: mantenha a marcação até o saldo deste produto zerar — a partir da entrada seguinte o custo médio passa a ser o real e a regularização fica disponível.")
    }
    const quantidade = typeof marcador.quantidade === "number" && marcador.quantidade > 0 ? marcador.quantidade : 1
    await conferirEvidenciaTx(tx, ctx.storeId, input.evidencia, input.valorCentavos * quantidade, fin)
    const agora = new Date().toISOString()
    const entrada = {
      operationId: input.operationId, payloadHash: hash, em: agora, por: ctx.actorLabel,
      evidencia: input.evidencia, valorUnitarioCentavos: input.valorCentavos, quantidadeImplantacao: quantidade, justificativa: input.justificativa,
      de: { desconhecido: true }, para: { desconhecido: false }, custoMedioAlterado: false, movimentoEstoqueCriado: false,
      saldoZerouEm: zerou.id ?? "saldo_atual_zero",
    }
    await tx.produto.update({
      where: { id: produto.id },
      data: { metadata: { ...meta, comercialCustoEstoque: { ...marcador, desconhecido: false, desconhecidoAte: agora, regularizacoes: [...historico, entrada] } } as Prisma.InputJsonValue },
    })
    return { ok: true as const, replay: false, produtoId: produto.id, custoEstoqueStatus: "regularizado" as const }
  }, db)
}
