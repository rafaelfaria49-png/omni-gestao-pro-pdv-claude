import { enviarTransacionaisAgora, json, lerCorpo, prepararRota, prisma, statusDe } from "@/lib/saas/cadastro/http"
import { solicitarRedefinicao } from "@/lib/saas/cadastro/servico"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * POST /api/auth/senha/esqueci — pede o link de nova senha (SAAS-001B). Resposta pública idêntica
 * exista ou não a conta. Só contas de organização comercial (self-service) são elegíveis; contas
 * legadas seguem o processo atual (reset pelo administrador). Rota estática: tem precedência
 * sobre o catch-all do NextAuth em /api/auth/[...nextauth].
 */
export async function POST(req: Request) {
  const prep = prepararRota(req)
  if (!prep.ok) return prep.resposta
  const { corpo, grande } = await lerCorpo(req)
  if (grande) return json({ ok: false, codigo: "INVALIDO", campos: { form: "Pedido grande demais." } }, 413)
  const r = await solicitarRedefinicao(prisma, corpo, prep.ctx)
  if (r.ok) await enviarTransacionaisAgora()
  return json(r, statusDe(r))
}
