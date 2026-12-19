import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { suspenderAssinatura } from "@/lib/saas/assinatura-admin"
import { calcularIpHashRequisicao, lerCorpoJson, schemaMotivoConfirmacao, schemaVersaoEsperada, tratarErroPlataforma, validarIdEntidade } from "@/lib/saas/plataforma/http"
import { exigirOperadorPlataforma, respostaJsonPlataforma } from "@/lib/saas/plataforma/rbac"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const schemaSuspender = z
  .object({
    modo: z.enum(["limitado", "bloqueado"]),
    expectedVersion: schemaVersaoEsperada,
    ...schemaMotivoConfirmacao,
  })
  .strict()

export async function POST(
  req: Request,
  context: { params: Promise<{ organizationId: string }> },
) {
  const gate = await exigirOperadorPlataforma(req, "admin_comercial")
  if (!gate.ok) return gate.resposta

  const { organizationId: rawId } = await context.params
  const organizationId = validarIdEntidade(rawId)
  if (!organizationId) {
    return respostaJsonPlataforma({ ok: false, codigo: "ID_INVALIDO", error: "Identificador de organização inválido." }, 400)
  }

  const body = await lerCorpoJson(req, schemaSuspender)
  if (!body.ok) return body.resposta

  try {
    await prisma.$transaction((tx) =>
      suspenderAssinatura(tx, organizationId, body.data.modo, {
        adminUserId: gate.operador.adminUserId,
        motivo: body.data.motivo,
        expectedVersion: body.data.expectedVersion,
        ipHash: calcularIpHashRequisicao(req),
      }),
    )
    return respostaJsonPlataforma({
      ok: true,
      acao: "assinatura.suspender",
      organizationId,
      modo: body.data.modo,
      novaVersao: body.data.expectedVersion + 1,
    })
  } catch (erro) {
    return tratarErroPlataforma(erro)
  }
}
