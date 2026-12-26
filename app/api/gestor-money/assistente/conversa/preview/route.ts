import { randomUUID } from "node:crypto"
import { z } from "zod"
import { respostaPrivadaJson } from "@/lib/gestor-money/server/auth-boundary"
import { LOJA_CENTRO, lojaSimulada, montarCenario, PESSOAL_A, USUARIO_A } from "@/lib/gestor-money-assistente/cenario-teste"
import { criarProviderTranscricaoOpenAI, criarProviderTranscricaoSimulado } from "@/lib/gestor-money-assistente/multimodal/audio-g009"
import { criarProviderDocumentoOpenAI, criarProviderDocumentoSimulado } from "@/lib/gestor-money-assistente/multimodal/documento-g010"
import { chaveConversa } from "@/lib/gestor-money-assistente/motor"
import { snapshotConversa, type TurnoWebPersistido } from "@/lib/gestor-money-assistente/web/persistencia"
import { ErroConversaWeb, lerMidiaConversa, lerTurnoWeb, processarTurnoWeb, rotuloTurnoWeb } from "@/lib/gestor-money-assistente/web/turno"
import { hojeSaoPaulo } from "@/lib/gestor-money/money"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const PERFIS = [PESSOAL_A, LOJA_CENTRO]

const sessoes = new Map<string, {
  cenario: ReturnType<typeof montarCenario>
  historico: TurnoWebPersistido[]
}>()

function sessaoPreview(req: Request) {
  if (process.env.NODE_ENV === "production" || process.env.GESTOR_MONEY_ISOLATED_PREVIEW !== "1") {
    throw new ErroConversaWeb(404, "Página indisponível.")
  }
  const q = new URL(req.url).searchParams
  const id = z.string().uuid().safeParse(q.get("previewId"))
  if (!id.success) throw new ErroConversaWeb(422, "Prévia indisponível. Recarregue a página.")
  const perfil = q.get("tipo") === "EMPRESA" ? LOJA_CENTRO : PESSOAL_A
  const key = `${id.data}:${perfil.ref.tipo}`
  let sessao = sessoes.get(key)
  if (!sessao) {
    if (sessoes.size >= 60) {
      const maisAntiga = sessoes.keys().next().value
      if (maisAntiga) sessoes.delete(maisAntiga)
    }
    sessao = { cenario: montarCenario({ perfisA: PERFIS }), historico: [] }
    sessoes.set(key, sessao)
  }
  return { sessao, perfil, multimodal: q.get("multimodal") === "ativo" }
}

function respostaErro(error: unknown) {
  const erro = error instanceof ErroConversaWeb ? error : new ErroConversaWeb(503, "A conversa de demonstração está indisponível.")
  return respostaPrivadaJson({ ok: false, error: erro.message }, erro.status)
}

export async function GET(req: Request) {
  try {
    const { sessao, perfil } = sessaoPreview(req)
    const estado = sessao.cenario.repositorio.espiar(chaveConversa(USUARIO_A, perfil.ref.perfilId)) ?? null
    return respostaPrivadaJson({ ok: true, conversa: snapshotConversa(sessao.historico, estado) })
  } catch (error) {
    return respostaErro(error)
  }
}

export async function POST(req: Request) {
  try {
    const { sessao, perfil, multimodal } = sessaoPreview(req)
    const turno = await lerTurnoWeb(req)
    const chave = chaveConversa(USUARIO_A, perfil.ref.perfilId)
    // Estas portas nunca integram provedores externos no preview. As fábricas recebem configuração vazia.
    const midia = "arquivo" in turno ? await lerMidiaConversa(turno, {
      audio: multimodal
        ? criarProviderTranscricaoSimulado({ "*": `Gastei 185 reais no mercado no Pix${perfil.ref.tipo === "PESSOAL" ? " no Nubank" : " no Itaú PJ"}.` })
        : criarProviderTranscricaoOpenAI({}),
      documento: multimodal
        ? criarProviderDocumentoSimulado({ "*": {
            tipoDocumento: "COMPROVANTE_PIX", legibilidade: "LEGIVEL",
            efeitoFinanceiro: "COMPROVANTE_PAGAMENTO_DECLARADO", formaPagamento: "pix",
            valorTotalCentavos: "24990", data: hojeSaoPaulo(), emitente: "Distribuidora Exemplo",
          } })
        : criarProviderDocumentoOpenAI({}),
    }, req.signal) : undefined
    req.signal.throwIfAborted()
    const resposta = await processarTurnoWeb(USUARIO_A, perfil, turno, {
      ...sessao.cenario.deps, loja: lojaSimulada, agora: () => new Date(), novoId: randomUUID,
    }, midia, PERFIS)
    if (resposta.codigo === "conflito_concorrente") {
      throw new ErroConversaWeb(409, "Outra mensagem foi processada ao mesmo tempo. Tente novamente.")
    }
    if (!resposta.duplicada) {
      sessao.historico = [...sessao.historico, { id: turno.id, entrada: rotuloTurnoWeb(turno), resposta }].slice(-40)
    }
    const estado = sessao.cenario.repositorio.espiar(chave) ?? null
    return respostaPrivadaJson({ ok: true, conversa: snapshotConversa(sessao.historico, estado) })
  } catch (error) {
    return respostaErro(error)
  }
}
