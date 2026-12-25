import "server-only"
/**
 * Registros da loja (vendas, produtos, OS e compras de clientes) para o Assistente, SOMENTE LEITURA.
 *
 * Cada pergunta abre `comLeituraFinanceira`: transação READ ONLY que revalida usuário, vínculo e perfil,
 * sempre na loja do contexto autorizado. O acesso por assunto é a mesma regra dos relatórios
 * (`canReadReport`) e os números usam as mesmas CTEs, para o Assistente nunca divergir deles.
 */
import type { Session } from "next-auth"
import { Prisma } from "@/generated/prisma"
import { resolveStoreModules } from "@/lib/auth/access-policy"
import { getPermissionsFromSession } from "@/lib/auth/enterprise-permissions"
import { comLeituraFinanceira } from "@/lib/gastos/read-scope"
import { canReadReport, parseReportQuery, saoPauloDayStart, type ReportKind, type ReportQuery } from "@/lib/relatorios/contracts"
import { receivableOrigin, salesCte, saleTitles } from "@/lib/relatorios/geral"
import { operations } from "@/lib/relatorios/operations"
import { productReport } from "@/lib/relatorios/products"
import { numeric } from "@/lib/relatorios/sql"
import { somarDias } from "./datas"
import { normalizarTexto } from "./texto"
import type { ComprasClienteLoja, OrdemLoja, PeriodoLoja, PortaLoja, SituacaoOrdem, VendasLoja } from "./tipos"

type Db = Prisma.TransactionClient
const INICIO = new Date("2000-01-01T00:00:00.000Z")
const LISTA_ORDENS = 5, LISTA_CLIENTES = 6

/** Lê a loja do contexto, ou devolve null quando o papel ou os módulos da loja não liberam o relatório equivalente. */
function lerLoja<T>(ctx: unknown, relatorio: ReportKind, ler: (db: Db, storeId: string) => Promise<T>): Promise<T | null> {
  return comLeituraFinanceira(ctx, async (db, c) => {
    if (c.tipo !== "EMPRESA") return null
    const usuario = await db.adminUser.findUnique({ where: { id: c.userId }, select: { role: true } })
    const loja = await db.store.findUnique({ where: { id: c.storeId }, select: { moduleAccess: true } })
    if (!usuario || !loja) return null
    // Papel e módulos relidos agora; a regra de cada relatório é a central, sem cópia.
    const modulos = resolveStoreModules(loja.moduleAccess)
    const atual = { user: { id: c.userId, role: usuario.role, allowedStoreIds: [c.storeId],
      storeModules: { [c.storeId]: modulos } } } as unknown as Session
    // Como na rota dos relatórios: ter só o PDV ligado não libera os números de vendas.
    if (relatorio !== "os" && !modulos.includes("sales")) return null
    if (!canReadReport(getPermissionsFromSession(atual, c.storeId), relatorio)) return null
    await db.$executeRaw`SET LOCAL TIME ZONE 'UTC'`
    return ler(db, c.storeId)
  })
}

function consulta(p: PeriodoLoja, extra: Record<string, string> = {}): ReportQuery {
  return parseReportQuery(new URLSearchParams({ from: p.dataInicio, to: p.dataFim, ...extra }))
}
/** Colunas em reais viram centavos inteiros no próprio banco. */
const centavos = (e: Prisma.Sql) => Prisma.sql`round(coalesce(${e},0)::numeric*100)::bigint::text`
const reaisParaCentavos = (v: number) => String(Math.round(v * 100))
/** Mesmo critério de `normalizarTexto`, no banco: sem acento, minúsculas, só letras e números. */
const chave = (e: Prisma.Sql) => Prisma.sql`trim(regexp_replace(lower(translate(${e},'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇáàâãäéèêëíìîïóòôõöúùûüç','AAAAAEEEEIIIIOOOOOUUUUCaaaaaeeeeiiiiooooouuuuc')),'[^a-z0-9]+',' ','g'))`
const palavras = (nome: string) => normalizarTexto(nome).split(/[^a-z0-9]+/).filter(Boolean)
/** Cada palavra dita precisa existir inteira no nome: "Ana" não traz "Mariana". */
function nomeContem(expressao: Prisma.Sql, nome: string): Prisma.Sql {
  const lista = palavras(nome)
  if (!lista.length) return Prisma.sql`false`
  return Prisma.join(lista.map(p => Prisma.sql`' '||${chave(expressao)}||' ' LIKE ${`% ${p} %`}`), " AND ")
}

