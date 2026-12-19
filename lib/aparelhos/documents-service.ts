/**
 * Emissão/reimpressão de documentos de aparelhos. Somente leitura do snapshot +
 * contador de emissões: NUNCA cria venda, garantia ou movimento de estoque.
 */
import { prisma } from "@/lib/prisma"
import { fail, registrarEmissaoDocumento, titulosDasAquisicoes, type AparelhoCtx, type Fail } from "./service"
import { situacaoPagamento } from "./financeiro"
import {
  pagamentosDoPayload, renderComprovanteVenda, renderComprovanteVendaUnico, renderProtocoloAquisicao, renderTermoEntrega, renderTermoGarantia,
  type ComprovanteVendaDoc, type DocFormato, type DocTipo, type GarantiaSnapshot,
} from "./documents"
import { maskDocumento, sha256Json } from "./sale-hook-shared"
import { linhasComPendencia } from "./pendencia-imei"
import { getPoliticaTx } from "./policy"
import { buildGarantiaSnapshot } from "./snapshot"
import { calcularGarantia, isDateKey, localDateKey, validateContratualDias } from "./warranty"
import { sanitizeAcessorios, resumoChecklist, sanitizeChecklist } from "./checklist"
import { APARELHO_CONDICAO_LABEL, type AparelhoCondicao } from "./lifecycle"
import { formatImei } from "./imei"

type Db = typeof prisma
type Html = { ok: true; html: string; emissoes: number }

export function parseFormato(v: unknown): DocFormato | null {
  return v === "a4" || v === "80mm" ? v : null
}

export async function documentoDaVenda(ctx: AparelhoCtx, aparelhoVendaId: string, tipo: DocTipo, formato: DocFormato, db: Db = prisma): Promise<Html | Fail> {
  if (!ctx.perms.reimprimir) return fail(403, "SEM_PERMISSAO", "Sem permissão para emitir documentos.")
  if (tipo === "protocolo_aquisicao") return fail(400, "VALIDACAO", "Tipo inválido para venda.")
  const av = await db.aparelhoVenda.findFirst({
    where: { id: aparelhoVendaId, storeId: ctx.storeId },
    select: { id: true, status: true, aparelhoId: true, vendaId: true, snapshot: true, snapshotHash: true, venda: { select: { payload: true, status: true } } },
  })
  if (!av) return fail(404, "NAO_ENCONTRADO", "Garantia não encontrada nesta loja.")
  const snap = av.snapshot as unknown as GarantiaSnapshot
  // Reimpressão histórica continua possível, mas nunca parece válida depois de cancelada/recomprada.
  const aviso = av.status === "ativa" ? false
    : `SEM EFEITO — garantia ${av.status === "cancelada" ? "cancelada com a venda" : av.status === "recomprada" ? "encerrada: a loja recomprou o aparelho" : av.status}. Segunda via apenas para consulta.`
  // Comprovante é ÚNICO por venda (todos os itens; pagamentos uma vez só), seja qual for o aparelho.
  const comprovante = tipo === "comprovante_venda" ? await montarComprovanteVenda(ctx, { id: av.vendaId }, db) : null
  if (comprovante && !comprovante.ok) return comprovante
  const extras = { cortesias: cortesiasDoAparelho(av.venda.payload, indiceDaLinhaDoAparelho(av.venda.payload, av.aparelhoId)) }
  const html =
    tipo === "termo_garantia" ? renderTermoGarantia(snap, formato, aviso, extras)
      : tipo === "termo_entrega" ? renderTermoEntrega(snap, formato, aviso, extras)
        : renderComprovanteVendaUnico(comprovante!.doc, formato, comprovante!.aviso)
  const reg = await registrarEmissaoDocumento(ctx, { tipo, formato, aparelhoVendaId: av.id, conteudoHash: av.snapshotHash }, db)
  return { ok: true, html, emissoes: reg.emissoes }
}

