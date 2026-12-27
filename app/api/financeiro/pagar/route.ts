import { requireModuleApi } from "@/lib/auth/module-access"
import { gestorMoneyAtivoParaLoja } from "@/lib/gastos/ativacao"
import { consultarFinanceiroEmpresa, diaNoFusoConsulta, erroConsultaFinanceira, reaisConsulta, resumoTitulosConsulta } from "@/lib/gastos/query"
import { estornarPagamentoHub, pagarTituloHub } from "@/lib/gastos/apply"
import { contextoEmpresaOperacao } from "@/lib/gastos/operacoes"
import { OperacaoGastoError } from "@/lib/gastos/operacao-schema"
/**
 * /api/financeiro/pagar
 *
 * GET    → lista títulos  (storeId por header)
 * GET    → ?localKey=<k>  detalhe + payload.historico
 * POST   → cria título manual
 * PATCH  → op: liquidar | parcial | estornar | cancelar
 * DELETE → cancelamento seguro (não destrói dados)
 */
import { apiGuardLeituraFinanceira, respostaFinanceiraPrivada } from "@/lib/gastos/read-scope"
import { leituraEmpresaWhere } from "@/lib/gastos/read-scope"
import { NextResponse } from "next/server"
import { z } from "zod"
import { prismaEnsureConnected, prisma } from "@/lib/prisma"
import { opsLojaIdFromRequest } from "@/lib/ops-api-gate"
import { storeIdFromAssistecRequestForWrite } from "@/lib/store-id-from-request"
import { auth } from "@/auth"
import { getOperatorLabelFromSession } from "@/lib/auth/session-operator"
import { extractAuditoriaActor, logAuditoriaFinanceira } from "@/lib/financeiro/services/auditoria-actor"
import { apiGuardFinanceiroEditEnterpriseOrLegacy } from "@/lib/auth/api-enterprise-guard"
import {
  buildContaPagarAuditTrail,
  buildContaPagarSummary,
  cancelContaPagar,
  liquidarContaPagar,
  registrarPagamentoParcialContaPagar,
  estornarContaPagar,
  upsertContaPagar,
} from "@/lib/financeiro/services"
import {
  createMovimentacaoSaidaFromPagar,
  estornarMovimentacaoDePagamentoPagar,
} from "@/lib/financeiro/services/movimentacoes-service"
import {
  sumPagamentosFromHistoricoPayloadContaPagar,
  travarTituloContaPagar,
} from "@/lib/financeiro/services/contas-pagar-service"
import type { Prisma } from "@/generated/prisma"
import { PAGAR_STATUS, normalizePagarStatus } from "@/lib/financeiro/contracts/status"
import { verificarPeriodoFechado } from "@/lib/financeiro/services/fechamento-service"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

// ─── helpers ──────────────────────────────────────────────────────────────────

function err(error: string, code: string, status = 400) {
  return NextResponse.json({ ok: false, error, code }, { status })
}

function readSid(req: Request, forWrite = false): string | null {
  return forWrite
    ? storeIdFromAssistecRequestForWrite(req)
    : opsLojaIdFromRequest(req)
}

type HistEntry = { at?: string; tipo?: string; userLabel?: string; valor?: number; observacao?: string }

function parseHistorico(payload: unknown): HistEntry[] {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return []
  const hist = (payload as Record<string, unknown>).historico
  if (!Array.isArray(hist)) return []
  return hist.filter((e) => e && typeof e === "object") as HistEntry[]
}

function fornecedorFromPayload(payload: unknown): string {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return ""
  const p = payload as Record<string, unknown>
  return String(p.fornecedorNome ?? p.fornecedor ?? "")
}

function pickStringFromPayload(payload: unknown, ...keys: string[]): string | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null
  const p = payload as Record<string, unknown>
  for (const k of keys) {
    const v = p[k]
    if (typeof v === "string" && v.trim()) return v.trim()
  }
  return null
}

function parcelaLabelFromPayload(payload: unknown): string | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null
  const parc = (payload as Record<string, unknown>).parcela
  if (!parc || typeof parc !== "object" || Array.isArray(parc)) return null
  const numero = (parc as Record<string, unknown>).numero
  const total = (parc as Record<string, unknown>).total
  if (typeof numero !== "number" || typeof total !== "number") return null
  return `${numero}/${total}`
}

