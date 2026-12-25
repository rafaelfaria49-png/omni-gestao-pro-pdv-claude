/**
 * Tabela de telas · leitura e gravação no banco (sempre por loja).
 *
 * `listarPainel` só devolve custo, sobra e regra quando `verCusto` é verdadeiro; quem não pode ver custo
 * recebe exatamente o que o cliente receberia.
 */
import type { Prisma, PrismaClient } from "@/generated/prisma"
import { cadastrosAuditLogFields, type CadastrosAuditPrincipal } from "@/lib/cadastros/cadastros-audit-principal"
import { limparTextoCadastro } from "@/lib/cadastros/nome-cadastro"
import { hojeNaLojaV3 } from "@/lib/operacoes-v3/datas-operacionais-model"
import { chaveModeloTela } from "./modelo"
import {
  diaMes, garantiaDaTela, garantiaPorExtenso, precificar, promocaoNoAr, QUALIDADES_TELA, REGRA_SUGERIDA, validarConfig, validarOpcoes,
  type ConfigTelas, type OpcoesTela, type QualidadeTela,
} from "./regra"
import { telaPublica, type TelaPublica } from "./resposta"

export type TelasDb = Pick<PrismaClient, "telasConfigLoja" | "telaPrecoModelo" | "logsAuditoria" | "$transaction">
export type TelasContexto = { storeId: string; verCusto: boolean; principal: CadastrosAuditPrincipal | null }
export type TelasResultado<T> = { ok: true; value: T } | { ok: false; message: string }

export type CustoTelaDTO = { custoCentavos: number; precoManualCentavos: number | null; garantiaDias: number | null; pelaRegra: boolean; sobraCentavos: number }
export type TelaModeloDTO = TelaPublica & {
  version: number
  atualizadoEm: string
  /** `null` para quem não pode ver custo. */
  custos: Partial<Record<QualidadeTela, CustoTelaDTO>> | null
}
export type TelasPainelDTO = {
  configurada: boolean
  podeEditar: boolean
  qualidades: Record<QualidadeTela, { nome: string; garantia: string }>
  /** Último dia da promoção de garantia que está valendo, como "31/01". */
  promocaoAte: string | null
  modelos: TelaModeloDTO[]
  /** Só para quem edita. Antes da primeira gravação traz a sugestão, com `version` 0. */
  regra: { config: ConfigTelas; version: number } | null
}

const falha = (message: string) => ({ ok: false as const, message })
const SEM_PERMISSAO = falha("Só o dono e o gerente alteram custos e preços.")
const MUDOU = falha("Alguém alterou isso agora há pouco. Atualize a tela e confira antes de salvar.")

type Linha = { id: string; marca: string; modelo: string; opcoes: unknown }

function lerOpcoes(raw: unknown): OpcoesTela {
  const r = validarOpcoes(raw)
  return r.ok ? r.value : {}
}

/** Regra ilegível é tratada como "sem regra": melhor não ter preço do que mostrar um errado. */
async function lerConfig(db: Pick<TelasDb, "telasConfigLoja">, storeId: string): Promise<{ config: ConfigTelas; version: number } | null> {
  const row = await db.telasConfigLoja.findUnique({ where: { storeId }, select: { regra: true, version: true } })
  if (!row) return null
  const r = validarConfig(row.regra)
  if (!r.ok) {
    console.error("[telas] regra ilegível", { storeId })
    return null
  }
  return { config: r.value, version: row.version }
}

export async function listarPainel(db: TelasDb, ctx: TelasContexto): Promise<TelasPainelDTO> {
  const [salva, linhas] = await Promise.all([
    lerConfig(db, ctx.storeId),
    db.telaPrecoModelo.findMany({
      where: { storeId: ctx.storeId },
      select: { id: true, marca: true, modelo: true, opcoes: true, version: true, updatedAt: true },
      orderBy: { modelo: "asc" },
      take: 2000,
    }),
  ])
  const config = salva?.config ?? REGRA_SUGERIDA
  const hoje = hojeNaLojaV3()
  const promocao = promocaoNoAr(config, hoje)
  const modelos = !salva ? [] : linhas.map((l): TelaModeloDTO => {
    const opcoes = lerOpcoes(l.opcoes)
    const custos: Partial<Record<QualidadeTela, CustoTelaDTO>> = {}
    for (const q of QUALIDADES_TELA) {
      const opcao = opcoes[q]
      const preco = precificar(opcao, config)
      if (!opcao || !preco) continue
      custos[q] = {
        custoCentavos: opcao.custoCentavos, precoManualCentavos: opcao.precoManualCentavos ?? null,
        garantiaDias: opcao.garantiaDias ?? null,
        pelaRegra: preco.pelaRegra, sobraCentavos: preco.sobraCentavos,
      }
    }
    return {
      ...telaPublica({ id: l.id, marca: l.marca, modelo: l.modelo, opcoes }, config, hoje),
      version: l.version, atualizadoEm: l.updatedAt.toISOString(), custos: ctx.verCusto ? custos : null,
    }
  })
  const qualidades = {} as TelasPainelDTO["qualidades"]
  for (const q of QUALIDADES_TELA) {
    qualidades[q] = { nome: config.qualidades[q].nome, garantia: garantiaPorExtenso(garantiaDaTela(q, undefined, config, hoje).dias) }
  }
  return {
    configurada: !!salva, podeEditar: ctx.verCusto, qualidades, promocaoAte: promocao ? diaMes(promocao.ate) : null, modelos,
    regra: ctx.verCusto ? { config, version: salva?.version ?? 0 } : null,
  }
}