export async function documentoDaAquisicao(ctx: AparelhoCtx, aquisicaoId: string, formato: DocFormato, db: Db = prisma): Promise<Html | Fail> {
  if (!ctx.perms.comprarDeCliente && !ctx.perms.aprovarAquisicao) return fail(403, "SEM_PERMISSAO", "Sem permissão para emitir protocolo de aquisição.")
  const aq = await db.aparelhoAquisicao.findFirst({
    where: { id: aquisicaoId, storeId: ctx.storeId },
    include: { aparelhos: true, cliente: { select: { name: true } }, fornecedor: { select: { name: true } }, store: { select: { name: true, cnpj: true, phone: true } } },
  })
  if (!aq) return fail(404, "NAO_ENCONTRADO", "Aquisição não encontrada nesta loja.")
  // Protocolo traz IMEI completo e o nome do vendedor: só quem registrou ou quem aprova.
  if (!ctx.perms.aprovarAquisicao && aq.createdBy !== ctx.actorId) return fail(403, "SEM_PERMISSAO", "Protocolo disponível para quem registrou a compra ou para o gerente.")
  const origemLabel: Record<string, string> = { declaracao_procedencia: "Declaração de procedência", nota_fiscal: "Nota fiscal", recibo: "Recibo", outro: "Outro documento" }
  const doc = {
    protocolo: aq.protocolo, tipo: aq.tipo, status: aq.status, dataKey: localDateKey(aq.createdAt),
    loja: { nome: aq.store.name, cnpj: aq.store.cnpj, telefone: aq.store.phone },
    vendedor: { nome: aq.cliente?.name || aq.vendedorNome || aq.fornecedor?.name || "", documentoMascarado: aq.vendedorDocMascarado },
    documentoOrigem: `${origemLabel[aq.documentoOrigemTipo] ?? aq.documentoOrigemTipo}${aq.documentoOrigemNumero ? ` nº ${aq.documentoOrigemNumero}` : ""}`,
    valorTotal: aq.valorTotal, formaPagamento: aq.formaPagamento,
    pagamentoStatus: situacaoPagamento(aq, (await titulosDasAquisicoes(db, ctx.storeId, [aq.id])).get(aq.id)),
    aparelhos: aq.aparelhos.map((u) => {
      const r = resumoChecklist(sanitizeChecklist(u.checklist))
      return {
        codigoInterno: u.codigoInterno,
        descricao: [u.marca, u.modelo, u.armazenamento, u.cor].filter(Boolean).join(" "),
        imei1: u.imei1 ? formatImei(u.imei1) : "", imei2: u.imei2 ? formatImei(u.imei2) : "", serial: u.serial ?? "",
        condicao: APARELHO_CONDICAO_LABEL[u.condicao as AparelhoCondicao] ?? u.condicao,
        checklist: `${r.aprovados} aprovados, ${r.falhas} com falha, ${r.naoTestados} não testados, ${r.naoAplicaveis} não se aplicam`,
      }
    }),
    observacoes: aq.observacoes,
  }
  const html = renderProtocoloAquisicao(doc, formato)
  const reg = await registrarEmissaoDocumento(ctx, { tipo: "protocolo_aquisicao", formato, aquisicaoId: aq.id, conteudoHash: sha256Json(doc) }, db)
  return { ok: true, html, emissoes: reg.emissoes }
}

