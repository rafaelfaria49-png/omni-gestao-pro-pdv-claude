import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { concederCortesia } from "@/lib/saas/assinatura-admin"
import { calcularIpHashRequisicao, lerCorpoJson, schemaMotivoConfirmacao, schemaVersaoEsperada, tratarErroPlataforma, validarIdEntidade } from "@/lib/saas/plataforma/http"
import { exigirOperadorPlataforma, respostaJsonPlataforma } from "@/lib/saas/plataforma/rbac"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const schemaCortesia = z
  .object({
    ate: z.string().datetime({ offset: true, message: "Informe uma data/hora ISO válida para o fim da cortesia." }),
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

  const body = await lerCorpoJson(req, schemaCortesia)
  if (!body.ok) return body.resposta

  try {
    const ate = new Date(body.data.ate)
    await prisma.$transaction((tx) =>
      concederCortesia(tx, organizationId, ate, {
        adminUserId: gate.operador.adminUserId,
        motivo: body.data.motivo,
        expectedVersion: body.data.expectedVersion,
        ipHash: calcularIpHashRequisicao(req),
      }),
    )
    return respostaJsonPlataforma({
      ok: true,
      acao: "cortesia.conceder",
      organizationId,
      cortesiaAte: ate.toISOString(),
      novaVersao: body.data.expectedVersion + 1,
    })
  } catch (erro) {
    return tratarErroPlataforma(erro)
  }
}
