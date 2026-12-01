/**
 * Usado como parte do pagamento (OMNI-COMMERCIAL-ENTERPRISE-EVOLUTION-001 · VC-06).
 *
 * Exemplo: venda de iPhone 13 por R$ 2.500 com aquisição de iPhone 11 por R$ 1.000 → só R$ 1.500
 * entram como dinheiro. Tudo numa ÚNICA transação (atômica: se qualquer etapa falhar, nada existe):
 *   1. aquisição formal do usado (protocolo AQ, tipo `negociacao`, confirmada com aprovação conforme a
 *      política da loja, documento do cliente mascarado + hash) e a unidade física (propriedade da loja,
 *      status `em_avaliacao` — NUNCA estoque vendável até avaliação/liberação);
 *   2. crédito do cliente (`ClienteCredito`, o mesmo contrato canônico do vale-troca) no valor aplicado;
 *   3. a venda pelo motor canônico consumindo esse crédito (`creditoVale` + `creditoValeCreditoId`):
 *      venda integral registrada, entrada de caixa só da diferença efetivamente recebida.
 * Diferença a favor do cliente (usado vale mais que a compra): crédito na loja OU obrigação em Contas a
 * Pagar (contrato canônico) — nunca saída de dinheiro implícita.
 * Idempotência: `operationId` = `clientSaleId` da venda + chave do evento da unidade. Reenvio após o
 * COMMIT devolve a mesma negociação; mesmo aparelho em duas negociações é barrado pelo IMEI/série único.
 */
import type { Prisma } from "@/generated/prisma"
import { dadosFinanceirosEmpresa } from "@/lib/gastos/financeiro-scope"
import { prisma } from "@/lib/prisma"
import { normalizeDocDigits } from "@/lib/cpf"
import {
  AparelhoFailError, criarUnidadeTx, eventoTx, fail, parseAparelhoInput, runAparelhoTx,
  type AparelhoCtx, type Fail,
} from "@/lib/aparelhos/service"
import { getPoliticaTx, nextSequenceTx } from "@/lib/aparelhos/policy"
import { podeAprovarAquisicao } from "@/lib/aparelhos/permissions"
import { parseDeviceSaleLine, travarUnidadesDaVendaTx } from "@/lib/aparelhos/sale-hook"
import { maskDocumento, sha256Json } from "@/lib/aparelhos/sale-hook-shared"
import { localDateKey } from "@/lib/aparelhos/warranty"
import { upsertVendaInTransaction, type SalePayload } from "@/lib/ops-upsert-venda"
import { allocateSaleNumberForWriter } from "@/lib/vendas/sale-writer-v2"
import { parseClientSaleId } from "@/lib/vendas/sale-identity-contracts"
import { buildContaPagarLocalKey } from "@/lib/financeiro/contracts/local-key"
import { appendFinanceiroHistorico, buildContaPagarPayload } from "@/lib/financeiro/contracts/payload"
import { FINANCEIRO_ORIGEM } from "@/lib/financeiro/contracts/origem"
import { asCentavos, centavosParaReais, reaisLegadoParaCentavos } from "@/lib/comercial/custos/money"

function stop(status: number, code: string, message: string, field?: string): never {
  throw new AparelhoFailError(fail(status, code, message, field))
}

export const VALOR_MAXIMO_NEGOCIACAO_CENTAVOS = 20_000_000 // R$ 200.000,00 (mesmo teto da aquisição)
const DOC_ORIGEM = ["declaracao_procedencia", "nota_fiscal", "recibo", "outro"] as const

export type NegociacaoInput = {
  operationId: string
  clienteId: string
  valorUsadoCentavos: number
  documentoOrigemTipo: (typeof DOC_ORIGEM)[number]
  documentoOrigemNumero: string
  diferencaAFavorDoCliente: "credito_loja" | "conta_pagar"
  aparelhoRaw: unknown
  venda: {
    at: string
    total: number
    lines: NonNullable<SalePayload["lines"]>
    paymentBreakdown: Record<string, number>
    sessaoId?: string | null
    terminalId?: string | null
    aPrazoConfig?: SalePayload["aPrazoConfig"]
  }
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : NaN)
const str = (v: unknown, max = 120) => (typeof v === "string" ? v.trim().slice(0, max) : "")

