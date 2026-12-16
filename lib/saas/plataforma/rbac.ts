import "server-only"
import { NextResponse } from "next/server"
import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import {
  CABECALHOS_PLATAFORMA_NO_STORE,
  papelTemPermissao,
  resolverOperadorPlataforma,
  validarOrigemMutacao,
  type OperadorPlataforma,
  type PermissaoPlataforma,
} from "@/lib/saas/plataforma/rbac-core"

export * from "@/lib/saas/plataforma/rbac-core"

export function respostaJsonPlataforma(corpo: Record<string, unknown>, status = 200): NextResponse {
  return NextResponse.json(corpo, { status, headers: CABECALHOS_PLATAFORMA_NO_STORE })
}

/**
 * Gate único para todas as rotas `/api/platform/saas/*`.
 * Em mutações (`POST`/`PATCH`), valida também CSRF (Origin/Sec-Fetch-Site).
 */
export async function exigirOperadorPlataforma(
  req: Request,
  permissao: PermissaoPlataforma,
  opcoes: { falharSeTabelaAusente?: boolean } = { falharSeTabelaAusente: true },
): Promise<{ ok: true; operador: OperadorPlataforma } | { ok: false; resposta: NextResponse }> {
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method.toUpperCase())) {
    const csrf = validarOrigemMutacao(req)
    if (!csrf.ok) {
      return {
        ok: false,
        resposta: respostaJsonPlataforma(
          { ok: false, codigo: "ORIGEM_NAO_AUTORIZADA", error: "Requisição recusada por política de origem (CSRF)." },
          403,
        ),
      }
    }
  }
  const session = await auth()
  const authRes = await resolverOperadorPlataforma(prisma, session, opcoes)
  if (!authRes.ok) {
    return {
      ok: false,
      resposta: respostaJsonPlataforma({ ok: false, codigo: authRes.codigo, error: authRes.mensagem }, authRes.status),
    }
  }
  if (!papelTemPermissao(authRes.operador.papel, permissao)) {
    return {
      ok: false,
      resposta: respostaJsonPlataforma(
        {
          ok: false,
          codigo: "PAPEL_INSUFICIENTE_D12",
          error: "Seu papel operacional (PLATFORM_SUPORTE) não tem permissão para esta ação.",
        },
        403,
      ),
    }
  }
  return { ok: true, operador: authRes.operador }
}
