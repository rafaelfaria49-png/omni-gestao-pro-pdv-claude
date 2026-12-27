"use server"
import { requireModuleAction, requirePlatformAction } from "@/lib/auth/module-access"

import type { Prisma } from "@/generated/prisma"
import type { OrdemServico, OSStatus } from "@/types/os"
import { prisma, withPrismaSafe } from "@/lib/prisma"
import { hydrateOSRows, type PrismaOSRow } from "@/lib/operacoes/services/hydration-service"
import { projetarOSListagem } from "@/lib/operacoes/os-listagem-dto"
import { requireEnterpriseWith } from "@/lib/auth/guard-enterprise"
import { getPermissionsFromSession } from "@/lib/auth/enterprise-permissions"
import { auth } from "@/auth"
import { redigirCustosOSV3 } from "@/lib/operacoes-v3/cost-privacy"
import { chavesTituloDasOrdensV3, comPagamentoDoTituloV3, type TituloEspelhoV3 } from "@/lib/operacoes-v3/espelho-pagamento"

/** Payload lido do Prisma + hidratação (mesmo shape usado pelo Operações HUB). */
export type OrdemServicoLeitura = OrdemServico & { operacaoStatus?: OSStatus }

export type ListOrdensFilters = {
  /** Filtro opcional pelo enum colapsado do Prisma. */
  statusPrisma?: "Aberto" | "EmAnalise" | "Pronto" | "Entregue"
  /** Busca simples em número e defeito (colunas indexadas / texto). */
  q?: string
}

function normalizeLojaId(lojaId: string): string | null {
  const id = (lojaId ?? "").trim()
  return id.length > 0 ? id : null
}

type DbOrdemRow = {
  id: string
  storeId: string
  numero: string | null
  clienteId: string | null
  defeito: string
  status: "Aberto" | "EmAnalise" | "Pronto" | "Entregue" | "Cancelada"
  payload: unknown
  createdAt: Date
  updatedAt: Date
  valorTotal: unknown
  valorBase: unknown
  cliente?: { id: string; name: string; phone: string | null; email: string | null } | null
  itens?: {
    id: string
    tipo: string
    descricao: string
    quantidade: number
    precoUnitario: number
    produtoId: string | null
  }[]
  garantiasOperacionais?: {
    id: string
    storeId: string
    ordemServicoId: string
    prazoDias: number
    cobertura: string
    observacoes: string
    dataInicio: Date
    dataFim: Date
    status: string
    createdAt: Date
  }[]
}

function mapRows(rows: DbOrdemRow[]): PrismaOSRow[] {
  return rows.map((r) => ({
    id: r.id,
    storeId: r.storeId,
    numero: r.numero ?? null,
    clienteId: r.clienteId ?? null,
    cliente: r.cliente
      ? { id: r.cliente.id, nome: r.cliente.name }
      : undefined,
    defeito: r.defeito ?? "",
    status: r.status,
    payload: r.payload as unknown,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    valorTotal: Number(r.valorTotal ?? 0) || 0,
    valorBase: Number(r.valorBase ?? 0) || 0,
    itensPersistidos:
      Array.isArray(r.itens) && r.itens.length > 0
        ? r.itens.map((it) => ({
            id: it.id,
            tipo: it.tipo,
            descricao: it.descricao,
            quantidade: it.quantidade,
            precoUnitario: it.precoUnitario,
            produtoId: it.produtoId ?? null,
          }))
        : undefined,
    garantiasOperacionais: r.garantiasOperacionais,
  }))
}

/** Situação de pagamento lida do título (Financeiro), não da cópia guardada na OS. Falha de leitura mantém a cópia. */
async function comPagamentoReal(storeId: string, ordens: OrdemServicoLeitura[]): Promise<OrdemServicoLeitura[]> {
  if (ordens.length === 0) return ordens
  const titulos = await withPrismaSafe<TituloEspelhoV3[]>(
    (db) =>
      db.contaReceberTitulo.findMany({
        where: { storeId, localKey: { in: chavesTituloDasOrdensV3(storeId, ordens) } },
        select: { localKey: true, valor: true, payload: true },
      }),
    [],
  )
  return comPagamentoDoTituloV3(storeId, ordens, titulos)
}

