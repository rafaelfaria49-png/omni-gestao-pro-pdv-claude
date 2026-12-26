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
import { clubeDaLoja, levarClubeNasTrocas } from "@/lib/cadastros/clube-categorias"
import {
  desfazerJuncao, juntarNomes, listarJuncoes, listarNomesEmUso, TIPOS_DE_NOME,
  type JuncaoFeita, type ResultadoNomes, type TipoNome, type TrocaDeNome,
} from "@/lib/cadastros/nomes-juntar"
import type { NomeEmUso } from "@/lib/cadastros/nomes-parecidos"
import type { ClubeDasCategorias } from "@/lib/loyalty/category-groups"

/** `clube` nulo = a loja não usa o Clube. */
export type NomesDaLoja = { podeMudar: boolean; nomes: Record<TipoNome, NomeEmUso[]>; feitas: JuncaoFeita[]; clube?: ClubeDasCategorias | null }

export async function carregarNomesDaLoja(storeId: string): Promise<NomesDaLoja> {
  await requireModuleAction(storeId, "catalog")

  const gate = await requireCadastrosActionAccess(storeId, "hub")
  const podeMudar = isCadastrosAdminPrincipal(gate.session)
  const [nomes, feitas, clube] = await Promise.all([listarNomesEmUso(gate.storeId), podeMudar ? listarJuncoes(gate.storeId) : [], clubeDaLoja(gate)])
  return { podeMudar, nomes, feitas, clube }
}

export async function juntarNomesDaLoja(storeId: string, input: { tipo: TipoNome; trocas: TrocaDeNome[] }): Promise<ResultadoNomes> {
  await requireModuleAction(storeId, "catalog")

  const gate = await requireCadastrosActionAccess(storeId, "admin")
  if (!TIPOS_DE_NOME.includes(input?.tipo)) return { ok: false, message: "Escolha categoria, marca, fornecedor ou serviço." }
  const r = await juntarNomes(
    { storeId: gate.storeId, principal: cadastrosAuditPrincipalFromSession(gate.session) }, input.tipo, input.trocas,
    // O Clube muda antes dos produtos: o contrário deixaria um intervalo sem cashback no caixa.
    input.tipo === "categoria" ? (trocas) => levarClubeNasTrocas(gate, trocas) : undefined,
  )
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
