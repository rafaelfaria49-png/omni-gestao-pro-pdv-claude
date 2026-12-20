/**
 * OMNI-PDV-DOCUMENTOS-WHATSAPP-001 — central de documentos da venda.
 *
 * Só LÊ a venda e os snapshots já gravados (comprovante único, termo de garantia, termo de
 * entrega) e devolve PDF ou envia pelo WhatsApp oficial da loja. Nunca toca estoque, caixa,
 * financeiro nem a garantia (prazo/número/status): os renderizadores reproduzem o snapshot.
 * Escritas permitidas: contador de emissões de documento de aparelho (já existente), contato/
 * conversa/mensagem no WhatsApp HUB e a trilha de auditoria.
 */
import { readFile } from "node:fs/promises"
import path from "node:path"
import type { Prisma } from "@/generated/prisma"
import { prisma } from "@/lib/prisma"
import { comprovanteDaVenda, documentoAparelhoPendente, documentoDaVenda, garantiasDaVenda } from "@/lib/aparelhos/documents-service"
import { aparelhoPermissionsForRole, type AparelhoPermissions } from "@/lib/aparelhos/permissions"
import type { AparelhoCtx } from "@/lib/aparelhos/service"
import {
  firstOutboundWamid,
  sendDocumentByMediaId,
  sendTemplateMessage,
  uploadMedia,
  type WhatsAppCloudCredentials,
} from "@/lib/whatsapp"
import { resolveStoreWhatsAppCredentials } from "@/lib/whatsapp/store-credentials"
import { documentosParaPdf } from "./html-to-pdf"
import { chaveDoc, formatarTelefone, mascararTelefone, nomeArquivo, telefoneParaWhatsApp, type DocRef } from "./contrato"

type Db = typeof prisma
export type Falha = { ok: false; status: number; code: string; message: string }
const falha = (status: number, code: string, message: string): Falha => ({ ok: false, status, code, message })

export type DocsCtx = {
  storeId: string
  actorId: string
  actorLabel: string
  role: string | null | undefined
  platform: boolean
  /** Loja com Aparelhos por IMEI contratado, ligado e instalado (resolvido no gate HTTP). */
  aparelhos: boolean
}

function aparelhoCtx(ctx: DocsCtx, perms?: AparelhoPermissions): AparelhoCtx {
  return { storeId: ctx.storeId, actorId: ctx.actorId, actorLabel: ctx.actorLabel, perms: perms ?? aparelhoPermissionsForRole(ctx.role, { platform: ctx.platform }) }
}

export type ItemCatalogo = {
  ref: DocRef
  chave: string
  titulo: string
  detalhe: string
  /** Parâmetros da impressão A4/80 mm existente (`/api/aparelhos/documentos`). */
  impressao: Record<string, string> | null
}

export type EnvioRegistrado = {
  id: string
  enviadoEm: string
  arquivo: string
  documentos: number
  unificado: boolean
  telefoneMascarado: string
  enviadoPor: string
  via: string
  reenvioDe: string | null
}

export type Catalogo = {
  ok: true
  pedidoId: string
  status: string
  cliente: { nome: string; telefone: string | null; telefoneFormatado: string | null }
  documentos: ItemCatalogo[]
  aparelhos: boolean
  whatsapp: { configurado: boolean }
  envios: EnvioRegistrado[]
}

const PRAZO = (dias: number | null | undefined) => (dias === null || dias === undefined ? "" : dias > 0 ? `90 dias legais + ${dias} contratuais` : "90 dias legais")