/**
 * Listagem real (Prisma) para o Operações HUB — somente leitura.
 * Não lança: em falha de DB retorna array vazio.
 */
export async function listOrdens(lojaId: string, filters?: ListOrdensFilters): Promise<OrdemServicoLeitura[]> {
  await requireModuleAction(lojaId, "service")

  const storeId = normalizeLojaId(lojaId)
  if (!storeId) return []

  const q = (filters?.q ?? "").trim()

  const rows = await withPrismaSafe(
    async (db) => {
      const where: Prisma.OrdemServicoWhereInput = { storeId }
      if (filters?.statusPrisma !== undefined) {
        where.status = filters.statusPrisma
      }
      if (q.length > 0) {
        where.OR = [
          { numero: { contains: q, mode: "insensitive" } },
          { defeito: { contains: q, mode: "insensitive" } },
        ]
      }
      return db.ordemServico.findMany({
        where,
        orderBy: { updatedAt: "desc" },
        take: 500,
        include: { cliente: true },
      }) as Promise<DbOrdemRow[]>
    },
    [] as DbOrdemRow[]
  )

  const session = await auth()
  const podeVerCustos = getPermissionsFromSession(session, storeId).operacoes.verCustos

  // A2-001 · F12 + SEC-02: a listagem não carrega senha/credenciais do aparelho, imagens
  // embarcadas nem custos internos para perfis sem `operacoes.verCustos`.
  return (await comPagamentoReal(storeId, hydrateOSRows<OrdemServicoLeitura>(mapRows(rows as DbOrdemRow[]))))
    .map(projetarOSListagem)
    .map((o) => redigirCustosOSV3(o, podeVerCustos))
}

/**
 * Uma OS por id + loja (multi-tenant). Somente leitura.
 *
 * OPS-V3-A3 · P-4: a leitura é SEMPRE pura — nenhuma escrita (a antiga manutenção
 * `expirarGarantiasVencidas` saiu daqui). Garantia vencida é lida como `expirada` pela
 * hidratação (status efetivo); a expiração persistida continua nos writers de garantia/entrega.
 * `opts.readOnly` é mantido por compatibilidade de assinatura (sem efeito).
 */
export async function getOrdem(
  lojaId: string,
  osId: string,
  _opts?: { readOnly?: boolean },
): Promise<OrdemServicoLeitura | null> {
  await requireModuleAction(lojaId, "service")

  const storeId = normalizeLojaId(lojaId)
  const id = (osId ?? "").trim()
  if (!storeId || !id) return null

  // A2-001 · F12: o detalhe traz senha/credenciais do aparelho e imagens — só para quem
  // opera OS na loja (`hubs.operacoes`), não para qualquer perfil com o módulo contratado.
  const guard = await requireEnterpriseWith(storeId, (p) => p.hubs.operacoes, "Sem permissão para abrir esta OS.")
  if (!guard.ok) throw new Error(guard.error)

  const row = await withPrismaSafe(
    async (db) => {
      return db.ordemServico.findFirst({
        where: { id, storeId },
        include: {
          itens: { orderBy: { id: "asc" } },
          garantiasOperacionais: { orderBy: { createdAt: "desc" } },
        },
      })
    },
    null as (DbOrdemRow & { id: string }) | null,
  )

  if (!row) return null
  const [out] = await comPagamentoReal(storeId, hydrateOSRows<OrdemServicoLeitura>(mapRows([row as DbOrdemRow])))
  return out ? redigirCustosOSV3(out, guard.permissions.operacoes.verCustos) : null
}
