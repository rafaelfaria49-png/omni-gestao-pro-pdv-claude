import { randomUUID } from "node:crypto"
import { listarPerfisAutorizadosServidor, requireGestorMoneyApiContext, respostaPrivadaJson } from "@/lib/gestor-money/server/auth-boundary"
import { dependenciasServidor } from "@/lib/gestor-money-assistente/adaptador-servidor"
import { criarInterpreteOpenAI } from "@/lib/gestor-money-assistente/interpretacao-ia"
import { comLimiteHorario } from "@/lib/gestor-money-assistente/limite-ia"
import { criarProviderTranscricaoOpenAI } from "@/lib/gestor-money-assistente/multimodal/audio-g009"
import { criarProviderDocumentoOpenAI } from "@/lib/gestor-money-assistente/multimodal/documento-g010"
import { repositorioConversaWebPg } from "@/lib/gestor-money-assistente/web/persistencia"
import { MENSAGEM_TETO_IA } from "@/lib/gestor-money/liberacao/uso-ia"
import { atingiuLimiteMidiaWeb, MENSAGEM_LIMITE_MIDIA_WEB, registrarMidiaProcessadaWeb, reservarMidiaWeb } from "@/lib/gestor-money-assistente/web/limite-midia"
import { ErroConversaWeb, lerMidiaConversa, lerTurnoWeb, processarTurnoWeb, rotuloTurnoWeb } from "@/lib/gestor-money-assistente/web/turno"
import type { PerfilAutorizado, Principal } from "@/lib/gestor-money-assistente/tipos"
import { prisma } from "@/lib/prisma"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

function seletor(req: Request) {
  const q = new URL(req.url).searchParams
  return {
    tipo: q.get("tipo"),
    perfilId: q.get("perfilId"),
    ...(q.has("storeId") ? { storeId: q.get("storeId") } : {}),
  }
}

function respostaErro(error: unknown) {
  const erro = error instanceof ErroConversaWeb ? error : new ErroConversaWeb(503, "A conversa está indisponível no momento. Tente novamente.")
  return respostaPrivadaJson({ ok: false, error: erro.message }, erro.status)
}

export async function GET(req: Request) {
  try {
    const auth = await requireGestorMoneyApiContext(seletor(req), "view")
    if (!auth.ok) return auth.response
    const conversa = repositorioConversaWebPg(auth.contexto, "")
    return respostaPrivadaJson({ ok: true, conversa: await conversa.snapshot() })
  } catch (error) {
    return respostaErro(error)
  }
}

export async function POST(req: Request) {
  try {
    const auth = await requireGestorMoneyApiContext(seletor(req), "view")
    if (!auth.ok) return auth.response
    const turno = await lerTurnoWeb(req)
    const { contexto } = auth
    const conversa = repositorioConversaWebPg(contexto, rotuloTurnoWeb(turno))
    const anterior = await conversa.repositorio.respostaRegistrada("", turno.id)
    if (anterior) {
      return respostaPrivadaJson({ ok: true, conversa: { ...await conversa.snapshot(), atualizouFinanceiro: Boolean(anterior.escritaFinanceira) } })
    }

    let midia
    if ("arquivo" in turno) {
      const permiteMidia = await requireGestorMoneyApiContext(seletor(req), "edit")
      if (!permiteMidia.ok) return permiteMidia.response
      if (await atingiuLimiteMidiaWeb(contexto.userId)) {
        throw new ErroConversaWeb(429, MENSAGEM_LIMITE_MIDIA_WEB)
      }
      const audioProvider = criarProviderTranscricaoOpenAI(process.env)
      const documentoProvider = criarProviderDocumentoOpenAI(process.env)
      if ((turno.tipo === "audio" && audioProvider.id !== "INDISPONIVEL")
        || (turno.tipo === "documento" && documentoProvider.id !== "INDISPONIVEL")) {
        if (!await reservarMidiaWeb(contexto.userId, turno.tipo)) throw new ErroConversaWeb(429, MENSAGEM_TETO_IA)
        await registrarMidiaProcessadaWeb(contexto.userId)
      }
      midia = await lerMidiaConversa(turno, {
        audio: audioProvider,
        documento: documentoProvider,
      }, req.signal)
      req.signal.throwIfAborted()
      const vigente = await requireGestorMoneyApiContext(seletor(req), "edit")
      if (!vigente.ok) return vigente.response
      if (vigente.contexto.userId !== contexto.userId) throw new ErroConversaWeb(403, "O acesso ao perfil mudou.")
    }
    req.signal.throwIfAborted()
    const principal: Principal = { userId: contexto.userId, origem: "SESSAO_WEB" }
    const perfil: PerfilAutorizado = contexto.tipo === "PESSOAL"
      ? { ref: { tipo: contexto.tipo, perfilId: contexto.perfilId }, rotulo: "Pessoal" }
      : { ref: { tipo: contexto.tipo, perfilId: contexto.perfilId, storeId: contexto.storeId }, rotulo: "Empresa" }
    // Mesma lista das abas do app: vínculo vigente, loja liberada e módulo contratado.
    const autorizados = await listarPerfisAutorizadosServidor()
    if (!autorizados.ok) return autorizados.response
    const perfis = autorizados.perfis.flatMap((p): PerfilAutorizado[] =>
      p.tipo === "PESSOAL" ? [{ ref: { tipo: "PESSOAL", perfilId: p.perfilId }, rotulo: "Pessoal" }]
        : p.storeId ? [{ ref: { tipo: "EMPRESA", perfilId: p.perfilId, storeId: p.storeId }, rotulo: p.nomeExibicao }] : [])
    const deps = {
      ...dependenciasServidor(conversa.repositorio, randomUUID),
      interpreteIA: comLimiteHorario(prisma, criarInterpreteOpenAI()),
    }
    const resultado = await processarTurnoWeb(principal, perfil, turno, deps, midia, perfis)
    if (resultado.codigo === "conflito_concorrente") {
      throw new ErroConversaWeb(409, "Outra mensagem foi processada ao mesmo tempo. Tente novamente.")
    }
    if (resultado.codigo === "entrada_invalida") throw new ErroConversaWeb(422, resultado.mensagens[0])
    return respostaPrivadaJson({
      ok: true,
      conversa: { ...await conversa.snapshot(), atualizouFinanceiro: Boolean(resultado.escritaFinanceira) },
    })
  } catch (error) {
    return respostaErro(error)
  }
}