export function parseNegociacao(raw: unknown): { ok: true; input: NegociacaoInput } | Fail {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>
  const cs = parseClientSaleId(r.operationId)
  if (!cs.ok) return fail(400, "OPERACAO_INVALIDA", "Identificador da operação inválido.", "operationId")
  const clienteId = str(r.clienteId, 64)
  if (!clienteId) return fail(400, "CLIENTE_OBRIGATORIO", "Negociação de usado exige cliente cadastrado.", "clienteId")
  const valor = asCentavos(r.valorUsadoCentavos)
  if (valor === null || valor <= 0 || valor > VALOR_MAXIMO_NEGOCIACAO_CENTAVOS) {
    return fail(400, "VALOR_USADO_INVALIDO", "Valor de avaliação do usado inválido.", "valorUsadoCentavos")
  }
  const documentoOrigemTipo = (DOC_ORIGEM as readonly string[]).includes(String(r.documentoOrigemTipo)) ? r.documentoOrigemTipo as NegociacaoInput["documentoOrigemTipo"] : "declaracao_procedencia"
  const documentoOrigemNumero = str(r.documentoOrigemNumero, 60)
  if (documentoOrigemTipo !== "declaracao_procedencia" && !documentoOrigemNumero) {
    return fail(400, "ORIGEM_SEM_DOCUMENTO", "Informe o número do documento de origem do usado.", "documentoOrigemNumero")
  }
  const v = (r.venda && typeof r.venda === "object" ? r.venda : {}) as Record<string, unknown>
  const total = num(v.total)
  const lines = Array.isArray(v.lines) ? (v.lines as NegociacaoInput["venda"]["lines"]) : []
  if (!Number.isFinite(total) || total <= 0 || lines.length === 0) return fail(400, "VENDA_INVALIDA", "Informe os itens da venda.", "venda")
  const pbRaw = (v.paymentBreakdown && typeof v.paymentBreakdown === "object" ? v.paymentBreakdown : {}) as Record<string, unknown>
  if (num(pbRaw.creditoVale) > 0) return fail(400, "CREDITO_CALCULADO_NO_SERVIDOR", "O crédito do usado é calculado pelo servidor.", "venda.paymentBreakdown")
  const paymentBreakdown: Record<string, number> = {}
  for (const k of ["dinheiro", "pix", "cartaoDebito", "cartaoCredito", "aPrazo", "carne"]) {
    const x = num(pbRaw[k])
    if (Number.isFinite(x) && x > 0) paymentBreakdown[k] = Math.round(x * 100) / 100
  }
  return {
    ok: true,
    input: {
      operationId: cs.clientSaleId, clienteId, valorUsadoCentavos: valor, documentoOrigemTipo, documentoOrigemNumero,
      diferencaAFavorDoCliente: r.diferencaAFavorDoCliente === "conta_pagar" ? "conta_pagar" : "credito_loja",
      aparelhoRaw: r.aparelho,
      venda: {
        at: typeof v.at === "string" ? v.at : new Date().toISOString(), total: Math.round(total * 100) / 100, lines, paymentBreakdown,
        sessaoId: typeof v.sessaoId === "string" ? v.sessaoId : null, terminalId: typeof v.terminalId === "string" ? v.terminalId : null,
        ...(v.aPrazoConfig && typeof v.aPrazoConfig === "object" ? { aPrazoConfig: v.aPrazoConfig as SalePayload["aPrazoConfig"] } : {}),
      },
    },
  }
}

/** Divisão do valor do usado: quanto abate a venda e quanto sobra a favor do cliente. Puro. */
export function planoNegociacao(totalVendaCentavos: number, valorUsadoCentavos: number) {
  const aplicado = Math.min(totalVendaCentavos, valorUsadoCentavos)
  return {
    creditoAplicadoCentavos: aplicado,
    diferencaClienteCentavos: valorUsadoCentavos - aplicado,
    aReceberCentavos: totalVendaCentavos - aplicado,
  }
}

/**
 * Situação de liquidação da negociação, separada por lado (P3 residual · VC-06). Pura.
 * - cliente: a venda fica QUITADA quando crédito do usado + pagamentos imediatos cobrem o total; com
 *   `aPrazo` o saldo segue o caminho canônico do motor (título em Contas a Receber) e a venda NÃO está quitada;
 * - loja: diferença que a loja DEVE ao cliente (usado vale mais) — crédito na loja (já creditado) ou
 *   obrigação PENDENTE em Contas a Pagar. Nunca é pagamento nem saída de caixa: pagar é no Financeiro.
 */
