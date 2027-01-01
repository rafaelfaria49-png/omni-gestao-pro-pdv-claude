import "server-only"
import { createHash } from "node:crypto"
import { z } from "zod"
import type { GmRecorrencia, Prisma } from "@/generated/prisma"
import { appendFinanceiroHistorico, mergeFinanceiroPayload } from "@/lib/financeiro/contracts/payload"
import { revalidateFinanceiroContexto } from "./access"
import {
  comContextoFinanceiro, FinanceiroScopeError, identidadeFinanceira, storeDoContexto, validarCentavos, type FinanceiroDb,
} from "./financeiro-scope"
import { dataCivil, diaSaoPaulo } from "./operacao-schema"
import { agoraDoBanco } from "./operacoes"
import { saldoTituloConsulta } from "./query-calculo"
import { comLeituraFinanceira } from "./read-scope"
import {
  chaveDaRecorrencia, DIAS_ANTECEDENCIA_RECORRENCIA, FREQUENCIAS_RECORRENCIA, primeiroVencimentoDesde, recorrenciaDoPayload,
  somarDiasCivis, trocarDia, vencimentosAte, type FrequenciaRecorrencia, type NaturezaRecorrencia,
} from "./recorrencias-regra"
import type { FinanceiroContextoAutorizado } from "./types"

const id = z.string().trim().min(1).max(191)
const natureza = z.enum(["PAGAR", "RECEBER"])
const campos = {
  descricao: z.string().trim().min(1).max(200),
  contraparte: z.string().trim().max(200).optional(),
  valorCentavos: z.string(),
  valorVaria: z.boolean().default(false),
  categoriaId: id.optional(),
  fimEm: dataCivil.optional(),
}
const criarSchema = z.object({ ...campos, natureza, chave: id.max(160),
  frequencia: z.enum(FREQUENCIAS_RECORRENCIA).default("MENSAL"), primeiroVencimento: dataCivil,
  dia: z.number().int().min(1).max(31).optional() }).strict()
const editarSchema = z.object({ ...campos, id, dia: z.number().int().min(1).max(31).optional() }).strict()
const alternarSchema = z.object({ id, ativo: z.boolean(), cancelarAbertas: z.boolean().default(false) }).strict()

const invalida = (mensagem: string) => new FinanceiroScopeError(422, mensagem)
/** Passado recente entra como conta atrasada; mais que isso é engano de data. */
const DIAS_DE_ATRASO_ACEITOS = 60
const MOTIVO_DESLIGADA = "Conta fixa desligada"
const diaCivil = (d: Date) => d.toISOString().slice(0, 10)
const comoData = (dia: string) => new Date(`${dia}T00:00:00.000Z`)

function valorPositivo(raw: string) {
  const centavos = validarCentavos(raw)
  if (centavos <= BigInt(0)) throw invalida("Informe um valor maior que zero.")
  return centavos
}

async function exigirCategoria(tx: FinanceiroDb, ctx: FinanceiroContextoAutorizado, categoriaId: string | undefined, tipo: string) {
  if (categoriaId && !await tx.categoriaGasto.findFirst({ where: { id: categoriaId, perfilId: ctx.perfilId, storeId: storeDoContexto(ctx),
    ativo: true, natureza: tipo === "PAGAR" ? "DESPESA" : "RECEITA" }, select: { id: true } })) {
    throw invalida("Esta categoria não está mais disponível. Escolha outra.")
  }
}

const regraDe = (r: GmRecorrencia) => ({ proximoEm: diaCivil(r.proximoEm), frequencia: r.frequencia as FrequenciaRecorrencia,
  dia: r.dia, fimEm: r.fimEm ? diaCivil(r.fimEm) : null })

/** Trava a conta fixa: geração, edição e desligamento nunca correm ao mesmo tempo. */
async function travar(tx: FinanceiroDb, ctx: FinanceiroContextoAutorizado, recorrenciaId: string) {
  await tx.$queryRaw`SELECT "id" FROM "gm_recorrencias" WHERE "id" = ${recorrenciaId} AND "perfilId" = ${ctx.perfilId} FOR UPDATE`
  const row = await tx.gmRecorrencia.findFirst({ where: { id: recorrenciaId, perfilId: ctx.perfilId, storeId: storeDoContexto(ctx) } })
  if (!row) throw new FinanceiroScopeError(404, "Esta conta fixa não está mais disponível.")
  return row
}