/**
 * Resolve `carteiraId` do payload do título, validando que existe na loja e
 * está ativa. Retorna `null` quando ausente, inválido ou desativado.
 */
async function resolveCarteiraIdFromPayload(
  payload: unknown,
  storeId: string,
  db: Pick<Prisma.TransactionClient, "carteiraFinanceira"> = prisma,
): Promise<string | null> {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null
  const raw = (payload as Record<string, unknown>).carteiraId
  if (typeof raw !== "string") return null
  const id = raw.trim()
  if (!id) return null
  const c = await db.carteiraFinanceira.findFirst({
    where: { id, storeId, ativo: true },
    select: { id: true },
  })
  return c?.id ?? null
}

/** Recusa dentro da transação do PATCH: desfaz tudo e vira a resposta `${op}_${reason}`. */
class FalhaPagar extends Error {
  constructor(readonly reason: string, readonly status: number) {
    super(reason)
  }
}

/** Recusas de concorrência/identidade = 409 (nada gravado; atualizar e tentar de novo). */
const STATUS_RECUSA_PAGAR: Record<string, number> = {
  titulo_alterado: 409,
  historico_ambiguo: 409,
  pagamento_ja_estornado: 409,
  pagamento_nao_encontrado: 404,
}

// ─── Schemas ──────────────────────────────────────────────────────────────────

const postSchema = z.object({
  lojaId: z.string().max(120).optional(),
  fornecedor: z.string().min(1, "Fornecedor obrigatório").max(240),
  descricao: z.string().min(1, "Descrição obrigatória").max(240),
  valor: z.number({ required_error: "Valor obrigatório" }).finite().nonnegative("Valor deve ser ≥ 0"),
  vencimento: z.string().min(1, "Vencimento obrigatório").max(32),
  categoria: z.string().max(120).optional(),
  observacao: z.string().max(2000).optional(),
  /** Metadados opcionais — gravados no `payload` (sem colunas Prisma dedicadas). */
  numeroDocumento: z.string().max(120).optional(),
  competencia: z.string().max(32).optional(),
  centroCusto: z.string().max(120).optional(),
  formaPagamento: z.string().max(80).optional(),
  carteiraId: z.string().max(120).optional(),
})

const patchSchema = z.discriminatedUnion("op", [
  z.object({
    op: z.literal("liquidar"),
    lojaId: z.string().max(120).optional(),
    localKey: z.string().min(1).max(260),
    observacao: z.string().max(2000).optional(),
    /** Saldo em aberto que o operador viu. Diferente do atual = 409 sem escrita (retry/clique duplo). */
    restanteEsperado: z.number().finite().nonnegative().max(1e12).optional(),
  }),
  z.object({
    op: z.literal("parcial"),
    lojaId: z.string().max(120).optional(),
    localKey: z.string().min(1).max(260),
    valor: z.number().finite().positive("Valor deve ser positivo"),
    observacao: z.string().max(2000).optional(),
    restanteEsperado: z.number().finite().nonnegative().max(1e12).optional(),
  }),
  z.object({
    op: z.literal("estornar"),
    lojaId: z.string().max(120).optional(),
    localKey: z.string().min(1).max(260),
    motivo: z.string().max(2000).optional(),
    /** Identidade do pagamento (índice no `historico`). Já estornado = 409 sem escrita. */
    pagamentoIndex: z.number().int().nonnegative().max(100_000).optional(),
    /** Pago que o operador viu. Diferente do atual = 409 sem escrita (2º clique/retry seguro). */
    pagoEsperado: z.number().finite().nonnegative().max(1e12).optional(),
  }),
  z.object({
    op: z.literal("cancelar"),
    lojaId: z.string().max(120).optional(),
    localKey: z.string().min(1).max(260),
    motivo: z.string().max(2000).optional(),
  }),
])

const deleteQuerySchema = z.object({
  localKey: z.string().min(1).max(260),
  motivo: z.string().max(2000).optional(),
})

// ─── GET ──────────────────────────────────────────────────────────────────────

// ─── PATCH com o Gestor Money LIGADO (motor G004) ─────────────────────────────

