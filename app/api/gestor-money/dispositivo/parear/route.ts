import type { NextRequest } from "next/server"
import { prisma } from "@/lib/prisma"
import { respostaPrivadaJson } from "@/lib/gestor-money/server/auth-boundary"
import { dispositivosLigados, erro, ipDaRequisicao, lerJson, respostaDesligado, tentativaPermitida } from "@/lib/gestor-money/dispositivos/http"
import { concluirPareamento } from "@/lib/gestor-money/dispositivos/servico"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

/**
 * Chamado pelo app Android (sem sessão web): troca o código temporário por um token de aparelho.
 * Erro é genérico de propósito (não diferencia "não existe" de "já usado").
 */
export async function POST(req: NextRequest) {
  if (!dispositivosLigados()) return respostaDesligado()
  if (!tentativaPermitida(ipDaRequisicao(req))) return erro(429, "muitas_tentativas", "Muitas tentativas. Aguarde alguns minutos.")
  const body = await lerJson(req, 4096)
  if (!body || typeof body !== "object") return erro(422, "corpo_invalido", "Pedido inválido.")
  const b = body as Record<string, unknown>
  try {
    const r = await concluirPareamento(prisma, {
      codigo: b.codigo, nome: b.nome, plataforma: b.plataforma, modelo: b.modelo, appVersao: b.appVersao,
      idAparelho: b.idAparelho,
    })
    if (!r.ok) {
      return r.motivo === "EXPIRADO"
        ? erro(410, "codigo_expirado", "Código expirado. Gere outro no Gestor Money.")
        : erro(400, "codigo_invalido", "Código inválido ou já utilizado.")
    }
    return respostaPrivadaJson({ ok: true, token: r.token, dispositivoId: r.dispositivoId }, 201)
  } catch {
    return erro(503, "indisponivel", "Não foi possível concluir o pareamento agora.")
  }
}