/** Para o atendimento: só o que o cliente pode ver. Loja sem regra salva não tem preço. */
export async function listarTelasPublicas(db: Pick<TelasDb, "telasConfigLoja" | "telaPrecoModelo">, storeId: string): Promise<TelaPublica[]> {
  const salva = await lerConfig(db, storeId)
  if (!salva) return []
  const linhas: Linha[] = await db.telaPrecoModelo.findMany({
    where: { storeId }, select: { id: true, marca: true, modelo: true, opcoes: true }, take: 2000,
  })
  return linhas
    .map((l) => telaPublica({ id: l.id, marca: l.marca, modelo: l.modelo, opcoes: lerOpcoes(l.opcoes) }, salva.config))
    .filter((t) => t.opcoes.length > 0)
}

/** Registro sem valores: a tela de auditoria é aberta a mais gente do que os custos. */
function auditar(tx: Pick<Prisma.TransactionClient, "logsAuditoria">, ctx: TelasContexto, action: string, detail: string) {
  const { userLabel, actorMeta } = cadastrosAuditLogFields(ctx.principal)
  return tx.logsAuditoria.create({
    data: { action, userLabel, detail, source: "cadastros", metadata: JSON.stringify({ ...actorMeta, storeId: ctx.storeId }) },
  })
}

const ator = (ctx: TelasContexto) => ctx.principal?.userId ?? ""
const conflitoUnico = (e: unknown) => (e as { code?: string } | null)?.code === "P2002"

export async function salvarRegra(db: TelasDb, ctx: TelasContexto, input: { config: unknown; version: number }): Promise<TelasResultado<null>> {
  if (!ctx.verCusto) return SEM_PERMISSAO
  const r = validarConfig(input?.config)
  if (!r.ok) return r
  if (r.value.promocao && !promocaoNoAr(r.value)) return falha("A promoção de garantia precisa terminar hoje ou depois.")
  try {
    return await db.$transaction(async (tx) => {
      if (input.version === 0) {
        await tx.telasConfigLoja.create({ data: { storeId: ctx.storeId, regra: r.value as unknown as Prisma.InputJsonValue, updatedBy: ator(ctx) } })
      } else {
        const { count } = await tx.telasConfigLoja.updateMany({
          where: { storeId: ctx.storeId, version: input.version },
          data: { regra: r.value as unknown as Prisma.InputJsonValue, updatedBy: ator(ctx), version: { increment: 1 } },
        })
        if (count !== 1) return MUDOU
      }
      await auditar(tx, ctx, "telas_regra_salva", "Regra de preço das telas alterada")
      return { ok: true as const, value: null }
    })
  } catch (e) {
    if (conflitoUnico(e)) return MUDOU
    throw e
  }
}

export type SalvarModeloInput = { id?: string; version?: number; marca: string; modelo: string; opcoes: unknown }

export async function salvarModelo(db: TelasDb, ctx: TelasContexto, input: SalvarModeloInput): Promise<TelasResultado<{ id: string }>> {
  if (!ctx.verCusto) return SEM_PERMISSAO
  const modelo = limparTextoCadastro(input?.modelo).slice(0, 80)
  const marca = limparTextoCadastro(input?.marca).slice(0, 40)
  if (!modelo) return falha("Informe o modelo do aparelho.")
  const modeloKey = chaveModeloTela(marca, modelo)
  if (!modeloKey) return falha("Informe o modelo do aparelho.")
  const opcoes = validarOpcoes(input.opcoes)
  if (!opcoes.ok) return opcoes
  const dados = { marca, modelo, modeloKey, opcoes: opcoes.value as unknown as Prisma.InputJsonValue, updatedBy: ator(ctx) }
  try {
    return await db.$transaction(async (tx) => {
      let id = input.id
      if (id) {
        const { count } = await tx.telaPrecoModelo.updateMany({
          where: { id, storeId: ctx.storeId, version: input.version ?? -1 },
          data: { ...dados, version: { increment: 1 } },
        })
        if (count !== 1) return MUDOU
      } else {
        id = (await tx.telaPrecoModelo.create({ data: { ...dados, storeId: ctx.storeId }, select: { id: true } })).id
      }
      await auditar(tx, ctx, "telas_preco_salvo", `Preços de tela: ${modelo}`)
      return { ok: true as const, value: { id } }
    })
  } catch (e) {
    if (conflitoUnico(e)) return falha("Esse modelo já está na tabela. Busque por ele para alterar os preços.")
    throw e
  }
}

export async function removerModelo(db: TelasDb, ctx: TelasContexto, input: { id: string; version: number }): Promise<TelasResultado<null>> {
  if (!ctx.verCusto) return SEM_PERMISSAO
  return db.$transaction(async (tx) => {
    const alvo = await tx.telaPrecoModelo.findFirst({ where: { id: input.id, storeId: ctx.storeId }, select: { modelo: true } })
    if (!alvo) return falha("Esse modelo já não está na tabela.")
    const { count } = await tx.telaPrecoModelo.deleteMany({ where: { id: input.id, storeId: ctx.storeId, version: input.version } })
    if (count !== 1) return MUDOU
    await auditar(tx, ctx, "telas_modelo_removido", `Modelo tirado da tabela de telas: ${alvo.modelo}`)
    return { ok: true as const, value: null }
  })
}