const centavosDeReais = (v: number | undefined) => v === undefined ? undefined : String(Math.round(v * 100))
const chaveIdempotencia = z.string().trim().min(1).max(160).regex(/^[^\u0000-\u001f\u007f]+$/)
/** De onde o dinheiro saiu e em que dia (aaaa-mm-dd). Sem eles, valem os do título e o momento atual. */
const origemPagamento = { carteiraId: z.string().trim().min(1).max(191).optional(), dataPagamento: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }
/** Mesmo corpo da #397 + a chave do navegador (obrigatória com o motor) e a forma opcional. */
const patchGestorMoneySchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("liquidar"), lojaId: z.string().max(120).optional(), localKey: z.string().min(1).max(260),
    observacao: z.string().max(2000).optional(), restanteEsperado: z.number().finite().nonnegative().max(1e12).optional(),
    formaPagamento: z.string().max(80).optional(), ...origemPagamento, idempotencyKey: chaveIdempotencia }),
  z.object({ op: z.literal("parcial"), lojaId: z.string().max(120).optional(), localKey: z.string().min(1).max(260),
    valor: z.number().finite().positive("Valor deve ser positivo"), observacao: z.string().max(2000).optional(),
    restanteEsperado: z.number().finite().nonnegative().max(1e12).optional(),
    formaPagamento: z.string().max(80).optional(), ...origemPagamento, idempotencyKey: chaveIdempotencia }),
  z.object({ op: z.literal("estornar"), lojaId: z.string().max(120).optional(), localKey: z.string().min(1).max(260),
    motivo: z.string().max(2000).optional(), pagamentoIndex: z.number().int().nonnegative().max(100_000).optional(),
    pagoEsperado: z.number().finite().nonnegative().max(1e12).optional(), idempotencyKey: chaveIdempotencia }),
])

/** O que o operador lê quando o pagamento, o estorno ou a exclusão é recusado. */
const MENSAGENS_RECUSA: Record<string, string> = {
  conta_obrigatoria: "Escolha de qual conta o dinheiro saiu.",
  conta_indisponivel: "Esta conta não pode ser usada neste pagamento. Escolha outra.",
  forma_pagamento_obrigatoria: "Escolha como a conta foi paga.",
  saldo_conta_insuficiente: "O saldo da conta escolhida não cobre este pagamento. Confira o saldo ou escolha outra conta.",
  data_pagamento_futura: "O dia do pagamento não pode ser depois de hoje.",
  valor_acima_saldo_titulo: "O valor passa do que falta pagar.",
  titulo_alterado: "Esta conta mudou enquanto a tela estava aberta. A lista foi atualizada: confira e tente de novo.",
  titulo_indisponivel: "Esta conta não está mais disponível. Atualize a lista.",
  pagamento_exige_revisao: "Não há pagamento registrado para estornar nesta conta.",
  periodo_fechado: "Período financeiro fechado. Reabra o fechamento para alterar lançamentos.",
  not_found: "Conta não encontrada. Atualize a lista.",
  titulo_estornado: "Esta conta já foi estornada.",
  titulo_pago_nao_cancela_aqui: "Esta conta já foi paga. Estorne o pagamento antes de excluir.",
}

/** Recusa definitiva = 4xx sem efeito que nunca vai passar com a MESMA chave; o navegador descarta a intenção.
 * Acesso negado (pode voltar) e conteúdo divergente (a chave pertence a outro pedido) conservam a intenção. */
function recusaDefinitiva(status: number, code: string) {
  return status >= 400 && status < 500 && code !== "acesso_negado" && code !== "operacao_conteudo_divergente"
}

