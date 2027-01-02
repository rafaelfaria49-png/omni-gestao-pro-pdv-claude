import "server-only"
import { Prisma } from "@/generated/prisma"
import { acquireStoreSettingsAdvisoryLock } from "@/lib/store-settings-put"
import { comContextoFinanceiro, FinanceiroScopeError } from "./financeiro-scope"
import { agoraDoBanco } from "./operacoes"
import {
  CATEGORIA_TAXA, CHAVE_RECEBIMENTOS, contaServeParaForma, FORMAS_RECEBIMENTO, lerConfigRecebimentos, preservarRecebimentos, proximaConfig,
  RecebimentosConfigError, salvarRecebimentosSchema, vinculoLigado, type ConfigRecebimentos, type VersaoRecebimentos,
} from "./recebimentos-contas"

/** Diz em que conta cai o dinheiro de cada forma de pagamento da loja, com a taxa e o prazo. */
export async function salvarRecebimentosContas(contexto: unknown, input: unknown): Promise<{ ligado: boolean }> {
  const lido = salvarRecebimentosSchema.safeParse(input)
  if (!lido.success) throw new FinanceiroScopeError(422, "Confira as contas e as taxas informadas.")
  const { corrigirTudo } = lido.data
  const formas = Object.fromEntries(FORMAS_RECEBIMENTO.map(f => {
    const r = lido.data.formas[f]
    return [f, f === "dinheiro" ? { ...r, prazoDias: 0, taxas: [0] } : f === "cartaoCredito" ? r : { ...r, taxas: r.taxas.slice(0, 1) }]
  })) as VersaoRecebimentos["formas"]

  return comContextoFinanceiro(contexto, async (tx, ctx) => {
    if (ctx.tipo !== "EMPRESA") throw new FinanceiroScopeError(422, "As vendas da loja só entram nas contas da Empresa.")
    const { storeId, perfilId } = ctx
    // Mesma trava das configurações da loja: as duas gravações dividem a coluna.
    await acquireStoreSettingsAdvisoryLock(tx, storeId)
    const guardado = await tx.storeSettings.findUnique({ where: { storeId }, select: { cardFees: true } })
    let atual: ConfigRecebimentos | null
    try { atual = lerConfigRecebimentos(guardado?.cardFees) } catch (e) {
      if (e instanceof RecebimentosConfigError) throw new FinanceiroScopeError(409, "O cadastro das taxas precisa de revisão. Fale com o suporte.")
      throw e
    }
    const ids = [...new Set(FORMAS_RECEBIMENTO.flatMap(f => formas[f].contaId ?? []))]
    if (!ids.length && !atual) throw new FinanceiroScopeError(422, "Escolha pelo menos uma conta.")
    const contas = new Map((await tx.carteiraFinanceira.findMany({
      where: { id: { in: ids }, storeId, ativo: true, OR: [{ perfilId }, { perfilId: null }] }, select: { id: true, tipo: true, createdAt: true },
    })).map(c => [c.id, c]))
    for (const f of FORMAS_RECEBIMENTO) {
      const id = formas[f].contaId, conta = id ? contas.get(id) : null
      if (id && (!conta || !contaServeParaForma(conta.tipo, f))) throw new FinanceiroScopeError(422, "Escolha uma conta ligada, do tipo certo para cada pagamento.")
    }
    let categoriaTaxaId = atual?.categoriaTaxaId ?? null
    if (!categoriaTaxaId && FORMAS_RECEBIMENTO.some(f => formas[f].contaId && formas[f].taxas.some(t => t > 0))) {
      const nomeNormalizado = CATEGORIA_TAXA.toLocaleLowerCase("pt-BR")
      categoriaTaxaId = (await tx.categoriaGasto.upsert({
        where: { perfilId_nomeNormalizado_natureza: { perfilId, nomeNormalizado, natureza: "DESPESA" } },
        create: { nome: CATEGORIA_TAXA, nomeNormalizado, natureza: "DESPESA", perfilId, storeId }, update: {}, select: { id: true },
      })).id
    }
    const agora = await agoraDoBanco(tx)
    let nova: ConfigRecebimentos
    try {
      nova = proximaConfig(atual, { formas, categoriaTaxaId, agora, corrigirTudo, contas: new Map([...contas].map(([id, c]) => [id, { criadaEm: c.createdAt }])) })
    } catch (e) {
      if (e instanceof RecebimentosConfigError) throw new FinanceiroScopeError(409, "Houve mudanças demais nas taxas. Escolha corrigir desde o início.")
      throw e
    }
    const cardFees = { ...(preservarRecebimentos(guardado?.cardFees ?? null, null) as Prisma.JsonObject | null), [CHAVE_RECEBIMENTOS]: nova } as unknown as Prisma.InputJsonObject
    await tx.storeSettings.upsert({ where: { storeId }, create: { storeId, cardFees }, update: { cardFees } })
    return { ligado: vinculoLigado(nova) }
  })
}
