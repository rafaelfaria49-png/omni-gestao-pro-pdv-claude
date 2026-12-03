/**
 * Assistência → compra (OMNI-COMMERCIAL-ENTERPRISE-EVOLUTION-001 · VC-08a):
 * "o cliente desiste do reparo e vende o aparelho para a loja".
 *
 * - Lê a OS REAL da loja (`ordens_servico`, payload V3/V4) sob a trava canônica da OS
 *   (`lerOSTravadaV3`, mesma ordem de travas dos writers: OS → aparelhos/produtos). A OS NÃO é
 *   escrita: histórico, timeline e documentos ficam intactos (não há writer auditado de nota de
 *   timeline para este evento; o vínculo vive no protocolo de aquisição e no evento do aparelho).
 * - Exige consentimento explícito do cliente e o documento (CPF/CNPJ) de quem vende.
 * - Pré-preenche marca/modelo/cor e IMEI/série a partir da OS (`provaEntradaV3.identificacao`, com o
 *   fallback canônico `equipamento.numeroSerie`). Nada é inventado: sem identificador válido na OS →
 *   `identificacaoPendente` (a unidade nunca é liberada para venda sem IMEI/série — `liberarTx`).
 * - Usa o fluxo EXISTENTE `criarAquisicao` (tipo `compra_cliente`, status `aguardando_aprovacao`):
 *   nenhuma transferência automática de propriedade; aprovação, título a pagar e estoque seguem o
 *   fluxo de Aquisições. A criação e o vínculo acontecem na MESMA transação (o serviço roda sobre o
 *   `tx` desta operação), então não existe aquisição sem vínculo nem vínculo sem aquisição.
 * - Idempotente por `operationId` (evento `os_aquisicao`, chave única por loja). Uma segunda
 *   aquisição para a mesma OS é recusada enquanto houver uma aguardando aprovação ou confirmada.
 */
import type { Prisma } from "@/generated/prisma"
import { prisma } from "@/lib/prisma"
import { lerOSTravadaV3 } from "@/lib/operacoes-v3/os-payload-lock"
import { lerProvaEntradaV3 } from "@/lib/operacoes-v3/prova-entrada-model"
import { validateImei, normalizeSerial } from "@/lib/aparelhos/imei"
import { maskDocumento, sha256Json } from "@/lib/aparelhos/sale-hook-shared"
import {
  AparelhoFailError, criarAquisicao, fail, runAparelhoTx, type AparelhoCtx, type Fail,
} from "@/lib/aparelhos/service"

type Db = typeof prisma

const OPERATION_ID = /^[A-Za-z0-9_-]{8,100}$/
const SERIAL_OK = /^[A-Z0-9/-]{1,64}$/
/** Aquisições que ainda "ocupam" a OS (recusada/cancelada liberam nova tentativa). */
const AQUISICAO_ATIVA = ["aguardando_aprovacao", "confirmada"] as const

const s = (v: unknown, max = 120) => (typeof v === "string" ? v.trim().slice(0, max) : "")

export function chaveOsAquisicao(osId: string, operationId: string): string {
  return `os-aquisicao:${osId}:${operationId}`
}

export type IdentificacaoDaOS = {
  marca: string
  modelo: string
  cor: string
  imei1: string | null
  serial: string | null
  identificacaoPendente: boolean
  fonte: "imei" | "serial" | "nenhuma"
}

/**
 * Identificação do aparelho a partir do payload da OS (puro). IMEI só quando passa no Luhn;
 * série só quando tem formato aceito pelo cadastro de aparelhos. Nunca inventa valor.
 */
export function identificacaoDaOS(payload: unknown): IdentificacaoDaOS {
  const os = (payload && typeof payload === "object" ? payload : {}) as Parameters<typeof lerProvaEntradaV3>[0] & {
    equipamento?: { marca?: unknown; modelo?: unknown }
  }
  const ident = lerProvaEntradaV3(os).identificacao
  const marca = s(os?.equipamento?.marca, 60)
  const modelo = s(ident.modelo, 80) || s(os?.equipamento?.modelo, 80)
  const cor = s(ident.cor, 40)
  const imeiCheck = ident.imei ? validateImei(ident.imei) : null
  const imei1 = imeiCheck?.ok ? imeiCheck.imei : null
  // Série explícita; senão o `numeroSerie` legado que não é IMEI válido mas tem formato de série.
  const candidatoSerie = normalizeSerial(ident.serial) || (!imei1 ? normalizeSerial(ident.imei) : "")
  const serial = candidatoSerie && SERIAL_OK.test(candidatoSerie) && !/^\d{15}$/.test(candidatoSerie) ? candidatoSerie : null
  const fonte = imei1 ? "imei" : serial ? "serial" : "nenhuma"
  return { marca, modelo, cor, imei1, serial, identificacaoPendente: !imei1 && !serial, fonte }
}