/** Prévia ANTES da confirmação: marcada como RASCUNHO, sem número real, sem gravar nada. */
export async function previaTermo(ctx: AparelhoCtx, raw: unknown, db: Db = prisma): Promise<{ ok: true; html: string } | Fail> {
  if (!ctx.perms.vender) return fail(403, "SEM_PERMISSAO", "Sem permissão para vender aparelhos.")
  const r = (raw ?? {}) as Record<string, unknown>
  const aparelhoId = typeof r.aparelhoId === "string" ? r.aparelhoId : ""
  const tipo = r.tipo === "comprovante_venda" || r.tipo === "termo_entrega" ? r.tipo : "termo_garantia"
  const num = (v: unknown) => (typeof v === "string" && v.trim() ? Number(v) : v)
  r.contratualDias = num(r.contratualDias)
  if (typeof r.acessoriosEntregues === "string") { try { r.acessoriosEntregues = JSON.parse(r.acessoriosEntregues) } catch { r.acessoriosEntregues = undefined } }
  const formato = parseFormato(r.formato) ?? "a4"
  // Prévia só de unidade vendável (não serve para ler IMEI de qualquer aparelho da loja).
  const unit = await db.aparelhoFisico.findFirst({ where: { id: aparelhoId, storeId: ctx.storeId, status: { in: ["disponivel", "reservado"] } } })
  if (!unit) return fail(404, "NAO_ENCONTRADO", "Aparelho não disponível para venda nesta loja.")
  const politica = await db.$transaction((tx) => getPoliticaTx(tx, ctx.storeId))
  const contratual = validateContratualDias(r.contratualDias, politica.contratualMaxDias)
  if (!contratual.ok) return fail(400, contratual.code, contratual.message)
  const hoje = localDateKey(new Date())
  const dataEntrega = typeof r.dataEntrega === "string" && isDateKey(r.dataEntrega) && r.dataEntrega >= hoje ? r.dataEntrega : hoje
  const clienteId = typeof r.clienteId === "string" ? r.clienteId : ""
  const cliente = clienteId ? await db.cliente.findFirst({ where: { id: clienteId, storeId: ctx.storeId }, select: { name: true, document: true, phone: true } }) : null
  const [store, settings] = await Promise.all([
    db.store.findUnique({ where: { id: ctx.storeId }, select: { name: true, cnpj: true, phone: true, address: true } }),
    db.storeSettings.findUnique({ where: { storeId: ctx.storeId }, select: { contactEmail: true, contactWhatsapp: true } }),
  ])
  const preco = typeof r.preco === "number" && Number.isFinite(r.preco) ? r.preco : unit.precoVenda
  const snap = buildGarantiaSnapshot({
    numeroGarantia: "RASCUNHO", store, settings,
    cliente: cliente ?? { name: "Cliente não selecionado", document: "", phone: "" },
    unit, pedidoId: "Venda não confirmada", dataVendaKey: hoje, preco, operador: ctx.actorLabel,
    garantia: calcularGarantia(dataEntrega, contratual.dias), politica,
    acessoriosEntregues: sanitizeAcessorios(r.acessoriosEntregues ?? unit.acessorios), observacoes: typeof r.observacoes === "string" ? r.observacoes.slice(0, 500) : "",
  })
  const html = tipo === "termo_entrega" ? renderTermoEntrega(snap, formato, true)
    : tipo === "comprovante_venda" ? renderComprovanteVenda(snap, [], formato, true)
      : renderTermoGarantia(snap, formato, true)
  return { ok: true, html }
}

/** Documentos emitidos por venda (para reimprimir no pós-venda), incluindo aparelhos sem IMEI. */
export async function garantiasDaVenda(ctx: AparelhoCtx, ref: { vendaId?: string; pedidoId?: string }, db: Db = prisma) {
  if (!ref.vendaId && !ref.pedidoId) return fail(400, "VALIDACAO", "Informe a venda.")
  const itens = await db.aparelhoVenda.findMany({
    where: { storeId: ctx.storeId, ...(ref.vendaId ? { vendaId: ref.vendaId } : { pedidoId: ref.pedidoId }) },
    select: { id: true, numeroGarantia: true, pedidoId: true, status: true, coberturaFim: true, contratualDias: true, aparelho: { select: { marca: true, modelo: true, armazenamento: true } } },
  })
  const venda = await db.venda.findFirst({ where: { storeId: ctx.storeId, ...(ref.vendaId ? { id: ref.vendaId } : { pedidoId: ref.pedidoId }) }, select: { pedidoId: true, payload: true } })
  const pendentes = venda
    ? linhasComPendencia(venda.payload)
      .filter((p) => !p.pendencia.identificadoEm)
      .map((p) => ({ lineIndex: p.index, nome: String(p.line.name ?? "Aparelho"), numeroGarantia: p.pendencia.garantia?.numeroGarantia ?? null, contratualDias: p.pendencia.garantia?.contratualDias ?? null, coberturaFim: p.pendencia.garantia?.coberturaFim ?? null }))
    : []
  return { ok: true as const, pedidoId: venda?.pedidoId ?? ref.pedidoId ?? null, itens, pendentes }
}

// ─── PDV-APARELHO-IMEI-OPCIONAL-001: comprovante único + termos do aparelho sem IMEI ───────────

