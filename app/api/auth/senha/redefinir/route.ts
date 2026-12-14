import { enviarTransacionaisAgora, json, lerCorpo, prepararRota, prisma } from "@/lib/saas/cadastro/http"
import { redefinirSenha } from "@/lib/saas/cadastro/servico"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * POST /api/auth/senha/redefinir — `{ token, senha, confirmacaoSenha }`. Uso único; revoga todas
 * as sessões (sessionVersion++ e admin_sessions). Sem login automático.
 */
export async function POST(req: Request) {
  const prep = await prepararRota(req)
  if (!prep.ok) return prep.resposta
  const { corpo, grande } = await lerCorpo(req)
  if (grande) return json({ ok: false, codigo: "INVALIDO", campos: { form: "Pedido grande demais." } }, 413)
  const r = await redefinirSenha(prisma, corpo, prep.ctx)
  if (r.ok) await enviarTransacionaisAgora()
  const status = r.ok ? 200 : r.codigo === "INVALIDO" || r.codigo === "TOKEN_INVALIDO" ? 400 : r.codigo === "LIMITE" ? 429 : 503
  return json(r, status)
}