async function patchPagarGestorMoney(storeId: string, json: unknown, actor: ReturnType<typeof extractAuditoriaActor>): Promise<NextResponse> {
  const parsed = patchGestorMoneySchema.safeParse(json)
  if (!parsed.success) {
    const semChave = typeof json === "object" && json !== null && !("idempotencyKey" in json)
    return NextResponse.json({ ok: false, code: semChave ? "idempotency_obrigatoria" : "validation_error",
      error: semChave ? "Atualize a página: esta operação exige a confirmação segura do navegador." : "Dados inválidos" }, { status: 400 })
  }
  const d = parsed.data, operacaoId = d.idempotencyKey
  try {
    const ctx = await contextoEmpresaOperacao(storeId)
    if (d.op === "estornar") {
      const resultado = await estornarPagamentoHub(ctx, { localKey: d.localKey, chave: operacaoId, motivo: d.motivo,
        pagamentoIndex: d.pagamentoIndex, pagoEsperadoCentavos: centavosDeReais(d.pagoEsperado) })
      void logAuditoriaFinanceira({ storeId, entidade: "pagar", entidadeId: d.localKey, acao: "estornar", actor,
        depois: { localKey: d.localKey, motivo: d.motivo, operacaoId, operacaoFinanceiraId: resultado.operacaoId, valorCentavos: resultado.valorCentavos } })
      return NextResponse.json({ ok: true, op: "estornar", operacaoId, valorEstornado: Number(resultado.valorCentavos) / 100, resultado })
    }
    const forma = d.formaPagamento?.trim().toLowerCase()
    const resultado = await pagarTituloHub(ctx, { localKey: d.localKey, chave: operacaoId, quitar: d.op === "liquidar",
      ...(d.op === "parcial" ? { valorCentavos: centavosDeReais(d.valor) } : {}),
      ...(forma ? { formaPagamento: forma } : {}), ...(d.carteiraId ? { carteiraId: d.carteiraId } : {}),
      ...(d.dataPagamento ? { dataPagamento: d.dataPagamento } : {}), restanteEsperadoCentavos: centavosDeReais(d.restanteEsperado) })
    void logAuditoriaFinanceira({ storeId, entidade: "pagar", entidadeId: d.localKey, acao: "liquidar", actor,
      depois: { localKey: d.localKey, operacaoId, operacaoFinanceiraId: resultado.operacaoId, valorCentavos: resultado.valorCentavos, parcial: d.op === "parcial",
        ...(d.carteiraId ? { carteiraId: d.carteiraId } : {}), ...(forma ? { formaPagamento: forma } : {}), ...(d.dataPagamento ? { dataPagamento: d.dataPagamento } : {}) } })
    return NextResponse.json({ ok: true, op: d.op, operacaoId, valorPago: Number(resultado.valorCentavos) / 100, resultado })
  } catch (e) {
    if (e instanceof OperacaoGastoError) {
      // Contrato da #397 para recusas de estado: `<op>_titulo_alterado`.
      const code = e.code === "titulo_alterado" ? `${d.op}_titulo_alterado` : e.code
      const error = MENSAGENS_RECUSA[e.code] ?? e.message
      return NextResponse.json({ ok: false, error, code, operacaoId, operacaoRejeitada: recusaDefinitiva(e.status, e.code) }, { status: e.status })
    }
    // Falha recuperável (banco, rede, gatilho): a intenção fica no navegador e a MESMA chave é reenviada.
    console.error("[financeiro/pagar PATCH G004]", e instanceof Error ? e.name : "erro")
    return NextResponse.json({ ok: false, error: "Não foi possível confirmar a operação financeira. Reenvie a mesma operação.",
      code: "db_error", operacaoId, operacaoRejeitada: false }, { status: 503 })
  }
}

/** GET com o Gestor Money LIGADO — mesma forma de resposta da main, valores da consulta G005. */
async function getPagarGestorMoney(storeId: string, localKey: string | undefined): Promise<NextResponse> {
  try {
    const q = await consultarFinanceiroEmpresa(storeId, { dataInicio: "1900-01-01", dataFim: diaNoFusoConsulta(new Date()) })
    const linha = (t: (typeof q.pagar)[number]) => ({
      id: t.localKey?.trim() || t.id, localKey: t.localKey, descricao: t.descricao, valor: reaisConsulta(t.valorCentavos),
      vencimento: t.vencimento, status: t.status, ...t.apresentacao,
      pago: reaisConsulta(t.pagoCentavos), restante: reaisConsulta(t.restanteCentavos), categoriaId: t.categoriaId, carteiraId: t.carteiraId,
    })
    if (localKey) {
      const t = q.pagar.find((x) => x.localKey === localKey)
      if (!t) return err("Título não encontrado", "not_found", 404)
      return NextResponse.json({ ok: true, titulo: { ...linha(t), id: t.id } })
    }
    const audit = q.pagar.map((t) => ({
      id: t.id, storeId, localKey: t.localKey ?? t.id, status: t.status, valor: reaisConsulta(t.valorCentavos),
      pago: reaisConsulta(t.pagoCentavos), restante: reaisConsulta(t.restanteCentavos), saldoAberto: reaisConsulta(t.restanteCentavos),
      vencimento: t.vencimento, cliente: t.apresentacao.cliente, fornecedorNome: t.apresentacao.fornecedor,
    }))
    return NextResponse.json({
      ok: true, rows: q.pagar.map(linha), summary: resumoTitulosConsulta(q, "PAGAR"), audit,
      // `motor: "G004"`: o navegador passa a enviar liquidar/parcial/estornar com a chave de idempotência.
      metadata: { source: "server", storeId, generatedAt: q.asOf, base: q.base, versaoCalculo: q.versaoCalculo, criterios: q.criterios, motor: "G004" },
    })
  } catch (e) {
    const erro = erroConsultaFinanceira(e)
    return NextResponse.json(erro.body, { status: erro.status })
  }
}

