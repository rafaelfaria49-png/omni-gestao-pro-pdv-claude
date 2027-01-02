/**
 * Transportes de saída do canal de GESTÃO.
 *
 * - `transporteSimulado`: grava em memória (testes/demonstração). Nenhum byte sai da máquina.
 * - `transporteMetaGestao`: reutiliza o cliente Graph oficial existente (`sendTextMessage` e
 *   `sendTemplateMessage`, credencial por canal via `credencialRef`). Fail-closed por padrão:
 *   só constrói com `GESTOR_MONEY_WHATSAPP_ENVIO_REAL=habilitado`. Trata 429 (`Retry-After`),
 *   401/403, 5xx, timeout e fallback para template aprovado da Meta quando fora da janela de 24h
 *   (código Meta `131047`).
 * - `transporteResultadoG006`: adapta a mensagem RESULTADO_PERSISTIDO da outbox G006 para texto
 *   no mesmo chat (suporta tanto `SIMULADO` quanto `META`).
 */
import { sendTemplateMessage, sendTextMessage, WhatsAppCloudApiError } from "@/lib/whatsapp"
import type { MensagemResultado, TransporteEnvioG006 } from "@/lib/gastos/outbox"
import type { FalhaTransporte } from "@/lib/gastos/retry"
import { formatarCentavos } from "../texto"
import type { PrismaClient } from "@/generated/prisma"
import { canalDoPiloto, canalReservadoAoPiloto, configuracaoPilotoFounder, iniciarAcaoFounder, origemVigenteDoPiloto } from "./piloto-founder"
import type { MensagemConversa, ResultadoTransporte, TransporteConversa } from "./respostas"
import { canalDesconectado } from "./coexistencia/desconexao"

export type EnvioRegistrado = { para: string; texto: string; externalMessageId: string; canalId: string }

/** Código oficial Meta Graph API: janela de atendimento de 24h expirada (exige template aprovado). */
export const META_CODE_FORA_JANELA_24H = 131047

export function transporteSimulado(opts: { falhas?: Array<ResultadoTransporte | "EXCECAO"> } = {}) {
  const enviados: EnvioRegistrado[] = []
  const falhas = [...(opts.falhas ?? [])]
  let n = 0
  const t: TransporteConversa & { enviados: EnvioRegistrado[]; falharProxima(r: ResultadoTransporte | "EXCECAO"): void } = {
    modo: "SIMULADO", enviados,
    falharProxima(r) { falhas.push(r) },
    async enviar(m: MensagemConversa) {
      const f = falhas.shift()
      if (f === "EXCECAO") throw new Error("falha simulada após cruzar a fronteira")
      if (f) return f
      const externalMessageId = `wamid.SIMULADO.${++n}.${m.respostaRef.slice(0, 8)}+/==` // sinais que o id real da Meta traz
      enviados.push({ para: m.destinatarioE164, texto: m.texto, externalMessageId, canalId: m.canalId })
      return { tipo: "ACEITO", externalMessageId }
    },
  }
  return t
}

export const ENVIO_REAL_HABILITADO = (env: Record<string, string | undefined> = process.env) =>
  env.GESTOR_MONEY_WHATSAPP_ENVIO_REAL === "habilitado"

function classificarErroMeta(e: unknown): FalhaTransporte {
  if (e instanceof Error && (e.name === "AbortError" || e.name === "TimeoutError")) {
    return { tipo: "TIMEOUT" }
  }
  if (e instanceof WhatsAppCloudApiError) {
    if (e.status === 429) {
      return {
        tipo: "HTTP",
        status: 429,
        rejeicaoComprovada: true,
        ...(e.retryAfterMs !== undefined ? { retryAfterMs: e.retryAfterMs } : {}),
      }
    }
    return { tipo: "HTTP", status: e.status }
  }
  const status = Number(/\((\d{3})\)/.exec(String((e as Error)?.message ?? ""))?.[1])
  if (Number.isFinite(status) && status >= 100) {
    return { tipo: "HTTP", status }
  }
  return { tipo: "DESCONHECIDA" }
}

export type OpcoesTransporteMeta = {
  env?: Record<string, string | undefined>
  enviarTexto?: typeof sendTextMessage
  enviarTemplate?: typeof sendTemplateMessage
}

