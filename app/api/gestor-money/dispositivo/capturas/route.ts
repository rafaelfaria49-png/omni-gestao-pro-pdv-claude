import type { NextRequest } from "next/server"
import { prisma } from "@/lib/prisma"
import { respostaPrivadaJson } from "@/lib/gestor-money/server/auth-boundary"
import { erro, exigirDispositivo, lerJson } from "@/lib/gestor-money/dispositivos/http"
import { loteCapturasSchema } from "@/lib/gestor-money/dispositivos/captura"
import { registrarCapturas } from "@/lib/gestor-money/dispositivos/servico"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

/**
 * Recebe um lote (até 50) de movimentações interpretadas no celular. Idempotente por chave:
 * o app pode reenviar após queda de rede. Itens viram sugestões PENDENTES, nunca lançamentos.
 */
export async function POST(req: NextRequest) {
  const a = await exigirDispositivo(req)
  if (!a.ok) return a.response
  const p = loteCapturasSchema.safeParse(await lerJson(req, 64 * 1024))
  if (!p.success) return erro(422, "corpo_invalido", "Lote inválido.")
  try {
    return respostaPrivadaJson({ ok: true, ...(await registrarCapturas(prisma, a.dispositivo, p.data.itens)) })
  } catch {
    return erro(503, "indisponivel", "Não foi possível sincronizar agora.")
  }
}
