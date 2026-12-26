import type { NextRequest } from "next/server"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { respostaPrivadaJson } from "@/lib/gestor-money/server/auth-boundary"
import { erro, exigirUsuarioWeb, lerJson } from "@/lib/gestor-money/dispositivos/http"
import { decidirCaptura, DispositivoError } from "@/lib/gestor-money/dispositivos/servico"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

const corpo = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("CONFIRMAR"), operacaoRef: z.string().trim().min(1).max(191) }).strict(),
  z.object({ acao: z.literal("REJEITAR") }).strict(),
])

/**
 * Decide uma captura. CONFIRMAR só registra a ligação com a operação que o usuário JÁ criou pelo
 * lançamento rápido (fronteira G001/G004); esta rota não lança nada no financeiro. A operação precisa
 * existir, ser do usuário (autor/perfil autorizado) e não ter confirmado outra captura.
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ capturaId: string }> }) {
  const u = await exigirUsuarioWeb()
  if (!u.ok) return u.response
  const { capturaId } = await ctx.params
  if (!/^[0-9a-f-]{36}$/.test(capturaId)) return erro(404, "nao_encontrado", "Movimentação não encontrada.")
  const p = corpo.safeParse(await lerJson(req, 4096))
  if (!p.success) return erro(422, "corpo_invalido", "Pedido inválido.")
  try {
    return respostaPrivadaJson({ ok: true, ...(await decidirCaptura(prisma, u.userId, capturaId, p.data)) })
  } catch (e) {
    if (e instanceof DispositivoError && e.codigo === "JA_DECIDIDA") return erro(409, "ja_decidida", "Esta movimentação já foi decidida.")
    if (e instanceof DispositivoError && e.codigo === "NAO_ENCONTRADO") return erro(404, "nao_encontrado", "Movimentação não encontrada.")
    if (e instanceof DispositivoError && e.codigo === "OPERACAO_INVALIDA") return erro(422, "operacao_invalida", "Lançamento não encontrado ou sem acesso.")
    if (e instanceof DispositivoError && e.codigo === "OPERACAO_JA_VINCULADA") return erro(409, "operacao_ja_vinculada", "Este lançamento já confirmou outra movimentação.")
    return erro(503, "indisponivel", "Não foi possível concluir agora.")
  }
}
