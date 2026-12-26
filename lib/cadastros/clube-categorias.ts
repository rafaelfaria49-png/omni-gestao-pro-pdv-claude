/**
 * Cadastros → Clube: escolher o grupo de uma categoria nova e não deixar uma junção de nomes
 * tirar o cashback dos produtos sem ninguém perceber.
 */
import "server-only"
import type { Session } from "next-auth"
import { getPermissionsFromSession } from "@/lib/auth/enterprise-permissions"
import type { TrocaDeNome } from "@/lib/cadastros/nomes-juntar"
import { grupoDoNome, MAX_NOME_NO_CLUBE, type ClubeDasCategorias, type LigacaoAoClube } from "@/lib/loyalty/category-groups"
import { loyaltyPermissionsFrom } from "@/lib/loyalty/contracts/permissions"
import { lerClubeDasCategorias, ligarCategoriasAoClube } from "@/lib/loyalty/server/category-mapping"
import { prisma } from "@/lib/prisma"

type Acesso = { storeId: string; session: Session }

/** Escolher o grupo publica regras do Clube: vale a mesma permissão da tela do Clube. */
const podeLigar = ({ storeId, session }: Acesso) => loyaltyPermissionsFrom(getPermissionsFromSession(session, storeId)).publishRules

export function clubeDaLoja(acesso: Acesso): Promise<ClubeDasCategorias | null> {
  return lerClubeDasCategorias(prisma, acesso.storeId, podeLigar(acesso))
}

/** Mensagem do que impediu, ou `null` quando os nomes ficaram no Clube. */
export async function ligarNoClube(acesso: Acesso, ligacoes: LigacaoAoClube[]): Promise<string | null> {
  if (!podeLigar(acesso)) return "Seu acesso não muda as regras do Clube. Peça a quem cuida do Clube."
  const longo = ligacoes.find((l) => l.nome.length > MAX_NOME_NO_CLUBE)
  if (longo) return `O Clube aceita nomes de até ${MAX_NOME_NO_CLUBE} letras. Encurte “${longo.nome}”.`
  try {
    await ligarCategoriasAoClube(prisma, { storeId: acesso.storeId, ligacoes, actorUserId: acesso.session.user.id })
    return null
  } catch (e) {
    console.error("[clube-categorias] operation_failed:", e instanceof Error ? e.name : "unknown")
    return "Não foi possível mudar o Clube agora. Tente de novo."
  }
}

/**
 * Antes de mudar os produtos: nome final que ainda não está no Clube entra no grupo escolhido.
 * Se a junção tiraria cashback e ninguém escolheu, a mudança para aqui.
 */
export async function levarClubeNasTrocas(acesso: Acesso, trocas: readonly TrocaDeNome[]): Promise<string | null> {
  const clube = await clubeDaLoja(acesso)
  if (!clube) return null
  const ligacoes: LigacaoAoClube[] = []
  for (const { de, para, grupo } of trocas) {
    if (grupoDoNome(clube, para)) continue
    if (grupo) ligacoes.push({ nome: para, grupo })
    else if (grupo === undefined && de.some((nome) => grupoDoNome(clube, nome))) {
      return clube.podeLigar
        ? `“${para}” ainda não está no Clube e os produtos perderiam o cashback. Atualize a página e escolha o grupo.`
        : `“${para}” ainda não está no Clube e os produtos perderiam o cashback. Peça a quem cuida do Clube para fazer esta mudança.`
    }
  }
  return ligacoes.length ? ligarNoClube(acesso, ligacoes) : null
}