export const lojaServidor: PortaLoja = {
  vendas: (ctx, periodo) => lerLoja(ctx, "geral", async (db, storeId): Promise<VendasLoja> => {
    const q = consulta(periodo)
    const forma = (k: string) => centavos(Prisma.sql`sum(greatest(0,${numeric(Prisma.sql`v.payload->'paymentBreakdown'->>${k}`)}))`)
    const [v] = await db.$queryRaw<Array<{ quantidade: number; total: string; aprazo: string; pix: string; dinheiro: string; debito: string; credito: string }>>(Prisma.sql`
      WITH ${salesCte(storeId, q)}
      SELECT count(*)::int AS quantidade, ${centavos(Prisma.sql`sum(v.total)`)} AS total,
        ${centavos(Prisma.sql`sum((SELECT coalesce(sum(t.valor),0)::numeric ${saleTitles(storeId, Prisma.sql`v."pedidoId"`, Prisma.sql`v.crt`)}))`)} AS aprazo,
        ${forma("pix")} AS pix, ${forma("dinheiro")} AS dinheiro, ${forma("cartaoDebito")} AS debito, ${forma("cartaoCredito")} AS credito
      FROM v WHERE v.status<>'cancelada'`)
    const [d] = await db.$queryRaw<Array<{ total: string }>>(Prisma.sql`
      SELECT ${centavos(Prisma.sql`sum("valorTotal")`)} AS total FROM devolucoes_venda WHERE "storeId"=${storeId} AND at>=${q.start} AND at<${q.end}`)
    // OS cobrada por título próprio. A que passou por uma venda do PDV já está em `total`.
    const [o] = await db.$queryRaw<Array<{ quantidade: number; total: string }>>(Prisma.sql`
      WITH titulo AS (
        SELECT t.valor, coalesce(CASE WHEN jsonb_typeof(t.payload)='object' THEN coalesce(t.payload->>'ordemServicoId',t.payload->>'osId') END,
          regexp_replace(t."localKey",'^.*:','')) AS os_id
        FROM contas_receber_titulos t WHERE t."storeId"=${storeId} AND t."createdAt">=${q.start} AND t."createdAt"<${q.end}
          AND ${receivableOrigin("t")}='os' AND lower(trim(t.status)) NOT IN ('cancelado','cancelada','estornado','estornada')
      ), na_venda AS (
        SELECT s.payload->>'origemRefId' AS os_id FROM vendas s
          WHERE s."storeId"=${storeId} AND s.status<>'cancelada' AND jsonb_typeof(s.payload)='object' AND s.payload->>'origem'='os'
        UNION SELECT regexp_replace(i."inventoryId",'^__os_(servico|pecas)__','') FROM venda_itens i JOIN vendas s ON s.id=i."vendaId"
          WHERE s."storeId"=${storeId} AND s.status<>'cancelada' AND i."inventoryId" ~ '^__os_(servico|pecas)__'
      ) SELECT count(DISTINCT os_id)::int AS quantidade, ${centavos(Prisma.sql`sum(valor)`)} AS total FROM titulo
        WHERE NOT EXISTS(SELECT 1 FROM na_venda n WHERE n.os_id=titulo.os_id)`)
    return { quantidade: v.quantidade, totalCentavos: v.total, aPrazoCentavos: v.aprazo,
      formasCentavos: { pix: v.pix, dinheiro: v.dinheiro, debito: v.debito, credito: v.credito },
      ordensQuantidade: o.quantidade, ordensCentavos: o.total, devolvidoCentavos: d.total }
  }),

  produtos: (ctx, periodo, busca) => lerLoja(ctx, "produtos", async (db, storeId) => {
    const termos = palavras(busca ?? "")
    if (busca && !termos.length) return { itens: [], quantidade: 0, valorCentavos: "0" }
    // O relatório procura um trecho só: vai a palavra mais longa e as demais são conferidas no nome.
    const principal = [...termos].sort((a, b) => b.length - a.length)[0] ?? ""
    const r = await productReport(db, storeId, { ...consulta(periodo, { sort: "quantity", q: principal }), pageSize: 500 })
    const linhas = r.rows.map(l => ({ nome: String(l.name), quantidade: Number(l.quantity), valorCentavos: reaisParaCentavos(Number(l.net)) }))
    const metrica = (k: string) => r.metrics.find(m => m.key === k)?.value ?? 0
    if (termos.length < 2) {
      return { itens: linhas.filter(l => l.quantidade > 0).slice(0, 5), quantidade: metrica("quantity"), valorCentavos: reaisParaCentavos(metrica("net")) }
    }
    const itens = linhas.filter(l => termos.every(t => normalizarTexto(l.nome).includes(t)))
    return { itens: itens.filter(l => l.quantidade > 0).slice(0, 5), quantidade: itens.reduce((s, l) => s + l.quantidade, 0),
      valorCentavos: itens.reduce((s, l) => s + BigInt(l.valorCentavos), BigInt(0)).toString() }
  }),

  ordens: (ctx, periodo, f) => lerLoja(ctx, "os", async (db, storeId) => {
    const p = consulta(periodo)
    // `end` = agora: atraso é o prazo que já passou, não o de mais tarde hoje.
    const base = operations(storeId, { ...p, start: INICIO, end: new Date() })
    const numero = f.numero?.match(/(\d+)\D*$/)?.[1].replace(/^0+(?=\d)/, "")
    const recorte = {
      ABERTAS: Prisma.sql`c.state NOT IN ('entregue','cancelada')`, PRONTAS: Prisma.sql`c.state IN ('pronta','recebida')`,
      ATRASADAS: Prisma.sql`c.late`, TODAS: Prisma.sql`true`,
      ENTREGUES: Prisma.sql`c.state='entregue' AND c.delivered>=${p.start} AND c.delivered<${p.end}`,
      ENTRARAM: Prisma.sql`c."createdAt">=${p.start} AND c."createdAt"<${p.end}`,
    }[f.recorte]
    const alvo = Prisma.sql`${base}, dados AS (
        SELECT c.id, c.numero, c.state, c.late, c.delivered, c."createdAt", coalesce(c.p#>>'{comercialV4,tipo}','')='orcamento_pre_os' AS orcamento,
          coalesce(nullif(trim(c.p#>>'{cliente,nome}'),''),cl.name,'') AS cliente,
          coalesce(nullif(trim(concat_ws(' ',nullif(trim(c.p#>>'{equipamento,marca}'),''),nullif(trim(c.p#>>'{equipamento,modelo}'),''))),''),o.equipamento,'') AS aparelho
        FROM classified c JOIN ordens_servico o ON o.id=c.id LEFT JOIN clientes_importados cl ON cl.id=o."clienteId" AND cl."storeId"=${storeId}
      ), alvo AS (SELECT * FROM dados c WHERE ${recorte}
        ${f.situacao ? Prisma.sql`AND c.state=${f.situacao}` : Prisma.empty}
        ${f.cliente ? Prisma.sql`AND ${nomeContem(Prisma.sql`c.cliente`, f.cliente)}` : Prisma.empty}
        ${f.numero ? Prisma.sql`AND ltrim(coalesce(substring(c.numero from '([0-9]+)[^0-9]*$'),''),'0')=${numero ?? "-"}` : Prisma.empty})`
    const grupos = await db.$queryRaw<Array<{ state: SituacaoOrdem; orcamento: boolean; total: number; atrasadas: number }>>(Prisma.sql`${alvo}
      SELECT state, orcamento, count(*)::int AS total, count(*) FILTER(WHERE late)::int AS atrasadas FROM alvo GROUP BY 1,2`)
    const antigasPrimeiro = ["ABERTAS", "PRONTAS", "ATRASADAS"].includes(f.recorte)
    const lista = await db.$queryRaw<Array<Omit<OrdemLoja, "situacao" | "atrasada"> & { state: SituacaoOrdem; late: boolean }>>(Prisma.sql`${alvo}
      SELECT coalesce(nullif(numero,''),left(id,8)) AS numero, cliente, aparelho, state, late FROM alvo WHERE NOT orcamento
      ORDER BY late DESC, ${antigasPrimeiro ? Prisma.sql`"createdAt" ASC` : Prisma.sql`"createdAt" DESC`}, id LIMIT ${LISTA_ORDENS}`)
    const os = grupos.filter(g => !g.orcamento), somar = (l: typeof grupos, k: "total" | "atrasadas") => l.reduce((s, g) => s + g[k], 0)
    return { total: somar(os, "total"), atrasadas: somar(os, "atrasadas"), orcamentos: somar(grupos.filter(g => g.orcamento), "total"),
      porSituacao: Object.fromEntries(os.map(g => [g.state, g.total])),
      lista: lista.map(({ state, late, ...l }) => ({ ...l, situacao: state, atrasada: late })) }
  }),

  // Igual ao relatório Clientes: só vendas com o cadastro do cliente selecionado, líquidas de devolução.
  compras: (ctx, cliente, periodo) => lerLoja(ctx, "clientes", async (db, storeId): Promise<ComprasClienteLoja[]> => {
    const inicio = periodo ? saoPauloDayStart(periodo.dataInicio) : INICIO
    const fim = periodo ? saoPauloDayStart(somarDias(periodo.dataFim, 1)) : new Date()
    const linhas = await db.$queryRaw<Array<{ nome: string; cadastros: number; compras: number; total: string; ultima: string | null; ultimaId: string | null }>>(Prisma.sql`
      WITH c AS (SELECT id, name, ${chave(Prisma.sql`name`)} AS chave FROM clientes_importados WHERE "storeId"=${storeId} AND ${nomeContem(Prisma.sql`name`, cliente)}),
      s AS (SELECT v.id, v."clienteId", v.at, v.total::numeric-least(greatest(v.total::numeric,0),coalesce(d.valor,0)) AS liquido
        FROM vendas v LEFT JOIN LATERAL (SELECT sum(x."valorTotal"::numeric) AS valor FROM devolucoes_venda x WHERE x."storeId"=${storeId} AND x."vendaLocalId"=v."pedidoId") d ON true
        WHERE v."storeId"=${storeId} AND v.status<>'cancelada' AND v.at>=${inicio} AND v.at<${fim} AND v."clienteId" IN (SELECT id FROM c))
      SELECT min(c.name) AS nome, count(DISTINCT c.id)::int AS cadastros, count(s.id)::int AS compras, ${centavos(Prisma.sql`sum(s.liquido)`)} AS total,
        to_char(max(s.at) AT TIME ZONE 'UTC' AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD') AS ultima, (array_agg(s.id ORDER BY s.at DESC NULLS LAST))[1] AS "ultimaId"
      FROM c LEFT JOIN s ON s."clienteId"=c.id GROUP BY c.chave ORDER BY 3 DESC, 1 LIMIT ${LISTA_CLIENTES}`)
    const itens = linhas.length === 1 && linhas[0].ultimaId ? await db.itemVenda.findMany({
      where: { vendaId: linhas[0].ultimaId, venda: { storeId } }, select: { nome: true, quantidade: true }, orderBy: { id: "asc" }, take: 5 }) : []
    return linhas.map(l => ({ nome: l.nome, cadastros: l.cadastros, compras: l.compras, totalCentavos: l.total, ultimaEm: l.ultima ?? "", ultimosItens: itens }))
  }),
}
