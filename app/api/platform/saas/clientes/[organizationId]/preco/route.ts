import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { alterarPrecoContratado } from "@/lib/saas/assinatura-admin"
import { PRECO_MAXIMO_POR_LOJA_CENTAVOS, PRECO_MINIMO_CENTAVOS } from "@/lib/saas/preco-comercial"
import { calcularIpHashRequisicao, lerCorpoJson, schemaMotivoConfirmacao, schemaVersaoEsperada, tratarErroPlataforma, validarIdEntidade } from "@/lib/saas/plataforma/http"
import { exigirOperadorPlataforma, respostaJsonPlataforma } from "@/lib/saas/plataforma/rbac"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const schemaAlterarPreco = z
  .object({
    precoPorLojaCentavos: z
      .number()
      .int("O preço precisa ser informado em centavos inteiros.")
      .min(PRECO_MINIMO_CENTAVOS, "O preço mínimo é R$ 1,00 (100 centavos).")
      .max(PRECO_MAXIMO_POR_LOJA_CENTAVOS, "Preço acima do teto permitido."),
    expectedVersion: schemaVersaoEsperada,
    ...schemaMotivoConfirmacao,
  })
  .strict()

export async function PATCH(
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

  const body = await lerCorpoJson(req, schemaAlterarPreco)
  if (!body.ok) return body.resposta

  try {
    const resultado = await prisma.$transaction((tx) =>
      alterarPrecoContratado(tx, organizationId, body.data.precoPorLojaCentavos, {
        adminUserId: gate.operador.adminUserId,
        motivo: body.data.motivo,
        expectedVersion: body.data.expectedVersion,
        ipHash: calcularIpHashRequisicao(req),
      }),
    )
    return respostaJsonPlataforma({
      ok: true,
      acao: "assinatura.alterar_preco",
      organizationId,
      precoBasePorLojaCentavos: resultado.precoBasePorLojaCentavos,
      precoContratadoCentavos: resultado.precoContratadoCentavos,
      novaVersao: resultado.version,
    })
  } catch (erro) {
    return tratarErroPlataforma(erro)
  }
}
