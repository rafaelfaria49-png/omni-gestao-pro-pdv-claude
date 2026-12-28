/**
 * Consulta da listagem de clientes do Cadastros HUB (server-side, Node runtime).
 *
 * Antes a tela carregava os 500 clientes alterados por último e a busca procurava só
 * neles: em loja com mais de 500 clientes, quem estava fora do recorte "não existia".
 * Aqui busca, filtros, ordenação e total rodam no banco, sobre a loja inteira.
 *
 * Mesmas regras de `produtos-listagem-sql.ts` (que documenta o porquê): uma consulta
 * ESTÁTICA, filtros ligados por flag booleana, só valores escalares em `${}`, nenhum
 * `Prisma.Sql` aninhado, total e página no MESMO `WHERE`, desempate final por id e
 * erro explícito — nunca uma lista sem o filtro pedido.
 */

import { prisma } from "@/lib/prisma"
import { chaveNomeCadastro, digitosCadastro } from "@/lib/cadastros/nome-cadastro"

export const MENSAGEM_ERRO_LISTA_CLIENTES =
  "Não foi possível carregar os clientes. A lista ficou vazia para não mostrar um resultado errado. Tente novamente."

/** Colunas ordenáveis. Lista fechada — nada vem interpolado do navegador. */
export const ORDENACOES_CLIENTES = [
  "nome",
  "tipo",
  "telefone",
  "documento",
  "cidade",
  "totalGasto",
  "ultimaCompra",
  "status",
] as const
export type OrdenacaoCliente = (typeof ORDENACOES_CLIENTES)[number]

/**
 * Sem acento no próprio SQL, sem depender da extensão `unaccent` nem da collation do
 * banco. Os últimos caracteres (acentos combinantes, NFD) não têm par e são removidos.
 */
const ACENTOS_DE = "ÁÀÂÃÄÅÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑÝáàâãäåéèêëíìîïóòôõöúùûüçñýÿ\u0300\u0301\u0302\u0303\u0308\u0327"
const ACENTOS_PARA = "AAAAAAEEEEIIIIOOOOOUUUUCNYaaaaaaeeeeiiiiooooouuuucnyy"

export type ClientesListagemInput = {
  storeId: string
  q?: string
  page?: number
  pageSize?: number
  filters?: { tipo?: string; status?: string; etiqueta?: string }
  orderBy?: { field: string; direction: "asc" | "desc" }
  /** Só este cliente, com o mesmo total da lista: é o que a ficha mostra. */
  clienteId?: string
  /** Perfil que só consulta: a busca não olha a cidade, que ele não recebe. */
  somenteConsulta?: boolean
}

export type ClienteListagemRow = {
  id: string
  name: string
  phone: string | null
  email: string | null
  document: string | null
  kind: string
  city: string | null
  tags: unknown
  active: boolean
  totalGasto: number
  ultimaCompra: Date | null
}

export type ClientesListagemResultado =
  | { ok: true; rows: ClienteListagemRow[]; total: number }
  | { ok: false }

/** Valores já normalizados que vão para a consulta. Puro e exportado para teste. */
export function resolverConsultaClientes(input: ClientesListagemInput) {
  const chave = chaveNomeCadastro(input.q)
  const digitos = digitosCadastro(input.q)
  const campo = (ORDENACOES_CLIENTES as readonly string[]).includes(input.orderBy?.field ?? "")
    ? (input.orderBy!.field as OrdenacaoCliente)
    : null
  const pageSize = Math.min(200, Math.max(10, Math.trunc(input.pageSize ?? 100) || 100))
  const page = Math.max(1, Math.trunc(input.page ?? 1) || 1)
  const tipo = input.filters?.tipo
  const status = input.filters?.status
  const etiqueta = input.filters?.etiqueta ?? ""
  return {
    storeId: (input.storeId ?? "").trim(),
    clienteId: (input.clienteId ?? "").trim(),
    usarBusca: chave !== "",
    chave,
    // Telefone e documento também casam só pelos números ("14999" acha "(14) 999…"), a partir
    // de 3 dígitos e sem letras: "João 1195" não pode trazer quem tem 1195 no telefone.
    usarDigitos: digitos.length >= 3 && !/\p{L}/u.test(chave),
    digitos,
    buscarCidade: input.somenteConsulta !== true,
    tipo: tipo === "PF" || tipo === "PJ" ? tipo : "",
    usarStatus: status === "Ativo" || status === "Inativo",
    ativo: status === "Ativo",
    usarEtiqueta: etiqueta !== "" && etiqueta !== "todos",
    etiqueta,
    usarRelevancia: chave !== "" && !campo,
    campo: campo ?? "",
    asc: campo !== null && input.orderBy?.direction === "asc",
    desc: campo !== null && input.orderBy?.direction !== "asc",
    limit: pageSize,
    offset: (page - 1) * pageSize,
  }
}

