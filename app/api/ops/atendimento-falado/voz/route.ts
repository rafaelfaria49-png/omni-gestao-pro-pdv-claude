import { NextResponse } from "next/server"
import { requireEnterpriseWith } from "@/lib/auth/guard-enterprise"
import { lerCorpo } from "@/lib/marketing/estudio/porta-api"
import { VOZ_MAX_BYTES } from "@/lib/operacoes-v3/atendimento-falado/tipos"
import { extensaoDaGravacao, transcreverAtendimento } from "@/lib/operacoes-v3/atendimento-falado/voz"
import { storeIdFromAssistecRequestForWrite } from "@/lib/store-id-from-request"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 60

const recusar = (error: string, status: number) => NextResponse.json({ error }, { status })

/** Trava de gasto por loja: a transcrição é paga. Conta na memória deste servidor. */
const POR_HORA = 60
const usos = new Map<string, number[]>()
function dentroDoLimite(storeId: string): boolean {
  const agora = Date.now()
  const recentes = (usos.get(storeId) ?? []).filter((t) => agora - t < 3_600_000)
  if (recentes.length < POR_HORA) recentes.push(agora)
  else return false
  usos.set(storeId, recentes)
  return true
}

/** Recebe a gravação e devolve o texto. O áudio não é guardado. */
export async function POST(req: Request) {
  const storeId = storeIdFromAssistecRequestForWrite(req)
  if (!storeId) return recusar("Unidade obrigatória.", 400)
  const acesso = await requireEnterpriseWith(storeId, (p) => p.operacoes.criarOs, "Sem permissão para abrir atendimento nesta unidade.")
  if (!acesso.ok) return recusar(acesso.error, acesso.status)
  if (acesso.permissions.modules?.ai !== true) return recusar("O áudio não faz parte do seu plano. Você pode digitar, ou usar o microfone do teclado do celular.", 403)
  const formato = extensaoDaGravacao(req.headers.get("content-type"))
  if (!formato) return recusar("Este formato de áudio não é aceito.", 415)
  const bytes = await lerCorpo(req, VOZ_MAX_BYTES)
  if (!bytes) return recusar("A gravação veio vazia ou passou do tamanho.", 413)
  if (!dentroDoLimite(storeId)) return recusar("Muitas gravações nesta hora. Espere um pouco, ou digite.", 429)
  const r = await transcreverAtendimento(new Uint8Array(bytes), formato)
  return r.ok ? NextResponse.json({ texto: r.texto }) : recusar(r.mensagem, r.status)
}