export type LiquidacaoNegociacao = {
  cliente: { status: "quitada" | "saldo_a_prazo"; recebidoAgoraCentavos: number; aPrazoCentavos: number }
  loja: { status: "sem_diferenca" | "credito_loja" | "pendente_contas_a_pagar"; valorCentavos: number; tituloId: string | null }
}

export function liquidacaoNegociacao(
  plano: ReturnType<typeof planoNegociacao>,
  paymentBreakdown: Record<string, number>,
  destino: NegociacaoInput["diferencaAFavorDoCliente"],
  tituloId: string | null = null,
): LiquidacaoNegociacao {
  const aPrazoCentavos = reaisLegadoParaCentavos(paymentBreakdown.aPrazo ?? 0)
  const loja: LiquidacaoNegociacao["loja"] = plano.diferencaClienteCentavos <= 0
    ? { status: "sem_diferenca", valorCentavos: 0, tituloId: null }
    : destino === "conta_pagar"
      ? { status: "pendente_contas_a_pagar", valorCentavos: plano.diferencaClienteCentavos, tituloId }
      : { status: "credito_loja", valorCentavos: plano.diferencaClienteCentavos, tituloId: null }
  return {
    cliente: { status: aPrazoCentavos > 0 ? "saldo_a_prazo" : "quitada", recebidoAgoraCentavos: plano.aReceberCentavos - aPrazoCentavos, aPrazoCentavos },
    loja,
  }
}

