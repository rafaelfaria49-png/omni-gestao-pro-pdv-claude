import "server-only"

import { z } from "zod"
import { MAX_ANEXO_CONVERSA, MAX_TEXTO_CONVERSA } from "@/lib/gestor-money/conversation"
import type { EntradaConversa } from "../entradas"
import { processarMensagem } from "../motor"
import { processarAudioG009 } from "../multimodal/audio-g009"
import type { MimeAudioAceito, MimeDocumentoAceito, PortaExtracaoDocumento, PortaTranscricaoAudio } from "../multimodal/contratos"
import { processarDocumentoG010 } from "../multimodal/documento-g010"
import { validarBufferMidia } from "../multimodal/midia-seguranca"
import type { DependenciasMotor, PerfilAutorizado, PerfilRef, PortaAutorizacao, Principal } from "../tipos"

const idSchema = z.string().uuid()
const textoSchema = z.string().trim().min(1).max(MAX_TEXTO_CONVERSA)
const jsonSchema = z.discriminatedUnion("tipo", [
  z.object({ tipo: z.literal("texto"), id: idSchema, texto: textoSchema }).strict(),
  z.object({
    tipo: z.literal("confirmar"),
    id: idSchema,
    token: z.string().regex(/^[a-f0-9]{32}$/),
    respondendoA: idSchema,
  }).strict(),
])

export type TurnoWeb = z.infer<typeof jsonSchema> | { tipo: "audio" | "documento"; id: string; arquivo: File }

export class ErroConversaWeb extends Error {
  constructor(public status: number, mensagem: string) {
    super(mensagem)
  }
}

function corpoLimitado(req: Request, maxBytes: number) {
  const length = req.headers.get("content-length")
  if (length !== null && Number(length) > maxBytes) {
    throw new ErroConversaWeb(413, "O arquivo excede o tamanho aceito.")
  }
  let bytes = 0
  const body = req.body?.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      bytes += chunk.byteLength
      if (bytes > maxBytes) throw new ErroConversaWeb(413, "O arquivo excede o tamanho aceito.")
      controller.enqueue(chunk)
    },
  }))
  return new Response(body, { headers: { "Content-Type": req.headers.get("content-type") ?? "" } })
}

export async function lerTurnoWeb(req: Request): Promise<TurnoWeb> {
  if (req.headers.get("x-gestor-money-conversa") !== "1") {
    throw new ErroConversaWeb(403, "Não foi possível verificar a origem da conversa.")
  }
  const contentType = req.headers.get("content-type") ?? ""
  try {
    if (contentType.startsWith("application/json")) {
      const parsed = jsonSchema.safeParse(await corpoLimitado(req, 8192).json())
      if (parsed.success) return parsed.data
    }
    if (contentType.startsWith("multipart/form-data")) {
      const form = await corpoLimitado(req, MAX_ANEXO_CONVERSA + 32 * 1024).formData()
      const id = idSchema.safeParse(form.get("id"))
      const tipo = form.get("tipo")
      const arquivo = form.get("arquivo")
      if (id.success && (tipo === "audio" || tipo === "documento") && arquivo instanceof File) {
        if (!arquivo.size || arquivo.size > MAX_ANEXO_CONVERSA) {
          throw new ErroConversaWeb(413, "Escolha um arquivo de até 4 MB.")
        }
        return { tipo, id: id.data, arquivo }
      }
    }
  } catch (error) {
    if (error instanceof ErroConversaWeb) throw error
  }
  throw new ErroConversaWeb(422, "Confira a mensagem ou o arquivo e tente novamente.")
}

export function rotuloTurnoWeb(turno: TurnoWeb) {
  if (turno.tipo === "texto") return turno.texto
  if (turno.tipo === "confirmar") return "Confirmar lançamento"
  return turno.tipo === "audio" ? "Áudio enviado" : "Documento enviado"
}

function mesmoPerfil(a: PerfilRef, b: PerfilRef) {
  return a.perfilId === b.perfilId && a.tipo === b.tipo &&
    (a.tipo !== "EMPRESA" || (b.tipo === "EMPRESA" && a.storeId === b.storeId))
}

