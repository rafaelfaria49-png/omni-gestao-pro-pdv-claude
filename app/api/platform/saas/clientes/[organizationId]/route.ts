import { prisma } from "@/lib/prisma"
import { obterDetalheClienteComercial } from "@/lib/saas/plataforma/consultas"
import { tratarErroPlataforma, validarIdEntidade } from "@/lib/saas/plataforma/http"
import { exigirOperadorPlataforma, respostaJsonPlataforma } from "@/lib/saas/plataforma/rbac"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(
  req: Request,
  context: { params: Promise<{ organizationId: string }> },
) {
  const gate = await exigirOperadorPlataforma(req, "consulta")
  if (!gate.ok) return gate.resposta

  const { organizationId: rawId } = await context.params
  const organizationId = validarIdEntidade(rawId)
  if (!organizationId) {
    return respostaJsonPlataforma({ ok: false, codigo: "ID_INVALIDO", error: "Identificador de organização inválido." }, 400)
  }

  try {
    const detalhe = await obterDetalheClienteComercial(prisma, organizationId)
    if (!detalhe) {
      return respostaJsonPlataforma({ ok: false, codigo: "ORGANIZACAO_NAO_ENCONTRADA", error: "Organização não encontrada." }, 404)
    }
    return respostaJsonPlataforma({ ok: true, detalhe })
  } catch (erro) {
    return tratarErroPlataforma(erro)
  }
}
