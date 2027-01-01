import "server-only"
import { z } from "zod"
import { comContextoFinanceiro, FinanceiroScopeError, storeDoContexto, validarCentavos } from "./financeiro-scope"

const criarSchema = z.object({
  nome: z.string().trim().min(1).max(120), natureza: z.enum(["DESPESA", "RECEITA"]),
}).strict()

const normalizar = (nome: string) => nome.normalize("NFKC").replace(/\s+/g, " ").toLocaleLowerCase("pt-BR")

/** Cria de uma vez as que faltam; as que já existem, ligadas ou não, ficam como estão. */
export async function criarCategoriasDespesa(contexto: unknown, nomes: readonly string[]) {
  return comContextoFinanceiro(contexto, async (tx, ctx) => {
    const { count } = await tx.categoriaGasto.createMany({ skipDuplicates: true, data: nomes.map(nome => ({
      nome, nomeNormalizado: normalizar(nome), natureza: "DESPESA", perfilId: ctx.perfilId, storeId: storeDoContexto(ctx) })) })
    return count
  })
}

export async function criarCategoriaGasto(contexto: unknown, input: unknown) {
  const parsed = criarSchema.safeParse(input)
  if (!parsed.success) throw new FinanceiroScopeError(422)
  const p = parsed.data
  const nomeNormalizado = normalizar(p.nome)
  return comContextoFinanceiro(contexto, async (tx, ctx) => {
    const row = await tx.categoriaGasto.upsert({
      where: { perfilId_nomeNormalizado_natureza: { perfilId: ctx.perfilId, nomeNormalizado, natureza: p.natureza } },
      create: { ...p, nomeNormalizado, perfilId: ctx.perfilId, storeId: storeDoContexto(ctx) }, update: {},
    })
    if (!row.ativo) throw new FinanceiroScopeError()
    return row
  })
}

const limiteSchema = z.object({ id: z.string().min(1).max(191), limiteMensalCentavos: z.string().nullable() }).strict()
/** Quanto pretende gastar por mês na categoria. Só avisa: nenhum lançamento é recusado por causa dele. */
export async function definirLimiteCategoriaGasto(contexto: unknown, input: unknown) {
  const parsed = limiteSchema.safeParse(input)
  if (!parsed.success) throw new FinanceiroScopeError(422)
  const limite = parsed.data.limiteMensalCentavos === null ? null : validarCentavos(parsed.data.limiteMensalCentavos)
  if (limite !== null && limite <= BigInt(0)) throw new FinanceiroScopeError(422, "Informe um limite maior que zero.")
  return comContextoFinanceiro(contexto, async (tx, ctx) => {
    const where = { id: parsed.data.id, perfilId: ctx.perfilId, storeId: storeDoContexto(ctx), natureza: "DESPESA" }
    if (!await tx.categoriaGasto.findFirst({ where })) throw new FinanceiroScopeError()
    return tx.categoriaGasto.update({ where: { id: parsed.data.id }, data: { limiteMensalCentavos: limite?.toString() ?? null } })
  })
}

const alterarSchema = z.object({ id: z.string().min(1).max(191), ativo: z.boolean() }).strict()
export async function definirCategoriaGastoAtiva(contexto: unknown, input: unknown) {
  const parsed = alterarSchema.safeParse(input)
  if (!parsed.success) throw new FinanceiroScopeError(422)
  return comContextoFinanceiro(contexto, async (tx, ctx) => {
    const where = { id: parsed.data.id, perfilId: ctx.perfilId, storeId: storeDoContexto(ctx) }
    if (!await tx.categoriaGasto.findFirst({ where })) throw new FinanceiroScopeError()
    return tx.categoriaGasto.update({ where: { id: parsed.data.id }, data: { ativo: parsed.data.ativo } })
  })
}