export async function GET(req: Request) {
  const moduleDenied = await requireModuleApi(req, "finance")
  if (moduleDenied) return moduleDenied

  const storeId = readSid(req)
  if (!storeId) return respostaFinanceiraPrivada(err("Unidade obrigatória", "store_missing", 400))
  const denied = await apiGuardLeituraFinanceira(storeId, undefined, req)
  if (denied) return respostaFinanceiraPrivada(denied)

  const url = new URL(req.url)
  const localKeyParam = url.searchParams.get("localKey")?.trim()

  // Ligado: a lista vem da consulta canônica G005 (pago/restante por alocação estruturada, anomalia
  // legada recusada com 409). Desligado: corpo da main abaixo, sem nenhuma alteração.
  if (gestorMoneyAtivoParaLoja(storeId)) return respostaFinanceiraPrivada(await getPagarGestorMoney(storeId, localKeyParam))

  try {
    await prismaEnsureConnected()

    // Detalhe de um título específico
    if (localKeyParam) {
      const titulo = await prisma.contaPagarTitulo.findUnique({
        where: { ...leituraEmpresaWhere(storeId, {}), storeId_localKey: { storeId, localKey: localKeyParam } },
      })
      if (!titulo) return respostaFinanceiraPrivada(err("Título não encontrado", "not_found", 404))
      return respostaFinanceiraPrivada(NextResponse.json({
        ok: true,
        titulo: {
          id: titulo.id,
          localKey: titulo.localKey,
          descricao: titulo.descricao,
          fornecedor: fornecedorFromPayload(titulo.payload),
          valor: titulo.valor,
          vencimento: titulo.vencimento,
          status: titulo.status,
          categoria: pickStringFromPayload(titulo.payload, "planoContas", "categoria"),
          formaPagamento: pickStringFromPayload(titulo.payload, "formaPagamento"),
          contaBancaria: pickStringFromPayload(titulo.payload, "contaBancaria"),
          observacao: pickStringFromPayload(titulo.payload, "observacoes", "observacao"),
          dataConfirmacao: pickStringFromPayload(titulo.payload, "dataConfirmacao"),
          parcela: parcelaLabelFromPayload(titulo.payload),
          historico: parseHistorico(titulo.payload),
        },
      }))
    }

    // Lista paginada
    const titulos = await prisma.contaPagarTitulo.findMany({
      where: leituraEmpresaWhere(storeId, { storeId }),
      orderBy: { updatedAt: "desc" },
    })

    const rows = titulos.map((t) => ({
      id: (t.localKey?.trim() || t.id) as string,
      descricao: t.descricao,
      fornecedor: fornecedorFromPayload(t.payload),
      valor: t.valor,
      vencimento: t.vencimento,
      status: t.status,
      categoria: pickStringFromPayload(t.payload, "planoContas", "categoria"),
      formaPagamento: pickStringFromPayload(t.payload, "formaPagamento"),
      contaBancaria: pickStringFromPayload(t.payload, "contaBancaria"),
      observacao: pickStringFromPayload(t.payload, "observacoes", "observacao"),
      parcela: parcelaLabelFromPayload(t.payload),
    }))

    return respostaFinanceiraPrivada(NextResponse.json({
      ok: true,
      rows,
      summary: buildContaPagarSummary(titulos),
      audit: buildContaPagarAuditTrail(titulos),
      metadata: { source: "server", storeId, generatedAt: new Date().toISOString() },
    }))
  } catch {
    return respostaFinanceiraPrivada(NextResponse.json({ ok: false, error: "Não foi possível consultar os dados financeiros." }, { status: 503 }))
  }
}

