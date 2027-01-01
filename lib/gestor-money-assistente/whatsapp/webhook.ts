/**
 * Webhook Meta do canal de GESTÃO (assistente Gestor Money) — rota própria, separada do WhatsApp comercial.
 *
 * - DESLIGADO por padrão: exige `GESTOR_MONEY_ENABLED=true` E `GESTOR_MONEY_WHATSAPP_GESTAO=ligado` (404 sem isso).
 * - HMAC `X-Hub-Signature-256` SEMPRE obrigatório (sem bypass de desenvolvimento): segredo do app de gestão em
 *   `GESTOR_MONEY_WHATSAPP_APP_SECRET`. Ausente → 503; inválido → 401, nada persistido.
 * - Só aceita números cadastrados em `whatsapp_canais` com papel GESTAO, ativos e da WABA do envelope.
 *   Número de ATENDIMENTO (loja) ou desconhecido é ignorado aqui — o webhook comercial segue intacto.
 * - Só grava mensagem de remetente permitido (`remetentes.ts`); em produção a lista é obrigatória.
 * - ACK 200 SÓ depois do COMMIT inbox+job (`persistirIngresso`, papel `omni_gastos_ingress`); falha → 500 para a
 *   Meta reentregar. Reentrega do mesmo wamid é idempotente (unique provedor+phoneNumberId+externalMessageId).
 * - Nenhum processamento financeiro nem download de mídia no request: o worker G006 processa a fila.
 */
import { timingSafeEqual } from "node:crypto"
import type { PrismaClient } from "@/generated/prisma"
import { exigirPapelSql, persistirIngresso } from "@/lib/gastos/channels"
import { MensageriaError } from "@/lib/gastos/messaging-types"
import { META_WEBHOOK_MAX_BODY_BYTES, verifyMetaXHubSignature256 } from "@/lib/whatsapp-meta-webhook-signature"
import { canalDoPiloto, canalReservadoAoPiloto, configuracaoPilotoFounder, respostaDoPiloto, sessaoFounder, type PilotoFounder } from "./piloto-founder"
import { CONSENTIMENTO_PILOTO_FOUNDER, hashCodigo } from "./vinculo"
import { remetentePermitido, telefoneCanonico } from "./remetentes"
import { canalDesconectado, META_DESCONEXAO, registrarDesconexoesGestao } from "./coexistencia/desconexao"

export function canalGestaoLigado(env: Record<string, string | undefined>) {
  return env.GESTOR_MONEY_ENABLED === "true" && env.GESTOR_MONEY_WHATSAPP_GESTAO === "ligado"
}

type MensagemMeta = {
  id?: unknown
  from?: unknown
  timestamp?: unknown
  type?: unknown
  text?: { body?: unknown }
  audio?: { id?: unknown; mime_type?: unknown; voice?: unknown }
  image?: { id?: unknown; mime_type?: unknown; caption?: unknown }
  document?: { id?: unknown; mime_type?: unknown; filename?: unknown; caption?: unknown }
  context?: { id?: unknown }
}

const strLimit = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : undefined)

function extrairMidiaId(m: MensagemMeta): string | undefined {
  if (m.type === "audio") return strLimit(m.audio?.id, 200)
  if (m.type === "image") return strLimit(m.image?.id, 200)
  if (m.type === "document") return strLimit(m.document?.id, 200)
  return undefined
}

function conteudoDe(m: MensagemMeta): Record<string, unknown> {
  if (m.type === "text" && typeof m.text?.body === "string") return { tipo: "texto", texto: m.text.body.slice(0, 4000) }
  // G009/G010: apenas metadados técnicos e mediaId são enfileirados; download e IA ocorrem somente no worker oficial G006.
  if (m.type === "audio") {
    const mediaId = strLimit(m.audio?.id, 200)
    const mimeType = strLimit(m.audio?.mime_type, 80)
    return {
      tipo: "audio",
      ...(mediaId ? { mediaId } : {}),
      ...(mimeType ? { mimeType } : {}),
      voice: Boolean(m.audio?.voice),
    }
  }
  if (m.type === "image") {
    const mediaId = strLimit(m.image?.id, 200)
    const mimeType = strLimit(m.image?.mime_type, 80)
    const caption = strLimit(m.image?.caption, 1000)
    return {
      tipo: "foto",
      ...(mediaId ? { mediaId } : {}),
      ...(mimeType ? { mimeType } : {}),
      ...(caption ? { caption } : {}),
    }
  }
  if (m.type === "document") {
    const mediaId = strLimit(m.document?.id, 200)
    const mimeType = strLimit(m.document?.mime_type, 80)
    const filename = strLimit(m.document?.filename, 180)
    const caption = strLimit(m.document?.caption, 1000)
    return {
      tipo: "documento",
      ...(mediaId ? { mediaId } : {}),
      ...(mimeType ? { mimeType } : {}),
      ...(filename ? { filename } : {}),
      ...(caption ? { caption } : {}),
    }
  }
  return { tipo: "tecnico", meta: String(m.type ?? "desconhecido").slice(0, 40) }
}

