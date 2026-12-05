/**
 * COMPAT-PROFISSIONAL-001 — acesso a dados do Compat POR LOJA (server-only).
 *
 * Toda leitura/escrita é escopada por `storeId` (já autorizado pela rota). Nenhuma função
 * aqui toca estoque, venda, financeiro ou fiscal: painéis/fileiras/localizações são endereço
 * físico; cores e preferências são configuração da loja.
 *
 * Rollout seguro (mesmo padrão de `loja-catalogo-store.ts`): sem a migration, LEITURAS
 * degradam para vazio/padrões e ESCRITAS devolvem `UNAVAILABLE` (503).
 * O `db` é injetável para testes.
 */

import type { PrismaClient } from "@/generated/prisma"
import { ACESSORIO_CORES_PADRAO, isAcessorioColorKey, type AcessorioColorKey } from "@/lib/acessorios/cores"
import { cleanCatalogText, isManualModelKey } from "@/lib/catalogo-aparelhos/loja-catalogo"
import { errorCode, isUnavailable } from "@/lib/catalogo-aparelhos/loja-catalogo-store"
import type { CatalogoIndex } from "@/lib/catalogo-aparelhos/types"
import {
  COR_LOJA_LIMITS,
  corEquivalenciaKey,
  corLabelKey,
  corPadraoComMesmoNome,
  extractCoresVisualFromConfig,
  mergeCoresVisualIntoConfig,
  sanitizeCorLabel,
  sanitizeCorVisual,
  sugerirVisualParaCor,
  type CorLoja,
} from "./cores-loja"
import {
  COMPAT_LIMITS,
  COMPAT_PREFERENCIAS_PADRAO,
  localNomeKey,
  mergePreferencias,
  reordenar,
  sanitizeLocalInput,
  sanitizePosicao,
  type CompatPreferencias,
  type LocalInputErrors,
} from "./organizacao"
import { classificarProdutoCapinha, type ProdutoCapinhaInfo } from "./capinhas"

export type CompatDb = Pick<
  PrismaClient,
  | "compatPainel"
  | "compatFileira"
  | "compatLocalizacao"
  | "compatCorLoja"
  | "compatPreferenciasLoja"
  | "catalogoAparelhoLojaModelo"
  | "produto"
  | "$transaction"
  | "$queryRaw"
>

export type CompatFailure =
  | { ok: false; code: "INVALID"; status: 400; message: string; errors?: LocalInputErrors }
  | { ok: false; code: "NOT_FOUND"; status: 404; message: string }
  | { ok: false; code: "DUPLICATE"; status: 409; message: string }
  | { ok: false; code: "CONFLICT"; status: 409; message: string }
  | { ok: false; code: "IN_USE"; status: 409; message: string }
  | { ok: false; code: "LIMIT"; status: 409; message: string }
  | { ok: false; code: "UNAVAILABLE"; status: 503; message: string }

export type CompatResult<T> = { ok: true; value: T } | CompatFailure

const UNAVAILABLE: CompatFailure = {
  ok: false,
  code: "UNAVAILABLE",
  status: 503,
  message: "Configuração do Compat indisponível no momento. Tente novamente em instantes.",
}
const CONFLICT_VERSAO: CompatFailure = {
  ok: false,
  code: "CONFLICT",
  status: 409,
  message: "Este registro foi alterado por outra pessoa. Recarregue e tente de novo.",
}
const invalid = (message: string, errors?: LocalInputErrors): CompatFailure => ({
  ok: false,
  code: "INVALID",
  status: 400,
  message,
  ...(errors ? { errors } : {}),
})
const notFound = (message: string): CompatFailure => ({ ok: false, code: "NOT_FOUND", status: 404, message })

function body(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
}

function versionOf(b: Record<string, unknown>): number | null {
  return typeof b.version === "number" && Number.isInteger(b.version) ? b.version : null
}

/** Converte exceções conhecidas em falha tipada; desconhecidas sobem (500 na rota). */
function failureFrom(e: unknown, dupMessage: string): CompatFailure {
  if (errorCode(e) === "P2002") return { ok: false, code: "DUPLICATE", status: 409, message: dupMessage }
  if (errorCode(e) === "P2003") {
    return { ok: false, code: "IN_USE", status: 409, message: "Há registros vinculados. Desative em vez de excluir." }
  }
  if (isUnavailable(e)) return UNAVAILABLE
  throw e
}

const warned = new Set<string>()
function warnOnce(scope: string, e: unknown) {
  const key = `${scope}:${errorCode(e)}`
  if (warned.has(key)) return
  warned.add(key)
  console.warn(`[compat] ${scope}: leitura degradada`, errorCode(e) || String(e))
}

async function softRead<T>(scope: string, fallback: T, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    if (isUnavailable(e)) {
      warnOnce(scope, e)
      return fallback
    }
    throw e
  }
}

// ---------------------------------------------------------------------------
// Preferências
// ---------------------------------------------------------------------------

/**
 * Chaves de advisory lock transacional por loja (sem lock global).
 * Ordem de aquisição quando ambos forem necessários: `cores` → `preferencias` (evita deadlock).
 */
export function chaveLockPreferencias(storeId: string): string {
  return `compat-preferencias:${storeId}`
}

