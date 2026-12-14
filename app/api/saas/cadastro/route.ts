import { enviarTransacionaisAgora, json, lerCorpo, prepararRota, prisma, statusDe } from "@/lib/saas/cadastro/http"
import { registrarCadastro } from "@/lib/saas/cadastro/servico"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * POST /api/saas/cadastro — cadastro self-service (SAAS-001B). Público, sem sessão.
 * Resposta idêntica para email novo, existente ou pendente (sem enumeração). Desligado = 503
 * sem tocar no banco (SAAS_CADASTRO_PUBLICO só abre com enforcement efetivo; laboratório só
 * com banco loopback).
 */
export async function POST(req: Request) {
  const prep = await prepararRota(req)
  if (!prep.ok) return prep.resposta
  const { corpo, grande } = await lerCorpo(req)
  if (grande) return json({ ok: false, codigo: "INVALIDO", campos: { form: "Pedido grande demais." } }, 413)
  const r = await registrarCadastro(prisma, corpo, prep.ctx)
  if (r.ok) await enviarTransacionaisAgora()
  return json(r, statusDe(r))
}
