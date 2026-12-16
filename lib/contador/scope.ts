/**
 * Contador HUB · escopo server-side interno (GOAL 006).
 *
 * Resolve a loja ativa para leituras do HUB interno e aplica a ACL multi-loja
 * (`canAccessStore`, mesma do GOAL 004 / `/api/ops/vendas-list`). A seleção da loja
 * vem do cookie de loja ativa — jamais é autorização por si só; a ACL da sessão decide.
 * A avaliação pura vive em `scope-core.ts` (testável); aqui fica só o IO.
 */
import { cookies } from "next/headers"
import { auth } from "@/auth"
import { ASSISTEC_ACTIVE_STORE_COOKIE } from "@/lib/store-defaults"
import { prisma } from "@/lib/prisma"
import { modulosDoPlano } from "@/lib/saas/enforcement"
import {
  avaliarAcessoContador,
  type ContadorScopeInterno,
  type EscopoContador,
} from "./scope-core"

export type { ContadorScopeInterno, EscopoContador } from "./scope-core"

/** Resolve o escopo real (sessão NextAuth + cookie de loja ativa + ACL). */
export async function requireContadorScope(): Promise<EscopoContador> {
  const session = await auth()
  const store = (await cookies()).get(ASSISTEC_ACTIVE_STORE_COOKIE)?.value ?? null
  const avaliacao = avaliarAcessoContador(session, store)
  if (!avaliacao.ok) return avaliacao
  // SAAS-003 (R-02 do SAAS-002): a loja EFETIVA do Contador é a do cookie — o gate de módulo da rota
  // pode ter avaliado outra candidata. Loja comercial (com organização) só usa o Contador se o PLANO
  // da organização incluir `accountant` (hoje nenhum inclui → recusado). Falha de leitura = recusa.
  if (!(await contadorNoPlanoDaLoja(avaliacao.storeId))) return { ok: false, motivo: "sem_permissao" }
  // Unico factory de producao do scope aceito pelos readers.
  return Object.freeze(avaliacao) as ContadorScopeInterno
}

/** Loja legada (sem organização) → true. Loja comercial → o plano precisa incluir `accountant`. */
async function contadorNoPlanoDaLoja(storeId: string): Promise<boolean> {
  try {
    const loja = await prisma.store.findUnique({
      where: { id: storeId },
      select: { organizationId: true, organization: { select: { subscription: { select: { planoId: true } } } } },
    })
    if (!loja) return false
    if (loja.organizationId === null) return true
    return modulosDoPlano(loja.organization?.subscription?.planoId ?? null, ["accountant"]).includes("accountant")
  } catch {
    return false
  }
}