/** Meta Cloud API real — bloqueado por padrão sem GESTOR_MONEY_WHATSAPP_ENVIO_REAL=habilitado. */
export function transporteMetaGestao(opts: OpcoesTransporteMeta = {}): TransporteConversa {
  const env = opts.env ?? process.env
  if (!ENVIO_REAL_HABILITADO(env)) throw new Error("ENVIO_REAL_DESABILITADO")
  const enviarTexto = opts.enviarTexto ?? sendTextMessage
  const enviarTemplate = opts.enviarTemplate ?? sendTemplateMessage
  const templateRetomada = env.GESTOR_MONEY_WHATSAPP_TEMPLATE_RETOMADA?.trim() || ""
  const templateIdioma = env.GESTOR_MONEY_WHATSAPP_TEMPLATE_IDIOMA?.trim() || "pt_BR"

  return {
    modo: "META",
    async enviar(m, signal) {
      const reservadoAoPiloto = m.pilotoFounder || m.phoneNumberId === env.GESTOR_MONEY_WHATSAPP_PILOTO_PHONE_ID
      if (reservadoAoPiloto) {
        const piloto = configuracaoPilotoFounder(env)
        if (!piloto || piloto.phoneNumberId !== m.phoneNumberId || piloto.remetente !== m.destinatarioE164) {
          return { tipo: "FALHA", falha: { tipo: "CONFIG" } }
        }
      }
      const toDigits = m.destinatarioE164.replace(/\D/g, "")
      try {
        const r = (await enviarTexto(m.credenciais, toDigits, m.texto, signal)) as {
          messages?: Array<{ id?: string }>
        }
        const id = r?.messages?.[0]?.id
        return id ? { tipo: "ACEITO", externalMessageId: id } : { tipo: "FALHA", falha: { tipo: "DESCONHECIDA" } }
      } catch (e) {
        // Fora da janela de 24h (Meta 131047): usa template aprovado configurado, se existir.
        if (!reservadoAoPiloto && e instanceof WhatsAppCloudApiError && e.metaCode === META_CODE_FORA_JANELA_24H && templateRetomada) {
          try {
            const tplRes = (await enviarTemplate(
              m.credenciais,
              { toDigits, templateName: templateRetomada, languageCode: templateIdioma },
              signal
            )) as { messages?: Array<{ id?: string }> }
            const tplId = tplRes?.messages?.[0]?.id
            return tplId
              ? { tipo: "ACEITO", externalMessageId: tplId }
              : { tipo: "FALHA", falha: { tipo: "DESCONHECIDA" } }
          } catch (tplErr) {
            return { tipo: "FALHA", falha: classificarErroMeta(tplErr) }
          }
        }
        return { tipo: "FALHA", falha: classificarErroMeta(e) }
      }
    },
  }
}

export function textoResultado(m: MensagemResultado): string {
  const valor = typeof m.payload.resultado.valorCentavos === "string" ? formatarCentavos(m.payload.resultado.valorCentavos) : null
  return `Registrado ✅${valor ? ` ${valor}` : ""} · operação ${m.payload.operacaoId.slice(0, 8)}. Consulte o detalhe no Gestor Money.`
}

/** Saída do job G006 ENVIAR_RESULTADO pelo mesmo número de gestão (suporta SIMULADO e META). */
export function transporteResultadoG006(conversa: TransporteConversa,
  deps?: { app: PrismaClient; fila: PrismaClient; env: Record<string, string | undefined> }): TransporteEnvioG006 {
  return {
    modo: conversa.modo,
    async enviar(m, signal) {
      const enviar = (pilotoFounder?: boolean) => conversa.enviar(
        {
          canalId: m.canalId,
          phoneNumberId: m.phoneNumberId,
          destinatarioE164: m.destinatarioE164,
          texto: textoResultado(m),
          credenciais: m.credenciais,
          respostaRef: m.payload.operacaoId,
          ...(pilotoFounder ? { pilotoFounder } : {}),
        },
        signal
      )
      if (!deps) return enviar()
      const canal = await deps.fila.whatsAppCanal.findUnique({ where: { canalId: m.canalId } })
      if (!canal?.ativo || canal.phoneNumberId !== m.phoneNumberId || canal.wabaId !== m.wabaId || canal.appId !== m.appId) {
        return { tipo: "FALHA", falha: { tipo: "CONFIG" } }
      }
      // Coexistence desconectada (account_update): rejeição comprovada antes de qualquer byte, sem retry.
      if (await canalDesconectado(deps.fila, canal.canalId, canal.versao)) return { tipo: "FALHA", falha: { tipo: "CONFIG" } }
      if (!canalReservadoAoPiloto(canal, deps.env)) return enviar()
      const piloto = configuracaoPilotoFounder(deps.env)
      if (!canalDoPiloto(canal, piloto) || !m.origem || m.destinatarioE164 !== piloto.remetente ||
        !await origemVigenteDoPiloto(deps.fila, piloto, m.origem.inboxId, m.origem.bindingRef)) {
        return { tipo: "FALHA", falha: { tipo: "CONFIG" } }
      }
      const envio = await iniciarAcaoFounder(deps.app, piloto, m.origem.bindingRef, async () => {
        if (signal?.aborted) return { tipo: "FALHA", falha: { tipo: "TIMEOUT" } } as const
        return enviar(true)
      })
      return envio ? envio.iniciada : { tipo: "FALHA", falha: { tipo: "CONFIG" } }
    },
  }
}