/**
 * Página + total. `totalGasto` soma OS prontas/entregues e vendas concluídas do cliente
 * (cai no valor importado quando ele não tem nenhuma); `ultimaCompra` é a venda
 * concluída mais recente, ou a data importada quando ela é mais nova.
 */
export async function consultarClientesSql(input: ClientesListagemInput): Promise<ClientesListagemResultado> {
  const f = resolverConsultaClientes(input)
  // `storeId` vazio é fail-closed: nunca "todas as lojas".
  if (!f.storeId) return { ok: true, rows: [], total: 0 }

  try {
    const rows = await prisma.$queryRaw<Array<ClienteListagemRow & { __total: bigint | number }>>`
      WITH gasto AS (
        SELECT m."clienteId", SUM(m."valor") AS "total", MAX(m."em") AS "ultima"
        FROM (
          SELECT o."clienteId", o."valorTotal" AS "valor", NULL::timestamp AS "em"
          FROM "ordens_servico" o
          WHERE o."storeId" = ${f.storeId} AND o."clienteId" IS NOT NULL
            AND o."status"::text IN ('Pronto', 'Entregue')
          UNION ALL
          SELECT v."clienteId", v."total", v."at"
          FROM "vendas" v
          WHERE v."storeId" = ${f.storeId} AND v."clienteId" IS NOT NULL AND v."status" = 'concluida'
        ) m
        GROUP BY m."clienteId"
      ),
      base AS (
        SELECT c."id", c."name", c."phone", c."email", c."document", c."city", c."tags", c."active", c."updatedAt",
               CASE WHEN c."kind" = 'PJ' THEN 'PJ' ELSE 'PF' END AS "kind",
               COALESCE(g."total", c."totalSpent", 0)::double precision AS "totalGasto",
               GREATEST(g."ultima", c."lastPurchaseAt") AS "ultimaCompra",
               lower(translate(c."name", ${ACENTOS_DE}::text, ${ACENTOS_PARA}::text)) AS "chaveNome",
               lower(translate(COALESCE(c."city", ''), ${ACENTOS_DE}::text, ${ACENTOS_PARA}::text)) AS "chaveCidade",
               lower(concat_ws(' ', c."phone", c."document")) AS "contato",
               regexp_replace(COALESCE(c."phone", ''), '[^0-9]', '', 'g') AS "foneDigitos",
               regexp_replace(COALESCE(c."document", ''), '[^0-9]', '', 'g') AS "docDigitos",
               CASE WHEN jsonb_typeof(c."tags") = 'array' THEN c."tags"
                    WHEN jsonb_typeof(c."tags" -> 'labels') = 'array' THEN c."tags" -> 'labels'
                    ELSE '[]'::jsonb END AS "etiquetas"
        FROM "clientes_importados" c
        LEFT JOIN gasto g ON g."clienteId" = c."id"
        WHERE c."storeId" = ${f.storeId}
      )
      SELECT b."id", b."name", b."phone", b."email", b."document", b."kind", b."city", b."tags", b."active",
             b."totalGasto", b."ultimaCompra", COUNT(*) OVER () AS "__total"
      FROM base b
      WHERE (${f.clienteId}::text = '' OR b."id" = ${f.clienteId}::text)
        AND (${f.tipo}::text = '' OR b."kind" = ${f.tipo}::text)
        AND (${f.usarStatus}::boolean = false OR b."active" = ${f.ativo}::boolean)
        AND (${f.usarEtiqueta}::boolean = false
             OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(b."etiquetas") AS e(valor) WHERE e.valor = ${f.etiqueta}::text))
        AND (${f.usarBusca}::boolean = false
             OR NOT EXISTS (
                  SELECT 1 FROM unnest(string_to_array(${f.chave}::text, ' ')) AS t(termo)
                  WHERE strpos(
                    b."chaveNome" || ' ' || b."contato" || ' '
                      || (CASE WHEN ${f.buscarCidade}::boolean THEN b."chaveCidade" ELSE '' END),
                    t.termo) = 0)
             OR (${f.usarDigitos}::boolean
                 AND (strpos(b."foneDigitos", ${f.digitos}::text) > 0 OR strpos(b."docDigitos", ${f.digitos}::text) > 0)))
      ORDER BY
        CASE WHEN ${f.usarRelevancia}::boolean THEN
          CASE WHEN strpos(b."chaveNome", ${f.chave}::text) = 1 THEN 0
               WHEN strpos(b."chaveNome", ' ' || ${f.chave}::text) > 0 THEN 1
               ELSE 2 END
        END ASC NULLS LAST,
        CASE WHEN ${f.asc}::boolean THEN
          CASE ${f.campo}::text WHEN 'nome' THEN b."chaveNome" WHEN 'tipo' THEN b."kind"
            WHEN 'telefone' THEN NULLIF(b."foneDigitos", '') WHEN 'documento' THEN NULLIF(b."docDigitos", '')
            WHEN 'cidade' THEN NULLIF(b."chaveCidade", '')
            WHEN 'status' THEN CASE WHEN b."active" THEN 'Ativo' ELSE 'Inativo' END END
        END COLLATE "C" ASC NULLS LAST,
        CASE WHEN ${f.desc}::boolean THEN
          CASE ${f.campo}::text WHEN 'nome' THEN b."chaveNome" WHEN 'tipo' THEN b."kind"
            WHEN 'telefone' THEN NULLIF(b."foneDigitos", '') WHEN 'documento' THEN NULLIF(b."docDigitos", '')
            WHEN 'cidade' THEN NULLIF(b."chaveCidade", '')
            WHEN 'status' THEN CASE WHEN b."active" THEN 'Ativo' ELSE 'Inativo' END END
        END COLLATE "C" DESC NULLS LAST,
        CASE WHEN ${f.asc}::boolean AND ${f.campo}::text = 'totalGasto' THEN b."totalGasto" END ASC NULLS LAST,
        CASE WHEN ${f.desc}::boolean AND ${f.campo}::text = 'totalGasto' THEN b."totalGasto" END DESC NULLS LAST,
        CASE WHEN ${f.asc}::boolean AND ${f.campo}::text = 'ultimaCompra' THEN b."ultimaCompra" END ASC NULLS LAST,
        CASE WHEN ${f.desc}::boolean AND ${f.campo}::text = 'ultimaCompra' THEN b."ultimaCompra" END DESC NULLS LAST,
        b."updatedAt" DESC,
        b."id" ASC
      LIMIT ${f.limit}::int OFFSET ${f.offset}::int
    `
    return {
      ok: true,
      total: Number(rows[0]?.__total ?? 0),
      rows: rows.map(({ __total: _total, ...r }) => ({ ...r, totalGasto: Number(r.totalGasto ?? 0) })),
    }
  } catch {
    // Sem termo digitado nem dado pessoal no registro.
    console.error("[consultarClientesSql] operation_failed")
    return { ok: false }
  }
}

/** Etiquetas em uso na loja inteira — alimenta o filtro da tela. */
export async function consultarEtiquetasClientes(storeId: string): Promise<string[]> {
  const sid = (storeId ?? "").trim()
  if (!sid) return []
  try {
    const rows = await prisma.$queryRaw<Array<{ etiqueta: string }>>`
      SELECT DISTINCT e.valor AS "etiqueta"
      FROM "clientes_importados" c
      CROSS JOIN LATERAL jsonb_array_elements_text(
        CASE WHEN jsonb_typeof(c."tags") = 'array' THEN c."tags"
             WHEN jsonb_typeof(c."tags" -> 'labels') = 'array' THEN c."tags" -> 'labels'
             ELSE '[]'::jsonb END) AS e(valor)
      WHERE c."storeId" = ${sid} AND btrim(e.valor) <> ''
      ORDER BY 1
      LIMIT 500
    `
    return rows.map((r) => r.etiqueta)
  } catch {
    console.error("[consultarEtiquetasClientes] operation_failed")
    return []
  }
}