/** Cria os títulos dos vencimentos que já chegaram e avança a conta fixa, tudo na mesma transação. */
async function gerar(tx: FinanceiroDb, ctx: FinanceiroContextoAutorizado, row: GmRecorrencia, ate: string): Promise<number> {
  const { datas, proximoEm, terminou } = vencimentosAte(regraDe(row), ate)
  if (!datas.length && !terminou) return 0
  // Categoria desligada depois: a conta continua chegando, só que sem categoria.
  const categoria = row.categoriaId
    ? await tx.categoriaGasto.findFirst({ where: { id: row.categoriaId, perfilId: ctx.perfilId, ativo: true }, select: { id: true } }) : null
  const linhas = datas.map(vencimento => {
    const identidade = identidadeFinanceira(ctx, chaveDaRecorrencia(row.id, vencimento))
    return {
      perfilId: ctx.perfilId, storeId: storeDoContexto(ctx),
      localKey: ctx.tipo === "EMPRESA" ? identidade : null, identidadePessoal: ctx.tipo === "PESSOAL" ? identidade : null,
      descricao: row.descricao, valor: Number(row.valorCentavos) / 100, valorCentavos: row.valorCentavos, precisaoStatus: "CENTAVOS",
      vencimento, vencimentoEm: comoData(vencimento), categoriaId: categoria?.id ?? null,
      payload: { origem: "recorrencia", recorrenciaId: row.id, ...(row.valorVaria ? { valorEstimado: true } : {}),
        ...(row.contraparte && row.natureza === "PAGAR" ? { fornecedorNome: row.contraparte } : {}) },
    }
  })
  if (linhas.length) {
    if (row.natureza === "PAGAR") await tx.contaPagarTitulo.createMany({ data: linhas, skipDuplicates: true })
    else await tx.contaReceberTitulo.createMany({ data: linhas.map(l => ({ ...l, cliente: row.contraparte ?? "" })), skipDuplicates: true })
  }
  await tx.gmRecorrencia.update({ where: { id: row.id }, data: { proximoEm: comoData(proximoEm), ...(terminou ? { ativo: false } : {}) } })
  return datas.length
}

const limiteDeGeracao = (hoje: string) => somarDiasCivis(hoje, DIAS_ANTECEDENCIA_RECORRENCIA)

/** Repetir o mesmo pedido (`chave`) devolve a conta fixa já criada. */
export async function criarRecorrencia(contexto: unknown, input: unknown) {
  const parsed = criarSchema.safeParse(input)
  if (!parsed.success) throw invalida("Confira os dados da conta fixa.")
  const p = parsed.data, centavos = valorPositivo(p.valorCentavos)
  if (p.fimEm && p.fimEm < p.primeiroVencimento) throw invalida("O fim precisa ser depois do primeiro vencimento.")
  return comContextoFinanceiro(contexto, async (tx, ctx) => {
    const hoje = diaSaoPaulo(await agoraDoBanco(tx))
    if (p.primeiroVencimento < somarDiasCivis(hoje, -DIAS_DE_ATRASO_ACEITOS)) throw invalida("Confira o primeiro vencimento: a data é muito antiga.")
    await exigirCategoria(tx, ctx, p.categoriaId, p.natureza)
    const recorrenciaId = `rec_${createHash("sha256").update(`${ctx.perfilId}:${p.chave}`).digest("hex").slice(0, 32)}`
    await tx.gmRecorrencia.createMany({ skipDuplicates: true, data: [{
      id: recorrenciaId, perfilId: ctx.perfilId, storeId: storeDoContexto(ctx), natureza: p.natureza, descricao: p.descricao,
      contraparte: p.contraparte || null, valorCentavos: centavos.toString(), valorVaria: p.valorVaria, categoriaId: p.categoriaId ?? null,
      frequencia: p.frequencia, dia: p.dia ?? Number(p.primeiroVencimento.slice(8, 10)), proximoEm: comoData(p.primeiroVencimento),
      fimEm: p.fimEm ? comoData(p.fimEm) : null, criadoPorId: ctx.userId,
    }] })
    const row = await travar(tx, ctx, recorrenciaId)
    if (row.ativo) await gerar(tx, ctx, row, limiteDeGeracao(hoje))
    return row
  })
}

