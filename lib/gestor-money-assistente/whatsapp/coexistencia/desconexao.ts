/**
 * Desconexão Coexistence (`account_update`) do canal financeiro — sem schema novo e sem privilégio extra.
 *
 * Contrato Meta: `account_update` NÃO respeita `override_callback_uri`; chega sempre ao callback do app.
 * Como o app de Coexistence é o mesmo do atendimento comercial, o evento entra pelo webhook comercial e é
 * repassado para cá. `value.event`: `PARTNER_REMOVED` (com `disconnection_info`), `ACCOUNT_OFFBOARDED`,
 * `ACCOUNT_RECONNECTED`; `value.waba_info.waba_id` identifica a conta.
 *
 * Mecanismo: nenhum papel de runtime/ingresso/worker pode alterar `whatsapp_canais` (só o operador). Então o
 * ingresso grava um MARCADOR durável no inbox (papel `omni_gastos_ingress`, mesma fila idempotente do G006)
 * ligado a `canalId + canalVersao`. Enquanto o canal estiver nessa versão, ingresso, staging e envio tratam o
 * canal como desconectado. Só o operador volta a liberar: `deactivate-channel` / `activate-channel` sobem a
 * versão (ação humana, auditada). `ACCOUNT_RECONNECTED` nunca reativa nada sozinho.
 */
import { createHash } from "node:crypto"
import type { PrismaClient } from "@/generated/prisma"
import { persistirIngresso } from "@/lib/gastos/channels"
import { MensageriaError } from "@/lib/gastos/messaging-types"

export const EVENTOS_DESCONEXAO = ["PARTNER_REMOVED", "ACCOUNT_OFFBOARDED"] as const
export const META_DESCONEXAO = "account_update" as const

type Mudanca = { field?: unknown; value?: unknown }
type Entrada = { id?: unknown; time?: unknown; changes?: unknown }

export type AccountUpdate = {
  wabaId: string; evento: string; motivo: string | null; iniciadoPor: string | null; ocorridoEm: string; chave: string
}

const limpo = (v: unknown, max: number) => (typeof v === "string" && /^[A-Z0-9_]{1,64}$/.test(v) ? v.slice(0, max) : null)

/** Extrai `account_update` de um envelope Meta já autenticado (HMAC verificado pelo chamador). */
export function extrairAccountUpdates(payload: unknown): AccountUpdate[] {
  const entries = (payload as { entry?: unknown })?.entry
  if (!Array.isArray(entries)) return []
  const out: AccountUpdate[] = []
  for (const e of entries as Entrada[]) {
    if (!e || typeof e !== "object" || !Array.isArray(e.changes)) continue
    for (const ch of e.changes as Mudanca[]) {
      if (!ch || ch.field !== META_DESCONEXAO || !ch.value || typeof ch.value !== "object") continue
      const v = ch.value as { event?: unknown; waba_info?: { waba_id?: unknown }; disconnection_info?: { reason?: unknown; initiated_by?: unknown } }
      const evento = limpo(v.event, 64)
      const wabaId = String(v.waba_info?.waba_id ?? e.id ?? "")
      if (!evento || !/^\d{1,64}$/.test(wabaId)) continue
      const segundos = Number(e.time)
      const ocorridoEm = new Date(Number.isSafeInteger(segundos) && segundos > 0 ? segundos * 1000 : 0).toISOString()
      // Chave estável por conteúdo: reentrega da Meta do MESMO evento colapsa no mesmo wamid técnico.
      const chave = createHash("sha256").update(JSON.stringify({ wabaId, evento, ocorridoEm, v })).digest("hex").slice(0, 40)
      out.push({ wabaId, evento, motivo: limpo(v.disconnection_info?.reason, 64), iniciadoPor: limpo(v.disconnection_info?.initiated_by, 16),
        ocorridoEm, chave })
    }
  }
  return out
}

export function ehDesconexao(evento: string): boolean {
  return (EVENTOS_DESCONEXAO as readonly string[]).includes(evento)
}

/** Conteúdo do marcador. `tipo: "tecnico"` mantém o contrato do inbox G006 (staging privado, sem processamento). */
export function conteudoMarcador(u: AccountUpdate) {
  return { tipo: "tecnico", meta: META_DESCONEXAO, desconexaoMeta: true, evento: u.evento,
    ...(u.motivo ? { motivo: u.motivo } : {}), ...(u.iniciadoPor ? { iniciadoPor: u.iniciadoPor } : {}) }
}

export function ehMarcadorDesconexao(conteudo: unknown): boolean {
  const c = conteudo as { tipo?: unknown; meta?: unknown; desconexaoMeta?: unknown } | null
  return Boolean(c && c.tipo === "tecnico" && c.meta === META_DESCONEXAO && c.desconexaoMeta === true)
}

type DbLeitura = Pick<PrismaClient, "whatsAppGestaoInbox">

/** Canal desconectado na versão atual? Leitura por ingresso ou worker (ambos têm SELECT no inbox). */
export async function canalDesconectado(db: DbLeitura, canalId: string, canalVersao: number): Promise<boolean> {
  const marcador = await db.whatsAppGestaoInbox.findFirst({
    where: { canalId, canalVersao, conteudo: { path: ["desconexaoMeta"], equals: true } },
    select: { id: true },
  })
  return marcador !== null
}

export type ResultadoDesconexao = { registradas: number; ignoradas: number; canaisAfetados: string[] }

/**
 * Registra os eventos de desconexão nos canais GESTAO ativos da WABA. Idempotente (wamid técnico estável).
 * Não reativa, não apaga dados financeiros, não envia mensagem. Erro de banco propaga (o chamador decide retry).
 */
export async function registrarDesconexoesGestao(ingress: PrismaClient, payload: unknown): Promise<ResultadoDesconexao> {
  const r: ResultadoDesconexao = { registradas: 0, ignoradas: 0, canaisAfetados: [] }
  for (const u of extrairAccountUpdates(payload)) {
    if (!ehDesconexao(u.evento)) { r.ignoradas++; continue } // ACCOUNT_RECONNECTED e outros: nunca reativam.
    const canais = await ingress.whatsAppCanal.findMany({ where: { wabaId: u.wabaId, papel: "GESTAO", ativo: true } })
    if (!canais.length) { r.ignoradas++; continue }
    for (const canal of canais) {
      try {
        await persistirIngresso(ingress, {
          provedor: "META", canalId: canal.canalId, phoneNumberId: canal.phoneNumberId, wabaId: canal.wabaId, appId: canal.appId,
          externalMessageId: `acct:${u.evento}:${u.chave}`, remetenteE164: canal.telefoneE164, correlacaoId: `acct:${u.chave}`,
          ocorridoEm: u.ocorridoEm, conteudo: conteudoMarcador(u),
        })
        r.registradas++
        r.canaisAfetados.push(canal.canalId)
      } catch (e) {
        // Canal desativado/alterado entre a leitura e a gravação já está bloqueado: nada a marcar.
        // Envelope permanente (inválido ou reentrega antiga de canal recadastrado) não pode virar retry eterno.
        if (e instanceof MensageriaError && ["CANAL_INVALIDO", "CANAL_ALTERADO", "REPLAY_DIVERGENTE", "INGRESSO_INVALIDO"].includes(e.codigo)) {
          r.ignoradas++; continue
        }
        throw e
      }
    }
  }
  return r
}
