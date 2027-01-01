import type { PrismaClient, SubscriptionPlan } from "@/generated/prisma"
import { gestorMoneyAtivoParaLoja } from "@/lib/gastos/ativacao"
import { hojeSaoPaulo } from "@/lib/gestor-money/money"

/** Leituras de IA por mês incluídas em cada plano. Cada frase, áudio, foto ou PDF lido pela IA conta uma. */
export const LEITURAS_IA_POR_PLANO: Record<SubscriptionPlan, number> = { BRONZE: 300, PRATA: 1000, OURO: 3000 }
export const MAXIMO_LEITURAS_IA_MES = 100_000

export type TipoLeituraIa = "textos" | "audios" | "arquivos"
type Db = Pick<PrismaClient, "perfilMembro" | "gmIaUso" | "$queryRaw">

export const MENSAGEM_TETO_IA =
  "Não há mais leituras de áudio e foto disponíveis neste mês. Escreva o lançamento por texto, como “gastei 50 no posto”."

/** Teto da loja: o definido na liberação ou o do plano. Loja liberada direto no servidor fica com o maior. */
export function tetoLeiturasIa(liberacao: { leiturasIaMes: number | null } | null, plano: SubscriptionPlan): number {
  return liberacao ? liberacao.leiturasIaMes ?? LEITURAS_IA_POR_PLANO[plano] : Math.max(...Object.values(LEITURAS_IA_POR_PLANO))
}

/** A loja que responde pelo uso da pessoa: a primeira liberada em que ela tem acesso ao perfil financeiro. */
async function lojaDaConta(db: Db, userId: string) {
  const acessos = await db.perfilMembro.findMany({
    where: { adminUserId: userId, revogadoEm: null, perfil: { ativo: true } }, orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { storeId: true, vinculoLoja: { select: { store: { select: { subscriptionPlan: true, gmLiberacao: { select: { leiturasIaMes: true } } } } } } },
  })
  const acesso = acessos.find(a => gestorMoneyAtivoParaLoja(a.storeId))
  if (!acesso) return null
  const { subscriptionPlan, gmLiberacao } = acesso.vinculoLoja.store
  return { storeId: acesso.storeId, teto: tetoLeiturasIa(gmLiberacao, subscriptionPlan) }
}

export const mesDoUso = (agora = new Date()) => hojeSaoPaulo(agora).slice(0, 7)

/**
 * Conta uma leitura ANTES de chamar a IA. Falso = o mês acabou (ou a pessoa não tem loja): não chamar.
 * A conferência e a soma são um comando só: pedidos ao mesmo tempo nunca passam do teto.
 */
export async function reservarLeituraIa(db: Db, userId: string, tipo: TipoLeituraIa, agora = new Date()): Promise<boolean> {
  const conta = await lojaDaConta(db, userId)
  if (!conta || conta.teto <= 0) return false
  const mes = mesDoUso(agora), [t, a, d] = (["textos", "audios", "arquivos"] as const).map(c => c === tipo ? 1 : 0)
  const gravou = await db.$queryRaw<unknown[]>`
    INSERT INTO "gm_ia_uso" ("storeId", "mes", "textos", "audios", "arquivos") VALUES (${conta.storeId}, ${mes}, ${t}, ${a}, ${d})
    ON CONFLICT ("storeId", "mes") DO UPDATE SET "textos" = "gm_ia_uso"."textos" + ${t}, "audios" = "gm_ia_uso"."audios" + ${a},
      "arquivos" = "gm_ia_uso"."arquivos" + ${d}, "updatedAt" = CURRENT_TIMESTAMP
    WHERE "gm_ia_uso"."textos" + "gm_ia_uso"."audios" + "gm_ia_uso"."arquivos" < ${conta.teto}
    RETURNING "mes"`
  return gravou.length > 0
}

export interface UsoIaMes { mes: string; usadas: number; teto: number }

export async function usoIaDaPessoa(db: Db, userId: string, agora = new Date()): Promise<UsoIaMes | null> {
  const conta = await lojaDaConta(db, userId)
  if (!conta) return null
  const mes = mesDoUso(agora)
  const uso = await db.gmIaUso.findUnique({ where: { storeId_mes: { storeId: conta.storeId, mes } } })
  return { mes, usadas: uso ? uso.textos + uso.audios + uso.arquivos : 0, teto: conta.teto }
}
