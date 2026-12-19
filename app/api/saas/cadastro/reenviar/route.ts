import { enviarTransacionaisAgora, json, lerCorpo, prepararRota, prisma, statusDe } from "@/lib/saas/cadastro/http"
import { reenviarVerificacao } from "@/lib/saas/cadastro/servico"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** POST /api/saas/cadastro/reenviar — novo link de verificação (invalida o anterior). Resposta genérica. */
export async function POST(req: Request) {
  const prep = await prepararRota(req)
  if (!prep.ok) return prep.resposta
  const { corpo, grande } = await lerCorpo(req)
  if (grande) return json({ ok: false, codigo: "INVALIDO", campos: { form: "Pedido grande demais." } }, 413)
  const r = await reenviarVerificacao(prisma, corpo, prep.ctx)
  if (r.ok) await enviarTransacionaisAgora()
  return json(r, statusDe(r))
}
