/**
 * Ligar categoria do estoque a um grupo do Clube, a partir do Cadastros.
 *
 * Só ACRESCENTA nome: nenhum nome sai do mapa nem troca de grupo aqui, então venda antiga,
 * devolução e "Desfazer" continuam achando o cashback de antes. Versão publicada é imutável:
 * cada ligação publica uma versão nova, igual à vigente e com os nomes a mais.
 */
import { LoyaltyError, isLoyaltyError } from "../contracts/errors"
import type { LoyaltyRulesV1 } from "../contracts/rules"
import { grupoDoNome, montarClube, type ClubeDasCategorias, type LigacaoAoClube } from "../category-groups"
import { inTx, lockProgram, type Db, type Tx } from "./db"
import { audit } from "./events"
import { cancelScheduled, createDraft, loadActiveContext, publishDraft, simulateDraft, updateDraft } from "./program"

type Env = Record<string, string | undefined>

/** `null` = Clube desligado nesta loja: não há o que perguntar. */
export async function lerClubeDasCategorias(db: Db | Tx, storeId: string, podeLigar: boolean, env: Env = process.env): Promise<ClubeDasCategorias | null> {
  try {
    return montarClube((await loadActiveContext(db, storeId, new Date(), env)).rules, podeLigar)
  } catch (e) {
    if (isLoyaltyError(e) && e.code === "LOYALTY_DISABLED") return null
    throw e
  }
}

/** `null` = estas regras já têm todos os nomes (ou não têm o grupo pedido). */
function comNomes(rules: LoyaltyRulesV1, ligacoes: readonly LigacaoAoClube[]): LoyaltyRulesV1 | null {
  const clube = montarClube(rules, true)
  const novas = ligacoes.filter((l) => !grupoDoNome(clube, l.nome) && clube.grupos.some((g) => g.code === l.grupo))
  return novas.length ? { ...rules, categoryMapping: { ...rules.categoryMapping, ...Object.fromEntries(novas.map((l) => [l.nome, l.grupo])) } } : null
}

export async function ligarCategoriasAoClube(db: Db | Tx, args: { storeId: string; ligacoes: readonly LigacaoAoClube[]; actorUserId: string; env?: Env }): Promise<void> {
  const { storeId, ligacoes, actorUserId, env = process.env } = args
  await inTx(db, async (tx) => {
    const { program } = await loadActiveContext(tx, storeId, new Date(), env)
    await lockProgram(tx, storeId, program.id)
    // Relê depois da trava: outra pessoa pode ter acabado de publicar.
    const now = new Date()
    const { rules } = await loadActiveContext(tx, storeId, now, env)
    if (ligacoes.some((l) => !rules.categories.some((c) => c.code === l.grupo))) throw new LoyaltyError("RULES_INVALID", { reason: "GRUPO_INEXISTENTE" })
    const base = { storeId, programId: program.id, actorUserId }
    const publicar = async (novas: LoyaltyRulesV1, effectiveFrom: Date) => {
      const { id: versionId } = await createDraft(tx, { ...base, rules: novas })
      await simulateDraft(tx, { ...base, versionId, now })
      await publishDraft(tx, { ...base, versionId, effectiveFrom, now })
    }
    // Rascunho e versão agendada substituem a vigente depois: sem os nomes, o cashback sumiria nesse dia.
    const futuras = await tx.loyaltyRulesVersion.findMany({
      where: { programId: program.id, OR: [{ state: "RASCUNHO" }, { state: "PUBLICADA", effectiveFrom: { gt: now } }] }, orderBy: { number: "asc" },
    })
    const vigente = comNomes(rules, ligacoes)
    if (vigente) await publicar(vigente, now)
    for (const v of futuras) {
      const novas = comNomes(v.rules as LoyaltyRulesV1, ligacoes)
      if (!novas) continue
      if (v.state === "RASCUNHO") await updateDraft(tx, { ...base, versionId: v.id, rules: novas })
      else {
        await cancelScheduled(tx, { ...base, versionId: v.id, now, reason: "Refeita com as categorias novas do Cadastros" })
        await publicar(novas, v.effectiveFrom!)
      }
    }
    if (vigente) await audit(tx, { ...base, action: "CATEGORIAS_LIGADAS", details: { ligacoes } })
  })
}
