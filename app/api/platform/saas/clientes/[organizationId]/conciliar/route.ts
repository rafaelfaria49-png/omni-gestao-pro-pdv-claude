import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { conciliarOrganizacaoManualPlataforma } from "@/lib/saas/plataforma/acoes"
import { calcularIpHashRequisicao, lerCorpoJson, schemaMotivoConfirmacao, tratarErroPlataforma, validarIdEntidade } from "@/lib/saas/plataforma/http"
import { exigirOperadorPlataforma, respostaJsonPlataforma } from "@/lib/saas/plataforma/rbac"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const schemaConciliar = z
  .object({
    ...schemaMotivoConfirmacao,
  })
  .strict()

/**
 * Conciliação manual — restrita a `PLATFORM_ADMIN` (D-12 / GOAL §4) porque pode alterar
 * o direito de uso (entitlement) da assinatura ao reconciliar pagamentos/operações.
 */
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

  const body = await lerCorpoJson(req, schemaConciliar)
  if (!body.ok) return body.resposta

  try {
    const { ambiente, resumo } = await conciliarOrganizacaoManualPlataforma(
      prisma,
      { organizationId, motivo: body.data.motivo, ipHash: calcularIpHashRequisicao(req) },
      gate.operador,
    )
    const houveErro = resumo.erro !== null
    return respostaJsonPlataforma(
      {
        ok: !houveErro,
        acao: "cobranca.conciliar_manual",
        organizationId,
        ambiente,
        resultado: {
          cobrancas: resumo.cobrancas,
          transicoes: resumo.transicoes,
          revisoes: resumo.revisoes,
          erro: resumo.erro,
        },
        ...(houveErro
          ? { codigo: "CONCILIACAO_INCOMPLETA", error: `Conciliação concluída com pendência ou erro no provedor (${resumo.erro}).` }
          : {}),
      },
      houveErro ? 202 : 200,
    )
  } catch (erro) {
    return tratarErroPlataforma(erro)
  }
}