// ─── POST ─────────────────────────────────────────────────────────────────────

export async function POST(req: Request) {
  const moduleDenied = await requireModuleApi(req, "finance")
  if (moduleDenied) return moduleDenied

  let json: unknown
  try { json = await req.json() } catch {
    return err("JSON inválido", "invalid_json", 400)
  }

  const parsed = postSchema.safeParse(json)
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "Dados inválidos", code: "validation_error", issues: parsed.error.flatten() },
      { status: 400 },
    )
  }

  const storeId = readSid(req, true)
  if (!storeId) return err("Unidade obrigatória (x-assistec-loja-id)", "store_missing", 400)
  if (parsed.data.lojaId && parsed.data.lojaId !== storeId) {
    return err("storeId inconsistente (body vs header)", "store_mismatch", 400)
  }

  const deniedPost = await apiGuardFinanceiroEditEnterpriseOrLegacy(storeId)
  if (deniedPost) return deniedPost

  try {
    await prismaEnsureConnected()
    const uuid = crypto.randomUUID()
    const localKey = `pagar:manual:${storeId}:${uuid}`
    const titulo = await upsertContaPagar({
      storeId,
      localKey,
      descricao: parsed.data.descricao,
      valor: parsed.data.valor,
      vencimento: parsed.data.vencimento,
      status: "pendente",
      fornecedorNome: parsed.data.fornecedor,
      numeroDocumento: parsed.data.numeroDocumento,
      payloadPatch: {
        origem: "manual",
        referencia: `CP manual ${uuid}`,
        fornecedorNome: parsed.data.fornecedor,
        planoContas: parsed.data.categoria ?? "Outros",
        categoria: parsed.data.categoria ?? "Outros",
        createdFrom: "financeiro_hub",
        ...(parsed.data.observacao ? { observacoes: parsed.data.observacao } : {}),
        ...(parsed.data.competencia ? { competencia: parsed.data.competencia } : {}),
        ...(parsed.data.centroCusto ? { centroCusto: parsed.data.centroCusto } : {}),
        ...(parsed.data.formaPagamento ? { formaPagamento: parsed.data.formaPagamento } : {}),
        ...(parsed.data.carteiraId ? { carteiraId: parsed.data.carteiraId } : {}),
      },
    })
    void logAuditoriaFinanceira({
      storeId, entidade: "pagar", entidadeId: titulo.id, acao: "criar",
      actor: extractAuditoriaActor(await auth(), req),
      depois: { localKey, descricao: titulo.descricao, fornecedor: parsed.data.fornecedor, valor: titulo.valor, vencimento: titulo.vencimento, categoria: parsed.data.categoria },
    })
    return NextResponse.json({ ok: true, id: titulo.id, localKey }, { status: 201 })
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Falha interna"
    console.error("[financeiro/pagar POST]", msg)
    return err(msg, "db_error", 503)
  }
}

// ─── PATCH ────────────────────────────────────────────────────────────────────