export async function negociarUsadoComoPagamento(ctx: AparelhoCtx, raw: unknown, db: typeof prisma = prisma) {
  if (!ctx.perms.comprarDeCliente || !ctx.perms.vender) return fail(403, "SEM_PERMISSAO", "Sem permissão para negociar usado na venda.")
  const parsed = parseNegociacao(raw)
  if (!parsed.ok) return parsed
  const input = parsed.input
  // Usado recebido em pagamento exige IMEI/série conferido: é a unicidade que impede 2 negociações do mesmo aparelho.
  const ap = parseAparelhoInput({ ...((input.aparelhoRaw && typeof input.aparelhoRaw === "object") ? input.aparelhoRaw : {}), identificacaoPendente: false }, { exigeIdentificador: true })
  if (!ap.ok) return ap
  const totalCentavos = reaisLegadoParaCentavos(input.venda.total)
  const plano = planoNegociacao(totalCentavos, input.valorUsadoCentavos)
  const pagoCliente = Object.values(input.venda.paymentBreakdown).reduce((s, x) => s + reaisLegadoParaCentavos(x), 0)
  if (pagoCliente !== plano.aReceberCentavos) {
    return fail(422, "DIFERENCA_DIVERGENTE", `As formas de pagamento devem somar a diferença de ${(plano.aReceberCentavos / 100).toFixed(2)}.`, "venda.paymentBreakdown")
  }
  const chaveEvento = `negociacao:${input.operationId}`
  return runAparelhoTx(async (tx) => {
    // Replay (perda da resposta após o COMMIT): a mesma operação devolve a mesma negociação.
    const ja = await tx.aparelhoEvento.findUnique({ where: { storeId_idempotencyKey: { storeId: ctx.storeId, idempotencyKey: chaveEvento } } })
    if (ja) {
      const venda = await tx.venda.findFirst({ where: { storeId: ctx.storeId, clientSaleId: input.operationId }, select: { id: true, pedidoId: true } })
      return { ok: true as const, replay: true, aparelhoId: ja.aparelhoId, venda, dados: ja.dados }
    }
    const politica = await getPoliticaTx(tx, ctx.storeId)
    if (politica.aquisicaoExigeAprovacao && !podeAprovarAquisicao(ctx.perms, ctx.actorId, ctx.actorId)) {
      stop(403, "SEGREGACAO_FUNCOES", "A política da loja exige aprovação da compra por outra pessoa: negociação de usado no balcão só com o proprietário.")
    }
    const cliente = await tx.cliente.findFirst({ where: { id: input.clienteId, storeId: ctx.storeId }, select: { id: true, name: true, document: true } })
    if (!cliente) stop(404, "CLIENTE_NAO_ENCONTRADO", "Cliente não encontrado nesta loja.", "clienteId")
    const doc = normalizeDocDigits(cliente.document ?? "")
    if (doc.length !== 11 && doc.length !== 14) stop(422, "DOCUMENTO_CLIENTE_OBRIGATORIO", "Cadastre o CPF/CNPJ do cliente: a compra do usado exige documento do vendedor.", "clienteId")

    // A aquisição do usado referencia o produto recebido. Preserve a ordem da venda
    // do PDV antes dessa referência, inclusive quando entrada e saída usam o mesmo modelo.
    const numeracao = await allocateSaleNumberForWriter(tx, ctx.storeId)
    const unidadesDaVenda = input.venda.lines.flatMap((line) => {
      const aparelho = parseDeviceSaleLine(line?.deviceSale)
      return aparelho ? [aparelho.aparelhoId] : []
    })
    await travarUnidadesDaVendaTx(tx, ctx.storeId, unidadesDaVenda)

    // 1. Aquisição formal + unidade (em avaliação, fora do estoque vendável).
    const ano = Number(localDateKey(new Date()).slice(0, 4))
    const seq = await nextSequenceTx(tx, ctx.storeId, "AQ", ano)
    const protocolo = `AQ-${ano}-${String(seq).padStart(4, "0")}`
    const valorReais = centavosParaReais(input.valorUsadoCentavos)
    const liquidacao = liquidacaoNegociacao(plano, input.venda.paymentBreakdown, input.diferencaAFavorDoCliente)
    const aquisicao = await tx.aparelhoAquisicao.create({
      data: {
        storeId: ctx.storeId, protocolo, tipo: "negociacao", status: "confirmada", clienteId: cliente.id,
        vendedorNome: cliente.name, vendedorDocMascarado: maskDocumento(doc), vendedorDocHash: sha256Json(["doc", ctx.storeId, doc]),
        documentoOrigemTipo: input.documentoOrigemTipo, documentoOrigemNumero: input.documentoOrigemNumero,
        valorTotal: valorReais, formaPagamento: input.diferencaAFavorDoCliente === "conta_pagar" && plano.diferencaClienteCentavos > 0 ? "outro" : "credito_loja",
        // Compra do usado paga com crédito; com diferença em Contas a Pagar ela fica PARCIAL até o Financeiro pagar.
        pagamentoStatus: liquidacao.loja.status === "pendente_contas_a_pagar" ? "parcial" : "pago", observacoes: `Usado recebido como parte do pagamento (operação ${input.operationId}).`,
        aprovadaPor: ctx.actorId, aprovadaEm: new Date(), createdBy: ctx.actorId,
      },
    })
    const unit = await criarUnidadeTx(tx, ctx, { ...ap.input, custoAquisicao: valorReais, despesas: 0, precoVenda: 0 }, {
      origem: "negociacao", propriedade: "loja", status: "em_avaliacao", aquisicaoId: aquisicao.id,
    })

    // 2. Crédito do cliente (contrato canônico do vale): o que abate a venda (+ sobra, se for crédito na loja).
    const creditoCentavos = input.diferencaAFavorDoCliente === "credito_loja" ? input.valorUsadoCentavos : plano.creditoAplicadoCentavos
    const credito = await tx.clienteCredito.create({
      data: {
        storeId: ctx.storeId, clienteDoc: doc, clienteNome: cliente.name, clienteId: cliente.id,
        vendaOrigemId: `negociacao:${protocolo}`,
        valorOriginal: centavosParaReais(creditoCentavos), saldoAtual: centavosParaReais(creditoCentavos), status: "ativo",
      },
    })

    // 3. Venda pelo motor canônico consumindo o crédito: só a diferença entra no caixa.
    const sale: SalePayload = {
      at: input.venda.at, total: input.venda.total, clienteId: cliente.id, customerName: cliente.name, customerCpf: doc,
      sessaoId: input.venda.sessaoId ?? null, terminalId: input.venda.terminalId ?? null,
      paymentBreakdown: { ...input.venda.paymentBreakdown, creditoVale: centavosParaReais(plano.creditoAplicadoCentavos) },
      lines: input.venda.lines,
      ...(input.venda.aPrazoConfig ? { aPrazoConfig: input.venda.aPrazoConfig } : {}),
    } as SalePayload
    const comercial = {
      versao: 1,
      negociacaoUsado: {
        protocolo, aquisicaoId: aquisicao.id, aparelhoId: unit.id, creditoId: credito.id,
        valorUsadoCentavos: input.valorUsadoCentavos, creditoAplicadoCentavos: plano.creditoAplicadoCentavos,
        diferencaClienteCentavos: plano.diferencaClienteCentavos, destinoDiferenca: plano.diferencaClienteCentavos > 0 ? input.diferencaAFavorDoCliente : null,
        liquidacao: { cliente: liquidacao.cliente, loja: { status: liquidacao.loja.status, valorCentavos: liquidacao.loja.valorCentavos } },
      },
    }
    const r = await upsertVendaInTransaction(tx, ctx.storeId, sale, ctx.actorLabel, {
      enforceStock: true, requireCaixaSession: true, finalizacaoAoVivo: true,
      creditoValeCreditoId: credito.id, comercial,
      v2: { clientSaleId: input.operationId, allocate: async () => numeracao },
    })
    if (r.replayed) stop(409, "OPERACAO_REUTILIZADA", "A chave desta operação já foi usada por outra venda.")

    // Diferença a favor do cliente como obrigação canônica (pagamento só no Financeiro).
    let tituloId: string | null = null
    if (plano.diferencaClienteCentavos > 0 && input.diferencaAFavorDoCliente === "conta_pagar") {
      const localKey = buildContaPagarLocalKey({ kind: "pagar_manual", storeId: ctx.storeId, uuid: `negociacao-${aquisicao.id}` })
      const payload = appendFinanceiroHistorico(
        buildContaPagarPayload({
          origem: FINANCEIRO_ORIGEM.SISTEMA, planoContas: "Compra de aparelhos (estoque)", categoria: "Compra de aparelhos (estoque)",
          referencia: protocolo, numeroDocumento: protocolo, createdFrom: "comercial.negociacao_usado", fornecedorNome: cliente.name,
          metadata: { aparelhoAquisicaoId: aquisicao.id, protocolo, tipo: "negociacao", vendaPedidoId: r.venda.pedidoId },
        }),
        { tipo: "criacao", userLabel: ctx.actorLabel, observacao: `Diferença da negociação ${protocolo} a pagar ao cliente` },
      )
      const scope = await dadosFinanceirosEmpresa(tx, ctx.storeId, centavosParaReais(plano.diferencaClienteCentavos))
      await tx.contaPagarTitulo.createMany({
        data: [{
          storeId: ctx.storeId, localKey, ...scope, descricao: `Diferença de usado ${protocolo} — ${cliente.name}`.slice(0, 240),
          valor: centavosParaReais(plano.diferencaClienteCentavos), vencimento: localDateKey(new Date()), status: "pendente",
          numeroDocumento: protocolo, payload: payload as Prisma.InputJsonValue,
        }],
        skipDuplicates: true,
      })
      tituloId = (await tx.contaPagarTitulo.findUniqueOrThrow({ where: { storeId_localKey: { storeId: ctx.storeId, localKey } }, select: { id: true } })).id
    }
    const dados = {
      protocolo, vendaId: r.venda.id, pedidoId: r.venda.pedidoId, creditoId: credito.id, tituloId,
      valorUsadoCentavos: input.valorUsadoCentavos, creditoAplicadoCentavos: plano.creditoAplicadoCentavos,
      diferencaClienteCentavos: plano.diferencaClienteCentavos, aReceberCentavos: plano.aReceberCentavos,
      liquidacao: { ...liquidacao, loja: { ...liquidacao.loja, tituloId } },
    }
    await tx.aparelhoEvento.create({
      data: {
        storeId: ctx.storeId, aparelhoId: unit.id, tipo: "negociacao_usado", deStatus: "em_avaliacao", paraStatus: "em_avaliacao",
        operador: ctx.actorLabel, idempotencyKey: chaveEvento, dados: dados as Prisma.InputJsonValue,
      },
    })
    await eventoTx(tx, ctx, unit.id, "aquisicao_confirmada", unit.status, unit.status, { protocolo, valor: valorReais, negociacao: true })
    return { ok: true as const, replay: false, aparelhoId: unit.id, venda: { id: r.venda.id, pedidoId: r.venda.pedidoId }, dados }
  }, db)
}