export function chaveLockCores(storeId: string): string {
  return `compat-cores:${storeId}`
}

async function acquireAdvisoryLock(tx: CompatDb, lockKey: string): Promise<void> {
  if (typeof tx.$queryRaw === "function") {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))::text AS lock`
  }
}

async function withStoreLock<T>(db: CompatDb, lockKey: string, fn: (tx: CompatDb) => Promise<T>): Promise<T> {
  if (typeof db.$transaction !== "function") return fn(db)
  return db.$transaction(async (rawTx) => {
    const tx = rawTx as unknown as CompatDb
    await acquireAdvisoryLock(tx, lockKey)
    return fn(tx)
  })
}

export async function getPreferencias(db: CompatDb, storeId: string): Promise<CompatPreferencias> {
  return softRead("getPreferencias", { ...COMPAT_PREFERENCIAS_PADRAO }, async () => {
    const row = await db.compatPreferenciasLoja.findUnique({ where: { storeId } })
    if (!row) return { ...COMPAT_PREFERENCIAS_PADRAO }
    return mergePreferencias({ ...COMPAT_PREFERENCIAS_PADRAO, version: row.version }, row)
  })
}

export async function setPreferencias(
  db: CompatDb,
  storeId: string,
  actorId: string,
  raw: unknown,
): Promise<CompatResult<CompatPreferencias>> {
  const b = body(raw)
  const version = versionOf(b)
  if (version === null) return invalid("Versão das preferências obrigatória.")
  try {
    return await withStoreLock(db, chaveLockPreferencias(storeId), async (tx) => {
      const rowAtual = await tx.compatPreferenciasLoja.findUnique({ where: { storeId } })
      const atual = rowAtual
        ? mergePreferencias({ ...COMPAT_PREFERENCIAS_PADRAO, version: rowAtual.version }, rowAtual)
        : { ...COMPAT_PREFERENCIAS_PADRAO }
      if (atual.version !== version) return CONFLICT_VERSAO
      const next = mergePreferencias(atual, b)
      const visuaisExistentes = extractCoresVisualFromConfig(rowAtual?.marcasConfig)
      const marcasConfigPersisted =
        Object.keys(visuaisExistentes).length > 0
          ? mergeCoresVisualIntoConfig(next.marcasConfig, visuaisExistentes)
          : next.marcasConfig
      const data = {
        posicoesHabilitadas: next.posicoesHabilitadas,
        modoModeloPadrao: next.modoModeloPadrao,
        modoCorPadrao: next.modoCorPadrao,
        marcasConfig: marcasConfigPersisted as object,
        updatedBy: actorId,
      }
      if (version === 0) {
        await tx.compatPreferenciasLoja.create({ data: { storeId, ...data } })
      } else {
        const res = await tx.compatPreferenciasLoja.updateMany({
          where: { storeId, version },
          data: { ...data, version: { increment: 1 } },
        })
        if (res.count === 0) return CONFLICT_VERSAO
      }
      return { ok: true, value: await getPreferenciasStrict(tx, storeId) }
    })
  } catch (e) {
    if (errorCode(e) === "P2002") return CONFLICT_VERSAO
    return failureFrom(e, "Preferências já gravadas.")
  }
}

async function getPreferenciasStrict(db: CompatDb, storeId: string): Promise<CompatPreferencias> {
  const row = await db.compatPreferenciasLoja.findUnique({ where: { storeId } })
  if (!row) return { ...COMPAT_PREFERENCIAS_PADRAO }
  return mergePreferencias({ ...COMPAT_PREFERENCIAS_PADRAO, version: row.version }, row)
}

// ---------------------------------------------------------------------------
// Painéis e fileiras
// ---------------------------------------------------------------------------

export interface FileiraView {
  id: string
  painelId: string
  nome: string
  descricao: string
  ordem: number
  ativo: boolean
  version: number
  localizacoes: number
}

export interface PainelView {
  id: string
  nome: string
  descricao: string
  ordem: number
  ativo: boolean
  version: number
  localizacoes: number
  fileiras: FileiraView[]
}

export async function listOrganizacao(db: CompatDb, storeId: string): Promise<PainelView[]> {
  return softRead("listOrganizacao", [] as PainelView[], async () => {
    const [paineis, fileiras, contagemPainel, contagemFileira] = await Promise.all([
      db.compatPainel.findMany({ where: { storeId }, orderBy: [{ ordem: "asc" }, { createdAt: "asc" }], take: 500 }),
      db.compatFileira.findMany({ where: { storeId }, orderBy: [{ ordem: "asc" }, { createdAt: "asc" }], take: 5000 }),
      db.compatLocalizacao.groupBy({ by: ["painelId"], where: { storeId }, _count: { _all: true } }),
      db.compatLocalizacao.groupBy({ by: ["fileiraId"], where: { storeId }, _count: { _all: true } }),
    ])
    const porPainel = new Map(contagemPainel.map((c) => [c.painelId, c._count._all]))
    const porFileira = new Map(contagemFileira.map((c) => [c.fileiraId ?? "", c._count._all]))
    return paineis.map((p) => ({
      id: p.id,
      nome: p.nome,
      descricao: p.descricao,
      ordem: p.ordem,
      ativo: p.ativo,
      version: p.version,
      localizacoes: porPainel.get(p.id) ?? 0,
      fileiras: fileiras
        .filter((f) => f.painelId === p.id)
        .map((f) => ({
          id: f.id,
          painelId: f.painelId,
          nome: f.nome,
          descricao: f.descricao,
          ordem: f.ordem,
          ativo: f.ativo,
          version: f.version,
          localizacoes: porFileira.get(f.id) ?? 0,
        })),
    }))
  })
}

export async function createPainel(
  db: CompatDb,
  storeId: string,
  actorId: string,
  raw: unknown,
): Promise<CompatResult<{ id: string }>> {
  const parsed = sanitizeLocalInput(raw)
  if (!parsed.ok) return invalid("Dados do painel inválidos.", parsed.errors)
  const nome = parsed.value.nome as string
  try {
    const total = await db.compatPainel.count({ where: { storeId } })
    if (total >= COMPAT_LIMITS.paineisPorLoja) {
      return { ok: false, code: "LIMIT", status: 409, message: `Limite de ${COMPAT_LIMITS.paineisPorLoja} painéis por loja.` }
    }
    const created = await db.compatPainel.create({
      data: {
        storeId,
        nome,
        nomeKey: localNomeKey(nome),
        descricao: parsed.value.descricao ?? "",
        ordem: total,
        createdBy: actorId,
        updatedBy: actorId,
      },
      select: { id: true },
    })
    return { ok: true, value: created }
  } catch (e) {
    return failureFrom(e, "Já existe um painel com esse nome nesta loja.")
  }
}

export async function createFileira(
  db: CompatDb,
  storeId: string,
  actorId: string,
  raw: unknown,
): Promise<CompatResult<{ id: string }>> {
  const b = body(raw)
  const parsed = sanitizeLocalInput(b)
  if (!parsed.ok) return invalid("Dados da fileira inválidos.", parsed.errors)
  const painelId = typeof b.painelId === "string" ? b.painelId : ""
  try {
    const painel = await db.compatPainel.findFirst({ where: { id: painelId, storeId }, select: { id: true } })
    if (!painel) return notFound("Painel não encontrado nesta loja.")
    const total = await db.compatFileira.count({ where: { storeId, painelId } })
    if (total >= COMPAT_LIMITS.fileirasPorPainel) {
      return { ok: false, code: "LIMIT", status: 409, message: `Limite de ${COMPAT_LIMITS.fileirasPorPainel} fileiras por painel.` }
    }
    const nome = parsed.value.nome as string
    const created = await db.compatFileira.create({
      data: {
        storeId,
        painelId,
        nome,
        nomeKey: localNomeKey(nome),
        descricao: parsed.value.descricao ?? "",
        ordem: total,
        createdBy: actorId,
        updatedBy: actorId,
      },
      select: { id: true },
    })
    return { ok: true, value: created }
  } catch (e) {
    return failureFrom(e, "Já existe uma fileira com esse nome neste painel.")
  }
}

type LocalTipo = "painel" | "fileira"

/** Renomear / descrever / ativar-desativar (concorrência otimista por `version`). */
export async function updateLocal(
  db: CompatDb,
  tipo: LocalTipo,
  storeId: string,
  actorId: string,
  id: string,
  raw: unknown,
): Promise<CompatResult<{ id: string }>> {
  const b = body(raw)
  const version = versionOf(b)
  if (version === null) return invalid("Versão do registro obrigatória.")
  const parsed = sanitizeLocalInput(b, true)
  if (!parsed.ok) return invalid("Dados inválidos.", parsed.errors)
  const data: Record<string, unknown> = { updatedBy: actorId, version: { increment: 1 } }
  if (parsed.value.nome !== undefined) Object.assign(data, { nome: parsed.value.nome, nomeKey: localNomeKey(parsed.value.nome) })
  if (parsed.value.descricao !== undefined) data.descricao = parsed.value.descricao
  if (typeof b.ativo === "boolean") data.ativo = b.ativo
  try {
    const where = { id, storeId, version }
    const res =
      tipo === "painel"
        ? await db.compatPainel.updateMany({ where, data })
        : await db.compatFileira.updateMany({ where, data })
    if (res.count === 0) {
      const existe =
        tipo === "painel"
          ? await db.compatPainel.findFirst({ where: { id, storeId }, select: { id: true } })
          : await db.compatFileira.findFirst({ where: { id, storeId }, select: { id: true } })
      return existe ? CONFLICT_VERSAO : notFound("Local não encontrado nesta loja.")
    }
    return { ok: true, value: { id } }
  } catch (e) {
    return failureFrom(e, tipo === "painel" ? "Já existe um painel com esse nome." : "Já existe uma fileira com esse nome neste painel.")
  }
}

/** Excluir só quando NADA está vinculado (fileiras/localizações). Senão: desativar. */
export async function deleteLocal(
  db: CompatDb,
  tipo: LocalTipo,
  storeId: string,
  id: string,
): Promise<CompatResult<{ id: string }>> {
  try {
    if (tipo === "painel") {
      const painel = await db.compatPainel.findFirst({ where: { id, storeId }, select: { id: true } })
      if (!painel) return notFound("Painel não encontrado nesta loja.")
      const [fileiras, locais] = await Promise.all([
        db.compatFileira.count({ where: { storeId, painelId: id } }),
        db.compatLocalizacao.count({ where: { storeId, painelId: id } }),
      ])
      if (fileiras > 0 || locais > 0) {
        return {
          ok: false,
          code: "IN_USE",
          status: 409,
          message: "Este painel tem fileiras ou capinhas vinculadas. Desative-o em vez de excluir.",
        }
      }
      await db.compatPainel.deleteMany({ where: { id, storeId } })
    } else {
      const fileira = await db.compatFileira.findFirst({ where: { id, storeId }, select: { id: true } })
      if (!fileira) return notFound("Fileira não encontrada nesta loja.")
      const locais = await db.compatLocalizacao.count({ where: { storeId, fileiraId: id } })
      if (locais > 0) {
        return {
          ok: false,
          code: "IN_USE",
          status: 409,
          message: "Esta fileira tem capinhas vinculadas. Desative-a em vez de excluir.",
        }
      }
      await db.compatFileira.deleteMany({ where: { id, storeId } })
    }
    return { ok: true, value: { id } }
  } catch (e) {
    // FK RESTRICT do banco é a última barreira (corrida com um vínculo novo).
    return failureFrom(e, "Registro duplicado.")
  }
}

/** Sobe/desce uma casa (renumera 0..n-1 do escopo inteiro numa transação). */
export async function moverLocal(
  db: CompatDb,
  tipo: LocalTipo,
  storeId: string,
  id: string,
  direcao: unknown,
): Promise<CompatResult<{ id: string }>> {
  if (direcao !== "cima" && direcao !== "baixo") return invalid("Direção inválida.")
  try {
    if (tipo === "painel") {
      const itens = await db.compatPainel.findMany({ where: { storeId }, select: { id: true, ordem: true } })
      if (!itens.some((x) => x.id === id)) return notFound("Painel não encontrado nesta loja.")
      const nova = reordenar(itens, id, direcao)
      await db.$transaction(
        nova.map((n) => db.compatPainel.updateMany({ where: { id: n.id, storeId }, data: { ordem: n.ordem } })),
      )
    } else {
      const alvo = await db.compatFileira.findFirst({ where: { id, storeId }, select: { painelId: true } })
      if (!alvo) return notFound("Fileira não encontrada nesta loja.")
      const itens = await db.compatFileira.findMany({
        where: { storeId, painelId: alvo.painelId },
        select: { id: true, ordem: true },
      })
      const nova = reordenar(itens, id, direcao)
      await db.$transaction(
        nova.map((n) => db.compatFileira.updateMany({ where: { id: n.id, storeId }, data: { ordem: n.ordem } })),
      )
    }
    return { ok: true, value: { id } }
  } catch (e) {
    return failureFrom(e, "Conflito ao reordenar.")
  }
}

// ---------------------------------------------------------------------------
// Localizações
// ---------------------------------------------------------------------------

export interface LocalizacaoView {
  id: string
  modelKey: string
  produtoId: string | null
  painelId: string
  painelNome: string
  painelAtivo: boolean
  fileiraId: string | null
  fileiraNome: string | null
  fileiraAtiva: boolean
  posicao: string
  principal: boolean
  notes: string
}

export async function listLocalizacoes(
  db: CompatDb,
  storeId: string,
  filtro: { modelKeys?: readonly string[]; produtoIds?: readonly string[]; painelId?: string },
): Promise<LocalizacaoView[]> {
  const modelKeys = [...new Set((filtro.modelKeys ?? []).filter(Boolean))].slice(0, 200)
  const produtoIds = [...new Set((filtro.produtoIds ?? []).filter(Boolean))].slice(0, 500)
  const or = [
    ...(modelKeys.length ? [{ modelKey: { in: modelKeys } }] : []),
    ...(produtoIds.length ? [{ produtoId: { in: produtoIds } }] : []),
  ]
  if (!filtro.painelId && or.length === 0) return []
  return softRead("listLocalizacoes", [] as LocalizacaoView[], async () => {
    const rows = await db.compatLocalizacao.findMany({
      where: { storeId, ...(filtro.painelId ? { painelId: filtro.painelId } : {}), ...(or.length ? { OR: or } : {}) },
      include: {
        painel: { select: { nome: true, ativo: true, ordem: true } },
        fileira: { select: { nome: true, ativo: true, ordem: true } },
      },
      orderBy: [{ principal: "desc" }, { createdAt: "asc" }],
      take: 2000,
    })
    return rows.map((r) => ({
      id: r.id,
      modelKey: r.modelKey,
      produtoId: r.produtoId,
      painelId: r.painelId,
      painelNome: r.painel.nome,
      painelAtivo: r.painel.ativo,
      fileiraId: r.fileiraId,
      fileiraNome: r.fileira?.nome ?? null,
      fileiraAtiva: r.fileira?.ativo ?? true,
      posicao: r.posicao,
      principal: r.principal,
      notes: r.notes,
    }))
  })
}

/**
 * Vincula um modelo (e/ou produto específico) a um endereço físico. Idempotente: o mesmo
 * endereço para o mesmo alvo devolve o registro existente. `principal` desmarca as demais
 * localizações principais do mesmo alvo (numa transação).
 */
export async function addLocalizacao(
  db: CompatDb,
  globalIndex: CatalogoIndex,
  storeId: string,
  actorId: string,
  raw: unknown,
): Promise<CompatResult<{ id: string; existente: boolean }>> {
  const b = body(raw)
  const modelKeyBruto = typeof b.modelKey === "string" ? b.modelKey.trim().slice(0, 160) : ""
  // Linha mesclada grava no aparelho canônico (COMPAT-CATALOGO-BRASIL-2023-2026-002).
  const modelKey = modelKeyBruto && !isManualModelKey(modelKeyBruto) ? globalIndex.canonicalKeyOf(modelKeyBruto) : modelKeyBruto
  const produtoId = typeof b.produtoId === "string" && b.produtoId.trim() ? b.produtoId.trim().slice(0, 64) : null
  const painelId = typeof b.painelId === "string" ? b.painelId : ""
  const fileiraId = typeof b.fileiraId === "string" && b.fileiraId ? b.fileiraId : null
  if (!modelKey && !produtoId) return invalid("Informe o modelo ou o produto.")
  if (!painelId) return invalid("Escolha o painel.")
  const notes = cleanCatalogText(b.notes, COMPAT_LIMITS.notes)
  const principal = b.principal === true
  try {
    const prefs = await getPreferenciasStrict(db, storeId)
    const posicao = sanitizePosicao(b.posicao, prefs.posicoesHabilitadas)

    const painel = await db.compatPainel.findFirst({ where: { id: painelId, storeId }, select: { ativo: true } })
    if (!painel) return notFound("Painel não encontrado nesta loja.")
    if (!painel.ativo) return invalid("Painel desativado. Reative-o antes de vincular capinhas.")
    if (fileiraId) {
      const fileira = await db.compatFileira.findFirst({
        where: { id: fileiraId, storeId, painelId },
        select: { ativo: true },
      })
      if (!fileira) return notFound("Fileira não encontrada neste painel.")
      if (!fileira.ativo) return invalid("Fileira desativada. Reative-a antes de vincular capinhas.")
    }
    if (modelKey) {
      const existe = isManualModelKey(modelKey)
        ? !!(await db.catalogoAparelhoLojaModelo.findFirst({ where: { storeId, modelKey }, select: { id: true } }))
        : globalIndex.modelByKey.has(modelKey)
      if (!existe) return notFound("Modelo não encontrado no catálogo desta loja.")
    }
    if (produtoId) {
      const produto = await db.produto.findFirst({ where: { id: produtoId, storeId }, select: { id: true } })
      if (!produto) return notFound("Produto não encontrado nesta loja.")
    }

    const alvo = { storeId, modelKey, produtoId }
    // Grupo = modelo canônico + chaves mescladas nele (localizações antigas continuam no mesmo grupo).
    const grupo = grupoLocalizacao(globalIndex, modelKey, produtoId)
    const doGrupo = { storeId, modelKey: { in: grupo.modelKeys }, produtoId }
    const igual = await db.compatLocalizacao.findFirst({
      where: { ...doGrupo, painelId, fileiraId, posicao },
      select: { id: true },
    })
    if (igual) {
      if (principal) await marcarPrincipal(db, storeId, igual.id, grupo)
      return { ok: true, value: { id: igual.id, existente: true } }
    }
    const total = await db.compatLocalizacao.count({ where: doGrupo })
    if (total >= COMPAT_LIMITS.localizacoesPorAlvo) {
      return {
        ok: false,
        code: "LIMIT",
        status: 409,
        message: `No máximo ${COMPAT_LIMITS.localizacoesPorAlvo} localizações por modelo/produto.`,
      }
    }
    // A primeira localização de um alvo já nasce principal.
    const nascePrincipal = principal || total === 0
    let created: { id: string }
    try {
      created = await db.compatLocalizacao.create({
        data: { ...alvo, painelId, fileiraId, posicao, notes, principal: false, createdBy: actorId, updatedBy: actorId },
        select: { id: true },
      })
    } catch (e) {
      // Corrida: outra requisição gravou o MESMO endereço (índice único `compat_localizacoes_endereco_key`).
      if (errorCode(e) !== "P2002") throw e
      const vencedora = await db.compatLocalizacao.findFirst({ where: { ...alvo, painelId, fileiraId, posicao }, select: { id: true } })
      if (!vencedora) throw e
      if (principal) await marcarPrincipal(db, storeId, vencedora.id, grupo, true)
      return { ok: true, value: { id: vencedora.id, existente: true } }
    }
    // Pedido explícito insiste; "primeira nasce principal" cede se outra já virou principal ao mesmo tempo.
    if (nascePrincipal) await marcarPrincipal(db, storeId, created.id, grupo, principal)
    return { ok: true, value: { id: created.id, existente: false } }
  } catch (e) {
    return failureFrom(e, "Localização duplicada.")
  }
}

/**
 * Chave do advisory lock da troca de principal: um grupo = loja + modelo + produto. Lojas distintas
 * nunca disputam a mesma chave (só colisão de hash de 32 bits, que no máximo serializa por instantes).
 */
interface GrupoLocalizacao {
  /** Chave canônica (usada no lock). */
  modelKey: string
  /** Todas as chaves gravadas que pertencem ao grupo (canônica + mescladas). */
  modelKeys: string[]
  produtoId: string | null
}

function grupoLocalizacao(globalIndex: CatalogoIndex | undefined, modelKey: string, produtoId: string | null): GrupoLocalizacao {
  if (!modelKey || isManualModelKey(modelKey) || !globalIndex) return { modelKey, modelKeys: [modelKey], produtoId }
  const canon = globalIndex.canonicalKeyOf(modelKey)
  return { modelKey: canon, modelKeys: globalIndex.equivalentKeysOf(canon), produtoId }
}

export function chaveLockPrincipal(storeId: string, modelKey: string, produtoId: string | null): string {
  return `compat-principal:${storeId}:${modelKey}:${produtoId ?? ""}`
}

async function marcarPrincipal(
  db: CompatDb,
  storeId: string,
  id: string,
  alvo: GrupoLocalizacao,
  insistir = true,
) {
  // Unicidade garantida no banco (`compat_localizacoes_principal_key`, parcial em principal=true).
  // Corrida: entre desmarcar e marcar, outra transação pode ter marcado a dela → P2002. Pedido
  // explícito tenta de novo (a nova passada desmarca a vencedora); automático aceita a vencedora.
  // O lock por grupo (loja + modelo + produto) serializa as trocas simultâneas: sem ele, duas
  // transações desmarcam/marcam linhas em ordens opostas e o PostgreSQL aborta uma por deadlock (40P01).
  const lockKey = chaveLockPrincipal(storeId, alvo.modelKey, alvo.produtoId)
  const tentar = () =>
    db.$transaction([
      db.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))::text AS lock`,
      db.compatLocalizacao.updateMany({
        where: { storeId, modelKey: { in: alvo.modelKeys }, produtoId: alvo.produtoId, principal: true, NOT: { id } },
        data: { principal: false },
      }),
      db.compatLocalizacao.updateMany({ where: { id, storeId }, data: { principal: true } }),
    ])
  for (let i = 0; i < 3; i++) {
    try {
      await tentar()
      return
    } catch (e) {
      if (errorCode(e) !== "P2002") throw e
      if (!insistir) return
    }
  }
  throw Object.assign(new Error("principal: concorrência persistente"), { code: "P2002" })
}