export type OsAquisicaoOk = {
  ok: true
  replay?: true
  aquisicao: { id: string; protocolo: string; status: string }
  aparelho: { id: string; codigoInterno: string }
  os: { id: string; codigo: string }
  identificacao: IdentificacaoDaOS["fonte"]
  identificacaoPendente: boolean
}

/** Adaptador: roda o serviço canônico de aquisição DENTRO da transação desta operação. */
function dbNaTransacao(tx: Prisma.TransactionClient): Db {
  return { $transaction: (fn: (t: Prisma.TransactionClient) => Promise<unknown>) => fn(tx) } as unknown as Db
}

export async function adquirirAparelhoDaOS(ctx: AparelhoCtx, osIdRaw: string, raw: unknown, db: Db = prisma): Promise<OsAquisicaoOk | Fail> {
  if (!ctx.perms.comprarDeCliente) return fail(403, "SEM_PERMISSAO", "Sem permissão para registrar compra de aparelhos.")
  const osId = s(osIdRaw, 64)
  if (!osId) return fail(400, "VALIDACAO", "OS inválida.")
  const r = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>
  const operationId = s(r.operationId, 100)
  if (!OPERATION_ID.test(operationId)) return fail(400, "OPERACAO_INVALIDA", "operationId inválido (8–100 caracteres A-Z, 0-9, _ ou -).", "operationId")
  if (r.consentimentoCliente !== true) {
    return fail(400, "CONSENTIMENTO_OBRIGATORIO", "Confirme que o cliente desistiu do reparo e consente em vender o aparelho para a loja.", "consentimentoCliente")
  }
  const vendedorDocumento = s(r.vendedorDocumento, 20).replace(/\D/g, "")
  if (vendedorDocumento.length !== 11 && vendedorDocumento.length !== 14) {
    return fail(400, "DOCUMENTO_VENDEDOR", "Informe o CPF ou CNPJ de quem está vendendo o aparelho.", "vendedorDocumento")
  }
  const key = chaveOsAquisicao(osId, operationId)
  const hash = sha256Json(["os-aquisicao", ctx.storeId, osId, operationId, vendedorDocumento, {
    condicao: r.condicao ?? null, valorTotal: r.valorTotal ?? null, formaPagamento: r.formaPagamento ?? null,
    documentoOrigemTipo: r.documentoOrigemTipo ?? null, documentoOrigemNumero: r.documentoOrigemNumero ?? null,
  }])

  return runAparelhoTx(async (tx) => {
    // Trava canônica da OS (loja + id): serializa tentativas para a mesma OS. Somente leitura.
    const os = await lerOSTravadaV3(tx, ctx.storeId, osId)
    if (!os) throw new AparelhoFailError(fail(404, "OS_NAO_ENCONTRADA", "OS não encontrada nesta loja."))

    const anterior = await tx.aparelhoEvento.findUnique({ where: { storeId_idempotencyKey: { storeId: ctx.storeId, idempotencyKey: key } } })
    if (anterior) {
      const d = (anterior.dados ?? {}) as { payloadHash?: string; aquisicaoId?: string; identificacao?: IdentificacaoDaOS["fonte"]; identificacaoPendente?: boolean; osCodigo?: string }
      if (d.payloadHash !== hash) throw new AparelhoFailError(fail(409, "OPERACAO_REUTILIZADA", "Este operationId já foi usado com outros dados."))
      const aq = await tx.aparelhoAquisicao.findFirst({ where: { id: d.aquisicaoId ?? "", storeId: ctx.storeId }, select: { id: true, protocolo: true, status: true } })
      const un = await tx.aparelhoFisico.findFirst({ where: { id: anterior.aparelhoId, storeId: ctx.storeId }, select: { id: true, codigoInterno: true } })
      if (!aq || !un) throw new AparelhoFailError(fail(409, "CONFLITO", "Vínculo da OS sem aquisição correspondente. Procure o administrador."))
      return {
        ok: true as const, replay: true as const, aquisicao: aq, aparelho: un, os: { id: osId, codigo: d.osCodigo ?? "" },
        identificacao: d.identificacao ?? "nenhuma", identificacaoPendente: d.identificacaoPendente === true,
      }
    }

    if (!os.payloadValido) throw new AparelhoFailError(fail(422, "OS_SEM_DADOS", "OS sem dados compatíveis para identificar o aparelho."))
    const payload = os.payload as Record<string, unknown> & { storeId?: unknown; codigo?: unknown; status?: unknown; clienteId?: unknown; cliente?: { nome?: unknown } }
    if (payload.storeId !== undefined && payload.storeId !== ctx.storeId) {
      throw new AparelhoFailError(fail(409, "OS_IDENTIDADE_DIVERGENTE", "Identidade persistida da OS divergente. Reconcilie o cadastro antes."))
    }
    const osCodigo = s(payload.codigo, 40) || s(os.numero, 40)

    // Uma aquisição ativa por OS (recusada/cancelada liberam nova tentativa).
    const vinculos = await tx.aparelhoEvento.findMany({
      where: { storeId: ctx.storeId, tipo: "os_aquisicao", dados: { path: ["osId"], equals: osId } },
      select: { dados: true },
    })
    const ids = vinculos.map((v) => String((v.dados as { aquisicaoId?: unknown } | null)?.aquisicaoId ?? "")).filter(Boolean)
    if (ids.length) {
      const ativa = await tx.aparelhoAquisicao.findFirst({
        where: { storeId: ctx.storeId, id: { in: ids }, status: { in: [...AQUISICAO_ATIVA] } },
        select: { protocolo: true, status: true },
      })
      if (ativa) {
        throw new AparelhoFailError(fail(409, "OS_AQUISICAO_EXISTENTE", `Esta OS já tem a aquisição ${ativa.protocolo} (${ativa.status === "confirmada" ? "confirmada" : "aguardando aprovação"}).`))
      }
    }

    const ident = identificacaoDaOS(payload)
    const marca = ident.marca || s(r.marca, 60)
    const modelo = ident.modelo || s(r.modelo, 80)
    const clienteIdOS = s(payload.clienteId, 64)
    const cliente = clienteIdOS
      ? await tx.cliente.findFirst({ where: { id: clienteIdOS, storeId: ctx.storeId }, select: { id: true, name: true } })
      : null
    const vendedorNome = s(r.vendedorNome, 120) || s(cliente?.name, 120) || s(payload.cliente?.nome, 120)
    const vinculoTexto = `Origem: OS ${osCodigo || osId} (id ${osId}) — cliente desistiu do reparo e vendeu o aparelho à loja (consentimento registrado por ${ctx.actorLabel}).`
    const extra = s(r.observacoes, 600)
    const valor = r.valorTotal

    const criada = await criarAquisicao(ctx, {
      tipo: "compra_cliente",
      ...(cliente ? { clienteId: cliente.id } : {}),
      vendedorNome, vendedorDocumento,
      documentoOrigemTipo: r.documentoOrigemTipo, documentoOrigemNumero: r.documentoOrigemNumero,
      formaPagamento: r.formaPagamento, valorTotal: valor,
      observacoes: extra ? `${vinculoTexto}\n${extra}` : vinculoTexto,
      aparelhos: [{
        marca, modelo, cor: ident.cor || s(r.cor, 40), armazenamento: s(r.armazenamento, 20), condicao: r.condicao,
        imei1: ident.imei1 ?? "", serial: ident.serial ?? "", identificacaoPendente: ident.identificacaoPendente,
        custoAquisicao: valor, estadoFisico: s(r.estadoFisico, 300),
        observacoes: `Recebido pela OS ${osCodigo || osId}.`,
      }],
    }, dbNaTransacao(tx))
    if (!criada.ok) throw new AparelhoFailError(criada as Fail)
    const unidade = criada.aparelhos[0]

    await tx.aparelhoEvento.create({
      data: {
        storeId: ctx.storeId, aparelhoId: unidade.id, tipo: "os_aquisicao", deStatus: null, paraStatus: "em_avaliacao",
        operador: ctx.actorLabel, idempotencyKey: key,
        dados: {
          osId, osCodigo, osStatus: s(payload.status, 40), aquisicaoId: criada.aquisicao.id, protocolo: criada.aquisicao.protocolo,
          operationId, payloadHash: hash, consentimentoCliente: true, consentidoEm: new Date().toISOString(),
          vendedorDocMascarado: maskDocumento(vendedorDocumento),
          identificacao: ident.fonte, identificacaoPendente: ident.identificacaoPendente,
        } as Prisma.InputJsonValue,
      },
    })
    return {
      ok: true as const, aquisicao: criada.aquisicao, aparelho: unidade, os: { id: osId, codigo: osCodigo },
      identificacao: ident.fonte, identificacaoPendente: ident.identificacaoPendente,
    }
  }, db)
}
