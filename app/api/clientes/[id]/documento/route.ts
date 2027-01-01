import { requireModuleApi } from "@/lib/auth/module-access"
import { clientPrivateJson } from "@/lib/cadastros/client-private-response"
import { prisma } from "@/lib/prisma"
import { requireCadastrosHubApi } from "@/lib/cadastros/hub-api-gate"
import { cadastrosAuditPrincipalFromSession } from "@/lib/cadastros/cadastros-audit-principal"
import { isValidClientDocument, normalizeDocumentDigits } from "@/lib/cadastros/client-identity/document"
import { updateClient } from "@/lib/cadastros/client-write-service"
import { mapClientWriteFailureToResponse } from "@/lib/cadastros/client-write-http"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

function json(data: unknown, init?: ResponseInit) {
  return clientPrivateJson(data, init)
}

/**
 * Completa o CPF/CNPJ de um cliente SEM documento válido, a partir do PDV (à prazo / carnê).
 *
 * Mesma permissão do cadastro rápido (`/api/clientes/quick`): o caixa completa o que falta,
 * mas trocar um documento válido continua sendo do Cadastros (ADMIN, `PATCH /api/clientes/[id]`).
 *
 * `candidatosConfirmados`: outro cliente tem o mesmo contato e a pessoa confirmou que o
 * documento é deste. Sem isso o service responde 409 com os candidatos.
 */
export async function PATCH(req: Request, context: { params: Promise<{ id: string }> }) {
  const moduleDenied = await requireModuleApi(req, "sharedCatalog")
  if (moduleDenied) return moduleDenied

  try {
    const gate = await requireCadastrosHubApi(req, "write", "shared")
    if (!gate.ok) return gate.response
    const storeId = gate.storeId

    const id = (await context.params).id?.trim()
    if (!id) return json({ error: "Cliente inválido." }, { status: 400 })

    const body = (await req.json().catch(() => ({}))) as {
      document?: unknown
      candidatosConfirmados?: unknown
    }
    const document = typeof body.document === "string" ? body.document.trim() : ""
    if (!isValidClientDocument(document)) {
      return json({ error: "CPF ou CNPJ inválido. Confira os números.", code: "DOCUMENTO_INVALIDO" }, { status: 400 })
    }

    const atual = await prisma.cliente.findFirst({ where: { id, storeId }, select: { document: true } })
    if (!atual) return json({ error: "Cliente não encontrado." }, { status: 404 })
    if (isValidClientDocument(atual.document)) {
      // Reenvio depois de queda de conexão: já está gravado, não é erro.
      if (normalizeDocumentDigits(atual.document) === normalizeDocumentDigits(document)) return json({ ok: true, document })
      return json(
        {
          error: "Este cliente já tem outro CPF/CNPJ no cadastro. Escolha o cliente de novo para usar o que está salvo.",
          code: "DOCUMENTO_JA_CADASTRADO",
        },
        { status: 409 },
      )
    }

    const candidatos = Array.isArray(body.candidatosConfirmados)
      ? body.candidatosConfirmados.filter((c): c is string => typeof c === "string")
      : []
    const written = await updateClient(
      { storeId, principal: cadastrosAuditPrincipalFromSession(gate.session) },
      id,
      { document },
      candidatos.length
        ? {
            reviewDecision: {
              action: "PROCEED_UPDATE",
              expectedOutcome: "POSSIBLE_CONTACT_MATCH",
              expectedCandidateIds: candidatos,
            },
          }
        : undefined,
    )
    if (!written.ok) return mapClientWriteFailureToResponse(written)

    return json({ ok: true, document })
  } catch {
    console.error("[api/clientes/documento PATCH]")
    return json({ error: "Falha ao salvar o CPF/CNPJ. Tente de novo." }, { status: 503 })
  }
}