export async function setLocalizacaoPrincipal(
  db: CompatDb,
  storeId: string,
  id: string,
  /** Catálogo global: une localizações gravadas com chave mesclada ao grupo do canônico. */
  globalIndex?: CatalogoIndex,
): Promise<CompatResult<{ id: string }>> {
  try {
    const row = await db.compatLocalizacao.findFirst({ where: { id, storeId }, select: { modelKey: true, produtoId: true } })
    if (!row) return notFound("Localização não encontrada nesta loja.")
    await marcarPrincipal(db, storeId, id, grupoLocalizacao(globalIndex, row.modelKey, row.produtoId))
    return { ok: true, value: { id } }
  } catch (e) {
    return failureFrom(e, "Conflito ao marcar principal.")
  }
}

/** Remove o VÍNCULO (endereço). Nunca toca produto, estoque ou o painel/fileira. */
export async function removeLocalizacao(
  db: CompatDb,
  storeId: string,
  id: string,
): Promise<CompatResult<{ id: string }>> {
  try {
    const res = await db.compatLocalizacao.deleteMany({ where: { id, storeId } })
    if (res.count === 0) return notFound("Localização não encontrada nesta loja.")
    return { ok: true, value: { id } }
  } catch (e) {
    return failureFrom(e, "Conflito ao remover.")
  }
}