export async function PATCH(req: Request) {
  const moduleDenied = await requireModuleApi(req, "finance")
  if (moduleDenied) return moduleDenied

  let json: unknown
  try { json = await req.json() } catch {
    return err("JSON inválido", "invalid_json", 400)
  }

  const parsed = patchSchema.safeParse(json)
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "Dados inválidos", code: "validation_error", issues: parsed.error.flatten() },
      { status: 400 },
    )
  }

  const storeId = readSid(req, true)
  if (!storeId) return err("Unidade obrigatória (x-assistec-loja-id)", "store_missing", 400)
  if (parsed.data.lojaId && parsed.data.lojaId !== storeId) {
    return err("storeId inconsistente (body vs header)", "store_mismatch", 400)
  }

  const deniedPatch = await apiGuardFinanceiroEditEnterpriseOrLegacy(storeId)
  if (deniedPatch) return deniedPatch

  const session = await auth()
  const userLabel = getOperatorLabelFromSession(session)
  const actor = extractAuditoriaActor(session, req)

  // Gestor Money LIGADO: liquidar/parcial/estornar pelo motor G004, com a chave de idempotência do navegador.
  // Desligado (padrão), nada abaixo muda: o caminho da main/#397 segue intacto. `cancelar` é sempre da main.
  if (gestorMoneyAtivoParaLoja(storeId) && parsed.data.op !== "cancelar") {
    return respostaFinanceiraPrivada(await patchPagarGestorMoney(storeId, json, actor))
  }

  try {
    await prismaEnsureConnected()

    // Bloqueio de período fechado para operações de mutação
    if (["liquidar", "parcial", "estornar"].includes(parsed.data.op)) {
      const lock = await verificarPeriodoFechado(storeId, new Date())
      if (lock.fechado) {
        return err(
          "Período financeiro fechado. Reabra o fechamento para alterar lançamentos.",
          "periodo_fechado",
          409,
        )
      }
    }

    if (parsed.data.op === "liquidar" || parsed.data.op === "parcial" || parsed.data.op === "estornar") {
      // Título TRAVADO (FOR UPDATE) + ledger (CAS) + movimentação + carteira numa ÚNICA
      // transação. Antes a movimentação era gravada depois, fora da transação, com
      // heurísticas de soma (a 2ª parcial menor e o novo pagamento após um estorno ficavam
      // sem saída) e o estorno revertia o líquido inteiro do título, não o pagamento.
      const d = parsed.data
      try {
        const out = await prisma.$transaction(async (tx) => {
          const tituloId = await travarTituloContaPagar(tx, storeId, { localKey: d.localKey })
          if (!tituloId) throw new FalhaPagar("not_found", 422)
          const atual = await tx.contaPagarTitulo.findFirst({ where: { id: tituloId, storeId } })
          if (!atual) throw new FalhaPagar("not_found", 422)

          if (d.op === "estornar") {
            const pagoAntes = sumPagamentosFromHistoricoPayloadContaPagar(atual.payload)
            if (d.pagoEsperado !== undefined && Math.abs(pagoAntes - d.pagoEsperado) > 0.009) {
              throw new FalhaPagar("titulo_alterado", 409)
            }
            const res = await estornarContaPagar({
              storeId, id: tituloId, modo: "ultimo_pagamento", pagamentoIndex: d.pagamentoIndex,
              motivo: d.motivo, userLabel, db: tx,
            })
            if (!res.ok) throw new FalhaPagar(res.reason, STATUS_RECUSA_PAGAR[res.reason] ?? 422)
            const pagoDepois = sumPagamentosFromHistoricoPayloadContaPagar(res.data.payload)
            const valorEstornado = Math.round(Math.max(0, pagoAntes - pagoDepois) * 100) / 100
            const mov =
              valorEstornado > 0.009
                ? await estornarMovimentacaoDePagamentoPagar(tx, { storeId, tituloId, valor: valorEstornado, pagoRestante: pagoDepois, historico: (res.data.payload as { historico?: unknown } | null)?.historico })
                : { valor: 0, divergente: false, movimentacaoId: null }
            return { titulo: res.data, valor: valorEstornado, movimentacao: mov, carteiraId: null as string | null }
          }

          if (d.op === "liquidar" && normalizePagarStatus(atual.status) === PAGAR_STATUS.PAGO) {
            // Contrato anterior: liquidar um título já pago responde ok sem gravar nada.
            return { titulo: atual, valor: 0, movimentacao: null, carteiraId: null as string | null }
          }
          // Saldo REAL em aberto ANTES de quitar (valor − pagamentos já no histórico): a
          // coluna `valor` é BRUTA e não diminui em baixas parciais.
          const abertoAntes = buildContaPagarAuditTrail([atual])[0]?.restante ?? 0
          // Pré-condição do chamador: um retry depois de um pagamento já gravado (resposta
          // perdida, clique duplo) encontra outro saldo e é recusado em vez de pagar de novo.
          if (d.restanteEsperado !== undefined && Math.abs(abertoAntes - d.restanteEsperado) > 0.009) {
            throw new FalhaPagar("titulo_alterado", 409)
          }
          const res =
            d.op === "liquidar"
              ? await liquidarContaPagar({ storeId, id: tituloId, observacao: d.observacao, userLabel, db: tx })
              : await registrarPagamentoParcialContaPagar({ storeId, id: tituloId, valorPago: d.valor, observacao: d.observacao, userLabel, db: tx })
          if (!res.ok) throw new FalhaPagar(res.reason, STATUS_RECUSA_PAGAR[res.reason] ?? 422)
          const valor = d.op === "liquidar" ? abertoAntes : d.valor
          const carteiraId = await resolveCarteiraIdFromPayload(res.data.payload, storeId, tx)
          const mov = await createMovimentacaoSaidaFromPagar(
            { id: res.data.id, storeId: res.data.storeId, descricao: res.data.descricao },
            valor,
            { parcial: d.op === "parcial", carteiraId, db: tx, idempotenciaDoChamador: true },
          )
          // Escrita financeira NÃO é best-effort: sem saída, o pagamento não vale.
          if (!mov.ok) throw new FalhaPagar("movimentacao_financeira_falhou", 503)
          return { titulo: res.data, valor, movimentacao: mov, carteiraId }
        }, { maxWait: 5_000, timeout: 15_000 })

        if (out.valor > 0) {
          void logAuditoriaFinanceira({
            storeId, entidade: "pagar", entidadeId: out.titulo.id, acao: d.op === "estornar" ? "estornar" : "liquidar", actor,
            depois:
              d.op === "estornar"
                ? { localKey: d.localKey, motivo: d.motivo, valorEstornado: out.valor, movimentacao: out.movimentacao }
                : { localKey: d.localKey, valor: out.valor, ...(d.op === "parcial" ? { parcial: true } : {}), carteiraId: out.carteiraId },
          })
        }
        return NextResponse.json(
          d.op === "estornar" ? { ok: true, op: d.op, valorEstornado: out.valor } : { ok: true, op: d.op, valorPago: out.valor },
        )
      } catch (e) {
        if (e instanceof FalhaPagar) return err(e.reason, `${d.op}_${e.reason}`, e.status)
        throw e
      }
    }

    // cancelar — não gera movimentação nova
    const res = await cancelContaPagar({ storeId, localKey: parsed.data.localKey, motivo: parsed.data.motivo, userLabel })
    if (!res.ok) return err(MENSAGENS_RECUSA[res.reason] ?? res.reason, `cancelar_${res.reason}`, 422)
    void logAuditoriaFinanceira({
      storeId, entidade: "pagar", entidadeId: res.data.id, acao: "cancelar", actor,
      depois: { localKey: parsed.data.localKey, motivo: parsed.data.motivo },
    })
    return NextResponse.json({ ok: true, op: "cancelar" })
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Falha interna"
    console.error("[financeiro/pagar PATCH]", msg)
    return err(msg, "db_error", 503)
  }
}