type Titulo = { id: string; payload: unknown; vencimento: string; natureza: NaturezaRecorrencia }

/** Títulos desta conta fixa sem nenhum pagamento, já travados. */
async function titulosAbertos(tx: FinanceiroDb, ctx: FinanceiroContextoAutorizado, row: GmRecorrencia, desde: string): Promise<Titulo[]> {
  const where = { perfilId: ctx.perfilId, storeId: storeDoContexto(ctx), ativo: true, status: "pendente", vencimento: { gte: desde },
    payload: { path: ["recorrenciaId"], equals: row.id } }
  const tipo = row.natureza as NaturezaRecorrencia
  const ids = (tipo === "PAGAR" ? await tx.contaPagarTitulo.findMany({ where, select: { id: true }, orderBy: { id: "asc" } })
    : await tx.contaReceberTitulo.findMany({ where, select: { id: true }, orderBy: { id: "asc" } })).map(t => t.id)
  const abertos: Titulo[] = []
  for (const tituloId of ids) {
    const t = await travarTitulo(tx, ctx, tipo, tituloId)
    if (t && t.pago === BigInt(0) && !t.cancelado) abertos.push({ id: tituloId, payload: t.payload, vencimento: t.vencimento, natureza: tipo })
  }
  return abertos
}

async function travarTitulo(tx: FinanceiroDb, ctx: FinanceiroContextoAutorizado, tipo: NaturezaRecorrencia, tituloId: string) {
  const where = { id: tituloId, perfilId: ctx.perfilId, storeId: storeDoContexto(ctx), ativo: true }
  if (tipo === "PAGAR") {
    await tx.$queryRaw`SELECT "id" FROM "contas_pagar_titulos" WHERE "id" = ${tituloId} AND "perfilId" = ${ctx.perfilId} FOR UPDATE`
    const row = await tx.contaPagarTitulo.findFirst({ where, include: { alocacoesPagamento: { include: { pagamento: true } } } })
    return row && { ...saldoTituloConsulta(row), payload: row.payload, vencimento: row.vencimento, cartaoCicloId: row.cartaoCicloId, daqui: nasceuAqui(row) }
  }
  await tx.$queryRaw`SELECT "id" FROM "contas_receber_titulos" WHERE "id" = ${tituloId} AND "perfilId" = ${ctx.perfilId} FOR UPDATE`
  const row = await tx.contaReceberTitulo.findFirst({ where })
  return row && { ...saldoTituloConsulta(row), payload: row.payload, vencimento: row.vencimento, cartaoCicloId: null, daqui: nasceuAqui(row) }
}

/** Venda, O.S. e compra da loja são canceladas onde nasceram; daqui só sai o que foi lançado no Gestor Money. */
const nasceuAqui = (t: { localKey: string | null; identidadePessoal: string | null }) =>
  Boolean(t.identidadePessoal || t.localKey?.startsWith("gastos:"))

type Mudanca = { payload: Prisma.InputJsonObject; status?: string; descricao?: string; valor?: number; valorCentavos?: string; categoriaId?: string | null; vencimento?: string; vencimentoEm?: Date }
async function gravarTitulo(tx: FinanceiroDb, tipo: NaturezaRecorrencia, tituloId: string, data: Mudanca, contraparte?: string | null) {
  if (tipo === "PAGAR") await tx.contaPagarTitulo.update({ where: { id: tituloId }, data: { ...data, versaoFinanceira: { increment: 1 } } })
  else await tx.contaReceberTitulo.update({ where: { id: tituloId }, data: { ...data, ...(contraparte === undefined ? {} : { cliente: contraparte ?? "" }) } })
}

