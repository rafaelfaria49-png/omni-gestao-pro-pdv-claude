import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { concederDescontoComercial } from "@/lib/saas/assinatura-admin"
import { PRECO_MAXIMO_POR_LOJA_CENTAVOS } from "@/lib/saas/preco-comercial"
import { calcularIpHashRequisicao, lerCorpoJson, schemaMotivoConfirmacao, schemaVersaoEsperada, tratarErroPlataforma, validarIdEntidade } from "@/lib/saas/plataforma/http"
import { exigirOperadorPlataforma, respostaJsonPlataforma } from "@/lib/saas/plataforma/rbac"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const schemaDesconto = z
  .object({
    tipo: z.enum(["percentual", "valor_fixo_centavos"]),
    valor: z
      .number()
      .int("Informe o valor em inteiro (percentual 1–99 ou centavos).")
      .min(1)
      .max(PRECO_MAXIMO_POR_LOJA_CENTAVOS, "Valor de desconto acima do teto permitido."),
    escopo: z.enum(["por_loja", "total_assinatura"]),
    validoAte: z.string().datetime({ offset: true }).optional().nullable(),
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

  const body = await lerCorpoJson(req, schemaDesconto)
  if (!body.ok) return body.resposta

  try {
    const resultado = await prisma.$transaction((tx) =>
      concederDescontoComercial(
        tx,
        organizationId,
        {
          tipo: body.data.tipo,
          valor: body.data.valor,
          escopo: body.data.escopo,
          validoAte: body.data.validoAte ? new Date(body.data.validoAte) : null,
        },
        {
          adminUserId: gate.operador.adminUserId,
          motivo: body.data.motivo,
          expectedVersion: body.data.expectedVersion,
          ipHash: calcularIpHashRequisicao(req),
        },
      ),
    )
    return respostaJsonPlataforma({
      ok: true,
      acao: "assinatura.conceder_desconto",
      organizationId,
      precoContratadoCentavos: resultado.precoContratadoCentavos,
      descontoAplicadoCentavos: resultado.descontoAplicadoCentavos,
      novaVersao: resultado.version,
    })
  } catch (erro) {
    return tratarErroPlataforma(erro)
  }
}