// ---------------------------------------------------------------------------
// Cores
// ---------------------------------------------------------------------------

/** Mapa `{ [corIdOuBaseKey]: visual }` persistido por loja (sem migration, sem afetar `marcasConfig`). */
export async function listCoresVisual(db: CompatDb, storeId: string): Promise<Record<string, string>> {
  return softRead("listCoresVisual", {} as Record<string, string>, async () => {
    const row = await db.compatPreferenciasLoja.findUnique({ where: { storeId }, select: { marcasConfig: true } })
    return extractCoresVisualFromConfig(row?.marcasConfig)
  })
}

async function persistCorVisualTx(
  tx: CompatDb,
  storeId: string,
  actorId: string,
  corId: string,
  visual: string,
): Promise<void> {
  // Compartilha o lock de preferências da mesma loja com `setPreferencias` (ordem fixa: cores → preferencias),
  // garantindo que escritas concorrentes de marcas/preferências e visual de cores nunca se sobrescrevam.
  await acquireAdvisoryLock(tx, chaveLockPreferencias(storeId))
  const row = await tx.compatPreferenciasLoja.findUnique({ where: { storeId } })
  const nextConfig = mergeCoresVisualIntoConfig(row?.marcasConfig, { [corId]: visual })
  if (!row) {
    await tx.compatPreferenciasLoja.create({
      data: {
        storeId,
        posicoesHabilitadas: COMPAT_PREFERENCIAS_PADRAO.posicoesHabilitadas,
        modoModeloPadrao: COMPAT_PREFERENCIAS_PADRAO.modoModeloPadrao,
        modoCorPadrao: COMPAT_PREFERENCIAS_PADRAO.modoCorPadrao,
        marcasConfig: nextConfig as object,
        updatedBy: actorId,
      },
    })
  } else {
    await tx.compatPreferenciasLoja.update({
      where: { storeId },
      data: { marcasConfig: nextConfig as object, updatedBy: actorId },
    })
  }
}