async function entradaPiloto(app: PrismaClient, piloto: PilotoFounder, canalId: string, m: MensagemMeta, ocorridoEm: Date) {
  const texto = m.type === "text" && typeof m.text?.body === "string" ? m.text.body.trim() : ""
  const pareamento = /^\/gestor\s+vincular(?=\s|$)/i.exec(texto)
  if (pareamento) return parearPiloto(app, piloto, texto.slice(pareamento[0].length).trim(), ocorridoEm)
  const comando = /^\/gestor\s+([^\s][\s\S]*)$/i.exec(texto)?.[1]
  if (!comando && !extrairMidiaId(m)) return null
  const vinculo = await sessaoFounder(app, piloto, ocorridoEm)
  const respondidoA = typeof m.context?.id === "string" ? m.context.id : null
  if (!vinculo || !await respostaDoPiloto(app, { canalId, externalMessageId: respondidoA, vinculo, ocorridoEm })) return null
  return {
    ...(comando ? { tipo: "texto", texto: comando.slice(0, 4000) } : conteudoDe(m)),
    pilotoVinculoId: vinculo.id,
  }
}

async function parearPiloto(app: PrismaClient, piloto: PilotoFounder, texto: string, ocorridoEm: Date) {
  const codigo = texto.match(/^(\d{3})[ .-]?(\d{3})$/)?.slice(1).join("")
  if (!codigo) return null
  const desafio = await app.gmAssistDesafio.findUnique({
    where: { pendenteUsuario: piloto.userId, telefoneE164: piloto.remetente, consentimentoVersao: CONSENTIMENTO_PILOTO_FOUNDER },
    select: { id: true, codigoSalt: true, criadoEm: true, expiraEm: true },
  })
  if (!desafio || ocorridoEm.getTime() < Math.floor(desafio.criadoEm.getTime() / 1000) * 1000 ||
    ocorridoEm >= desafio.expiraEm || ocorridoEm.getTime() > Date.now() + 5000) return null
  // Espera o worker G007 sem gravar o código do WhatsApp em claro no inbox.
  return { tipo: "pareamento-piloto", desafioId: desafio.id, hash: hashCodigo(desafio.codigoSalt, codigo) }
}

