"use server"
import { requireModuleAction } from "@/lib/auth/module-access"

/**
 * Cadastros HUB: nomes repetidos de categoria, marca, fornecedor e serviço. Ler a lista é de
 * quem usa o Cadastros; mudar vários produtos de uma vez é só de administrador, como nas
 * outras ações em lote.
 */
import { revalidatePath } from "next/cache"
import { isCadastrosAdminPrincipal } from "@/lib/cadastros/cadastros-api-access"
import { requireCadastrosActionAccess } from "@/lib/cadastros/cadastros-action-access"
import { cadastrosAuditPrincipalFromSession } from "@/lib/cadastros/cadastros-audit-principal"
import {
  desfazerJuncao, juntarNomes, listarJuncoes, listarNomesEmUso, TIPOS_DE_NOME,
  type JuncaoFeita, type ResultadoNomes, type TipoNome, type TrocaDeNome,
} from "@/lib/cadastros/nomes-juntar"
import type { NomeEmUso } from "@/lib/cadastros/nomes-parecidos"

export type NomesDaLoja = { podeMudar: boolean; nomes: Record<TipoNome, NomeEmUso[]>; feitas: JuncaoFeita[] }

export async function carregarNomesDaLoja(storeId: string): Promise<NomesDaLoja> {
  await requireModuleAction(storeId, "catalog")

  const gate = await requireCadastrosActionAccess(storeId, "hub")
  const podeMudar = isCadastrosAdminPrincipal(gate.session)
  const [nomes, feitas] = await Promise.all([listarNomesEmUso(gate.storeId), podeMudar ? listarJuncoes(gate.storeId) : []])
  return { podeMudar, nomes, feitas }
}

export async function juntarNomesDaLoja(storeId: string, input: { tipo: TipoNome; trocas: TrocaDeNome[] }): Promise<ResultadoNomes> {
  await requireModuleAction(storeId, "catalog")

  const gate = await requireCadastrosActionAccess(storeId, "admin")
  if (!TIPOS_DE_NOME.includes(input?.tipo)) return { ok: false, message: "Escolha categoria, marca, fornecedor ou serviço." }
  const r = await juntarNomes({ storeId: gate.storeId, principal: cadastrosAuditPrincipalFromSession(gate.session) }, input.tipo, input.trocas)
  if (r.ok) revalidatePath("/dashboard/cadastros-v2")
  return r
}

export async function desfazerNomesDaLoja(storeId: string, juncaoId: string): Promise<ResultadoNomes> {
  await requireModuleAction(storeId, "catalog")

  const gate = await requireCadastrosActionAccess(storeId, "admin")
  const r = await desfazerJuncao({ storeId: gate.storeId, principal: cadastrosAuditPrincipalFromSession(gate.session) }, typeof juncaoId === "string" ? juncaoId : "")
  if (r.ok) revalidatePath("/dashboard/cadastros-v2")
  return r
}