export async function listCoresLoja(db: CompatDb, storeId: string): Promise<CorLoja[]> {
  return softRead("listCoresLoja", [] as CorLoja[], async () => {
    const [rows, visuais] = await Promise.all([
      db.compatCorLoja.findMany({
        where: { storeId },
        orderBy: [{ ordem: "asc" }, { createdAt: "asc" }],
        take: COR_LOJA_LIMITS.coresPorLoja + ACESSORIO_CORES_PADRAO.length,
      }),
      listCoresVisual(db, storeId),
    ])
    return rows.map((r) => {
      const baseKey = r.baseKey && isAcessorioColorKey(r.baseKey) ? r.baseKey : null
      const visual = visuais[baseKey ?? r.id]
      return {
        id: r.id,
        baseKey,
        label: r.label,
        ativo: r.ativo,
        ordem: r.ordem,
        version: r.version,
        ...(visual ? { visual } : {}),
      }
    })
  })
}

export async function createCorLoja(
  db: CompatDb,
  storeId: string,
  actorId: string,
  raw: unknown,
): Promise<CompatResult<{ id: string; visual: string }>> {
  const b = body(raw)
  const parsed = sanitizeCorLabel(b.label)
  if (!parsed.ok) return invalid(parsed.error)
  let visual: string
  if ("visual" in b && b.visual !== undefined && b.visual !== "") {
    const v = sanitizeCorVisual(b.visual)
    if (!v) return invalid("Representação visual inválida. Use uma cor hexadecimal (#RRGGBB) ou estilo válido.")
    visual = v
  } else {
    visual = sugerirVisualParaCor(parsed.label)
  }
  const padrao = corPadraoComMesmoNome(parsed.label)
  if (padrao) {
    return { ok: false, code: "DUPLICATE", status: 409, message: "Essa cor já existe na lista padrão. Use a cor padrão." }
  }
  try {
    return await withStoreLock(db, chaveLockCores(storeId), async (tx) => {
      const existentes = await tx.compatCorLoja.findMany({
        where: { storeId, baseKey: null },
        select: { id: true, label: true },
        take: COR_LOJA_LIMITS.coresPorLoja,
      })
      const equiv = corEquivalenciaKey(parsed.label)
      if (existentes.some((e) => corEquivalenciaKey(e.label) === equiv)) {
        return { ok: false, code: "DUPLICATE", status: 409, message: "Já existe uma cor com esse nome nesta loja." }
      }
      const total = existentes.length
      if (total >= COR_LOJA_LIMITS.coresPorLoja) {
        return { ok: false, code: "LIMIT", status: 409, message: `Limite de ${COR_LOJA_LIMITS.coresPorLoja} cores por loja.` }
      }
      const created = await tx.compatCorLoja.create({
        data: {
          storeId,
          label: parsed.label,
          labelKey: corLabelKey(parsed.label),
          ordem: total,
          createdBy: actorId,
          updatedBy: actorId,
        },
        select: { id: true },
      })
      await persistCorVisualTx(tx, storeId, actorId, created.id, visual)
      return { ok: true, value: { id: created.id, visual } }
    })
  } catch (e) {
    return failureFrom(e, "Já existe uma cor com esse nome nesta loja.")
  }
}

