"use server"

/**
 * TABELA-TELAS-001 — Server Actions da tabela de preços de telas (Cadastros › Serviços).
 * Autoridade: sessão + loja autorizada + Cadastros. Consultar é de quem vende ou atende; custo, sobra e regra
 * só saem (e só são alterados) para dono e gerente, pela mesma regra de custo dos aparelhos.
 * Falhas são DEVOLVIDAS: em produção, erro lançado por Server Action chega mascarado na tela.
 */
import { prisma } from "@/lib/prisma"
import { requireModuleAction } from "@/lib/auth/module-access"
import { isPlatformSession } from "@/lib/auth/access-policy"
import { aparelhoPermissionsForRole } from "@/lib/aparelhos/permissions"
import { requireCadastrosActionAccess } from "@/lib/cadastros/cadastros-action-access"
import { cadastrosAuditPrincipalFromSession } from "@/lib/cadastros/cadastros-audit-principal"
import * as svc from "@/lib/cadastros/telas/servico"
import type { SalvarModeloInput, TelasContexto, TelasResultado } from "@/lib/cadastros/telas/servico"

async function executar<T>(storeId: string, modulo: "service" | "sharedCatalog", fn: (ctx: TelasContexto) => Promise<TelasResultado<T>>): Promise<TelasResultado<T>> {
  let ctx: TelasContexto
  try {
    const sid = typeof storeId === "string" ? storeId.trim() : ""
    await requireModuleAction(sid, modulo)
    const acesso = await requireCadastrosActionAccess(sid, "hub")
    const { verCusto } = aparelhoPermissionsForRole(acesso.session.user.role, { platform: isPlatformSession(acesso.session) })
    ctx = { storeId: acesso.storeId, verCusto, principal: cadastrosAuditPrincipalFromSession(acesso.session) }
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Sem permissão para esta unidade." }
  }
  try {
    return await fn(ctx)
  } catch (e) {
    if ((e as { code?: string } | null)?.code === "P2021") {
      return { ok: false, message: "A tabela de telas ainda não foi instalada neste sistema." }
    }
    console.error("[telas-precos]", e instanceof Error ? e.message.slice(0, 300) : "erro")
    return { ok: false, message: "Não foi possível concluir agora. Nada foi alterado; tente de novo." }
  }
}

export async function listarTelas(storeId: string) {
  return executar(storeId, "sharedCatalog", async (ctx) => ({ ok: true as const, value: await svc.listarPainel(prisma, ctx) }))
}
export async function salvarRegraTelas(storeId: string, input: { config: unknown; version: number }) {
  return executar(storeId, "service", (ctx) => svc.salvarRegra(prisma, ctx, input))
}
export async function salvarTelaModelo(storeId: string, input: SalvarModeloInput) {
  return executar(storeId, "service", (ctx) => svc.salvarModelo(prisma, ctx, input))
}
export async function removerTelaModelo(storeId: string, input: { id: string; version: number }) {
  return executar(storeId, "service", (ctx) => svc.removerModelo(prisma, ctx, input))
}
