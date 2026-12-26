"use server"
import { requireModuleAction } from "@/lib/auth/module-access"

/** Cadastros HUB: grupo do Clube (cashback e pontos) de uma categoria de produto. */
import { requireCadastrosActionAccess } from "@/lib/cadastros/cadastros-action-access"
import { clubeDaLoja, ligarNoClube } from "@/lib/cadastros/clube-categorias"
import type { ClubeDasCategorias, LigacaoAoClube } from "@/lib/loyalty/category-groups"

/** `null` = a loja não usa o Clube. */
export async function carregarClubeDasCategorias(storeId: string): Promise<ClubeDasCategorias | null> {
  await requireModuleAction(storeId, "catalog")

  return clubeDaLoja(await requireCadastrosActionAccess(storeId, "hub"))
}

export async function ligarCategoriaAoClube(storeId: string, input: LigacaoAoClube): Promise<{ ok: true } | { ok: false; message: string }> {
  await requireModuleAction(storeId, "catalog")

  const gate = await requireCadastrosActionAccess(storeId, "hub")
  const nome = typeof input?.nome === "string" ? input.nome.trim() : ""
  const grupo = typeof input?.grupo === "string" ? input.grupo : ""
  if (!nome || !grupo) return { ok: false, message: "Escolha o grupo do Clube." }
  const message = await ligarNoClube(gate, [{ nome, grupo }])
  return message ? { ok: false, message } : { ok: true }
}