export async function catalogoDaVenda(ctx: DocsCtx, pedidoId: string, db: Db = prisma, deps: { creds?: (storeId: string) => Promise<WhatsAppCloudCredentials | null> } = {}): Promise<Catalogo | Falha> {
  const id = (pedidoId ?? "").trim()
  if (!id || id.length > 80) return falha(400, "VALIDACAO", "Informe a venda.")
  const venda = await db.venda.findFirst({ where: { storeId: ctx.storeId, pedidoId: id }, select: { id: true, pedidoId: true, status: true, clienteId: true, clienteNome: true } })
  if (!venda) return falha(404, "VENDA_NAO_ENCONTRADA", "A venda ainda não chegou ao servidor. Aguarde a sincronização e tente de novo.")
  const cliente = venda.clienteId
    ? await db.cliente.findFirst({ where: { id: venda.clienteId, storeId: ctx.storeId }, select: { name: true, phone: true } })
    : null
  const telefone = telefoneParaWhatsApp(cliente?.phone)
  const documentos: ItemCatalogo[] = [{
    ref: { t: "comprovante" }, chave: "comprovante", titulo: "Comprovante da venda", detalhe: "Todos os itens; pagamento uma vez só",
    impressao: ctx.aparelhos ? { tipo: "comprovante_venda", pedidoId: venda.pedidoId } : null,
  }]
  const perms = aparelhoPermissionsForRole(ctx.role, { platform: ctx.platform })
  if (ctx.aparelhos && perms.reimprimir) {
    const g = await garantiasDaVenda(aparelhoCtx(ctx, perms), { pedidoId: venda.pedidoId }, db)
    if (g.ok) {
      for (const it of g.itens) {
        const nome = [it.aparelho.marca, it.aparelho.modelo, it.aparelho.armazenamento].filter(Boolean).join(" ")
        const situacao = it.status === "ativa" ? "" : ` · ${it.status}`
        for (const t of ["garantia", "entrega"] as const) {
          const ref: DocRef = { t, av: it.id }
          documentos.push({
            ref, chave: chaveDoc(ref),
            // O número da garantia aparece uma vez por aparelho (no termo de garantia); a entrega vem logo abaixo.
            titulo: t === "garantia" ? `Termo de garantia ${it.numeroGarantia}` : "Termo de entrega",
            detalhe: `${nome}${t === "garantia" ? ` · ${PRAZO(it.contratualDias)}` : ""}${situacao}`,
            impressao: { tipo: t === "garantia" ? "termo_garantia" : "termo_entrega", aparelhoVendaId: it.id },
          })
        }
      }
      for (const p of g.pendentes) {
        if (!p.numeroGarantia) continue
        for (const t of ["garantia", "entrega"] as const) {
          const ref: DocRef = { t, linha: p.lineIndex }
          documentos.push({
            ref, chave: chaveDoc(ref),
            titulo: t === "garantia" ? `Termo de garantia ${p.numeroGarantia}` : "Termo de entrega",
            detalhe: `${p.nome} · IMEI pendente${t === "garantia" ? ` · ${PRAZO(p.contratualDias)}` : ""}`,
            impressao: { tipo: t === "garantia" ? "termo_garantia" : "termo_entrega", pedidoId: venda.pedidoId, linha: String(p.lineIndex) },
          })
        }
      }
    }
  }
  const creds = await (deps.creds ?? resolveStoreWhatsAppCredentials)(ctx.storeId)
  return {
    ok: true,
    pedidoId: venda.pedidoId,
    status: venda.status,
    cliente: { nome: cliente?.name || venda.clienteNome || "Consumidor", telefone, telefoneFormatado: telefone ? formatarTelefone(telefone) : null },
    documentos,
    aparelhos: ctx.aparelhos,
    whatsapp: { configurado: !!creds },
    envios: await listarEnvios(ctx.storeId, venda.pedidoId, db),
  }
}

/** Toda referência pedida precisa pertencer a ESTA venda (nunca misturar documento de outra). */
export async function validarRefs(ctx: DocsCtx, pedidoId: string, refs: DocRef[], db: Db = prisma): Promise<{ ok: true; catalogo: Catalogo } | Falha> {
  const cat = await catalogoDaVenda(ctx, pedidoId, db, { creds: async () => null })
  if (!cat.ok) return cat
  const validas = new Set(cat.documentos.map((d) => d.chave))
  if (!refs.length || refs.some((r) => !validas.has(chaveDoc(r)))) return falha(404, "DOCUMENTO_FORA_DA_VENDA", "Documento não pertence a esta venda ou não está disponível para o seu perfil.")
  return { ok: true, catalogo: cat }
}

async function htmlDoc(ctx: DocsCtx, pedidoId: string, ref: DocRef, db: Db): Promise<string | Falha> {
  const actx = aparelhoCtx(ctx)
  if (ref.t === "comprovante") {
    // O comprovante é o mesmo da reimpressão do histórico: quem acessa a venda pode emiti-lo.
    const r = await comprovanteDaVenda({ ...actx, perms: { ...actx.perms, reimprimir: true } }, pedidoId, "a4", db)
    return r.ok ? r.html : falha(r.status, r.code, r.message)
  }
  const tipo = ref.t === "garantia" ? "termo_garantia" : "termo_entrega"
  const r = "av" in ref
    ? await documentoDaVenda(actx, ref.av, tipo, "a4", db)
    : await documentoAparelhoPendente(actx, pedidoId, ref.linha, tipo, "a4", db)
  return r.ok ? r.html : falha(r.status, r.code, r.message)
}