// ─── DELETE ───────────────────────────────────────────────────────────────────
// Cancelamento seguro — não destrói dados, apenas muda status para "cancelado".

export async function DELETE(req: Request) {
  const moduleDenied = await requireModuleApi(req, "finance")
  if (moduleDenied) return moduleDenied

  const storeId = readSid(req, true)
  if (!storeId) return err("Unidade obrigatória (x-assistec-loja-id)", "store_missing", 400)

  const url = new URL(req.url)
  const localKeyParam = url.searchParams.get("localKey")?.trim()
  const motivoParam = url.searchParams.get("motivo")?.trim()

  const body = deleteQuerySchema.safeParse({
    localKey: localKeyParam,
    motivo: motivoParam || undefined,
  })
  if (!body.success) return err("localKey obrigatório via query ?localKey=", "missing_localKey", 400)

  const denied = await apiGuardFinanceiroEditEnterpriseOrLegacy(storeId)
  if (denied) return denied

  const sessionDel = await auth()
  const userLabel = getOperatorLabelFromSession(sessionDel)
  const actorDel = extractAuditoriaActor(sessionDel, req)

  try {
    await prismaEnsureConnected()
    const res = await cancelContaPagar({ storeId, localKey: body.data.localKey, motivo: body.data.motivo, userLabel })
    if (!res.ok) return err(res.reason, `cancel_${res.reason}`, 422)
    void logAuditoriaFinanceira({
      storeId, entidade: "pagar", entidadeId: res.data.id, acao: "cancelar", actor: actorDel,
      depois: { localKey: body.data.localKey, motivo: body.data.motivo, via: "DELETE" },
    })
    return NextResponse.json({ ok: true, action: "cancelled" })
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Falha interna"
    console.error("[financeiro/pagar DELETE]", msg)
    return err(msg, "db_error", 503)
  }
}
