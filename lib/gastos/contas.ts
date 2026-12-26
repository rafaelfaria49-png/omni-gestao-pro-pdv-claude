import "server-only"
import { z } from "zod"
import { saldoCarteiraGasto, travarCarteirasGasto } from "@/lib/financeiro/services/carteiras-service"
import { comContextoFinanceiro, FinanceiroScopeError, LIMITE_CENTAVOS, storeDoContexto, validarCentavos } from "./financeiro-scope"
import { agoraDoBanco } from "./operacoes"
import { exigirPeriodosAbertosGasto, travarPeriodosGasto } from "./periodo"
import { diaNoFusoConsulta, FUSO_FINANCEIRO } from "./query-calculo"
import { FORMAS_RECEBIMENTO, lerConfigRecebimentos, ORIGEM_ACERTO_SALDO } from "./recebimentos-contas"
import { saldoContaComVendas } from "./recebimentos-leitura"

const criarSchema = z.object({
  nome: z.string().trim().min(1).max(120),
  tipo: z.enum(["caixa", "banco", "dinheiro", "credito", "debito", "investimento"]),
  saldoInicialCentavos: z.union([z.string(), z.number()]).default("0"),
  identificadorInstrumento: z.string().trim().min(1).max(120).optional(),
  instituicao: z.string().trim().min(1).max(120).optional(),
}).strict()

/** Conta não é perfil, categoria ou forma de pagamento. Nenhum chamador operacional pessoal. */
export async function criarContaFinanceira(contexto: unknown, input: unknown) {
  const parsed = criarSchema.safeParse(input)
  if (!parsed.success) throw new FinanceiroScopeError(422)
  const p = parsed.data
  const cents = validarCentavos(p.saldoInicialCentavos, true)
  return comContextoFinanceiro(contexto, (tx, ctx) => tx.carteiraFinanceira.create({ data: {
    nome: p.nome, tipo: p.tipo, instituicao: p.instituicao,
    identificadorInstrumento: p.identificadorInstrumento, storeId: storeDoContexto(ctx), perfilId: ctx.perfilId,
    saldoInicial: Number(cents) / 100, saldoAtual: Number(cents) / 100,
    saldoInicialCentavos: cents.toString(), saldoAtualCentavos: cents.toString(), precisaoStatus: "CENTAVOS",
  } }))
}

const alterarSchema = z.object({ id: z.string().min(1).max(191), ativo: z.boolean() }).strict()
export async function definirContaFinanceiraAtiva(contexto: unknown, input: unknown) {
  const parsed = alterarSchema.safeParse(input)
  if (!parsed.success) throw new FinanceiroScopeError(422)
  return comContextoFinanceiro(contexto, async (tx, ctx) => {
    const where = { id: parsed.data.id, perfilId: ctx.perfilId, storeId: storeDoContexto(ctx) }
    if (!await tx.carteiraFinanceira.findFirst({ where })) throw new FinanceiroScopeError()
    if (!parsed.data.ativo && where.storeId) {
      const ajustes = await tx.storeSettings.findUnique({ where: { storeId: where.storeId }, select: { cardFees: true } })
      const vigente = lerConfigRecebimentos(ajustes?.cardFees)?.versoes.at(-1)
      if (vigente && FORMAS_RECEBIMENTO.some(f => vigente.formas[f].contaId === where.id)) {
        throw new FinanceiroScopeError(409, "Esta conta recebe as vendas da loja. Escolha outra em “Vendas da loja” antes de desligar.")
      }
    }
    return tx.carteiraFinanceira.update({ where: { id: parsed.data.id }, data: { ativo: parsed.data.ativo } })
  })
}

const acertoSchema = z.object({
  id: z.string().min(1).max(191), saldoCentavos: z.string(), saldoVistoCentavos: z.string(),
}).strict()

/** Põe a conta no valor que o dono conferiu, com um lançamento só da diferença. Nada antigo é alterado. */
export async function acertarSaldoConta(contexto: unknown, input: unknown) {
  const parsed = acertoSchema.safeParse(input)
  if (!parsed.success) throw new FinanceiroScopeError(422, "Informe o saldo de hoje.")
  const p = parsed.data, novo = validarCentavos(p.saldoCentavos, true), visto = validarCentavos(p.saldoVistoCentavos, true)
  return comContextoFinanceiro(contexto, async (tx, ctx) => {
    const agora = await agoraDoBanco(tx), dia = diaNoFusoConsulta(agora, FUSO_FINANCEIRO)
    await travarPeriodosGasto(tx, ctx, [dia])
    await exigirPeriodosAbertosGasto(tx, ctx, [dia])
    const conta = (await travarCarteirasGasto(tx, ctx, [p.id], p.id)).get(p.id)!
    const atual = await saldoContaComVendas(tx, ctx, conta, agora), diferenca = novo - atual
    // Entrou uma venda enquanto a tela estava aberta: a diferença seria outra.
    if (atual !== visto) throw new FinanceiroScopeError(409, "O saldo mudou agora há pouco. Confira o valor e tente de novo.")
    if (diferenca === BigInt(0)) throw new FinanceiroScopeError(422, "A conta já está com esse saldo.")
    const valor = diferenca < BigInt(0) ? -diferenca : diferenca
    if (valor > LIMITE_CENTAVOS) throw new FinanceiroScopeError(422, "Confira o valor informado.")
    await tx.movimentacaoFinanceira.create({ data: {
      perfilId: ctx.perfilId, storeId: storeDoContexto(ctx), tipo: diferenca > BigInt(0) ? "entrada" : "saida", origem: ORIGEM_ACERTO_SALDO,
      descricao: "Acerto de saldo", carteiraId: conta.id, valor: Number(valor) / 100, valorCentavos: valor.toString(), precisaoStatus: "CENTAVOS", ocorridoEm: agora,
    } })
    await saldoCarteiraGasto(tx, ctx, conta, true)
    return { id: conta.id, nome: conta.nome }
  })
}