let fonteCache: Promise<Uint8Array> | undefined
export function carregarFonte(): Promise<Uint8Array> {
  fonteCache ??= readFile(path.join(process.cwd(), "lib/identificacao/assets/NotoSans-Regular.ttf"))
    .then((b) => new Uint8Array(b))
    .catch((e) => { fonteCache = undefined; throw e })
  return fonteCache
}

/** Um PDF com os documentos pedidos, na ordem pedida (já validados contra a venda). */
export async function gerarPdf(ctx: DocsCtx, pedidoId: string, refs: DocRef[], db: Db = prisma, fonte: () => Promise<Uint8Array> = carregarFonte, indice?: number): Promise<{ ok: true; bytes: Uint8Array; arquivo: string } | Falha> {
  const htmls: string[] = []
  for (const r of refs) {
    const h = await htmlDoc(ctx, pedidoId, r, db)
    if (typeof h !== "string") return h
    htmls.push(h)
  }
  const bytes = await documentosParaPdf(htmls.map((html) => ({ html })), { titulo: `Documentos da venda ${pedidoId}`, fonte: await fonte() })
  return { ok: true, bytes, arquivo: nomeArquivo(pedidoId, refs, indice) }
}

// ─── WhatsApp ─────────────────────────────────────────────────────────────────────────────────

const JANELA_MS = 24 * 60 * 60 * 1000
/** Margem para não tentar mensagem livre no limite da janela de atendimento da Meta. */
const MARGEM_JANELA_MS = 10 * 60 * 1000

export type EnvioDeps = {
  creds?: (storeId: string) => Promise<WhatsAppCloudCredentials | null>
  upload?: typeof uploadMedia
  enviarDocumento?: typeof sendDocumentByMediaId
  enviarTemplate?: typeof sendTemplateMessage
  env?: Record<string, string | undefined>
  agora?: () => Date
  fonte?: () => Promise<Uint8Array>
}

export type EnvioInput = {
  pedidoId: string
  refs: DocRef[]
  unificado: boolean
  telefone: string
  confirmado: boolean
  reenvioDe?: string | null
}

export type EnvioResultado = { ok: true; via: "janela" | "template"; enviados: Array<{ messageId: string; wamid: string; arquivo: string }>; telefoneMascarado: string }

type PayloadEnvio = { v: 1; pedidoId: string; refs: DocRef[]; unificado: boolean; arquivo: string; enviadoPor: string; reenvioDe: string | null; via: string }

export async function listarEnvios(storeId: string, pedidoId: string, db: Db = prisma): Promise<EnvioRegistrado[]> {
  const rows = await db.whatsAppMessage.findMany({
    where: { storeId, direction: "outbound", messageType: "document", payload: { path: ["vendaDocumentos", "pedidoId"], equals: pedidoId } },
    orderBy: { createdAt: "desc" },
    take: 20,
    select: { id: true, createdAt: true, payload: true, conversation: { select: { contact: { select: { phoneDigits: true } } } } },
  })
  return rows.map((r) => {
    const p = ((r.payload ?? {}) as { vendaDocumentos?: PayloadEnvio }).vendaDocumentos
    return {
      id: r.id,
      enviadoEm: r.createdAt.toISOString(),
      arquivo: p?.arquivo ?? "",
      documentos: Array.isArray(p?.refs) ? p!.refs.length : 0,
      unificado: !!p?.unificado,
      telefoneMascarado: mascararTelefone(r.conversation.contact.phoneDigits),
      enviadoPor: p?.enviadoPor ?? "",
      via: p?.via ?? "",
      reenvioDe: p?.reenvioDe ?? null,
    }
  })
}

async function contatoEConversa(db: Db, storeId: string, to: string, nome: string) {
  const contato = (await db.whatsAppContact.findFirst({ where: { storeId, phoneDigits: to } }))
    ?? (await db.whatsAppContact.create({ data: { storeId, phoneDigits: to, displayName: nome || `WhatsApp ${to}` } }))
  const conversa = (await db.whatsAppConversation.findFirst({ where: { storeId, contactId: contato.id, status: "open" }, orderBy: [{ lastMessageAt: "desc" }, { updatedAt: "desc" }] }))
    ?? (await db.whatsAppConversation.create({ data: { storeId, contactId: contato.id, status: "open", unreadCount: 0 } }))
  return { contato, conversa }
}