function cancelado(payload: unknown, motivo: string) {
  const base = mergeFinanceiroPayload((payload ?? {}) as Parameters<typeof mergeFinanceiroPayload>[0],
    { status: "cancelado", canceladoEm: new Date().toISOString(), motivoCancelamento: motivo })
  return appendFinanceiroHistorico(base, { tipo: "cancelamento", motivo }) as Prisma.InputJsonObject
}

/** Vale para as próximas e para as que já estão na lista, de hoje em diante e sem pagamento. As atrasadas ficam como estão. */
export async function editarRecorrencia(contexto: unknown, input: unknown) {
  const parsed = editarSchema.safeParse(input)
  if (!parsed.success) throw invalida("Confira os dados da conta fixa.")
  const p = parsed.data, centavos = valorPositivo(p.valorCentavos)
  return comContextoFinanceiro(contexto, async (tx, ctx) => {
    const row = await travar(tx, ctx, p.id)
    if (p.categoriaId !== row.categoriaId) await exigirCategoria(tx, ctx, p.categoriaId, row.natureza)
    const mudaDia = p.dia !== undefined && p.dia !== row.dia && row.frequencia !== "SEMANAL"
    const hoje = diaSaoPaulo(await agoraDoBanco(tx))
    const abertos = await titulosAbertos(tx, ctx, row, hoje)
    for (const t of abertos) {
      const atual = recorrenciaDoPayload(t.payload), payload = { ...(t.payload as Prisma.JsonObject) }
      // Quem já informou o valor da conta deste mês não o perde quando a previsão muda.
      const mantemValor = row.valorVaria && !atual?.valorEstimado
      if (!mantemValor) { if (p.valorVaria) payload.valorEstimado = true; else delete payload.valorEstimado }
      if (row.natureza === "PAGAR") { if (p.contraparte) payload.fornecedorNome = p.contraparte; else delete payload.fornecedorNome }
      const novoDia = mudaDia ? trocarDia(t.vencimento, p.dia!) : t.vencimento
      // Mudar o dia não transforma a conta deste mês em atrasada.
      const vencimento = novoDia < hoje ? t.vencimento : novoDia
      await gravarTitulo(tx, t.natureza, t.id, { payload: payload as Prisma.InputJsonObject, descricao: p.descricao, categoriaId: p.categoriaId ?? null,
        ...(mantemValor ? {} : { valor: Number(centavos) / 100, valorCentavos: centavos.toString() }),
        vencimento, vencimentoEm: comoData(vencimento) }, p.contraparte || null)
    }
    const proximoEm = mudaDia ? trocarDia(diaCivil(row.proximoEm), p.dia!) : diaCivil(row.proximoEm)
    const nova = await tx.gmRecorrencia.update({ where: { id: row.id }, data: {
      descricao: p.descricao, contraparte: p.contraparte || null, valorCentavos: centavos.toString(), valorVaria: p.valorVaria,
      categoriaId: p.categoriaId ?? null, fimEm: p.fimEm ? comoData(p.fimEm) : null,
      ...(mudaDia ? { dia: p.dia, proximoEm: comoData(proximoEm) } : {}),
    } })
    if (nova.ativo) await gerar(tx, ctx, nova, limiteDeGeracao(hoje))
    return { recorrencia: nova, contasAtualizadas: abertos.length }
  })
}