export async function processarWebhookGestao(input: { rawBody: string | Buffer; assinatura: string | null; env: Record<string, string | undefined>; ingress: PrismaClient | null;
  appPiloto?: () => Promise<PrismaClient>; telefoneLiberado?: (telefoneE164: string) => Promise<boolean> }) {
  if (!canalGestaoLigado(input.env)) return { status: 404, body: { ok: false } }
  const segredo = input.env.GESTOR_MONEY_WHATSAPP_APP_SECRET?.trim()
  if (!segredo || !input.ingress) return { status: 503, body: { ok: false, error: "misconfigured" } }
  if (Buffer.byteLength(input.rawBody) > META_WEBHOOK_MAX_BODY_BYTES) return { status: 413, body: { ok: false } }
  if (!verifyMetaXHubSignature256(input.rawBody, input.assinatura, segredo)) return { status: 401, body: { ok: false, error: "assinatura" } }
  let payload: { object?: unknown; entry?: Array<{ id?: unknown; changes?: Array<{ field?: unknown; value?: { metadata?: { phone_number_id?: unknown }; messages?: MensagemMeta[] } }> }> }
  try {
    payload = JSON.parse(typeof input.rawBody === "string" ? input.rawBody : new TextDecoder("utf-8", { fatal: true }).decode(input.rawBody))
  } catch { return { status: 400, body: { ok: false } } }
  if (payload?.object !== "whatsapp_business_account" || !Array.isArray(payload.entry)) return { status: 200, body: { ok: true, persistidas: 0 } }
  let persistidas = 0, ignoradas = 0, papelPilotoValidado = false
  // Por que cada mensagem foi descartada, só em código (nunca telefone, texto ou id): vai para o log, não para a Meta.
  const motivos: string[] = []
  const ignorar = (motivo: string, n = 1) => { ignoradas += n; if (n) motivos.push(motivo) }
  let desconexoes = 0
  for (const entry of payload.entry) {
    if (!Array.isArray(entry?.changes)) continue
    for (const change of entry.changes) {
      if (!change) continue
      // account_update (Coexistence): só desconexão é registrada; nunca inicia conversa nem reativa canal.
      if (change.field === META_DESCONEXAO) {
        try { desconexoes += (await registrarDesconexoesGestao(input.ingress, { entry: [{ ...entry, changes: [change] }] })).registradas }
        catch { return { status: 500, body: { ok: false } } }
        continue
      }
      const mensagens = change.value?.messages ?? []
      // Allowlist de campos: só `messages` carrega conteúdo de usuário. `history`, `smb_message_echoes`,
      // `smb_app_state_sync` e demais nunca iniciam conversa, resposta ou registro financeiro.
      if (change.field !== "messages") { if (Array.isArray(mensagens)) ignorar("CAMPO_IGNORADO", mensagens.length); continue }
      const phoneNumberId = String(change.value?.metadata?.phone_number_id ?? "")
      if (!Array.isArray(mensagens) || !mensagens.length) continue // statuses (entregue/lido): sem conteúdo do usuário
      const canal = /^[0-9]{1,64}$/.test(phoneNumberId)
        ? await input.ingress.whatsAppCanal.findUnique({ where: { phoneNumberId } }) : null
      if (!canal || canal.papel !== "GESTAO" || !canal.ativo || String(entry.id ?? "") !== canal.wabaId) { ignorar("CANAL_INVALIDO", mensagens.length); continue }
      if (await canalDesconectado(input.ingress, canal.canalId, canal.versao)) { ignorar("CANAL_DESCONECTADO", mensagens.length); continue }
      const reservadoAoPiloto = canalReservadoAoPiloto(canal, input.env)
      const piloto = reservadoAoPiloto ? configuracaoPilotoFounder(input.env) : null
      if (reservadoAoPiloto && (!canalDoPiloto(canal, piloto) || change.field !== "messages" ||
        entry.id !== piloto.wabaId || change.value?.metadata?.phone_number_id !== piloto.phoneNumberId)) { ignorar("PILOTO", mensagens.length); continue }
      for (const m of mensagens) {
        if (!m || typeof m !== "object") { ignorar("INGRESSO_INVALIDO"); continue }
        const ts = Number(m.timestamp)
        const mediaId = extrairMidiaId(m)
        const remetenteE164 = telefoneCanonico("+" + String(m.from ?? "").replace(/\D/g, ""))
        if (!piloto) {
          let liberado = remetentePermitido(input.env, remetenteE164)
          // Banco fora do ar não é "não liberado": a Meta entrega de novo.
          try { liberado ||= Boolean(m.from) && await input.telefoneLiberado?.(remetenteE164) === true } catch { return { status: 500, body: { ok: false } } }
          if (!liberado) { ignorar(m.from ? "REMETENTE_NAO_LIBERADO" : "REMETENTE_AUSENTE"); continue }
        }
        try {
          const ocorridoEm = new Date(Number.isFinite(ts) && ts > 0 ? ts * 1000 : Date.now())
          let conteudo = conteudoDe(m)
          if (piloto) {
            if (m.from !== piloto.remetente.slice(1) || !Number.isSafeInteger(ts) || ts <= 0 || !Number.isFinite(ocorridoEm.getTime())) {
              ignorar("PILOTO")
              continue
            }
            if (!input.appPiloto) return { status: 503, body: { ok: false, error: "misconfigured" } }
            if (!papelPilotoValidado) {
              try { await exigirPapelSql(input.ingress, "omni_gastos_ingress") } catch {
                return { status: 503, body: { ok: false, error: "misconfigured" } }
              }
              papelPilotoValidado = true
            }
            const entrada = await entradaPiloto(await input.appPiloto(), piloto, canal.canalId, m, ocorridoEm)
            if (!entrada) { ignorar("PILOTO"); continue }
            conteudo = entrada
          }
          await persistirIngresso(input.ingress, { provedor: "META", canalId: canal.canalId, phoneNumberId, wabaId: canal.wabaId, appId: canal.appId,
            externalMessageId: String(m.id ?? ""), remetenteE164, correlacaoId: String(m.id ?? ""),
            ...(typeof m.context?.id === "string" ? { respondidoA: m.context.id } : {}),
            ...(mediaId ? { mediaId } : {}),
            ocorridoEm: ocorridoEm.toISOString(), conteudo })
          persistidas++
        } catch (e) {
          // Envelope malformado não vira retry eterno; demais falhas pedem reentrega à Meta.
          if (e instanceof MensageriaError && (e.codigo === "INGRESSO_INVALIDO" || e.codigo === "REPLAY_DIVERGENTE")) { ignorar(e.codigo); continue }
          return { status: 500, body: { ok: false } }
        }
      }
    }
  }
  return { status: 200, body: { ok: true, persistidas, ignoradas, ...(desconexoes ? { desconexoes } : {}) }, ...(motivos.length ? { motivos } : {}) }
}

function tokenIgualTempoConstante(a: string, b: string): boolean {
  const ba = Buffer.from(a, "utf8")
  const bb = Buffer.from(b, "utf8")
  if (ba.length !== bb.length) return false
  return timingSafeEqual(ba, bb)
}

export function handshakeGestao(url: URL, env: Record<string, string | undefined>) {
  if (!canalGestaoLigado(env)) return { status: 404, body: "" }
  const token = env.GESTOR_MONEY_WHATSAPP_VERIFY_TOKEN?.trim() ?? ""
  const fornecido = url.searchParams.get("hub.verify_token") ?? ""
  const ok = Boolean(token) && url.searchParams.get("hub.mode") === "subscribe" && tokenIgualTempoConstante(fornecido, token)
  return ok ? { status: 200, body: url.searchParams.get("hub.challenge") ?? "" } : { status: 403, body: "" }
}