async function registrarMensagem(db: Db, storeId: string, conversationId: string, body: string, wamid: string, payload: Prisma.InputJsonValue) {
  return db.$transaction(async (tx) => {
    const m = await tx.whatsAppMessage.create({ data: { storeId, conversationId, direction: "outbound", body, messageType: "document", externalMessageId: wamid, payload } })
    await tx.whatsAppConversation.update({ where: { id: conversationId }, data: { lastMessagePreview: body.length > 140 ? `${body.slice(0, 137)}…` : body, lastMessageAt: new Date() } })
    return m
  })
}

const TITULO_ENVIO: Record<DocRef["t"], string> = { comprovante: "Comprovante", garantia: "Termo de garantia", entrega: "Termo de entrega" }

/**
 * Envia os documentos pelo número oficial da loja (Meta Cloud API) e registra no WhatsApp HUB.
 * O PDF sobe para a Meta como mídia privada (id) — nenhum link público. Exige confirmação
 * explícita do telefone pelo operador. Fora da janela de 24 h usa o template aprovado
 * configurado (`WHATSAPP_TEMPLATE_DOCUMENTOS_VENDA`) ou recusa sem enviar nada.
 */
export async function enviarPorWhatsApp(ctx: DocsCtx, input: EnvioInput, db: Db = prisma, deps: EnvioDeps = {}): Promise<EnvioResultado | Falha> {
  if (input.confirmado !== true) return falha(400, "CONFIRMACAO_OBRIGATORIA", "Confirme o telefone do cliente antes de enviar.")
  let refs = input.refs
  let unificado = input.unificado
  let to = telefoneParaWhatsApp(input.telefone)
  const reenvioDe = (input.reenvioDe ?? "").trim() || null
  if (reenvioDe) {
    const orig = await db.whatsAppMessage.findFirst({
      where: { id: reenvioDe, storeId: ctx.storeId, direction: "outbound", messageType: "document", payload: { path: ["vendaDocumentos", "pedidoId"], equals: input.pedidoId } },
      select: { payload: true, conversation: { select: { contact: { select: { phoneDigits: true } } } } },
    })
    const p = ((orig?.payload ?? {}) as { vendaDocumentos?: PayloadEnvio }).vendaDocumentos
    if (!orig || !p) return falha(404, "ENVIO_NAO_ENCONTRADO", "Envio anterior não encontrado nesta venda.")
    refs = p.refs
    unificado = p.unificado
    // Reenvio vai para o MESMO número do envio original, que o operador acabou de confirmar.
    if (to && to !== orig.conversation.contact.phoneDigits) return falha(409, "TELEFONE_DIVERGENTE", "O reenvio vai para o mesmo número do envio original. Para outro número, faça um novo envio.")
    to = orig.conversation.contact.phoneDigits
  }
  if (!to) return falha(400, "TELEFONE_INVALIDO", "Telefone inválido. Use DDD + número (ex.: 11 98765-4321).")
  const valid = await validarRefs(ctx, input.pedidoId, refs, db)
  if (!valid.ok) return valid
  const creds = await (deps.creds ?? resolveStoreWhatsAppCredentials)(ctx.storeId)
  if (!creds) return falha(409, "WHATSAPP_NAO_CONFIGURADO", "O WhatsApp oficial desta loja não está configurado. Use “Baixar PDF” ou configure o número no WhatsApp HUB.")

  const env = deps.env ?? process.env
  const agora = (deps.agora ?? (() => new Date()))()
  // Janela de atendimento: última mensagem do cliente para a loja (sem criar nada no HUB antes).
  const ultimaEntrada = await db.whatsAppMessage.findFirst({
    where: { storeId: ctx.storeId, direction: "inbound", conversation: { contact: { phoneDigits: to } } },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  })
  const janelaAberta = !!ultimaEntrada && agora.getTime() - ultimaEntrada.createdAt.getTime() < JANELA_MS - MARGEM_JANELA_MS
  const template = (env.WHATSAPP_TEMPLATE_DOCUMENTOS_VENDA ?? "").trim()
  const idioma = (env.WHATSAPP_TEMPLATE_DOCUMENTOS_VENDA_IDIOMA ?? "").trim() || "pt_BR"
  if (!janelaAberta && !template) {
    return falha(409, "FORA_JANELA_24H", "O cliente não falou com a loja nas últimas 24 horas, e a Meta só permite enviar documento nesse caso com um modelo aprovado. Peça ao cliente para mandar uma mensagem ao WhatsApp da loja e tente de novo, ou use “Baixar PDF”.")
  }
  const via = janelaAberta ? "janela" : "template"
  const META_TIMEOUT_MS = 20_000
  const upload = deps.upload ?? uploadMedia
  const enviarDocumento = deps.enviarDocumento ?? sendDocumentByMediaId
  const enviarTemplate = deps.enviarTemplate ?? sendTemplateMessage
  const { conversa } = await contatoEConversa(db, ctx.storeId, to, valid.catalogo.cliente.nome)
  const loja = (await db.store.findUnique({ where: { id: ctx.storeId }, select: { name: true } }))?.name ?? "Loja"

  const lotes: DocRef[][] = unificado ? [refs] : refs.map((r) => [r])
  const enviados: EnvioResultado["enviados"] = []
  for (const [i, lote] of lotes.entries()) {
    const pdf = await gerarPdf(ctx, input.pedidoId, lote, db, deps.fonte ?? carregarFonte, unificado ? undefined : refs.filter((r, j) => j < i && r.t === lote[0]!.t).length)
    if (!pdf.ok) return pdf
    const titulo = lote.length === 1 ? TITULO_ENVIO[lote[0]!.t] : "Documentos"
    const legenda = `${titulo} da venda ${input.pedidoId} — ${loja}`
    let wamid = ""
    let mediaId = ""
    try {
      // Prazo por chamada: Meta lenta/presa não deixa o PDV esperando indefinidamente.
      mediaId = await upload(creds, { bytes: pdf.bytes, mimeType: "application/pdf", filename: pdf.arquivo }, AbortSignal.timeout(META_TIMEOUT_MS))
      const res = via === "janela"
        ? await enviarDocumento(creds, { toDigits: to, mediaId, filename: pdf.arquivo, caption: legenda }, AbortSignal.timeout(META_TIMEOUT_MS))
        : await enviarTemplate(creds, {
          toDigits: to, templateName: template, languageCode: idioma,
          components: [
            { type: "header", parameters: [{ type: "document", document: { id: mediaId, filename: pdf.arquivo } }] },
            { type: "body", parameters: [{ type: "text", text: input.pedidoId }] },
          ],
        }, AbortSignal.timeout(META_TIMEOUT_MS))
      wamid = firstOutboundWamid(res)
    } catch (e) {
      await auditar(db, ctx, `Falha ao enviar documentos da venda ${input.pedidoId} para ${mascararTelefone(to)}: ${e instanceof Error ? e.message.slice(0, 200) : "erro"}`)
      const msg = enviados.length ? ` ${enviados.length} de ${lotes.length} já foram enviados.` : " Nada foi enviado."
      return falha(502, "WHATSAPP_FALHOU", `A Meta recusou o envio.${msg} Tente de novo ou use “Baixar PDF”.`)
    }
    const payload: PayloadEnvio = { v: 1, pedidoId: input.pedidoId, refs: lote, unificado, arquivo: pdf.arquivo, enviadoPor: ctx.actorLabel, reenvioDe, via }
    const m = await registrarMensagem(db, ctx.storeId, conversa.id, legenda, wamid, { cloud: { kind: "document", mediaId, wamid: wamid || undefined }, vendaDocumentos: payload } as unknown as Prisma.InputJsonValue)
    enviados.push({ messageId: m.id, wamid, arquivo: pdf.arquivo })
  }
  await auditar(db, ctx, `${reenvioDe ? "Reenvio" : "Envio"} de ${refs.length} documento(s) da venda ${input.pedidoId} por WhatsApp para ${mascararTelefone(to)} (${unificado ? "PDF único" : "individual"}, ${via}).`)
  return { ok: true, via, enviados, telefoneMascarado: mascararTelefone(to) }
}

async function auditar(db: Db, ctx: DocsCtx, detail: string) {
  await db.logsAuditoria.create({ data: { action: "venda_documentos_whatsapp", userLabel: `${ctx.actorLabel} · store:${ctx.storeId}`, detail, source: "dashboard" } }).catch(() => {})
}
