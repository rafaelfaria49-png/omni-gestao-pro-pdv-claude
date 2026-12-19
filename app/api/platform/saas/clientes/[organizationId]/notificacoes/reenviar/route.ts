import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { MODELOS_REENVIO_PERMITIDOS, reenviarComunicacaoPlataforma } from "@/lib/saas/plataforma/acoes"
import { calcularIpHashRequisicao, lerCorpoJson, schemaMotivoConfirmacao, tratarErroPlataforma, validarIdEntidade } from "@/lib/saas/plataforma/http"
import { exigirOperadorPlataforma, respostaJsonPlataforma } from "@/lib/saas/plataforma/rbac"
import { segredoAplicacao } from "@/lib/saas/tokens"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const schemaReenviar = z
  .object({
    modelo: z.enum(MODELOS_REENVIO_PERMITIDOS),
    signupRequestId: z.string().trim().min(2).max(64).optional().nullable(),
    idempotencyKey: z.string().trim().min(4).max(64).optional().nullable(),
    ...schemaMotivoConfirmacao,
  })
  .strict()

export async function POST(
  req: Request,
  context: { params: Promise<{ organizationId: string }> },
) {
  const gate = await exigirOperadorPlataforma(req, "reenviar_comunicacao")
  if (!gate.ok) return gate.resposta

  const { organizationId: rawId } = await context.params
  const isCadastroSemOrg = rawId === "_cadastro"
  const organizationId = isCadastroSemOrg ? null : validarIdEntidade(rawId)
  if (!isCadastroSemOrg && !organizationId) {
    return respostaJsonPlataforma({ ok: false, codigo: "ID_INVALIDO", error: "Identificador de organização inválido." }, 400)
  }

  const body = await lerCorpoJson(req, schemaReenviar)
  if (!body.ok) return body.resposta

  const idempotencyKey = req.headers.get("idempotency-key")?.trim() || body.data.idempotencyKey || null

  try {
    const resultado = await reenviarComunicacaoPlataforma(
      prisma,
      {
        organizationId,
        signupRequestId: body.data.signupRequestId ?? null,
        modelo: body.data.modelo,
        motivo: body.data.motivo,
        idempotencyKey,
        ipHash: calcularIpHashRequisicao(req),
      },
      gate.operador,
      segredoAplicacao() ?? "",
    )
    return respostaJsonPlataforma({ ok: true, acao: "notificacao.reenviar", ...resultado })
  } catch (erro) {
    return tratarErroPlataforma(erro)
  }
}