/** Religou: as contas que saíram da lista só por causa do desligamento voltam. */
async function devolverCanceladas(tx: FinanceiroDb, ctx: FinanceiroContextoAutorizado, row: GmRecorrencia, hoje: string) {
  const where = { perfilId: ctx.perfilId, storeId: storeDoContexto(ctx), ativo: true, status: "cancelado", vencimento: { gte: hoje },
    AND: [{ payload: { path: ["recorrenciaId"], equals: row.id } }, { payload: { path: ["motivoCancelamento"], equals: MOTIVO_DESLIGADA } }] }
  const tipo = row.natureza as NaturezaRecorrencia, select = { id: true, payload: true }
  const titulos = tipo === "PAGAR" ? await tx.contaPagarTitulo.findMany({ where, select }) : await tx.contaReceberTitulo.findMany({ where, select })
  for (const t of titulos) {
    const payload: Record<string, unknown> = { ...(t.payload as Prisma.JsonObject), status: "pendente" }
    delete payload.canceladoEm
    delete payload.motivoCancelamento
    await gravarTitulo(tx, tipo, t.id, { status: "pendente",
      payload: appendFinanceiroHistorico(payload, { tipo: "reativacao", motivo: "Conta fixa ligada de novo" }) as Prisma.InputJsonObject })
  }
}

/** Desligar para de criar contas novas; as que já estão na lista só saem se a pessoa pedir. */
export async function alternarRecorrencia(contexto: unknown, input: unknown) {
  const parsed = alternarSchema.safeParse(input)
  if (!parsed.success) throw invalida("Confira a conta fixa escolhida.")
  const p = parsed.data
  return comContextoFinanceiro(contexto, async (tx, ctx) => {
    const row = await travar(tx, ctx, p.id)
    const hoje = diaSaoPaulo(await agoraDoBanco(tx))
    if (p.ativo) {
      const regra = regraDe(row), proximoEm = row.ativo ? regra.proximoEm : primeiroVencimentoDesde(regra, hoje)
      if (regra.fimEm && proximoEm > regra.fimEm) throw invalida("Esta conta fixa já chegou ao fim. Mude a data final para ligar de novo.")
      if (!row.ativo) await devolverCanceladas(tx, ctx, row, hoje)
      const nova = await tx.gmRecorrencia.update({ where: { id: row.id }, data: { ativo: true, proximoEm: comoData(proximoEm) } })
      await gerar(tx, ctx, nova, limiteDeGeracao(hoje))
      return { recorrencia: nova, contasCanceladas: 0 }
    }
    const abertos = p.cancelarAbertas ? await titulosAbertos(tx, ctx, row, hoje) : []
    for (const t of abertos) await gravarTitulo(tx, t.natureza, t.id, { status: "cancelado", payload: cancelado(t.payload, MOTIVO_DESLIGADA) })
    return { recorrencia: await tx.gmRecorrencia.update({ where: { id: row.id }, data: { ativo: false } }), contasCanceladas: abertos.length }
  })
}

/**
 * Traz para a lista as contas fixas cujo mês chegou. Chamada antes de mostrar os dados: sem nada a fazer, é uma
 * leitura só. Quem apenas consulta não grava.
 */
export async function gerarRecorrenciasPendentes(contexto: unknown): Promise<number> {
  const ate = limiteDeGeracao(diaSaoPaulo(new Date()))
  const pendentes = await comLeituraFinanceira(contexto, (db, ctx) => db.gmRecorrencia.findMany({
    where: { perfilId: ctx.perfilId, storeId: storeDoContexto(ctx), ativo: true, proximoEm: { lte: comoData(ate) } },
    select: { id: true }, orderBy: { id: "asc" } }))
  if (!pendentes.length || !(await revalidateFinanceiroContexto(contexto, "edit")).ok) return 0
  return comContextoFinanceiro(contexto, async (tx, ctx) => {
    let criadas = 0
    for (const p of pendentes) {
      const row = await travar(tx, ctx, p.id)
      if (row.ativo) criadas += await gerar(tx, ctx, row, ate)
    }
    return criadas
  })
}

export async function listarRecorrencias(contexto: unknown) {
  const rows = await comLeituraFinanceira(contexto, (db, ctx) => db.gmRecorrencia.findMany({
    where: { perfilId: ctx.perfilId, storeId: storeDoContexto(ctx) }, include: { categoria: { select: { nome: true } } },
    orderBy: [{ ativo: "desc" }, { proximoEm: "asc" }, { id: "asc" }] }))
  return rows.map(r => ({
    id: r.id, natureza: r.natureza as NaturezaRecorrencia, descricao: r.descricao, contraparte: r.contraparte ?? "",
    valorCentavos: r.valorCentavos.toFixed(0), valorVaria: r.valorVaria, categoriaId: r.categoriaId, categoriaNome: r.categoria?.nome ?? "Sem categoria",
    frequencia: r.frequencia as FrequenciaRecorrencia, dia: r.dia, proximoEm: diaCivil(r.proximoEm), fimEm: r.fimEm ? diaCivil(r.fimEm) : null, ativo: r.ativo,
  }))
}