/** Renomear (só cores próprias), editar representação visual e/ou ativar-desativar. Histórico de vendas não muda. */
export async function updateCorLoja(
  db: CompatDb,
  storeId: string,
  actorId: string,
  id: string,
  raw: unknown,
): Promise<CompatResult<{ id: string }>> {
  const b = body(raw)
  const version = versionOf(b)
  if (version === null) return invalid("Versão do registro obrigatória.")
  let nextVisual: string | null = null
  if ("visual" in b && b.visual !== undefined) {
    const v = sanitizeCorVisual(b.visual)
    if (!v) return invalid("Representação visual inválida. Use uma cor hexadecimal (#RRGGBB) ou estilo válido.")
    nextVisual = v
  }
  try {
    return await withStoreLock(db, chaveLockCores(storeId), async (tx) => {
      const atual = await tx.compatCorLoja.findFirst({ where: { id, storeId } })
      if (!atual) return notFound("Cor não encontrada nesta loja.")
      const data: Record<string, unknown> = { updatedBy: actorId, version: { increment: 1 } }
      if ("label" in b) {
        if (atual.baseKey) return invalid("Cores da lista padrão não podem ser renomeadas; cadastre uma cor própria.")
        const parsed = sanitizeCorLabel(b.label)
        if (!parsed.ok) return invalid(parsed.error)
        if (corPadraoComMesmoNome(parsed.label)) {
          return { ok: false, code: "DUPLICATE", status: 409, message: "Essa cor já existe na lista padrão." }
        }
        const equiv = corEquivalenciaKey(parsed.label)
        if (equiv !== corEquivalenciaKey(atual.label)) {
          const outras = await tx.compatCorLoja.findMany({
            where: { storeId, baseKey: null, NOT: { id } },
            select: { label: true },
            take: COR_LOJA_LIMITS.coresPorLoja,
          })
          if (outras.some((e) => corEquivalenciaKey(e.label) === equiv)) {
            return { ok: false, code: "DUPLICATE", status: 409, message: "Já existe uma cor com esse nome nesta loja." }
          }
        }
        Object.assign(data, { label: parsed.label, labelKey: corLabelKey(parsed.label) })
      }
      if (typeof b.ativo === "boolean") data.ativo = b.ativo
      const res = await tx.compatCorLoja.updateMany({ where: { id, storeId, version }, data })
      if (res.count === 0) return CONFLICT_VERSAO
      if (nextVisual) await persistCorVisualTx(tx, storeId, actorId, atual.baseKey ?? id, nextVisual)
      return { ok: true, value: { id } }
    })
  } catch (e) {
    return failureFrom(e, "Já existe uma cor com esse nome nesta loja.")
  }
}