/** A conversa só enxerga os perfis já oferecidos a este usuário no app, e cada uso é autorizado de novo. */
export function restringirAosPerfis(autorizacao: PortaAutorizacao, perfis: readonly PerfilAutorizado[]): PortaAutorizacao {
  return {
    async listarPerfis(principal) {
      const acessos = await Promise.all(perfis.map(p => autorizacao.contexto(principal, p.ref, "view")))
      return perfis.filter((_, i) => acessos[i].ok)
    },
    async contexto(principal, ref, acao) {
      if (!perfis.some(p => mesmoPerfil(p.ref, ref))) return { ok: false }
      return autorizacao.contexto(principal, ref, acao)
    },
  }
}

function erroMidia(res: { codigo: string; mensagemUsuario: string; transitorio: boolean }) {
  if (res.codigo === "PROVEDOR_INDISPONIVEL" || res.transitorio) {
    return new ErroConversaWeb(503, "A leitura está indisponível agora. Você pode descrever os dados por texto.")
  }
  return new ErroConversaWeb(422, res.mensagemUsuario)
}

export async function lerMidiaConversa(
  turno: Extract<TurnoWeb, { arquivo: File }>,
  provedor: { audio: PortaTranscricaoAudio; documento: PortaExtracaoDocumento },
  signal: AbortSignal
): Promise<EntradaConversa["conteudo"]> {
  const bytes = Buffer.from(await turno.arquivo.arrayBuffer())
  try {
    const ehAudio = turno.tipo === "audio"
    const validacao = validarBufferMidia({ bytes, tipoEsperado: ehAudio ? "AUDIO" : "DOCUMENTO" })
    if (!validacao.ok) throw erroMidia(validacao)
    const { midia } = validacao
    try {
      const base = { bytes: midia.bytes, sha256: midia.sha256, signal }
      if (ehAudio) {
        const res = await processarAudioG009({
          ...base,
          mime: midia.mimeReal as MimeAudioAceito,
          nomeArquivo: `audio.${midia.extensao}`,
        }, provedor.audio)
        if (!res.ok) throw erroMidia(res)
        return {
          tipo: "AUDIO_TRANSCRITO",
          transcricao: res.transcricaoSanitizada,
          idioma: "pt-BR",
          confianca: res.confianca,
          duracaoSegundos: res.duracaoSegundos,
          sha256: res.sha256,
          provedor: res.provedor,
          homologado: res.homologado,
        }
      }
      const res = await processarDocumentoG010({
        ...base,
        mime: midia.mimeReal as MimeDocumentoAceito,
        nomeArquivo: `documento.${midia.extensao}`,
        paginasPdf: midia.paginasPdf,
      }, provedor.documento)
      if (!res.ok) throw erroMidia(res)
      return {
        tipo: "DOCUMENTO_EXTRAIDO",
        documento: res.documento,
        sha256: res.sha256,
        avisoHonestidade: res.avisoHonestidade,
        referenciaIntegracaoFutura: res.referenciaIntegracaoFutura,
        provedor: res.provedor,
        homologado: res.homologado,
      }
    } finally {
      midia.descartar()
    }
  } finally {
    bytes.fill(0)
  }
}

export function processarTurnoWeb(
  principal: Principal,
  perfil: PerfilAutorizado,
  turno: TurnoWeb,
  deps: DependenciasMotor,
  midia?: EntradaConversa["conteudo"],
  /** Perfis em que o usuário pode lançar por esta conversa; padrão: só o da aba. */
  perfis: readonly PerfilAutorizado[] = [perfil]
) {
  if ("arquivo" in turno && !midia) throw new ErroConversaWeb(422, "Não consegui ler o arquivo.")
  const conteudo = midia ?? (
    turno.tipo === "texto" ? { tipo: "TEXTO", texto: turno.texto } : { tipo: "TEXTO", texto: "sim" }
  )
  return processarMensagem(principal, {
    mensagemId: turno.id,
    conversaId: perfil.ref.perfilId,
    canal: "WEB_MULTIMODAL",
    recebidaEm: deps.agora().toISOString(),
    conteudo,
    ...(turno.tipo === "confirmar" ? { confirmacaoToken: turno.token, respondendoA: turno.respondendoA } : {}),
  }, {
    ...deps,
    autorizacao: restringirAosPerfis(deps.autorizacao, perfis),
    perfilDaTela: perfil.ref,
    exigirTokenConfirmacao: true,
  })
}
