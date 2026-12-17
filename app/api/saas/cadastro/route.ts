import { enviarTransacionaisAgora, json, lerCorpo, prepararRota, prisma, statusDe } from "@/lib/saas/cadastro/http"
import { validarGateRolloutPublico } from "@/lib/saas/cadastro/rollout"
import { registrarCadastro } from "@/lib/saas/cadastro/servico"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * POST /api/saas/cadastro — cadastro self-service (SAAS-001B / SAAS-006A). Público, sem sessão.
 * Resposta idêntica para email novo, existente ou pendente (sem enumeração). Desligado = 503
 * sem tocar no banco (SAAS_CADASTRO_PUBLICO só abre com enforcement efetivo + ATIVACAO_COMERCIAL_LIBERADA;
 * laboratório só com banco loopback atestado). Em modo público, aplica gate de rollout gradual
 * (`convite` / `limite_diario` / `aberto`) sem jamais contornar captcha ou verificação de email.
 */
export async function POST(req: Request) {
  const prep = await prepararRota(req)
  if (!prep.ok) return prep.resposta
  const { corpo, grande } = await lerCorpo(req)
  if (grande) return json({ ok: false, codigo: "INVALIDO", campos: { form: "Pedido grande demais." } }, 413)
  // Rollout gradual só no modo público, DEPOIS do captcha e do limite por origem (dentro do serviço).
  const ctx = prep.disponibilidade.modo === "publico"
    ? {
        ...prep.ctx,
        gateRollout: async (codigoConvite: string | undefined) => {
          const gate = await validarGateRolloutPublico(prisma, { codigoConvite, segredo: prep.ctx.segredo })
          return gate.permitido ? { permitido: true as const } : { permitido: false as const, mensagem: gate.mensagem, limiteDiario: gate.status === 429 }
        },
      }
    : prep.ctx
  const r = await registrarCadastro(prisma, corpo, ctx)
  if (r.ok) await enviarTransacionaisAgora()
  return json(r, statusDe(r))
}
