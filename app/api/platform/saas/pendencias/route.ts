import { prisma } from "@/lib/prisma"
import type { CategoriaPendencia } from "@/components/platform/comercial/contratos"
import { listarPendenciasComerciais } from "@/lib/saas/plataforma/consultas"
import { tratarErroPlataforma } from "@/lib/saas/plataforma/http"
import { exigirOperadorPlataforma, respostaJsonPlataforma } from "@/lib/saas/plataforma/rbac"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const CATEGORIAS = new Set<CategoriaPendencia | "todas">([
  "todas",
  "cadastro_nao_verificado",
  "provisionamento_falha",
  "email_falha",
  "cobranca_divergente",
  "webhook_pendente",
  "operacao_desconhecida",
  "conciliacao_revisao",
  "teste_proximo_vencimento",
])

export async function GET(req: Request) {
  const gate = await exigirOperadorPlataforma(req, "consulta")
  if (!gate.ok) return gate.resposta

  const url = new URL(req.url)
  const categoria = (url.searchParams.get("categoria") ?? "todas").trim() as CategoriaPendencia | "todas"
  if (!CATEGORIAS.has(categoria)) {
    return respostaJsonPlataforma({ ok: false, codigo: "CATEGORIA_INVALIDA", error: "Categoria de pendência inválida." }, 422)
  }
  const limite = Math.max(1, Math.min(200, Number.parseInt(url.searchParams.get("limite") ?? "100", 10) || 100))

  try {
    const itens = await listarPendenciasComerciais(prisma, { categoria, limite })
    return respostaJsonPlataforma({ ok: true, total: itens.length, itens })
  } catch (erro) {
    return tratarErroPlataforma(erro)
  }
}