const ajustarSchema = z.object({ tituloId: id, natureza, valorCentavos: z.string() }).strict()
/** O valor que veio na conta deste mês (água, luz…). Só para conta fixa ainda sem pagamento. */
export async function informarValorDaConta(contexto: unknown, input: unknown) {
  const parsed = ajustarSchema.safeParse(input)
  if (!parsed.success) throw invalida("Confira o valor da conta.")
  const p = parsed.data, centavos = valorPositivo(p.valorCentavos)
  return comContextoFinanceiro(contexto, async (tx, ctx) => {
    const t = await travarTitulo(tx, ctx, p.natureza, p.tituloId)
    if (!t || t.cancelado) throw new FinanceiroScopeError(404, "Esta conta não está mais em aberto.")
    if (!recorrenciaDoPayload(t.payload) || t.cartaoCicloId) throw new FinanceiroScopeError(409, "Só contas fixas podem mudar de valor.")
    if (t.pago > BigInt(0)) throw new FinanceiroScopeError(409, "Esta conta já tem pagamento. Estorne antes de mudar o valor.")
    const payload = { ...(t.payload as Prisma.JsonObject) }
    delete payload.valorEstimado
    await gravarTitulo(tx, p.natureza, p.tituloId, { payload: payload as Prisma.InputJsonObject, valor: Number(centavos) / 100, valorCentavos: centavos.toString() })
    return { id: p.tituloId }
  })
}

const cancelarSchema = z.object({ tituloId: id, natureza, motivo: z.string().trim().min(3).max(300) }).strict()
/**
 * Tira da lista uma conta que não será paga (repetida, lançada por engano, mês dispensado). O registro continua no
 * histórico. Com pagamento, primeiro é preciso estornar; dívida em parcelas sai inteira, desde que nenhuma tenha sido paga.
 */
export async function cancelarConta(contexto: unknown, input: unknown) {
  const parsed = cancelarSchema.safeParse(input)
  if (!parsed.success) throw invalida("Conte em poucas palavras por que a conta está saindo da lista.")
  const p = parsed.data
  return comContextoFinanceiro(contexto, async (tx, ctx) => {
    const gastoId = p.natureza === "PAGAR"
      ? (await tx.contaPagarTitulo.findFirst({ where: { id: p.tituloId, perfilId: ctx.perfilId }, select: { gastoId: true } }))?.gastoId : null
    // Parcelas do mesmo fato, sempre na mesma ordem dos pagamentos.
    const ids = gastoId ? (await tx.contaPagarTitulo.findMany({ where: { gastoId, perfilId: ctx.perfilId, ativo: true },
      select: { id: true }, orderBy: { id: "asc" } })).map(t => t.id) : [p.tituloId]
    let canceladas = 0
    for (const tituloId of ids) {
      const t = await travarTitulo(tx, ctx, p.natureza, tituloId)
      if (!t) throw new FinanceiroScopeError(404, "Esta conta não está mais disponível.")
      if (t.cartaoCicloId) throw new FinanceiroScopeError(409, "Compra no cartão sai pela fatura, não por aqui.")
      if (!t.daqui) throw new FinanceiroScopeError(409, "Esta conta veio de outra tela do sistema. Cancele por lá.")
      if (t.cancelado) continue
      if (t.pago > BigInt(0)) throw new FinanceiroScopeError(409, "Esta conta já tem pagamento. Estorne o pagamento antes de tirar da lista.")
      await gravarTitulo(tx, p.natureza, tituloId, { status: "cancelado", payload: cancelado(t.payload, p.motivo) })
      canceladas++
    }
    return { canceladas }
  })
}