/** Ativa/desativa e/ou atualiza a representação visual de uma cor da PALETA PADRÃO só nesta loja. */
export async function setCorPadraoAtiva(
  db: CompatDb,
  storeId: string,
  actorId: string,
  baseKey: unknown,
  ativo: unknown,
  visualRaw?: unknown,
): Promise<CompatResult<{ id: string }>> {
  if (!isAcessorioColorKey(baseKey)) return invalid("Cor padrão inválida.")
  if (baseKey === "outra") return invalid("A opção “Outra” não pode ser desativada.")
  const temAtivo = typeof ativo === "boolean"
  const temVisual = visualRaw !== undefined
  if (!temAtivo && !temVisual) return invalid("Informe ativo: true/false ou uma representação visual.")
  let nextVisual: string | null = null
  if (temVisual) {
    nextVisual = sanitizeCorVisual(visualRaw)
    if (!nextVisual) return invalid("Representação visual inválida. Use uma cor hexadecimal (#RRGGBB) ou estilo válido.")
  }
  const label = ACESSORIO_CORES_PADRAO.find((c) => c.key === baseKey)!.label
  try {
    return await withStoreLock(db, chaveLockCores(storeId), async (tx) => {
      let id = baseKey as string
      if (temAtivo) {
        const row = await tx.compatCorLoja.upsert({
          where: { storeId_baseKey: { storeId, baseKey: baseKey as AcessorioColorKey } },
          create: { storeId, baseKey, label, labelKey: corLabelKey(label), ativo: ativo as boolean, createdBy: actorId, updatedBy: actorId },
          update: { ativo: ativo as boolean, updatedBy: actorId, version: { increment: 1 } },
          select: { id: true },
        })
        id = row.id
      }
      if (nextVisual) await persistCorVisualTx(tx, storeId, actorId, baseKey, nextVisual)
      return { ok: true, value: { id } }
    })
  } catch (e) {
    return failureFrom(e, "Conflito ao gravar a cor.")
  }
}

