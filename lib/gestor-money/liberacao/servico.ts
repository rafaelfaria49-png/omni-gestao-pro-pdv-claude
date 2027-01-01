import "server-only"
import { z } from "zod"
import type { SubscriptionPlan } from "@/generated/prisma"
import { parseModuleAccess, resolveStoreModules } from "@/lib/auth/access-policy"
import { gestorMoneyAtivo, liberadaPeloServidor } from "@/lib/gastos/ativacao"
import { AcessoPerfilError, prepararPerfilDaLoja } from "@/lib/gastos/membros"
import { prisma } from "@/lib/prisma"
import { carregarLojasLiberadas } from "./lojas"
import { MAXIMO_LEITURAS_IA_MES, mesDoUso, tetoLeiturasIa, LEITURAS_IA_POR_PLANO } from "./uso-ia"

export const liberacaoSchema = z.object({
  storeId: z.string().trim().min(1).max(191),
  ativo: z.boolean(),
  whatsapp: z.boolean(),
  /** Nulo = o do plano. */
  leiturasIaMes: z.number().int().min(0).max(MAXIMO_LEITURAS_IA_MES).nullable(),
}).strict()

export interface LiberacaoDaLoja {
  storeId: string
  nome: string
  plano: SubscriptionPlan
  ativo: boolean
  /** Liberada por variável do servidor: a tela não desliga. */
  peloServidor: boolean
  whatsapp: boolean
  leiturasIaMes: number | null
  tetoDoPlano: number
  teto: number
  usadasNoMes: number
  pessoas: number
}

/** Todas as lojas com o estado do Gestor Money. Sem valores nem dados financeiros. */
export async function listarLiberacoes(agora = new Date()): Promise<LiberacaoDaLoja[]> {
  const lojas = await prisma.store.findMany({
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: { id: true, name: true, subscriptionPlan: true, gmLiberacao: true,
      gmIaUso: { where: { mes: mesDoUso(agora) } },
      financeiroPerfil: { select: { _count: { select: { membros: { where: { revogadoEm: null } } } } } } },
  })
  return lojas.map(l => {
    const uso = l.gmIaUso[0], peloServidor = liberadaPeloServidor(l.id)
    return {
      storeId: l.id, nome: l.name?.trim() || l.id, plano: l.subscriptionPlan, ativo: Boolean(l.gmLiberacao?.ativo) || peloServidor, peloServidor,
      whatsapp: l.gmLiberacao?.whatsapp ?? false, leiturasIaMes: l.gmLiberacao?.leiturasIaMes ?? null,
      tetoDoPlano: LEITURAS_IA_POR_PLANO[l.subscriptionPlan], teto: tetoLeiturasIa(l.gmLiberacao, l.subscriptionPlan),
      usadasNoMes: uso ? uso.textos + uso.audios + uso.arquivos : 0, pessoas: l.financeiroPerfil?._count.membros ?? 0,
    }
  })
}

/**
 * Libera ou suspende o Gestor Money de uma loja. Liberar cria o que falta (perfil, acessos, categorias e o módulo
 * Financeiro); suspender só tira a tela: nada é apagado e liberar de novo devolve tudo.
 */
export async function salvarLiberacao(input: z.infer<typeof liberacaoSchema>, autorId: string) {
  if (!gestorMoneyAtivo()) throw new AcessoPerfilError("modulo_desligado", 409)
  const { storeId, ...pedido } = input
  const dados = { ...pedido, ativo: pedido.ativo || liberadaPeloServidor(storeId) }
  const resultado = await prisma.$transaction(async tx => {
    const loja = await tx.store.findUnique({ where: { id: storeId }, select: { name: true, moduleAccess: true } })
    if (!loja) throw new AcessoPerfilError("loja_inexistente", 404)
    const antes = await tx.gmLiberacao.findUnique({ where: { storeId } })
    let financeiroLiberado = false
    if (dados.ativo) {
      await prepararPerfilDaLoja(tx, storeId, autorId)
      // O Gestor Money mora no módulo Financeiro. Loja sem lista de módulos já usa todos.
      const politica = parseModuleAccess(loja.moduleAccess)
      if (!resolveStoreModules(loja.moduleAccess).includes("finance")) {
        await tx.store.update({ where: { id: storeId }, data: { moduleAccess: { version: 1, modules: [...(politica?.modules ?? []), "finance"] } } })
        financeiroLiberado = true
      }
    }
    const gravar = { ...dados, whatsapp: dados.ativo && dados.whatsapp, atualizadoPorId: autorId }
    const depois = await tx.gmLiberacao.upsert({ where: { storeId }, create: { storeId, ...gravar }, update: gravar })
    return { nome: loja.name?.trim() || storeId, antes, depois, financeiroLiberado }
  })
  await carregarLojasLiberadas(prisma)
  return resultado
}
