import type { NextRequest } from "next/server"
import { prisma } from "@/lib/prisma"
import { respostaPrivadaJson } from "@/lib/gestor-money/server/auth-boundary"
import { extrairTokenDispositivo } from "@/lib/gestor-money/dispositivos/codigo"
import { erro, exigirDispositivo } from "@/lib/gestor-money/dispositivos/http"
import { autenticarDispositivo } from "@/lib/gestor-money/dispositivos/servico"
import { lembreteDoUsuario } from "@/lib/gestor-money/server/lembretes"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

/**
 * Aviso diário do app: quantas contas venceram, vencem hoje ou amanhã, somando os perfis da pessoa.
 * Sem nomes nem valores: o texto aparece na tela de bloqueio.
 */
export async function GET(req: NextRequest) {
  const a = await exigirDispositivo(req)
  if (!a.ok) return a.response
  const token = extrairTokenDispositivo(req.headers)
  try {
    // A cada leitura o aparelho é conferido de novo: desconectar o celular corta o aviso no meio do caminho.
    const lembrete = await lembreteDoUsuario(a.dispositivo.adminUserId, async () => {
      const d = await autenticarDispositivo(prisma, token)
      return d ? { userId: d.adminUserId } : null
    })
    return respostaPrivadaJson({ ok: true, lembrete })
  } catch {
    return erro(503, "indisponivel", "Não foi possível consultar os vencimentos agora.")
  }
}
