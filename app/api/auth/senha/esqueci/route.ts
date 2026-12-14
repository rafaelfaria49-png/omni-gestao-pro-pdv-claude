import { enviarTransacionaisAgora, json, lerCorpo, prepararRota, prisma, statusDe } from "@/lib/saas/cadastro/http"
import { after } from "next/server"
import { solicitarRedefinicao } from "@/lib/saas/cadastro/servico"

/** F-03: piso de duração da resposta — conta elegível ou não, o tempo observado é o mesmo. */
const DURACAO_MINIMA_MS = 700

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * POST /api/auth/senha/esqueci — pede o link de nova senha (SAAS-001B). Resposta pública idêntica
 * exista ou não a conta. Só contas de organização comercial (self-service) são elegíveis; contas
 * legadas seguem o processo atual (reset pelo administrador). Rota estática: tem precedência
 * sobre o catch-all do NextAuth em /api/auth/[...nextauth].
 */
export async function POST(req: Request) {
  const prep = await prepararRota(req)
  if (!prep.ok) return prep.resposta
  const { corpo, grande } = await lerCorpo(req)
  if (grande) return json({ ok: false, codigo: "INVALIDO", campos: { form: "Pedido grande demais." } }, 413)
  const inicio = Date.now()
  const r = await solicitarRedefinicao(prisma, corpo, prep.ctx)
  // F-03: o envio sai DEPOIS da resposta (fora do tempo medido pelo cliente) e a resposta tem
  // duração mínima fixa: o tempo não revela se o email é de uma conta elegível.
  if (r.ok) after(enviarTransacionaisAgora)
  const falta = DURACAO_MINIMA_MS - (Date.now() - inicio)
  if (falta > 0) await new Promise((ok) => setTimeout(ok, falta))
  return json(r, statusDe(r))
}
