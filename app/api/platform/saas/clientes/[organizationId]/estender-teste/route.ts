import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { estenderTeste, TETO_TESTE_TOTAL_DIAS } from "@/lib/saas/assinatura-admin"
import { calcularIpHashRequisicao, lerCorpoJson, schemaMotivoConfirmacao, schemaVersaoEsperada, tratarErroPlataforma, validarIdEntidade } from "@/lib/saas/plataforma/http"
import { exigirOperadorPlataforma, MAX_DIAS_EXTENSAO_SUPORTE, respostaJsonPlataforma } from "@/lib/saas/plataforma/rbac"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const schemaEstenderTeste = z
  .object({
    dias: z.number().int("Informe dias inteiros.").min(1).max(TETO_TESTE_TOTAL_DIAS),
    expectedVersion: schemaVersaoEsperada,
    ...schemaMotivoConfirmacao,
  })
  .strict()

export async function POST(
  req: Request,
  context: { params: Promise<{ organizationId: string }> },
) {
  const gate = await exigirOperadorPlataforma(req, "estender_teste_suporte")
  if (!gate.ok) return gate.resposta

  const { organizationId: rawId } = await context.params
  const organizationId = validarIdEntidade(rawId)
  if (!organizationId) {
    return respostaJsonPlataforma({ ok: false, codigo: "ID_INVALIDO", error: "Identificador de organização inválido." }, 400)
  }

  const body = await lerCorpoJson(req, schemaEstenderTeste)
  if (!body.ok) return body.resposta

  if (gate.operador.papel === "PLATFORM_SUPORTE" && body.data.dias > MAX_DIAS_EXTENSAO_SUPORTE) {
    return respostaJsonPlataforma(
      {
        ok: false,
        codigo: "LIMITE_EXTENSAO_SUPORTE",
        error: `PLATFORM_SUPORTE pode estender no máximo ${MAX_DIAS_EXTENSAO_SUPORTE} dias por operação (respeitando o teto total de ${TETO_TESTE_TOTAL_DIAS} dias).`,
      },
      403,
    )
  }

  try {
    await prisma.$transaction((tx) =>
      estenderTeste(tx, organizationId, body.data.dias, {
        adminUserId: gate.operador.adminUserId,
        motivo: body.data.motivo,
        expectedVersion: body.data.expectedVersion,
        ipHash: calcularIpHashRequisicao(req),
      }),
    )
    return respostaJsonPlataforma({
      ok: true,
      acao: "teste.estender",
      organizationId,
      diasAdicionados: body.data.dias,
      novaVersao: body.data.expectedVersion + 1,
    })
  } catch (erro) {
    return tratarErroPlataforma(erro)
  }
}