type Rec = Record<string, unknown>
const isRec = (v: unknown): v is Rec => !!v && typeof v === "object" && !Array.isArray(v)
const linhasDe = (payload: unknown): Rec[] => (isRec(payload) && Array.isArray(payload.lines) ? (payload.lines as unknown[]).map((l) => (isRec(l) ? l : {})) : [])

function indiceDaLinhaDoAparelho(payload: unknown, aparelhoId: string): number {
  return linhasDe(payload).findIndex((l) => isRec(l.deviceSale) && l.deviceSale.aparelhoId === aparelhoId)
}

/** Cortesias (brindes) vinculadas ao aparelho da linha `indice` — "2× Capa", "Película". */
export function cortesiasDoAparelho(payload: unknown, indice: number): string[] {
  if (indice < 0 || !isRec(payload) || !isRec(payload.comercial) || !Array.isArray(payload.comercial.brindes)) return []
  const lines = linhasDe(payload)
  return (payload.comercial.brindes as unknown[])
    .filter((b): b is Rec => isRec(b) && b.aparelhoLineIndex === indice && typeof b.lineIndex === "number")
    .map((b) => {
      const l = lines[b.lineIndex as number] ?? {}
      const q = Number(l.quantity) || 1
      return `${q > 1 ? `${q}× ` : ""}${String(l.name ?? "Item")}`
    })
}

const VENDA_DOC_SELECT = { id: true, pedidoId: true, at: true, status: true, clienteId: true, clienteNome: true, payload: true } as const

async function montarComprovanteVenda(ctx: AparelhoCtx, ref: { id?: string; pedidoId?: string }, db: Db) {
  const venda = await db.venda.findFirst({ where: { storeId: ctx.storeId, ...(ref.id ? { id: ref.id } : { pedidoId: ref.pedidoId }) }, select: VENDA_DOC_SELECT })
  if (!venda) return fail(404, "NAO_ENCONTRADO", "Venda não encontrada nesta loja.")
  const [store, cliente, avs] = await Promise.all([
    db.store.findUnique({ where: { id: ctx.storeId }, select: { name: true, cnpj: true, phone: true, address: true } }),
    venda.clienteId ? db.cliente.findFirst({ where: { id: venda.clienteId, storeId: ctx.storeId }, select: { name: true, document: true } }) : null,
    db.aparelhoVenda.findMany({ where: { storeId: ctx.storeId, vendaId: venda.id }, select: { aparelhoId: true, numeroGarantia: true, legalDias: true, contratualDias: true, coberturaFim: true, snapshot: true } }),
  ])
  const payload = venda.payload
  const lines = linhasDe(payload)
  const brindeIdx = new Set(isRec(payload) && isRec(payload.comercial) && Array.isArray(payload.comercial.brindes)
    ? (payload.comercial.brindes as unknown[]).filter(isRec).map((b) => b.lineIndex as number) : [])
  const pendentes = new Map(linhasComPendencia(payload).map((p) => [p.index, p.pendencia]))
  const avPorAparelho = new Map(avs.map((a) => [a.aparelhoId, a]))
  let operador = ""
  const itens: ComprovanteVendaDoc["itens"] = lines.map((l, idx) => {
    const quantidade = Number(l.quantity) || 1
    const valor = typeof l.lineTotal === "number" ? l.lineTotal : (Number(l.unitPrice) || 0) * quantidade
    const base = { nome: String(l.name ?? "Item"), quantidade, valor, ...(brindeIdx.has(idx) ? { brinde: true } : {}) }
    const ds = isRec(l.deviceSale) && typeof l.deviceSale.aparelhoId === "string" ? l.deviceSale.aparelhoId : null
    const av = ds ? avPorAparelho.get(ds) : undefined
    if (av) {
      const snap = av.snapshot as unknown as GarantiaSnapshot
      operador ||= snap.venda.operador
      return { ...base, aparelho: { numeroGarantia: av.numeroGarantia, imei: snap.aparelho.imei1 || snap.aparelho.serial, legalDias: av.legalDias, contratualDias: av.contratualDias, coberturaFim: localDateKey(av.coberturaFim), cortesias: cortesiasDoAparelho(payload, idx) } }
    }
    const p = pendentes.get(idx)
    if (p) {
      operador ||= p.operador
      return { ...base, aparelho: { numeroGarantia: p.garantia?.numeroGarantia ?? null, imei: "", legalDias: 90, contratualDias: p.garantia?.contratualDias ?? 0, coberturaFim: p.garantia?.coberturaFim ?? null, cortesias: cortesiasDoAparelho(payload, idx) } }
    }
    return base
  })
  const total = isRec(payload) && typeof payload.total === "number" ? payload.total : itens.reduce((s, i) => s + (i.brinde ? 0 : i.valor), 0)
  const doc: ComprovanteVendaDoc = {
    loja: { nome: store?.name ?? "", cnpj: store?.cnpj ?? "", telefone: store?.phone ?? "", endereco: store?.address ?? null },
    cliente: { nome: cliente?.name ?? venda.clienteNome ?? "Consumidor", documentoMascarado: cliente ? maskDocumento(cliente.document) : "" },
    pedidoId: venda.pedidoId, dataVenda: localDateKey(venda.at), operador, itens, total, pagamentos: pagamentosDoPayload(payload),
  }
  const aviso = venda.status === "cancelada" || venda.status === "devolvida" ? `SEM EFEITO — venda ${venda.status}. Segunda via apenas para consulta.` : false
  return { ok: true as const, doc, aviso }
}