// ---------------------------------------------------------------------------
// Produtos de capinha da loja (somente leitura)
// ---------------------------------------------------------------------------

/**
 * Produtos da loja classificados como capinha (geral ou detalhado). Por padrão só ATIVOS
 * (disponibilidade); `incluirInativos` para apuração histórica (relatório): desativar um produto
 * não apaga as vendas dele do período.
 */
export async function listProdutosCapinha(
  db: Pick<PrismaClient, "produto">,
  storeId: string,
  opts: { incluirInativos?: boolean } = {},
): Promise<ProdutoCapinhaInfo[]> {
  const rows = await db.produto.findMany({
    where: {
      storeId,
      ...(opts.incluirInativos ? {} : { active: true }),
      OR: [
        { metadata: { path: ["acessorios", "tipo"], equals: "capinha" } },
        { metadata: { path: ["catalogoAparelhos", "compatibilityTypes"], array_contains: ["capinha"] } },
      ],
    },
    select: { id: true, name: true, sku: true, stock: true, active: true, metadata: true },
    orderBy: { name: "asc" },
    take: 3000,
  })
  return rows.map(classificarProdutoCapinha).filter((p): p is ProdutoCapinhaInfo => p !== null)
}

/**
 * Devoluções canônicas das vendas informadas (por `pedidoId`), escopadas pela loja:
 * `pedidoId` → (`inventoryId` → quantidade devolvida somada). Somente leitura.
 */
export async function listDevolucoesPorVenda(
  db: Pick<PrismaClient, "devolucaoVenda">,
  storeId: string,
  pedidoIds: readonly string[],
): Promise<Map<string, Map<string, number>>> {
  const out = new Map<string, Map<string, number>>()
  const pedidos = [...new Set(pedidoIds.filter(Boolean))]
  for (let i = 0; i < pedidos.length; i += 1000) {
    const rows = await db.devolucaoVenda.findMany({
      where: { storeId, vendaLocalId: { in: pedidos.slice(i, i + 1000) } },
      select: { vendaLocalId: true, itens: { select: { inventoryId: true, quantidade: true } } },
    })
    for (const d of rows) {
      const porItem = out.get(d.vendaLocalId) ?? new Map<string, number>()
      for (const it of d.itens) {
        const k = (it.inventoryId ?? "").trim()
        // Linha KG (#336) grava `quantidadeKg` e deixa `quantidade` nula: não é unidade de capinha.
        if (k) porItem.set(k, (porItem.get(k) ?? 0) + Math.max(0, it.quantidade ?? 0))
      }
      out.set(d.vendaLocalId, porItem)
    }
  }
  return out
}