/** Comprovante único pelo número da venda (sem precisar de garantia emitida). */
export async function comprovanteDaVenda(ctx: AparelhoCtx, pedidoId: string, formato: DocFormato, db: Db = prisma): Promise<Html | Fail> {
  if (!ctx.perms.reimprimir) return fail(403, "SEM_PERMISSAO", "Sem permissão para emitir documentos.")
  const r = await montarComprovanteVenda(ctx, { pedidoId }, db)
  if (!r.ok) return r
  return { ok: true, html: renderComprovanteVendaUnico(r.doc, formato, r.aviso), emissoes: 0 }
}

/**
 * Termo (garantia/entrega) do aparelho vendido SEM IMEI, emitido logo após a venda a partir da
 * garantia reservada. Se a linha já foi identificada, devolve o termo definitivo (mesmo número).
 */
export async function documentoAparelhoPendente(ctx: AparelhoCtx, pedidoId: string, lineIndex: number, tipo: DocTipo, formato: DocFormato, db: Db = prisma): Promise<Html | Fail> {
  if (!ctx.perms.reimprimir) return fail(403, "SEM_PERMISSAO", "Sem permissão para emitir documentos.")
  if (tipo !== "termo_garantia" && tipo !== "termo_entrega") return fail(400, "VALIDACAO", "Documento inválido para aparelho sem IMEI.")
  const venda = await db.venda.findFirst({ where: { storeId: ctx.storeId, pedidoId }, select: VENDA_DOC_SELECT })
  if (!venda) return fail(404, "NAO_ENCONTRADO", "Venda não encontrada nesta loja.")
  const item = linhasComPendencia(venda.payload).find((p) => p.index === lineIndex)
  if (!item) return fail(404, "NAO_ENCONTRADO", "Esta linha não é um aparelho vendido sem IMEI.")
  if (item.pendencia.identificadoEm && item.pendencia.aparelhoId) {
    const av = await db.aparelhoVenda.findFirst({ where: { storeId: ctx.storeId, vendaId: venda.id, aparelhoId: item.pendencia.aparelhoId }, select: { id: true } })
    if (av) return documentoDaVenda(ctx, av.id, tipo, formato, db)
  }
  const g = item.pendencia.garantia
  if (!g || !g.snapshot) return fail(409, "GARANTIA_NA_IDENTIFICACAO", "Venda sem cliente cadastrado: o termo é emitido ao identificar o IMEI.")
  const snap = g.snapshot as GarantiaSnapshot
  const inativa = venda.status === "cancelada" || venda.status === "devolvida"
  const aviso = inativa ? `SEM EFEITO — venda ${venda.status}. Segunda via apenas para consulta.` : false
  const extras = { imeiPendente: true, cortesias: cortesiasDoAparelho(venda.payload, lineIndex) }
  const html = tipo === "termo_garantia" ? renderTermoGarantia(snap, formato, aviso, extras) : renderTermoEntrega(snap, formato, aviso, extras)
  return { ok: true, html, emissoes: 0 }
}
