/**
 * WhatsApp HUB · sinais da lista de conversas (somente leitura, sempre dentro de uma loja).
 * Diz quem falou por último, quem está esperando resposta e qual é o assunto.
 */
import { prisma } from "@/lib/prisma"
import { falaDeTela, type ModeloParaBusca } from "@/lib/cadastros/telas/modelo"
import { listarTelasPublicas } from "@/lib/cadastros/telas/servico"
import { assuntoDaMensagem, type AssuntoConversa } from "@/lib/whatsapp/conversa-assunto"

export type SinaisConversa = {
  /** Última mensagem gravada. "interna" = registro do sistema que nunca foi ao cliente. */
  ultimaDe: "cliente" | "loja" | "interna" | null
  esperando: boolean
  assunto: AssuntoConversa | null
  /** Quando o cliente escreveu pela última vez: dela saem as 24 horas para responder. */
  ultimaDoClienteEm: string | null
}

type Linha = { id: string; direcao: string | null; interna: boolean | null; ultimaReal: string | null; doCliente: string | null; doClienteEm: Date | null }

/** A tela consulta a lista a cada 5 s; o assunto não precisa de preço, então a tabela pode ter 1 minuto. */
const TELAS_MS = 60_000
const telasPorLoja = new Map<string, { em: number; telas: ModeloParaBusca[] }>()

async function modelosDaLoja(storeId: string): Promise<ModeloParaBusca[]> {
  const guardado = telasPorLoja.get(storeId)
  if (guardado && Date.now() - guardado.em < TELAS_MS) return guardado.telas
  // Tabela ainda não instalada no banco: a lista segue sem reconhecer o modelo.
  const telas = await listarTelasPublicas(prisma, storeId).catch(() => [])
  const modelos = telas.map(({ id, marca, modelo }) => ({ id, marca, modelo }))
  telasPorLoja.set(storeId, { em: Date.now(), telas: modelos })
  return modelos
}

export async function sinaisDasConversas(storeId: string, ids: readonly string[]): Promise<Map<string, SinaisConversa>> {
  if (!ids.length) return new Map()
  // Só valores escalares e lista simples: `Prisma.join` aninhado quebra depois do bundle do Next (ver produtos-listagem-sql).
  const linhas = await prisma.$queryRaw<Linha[]>`
    SELECT c."id", u."direction" AS "direcao", u."interna", r."direction" AS "ultimaReal", i."body" AS "doCliente", i."createdAt" AS "doClienteEm"
    FROM "whatsapp_conversations" c
    LEFT JOIN LATERAL (
      SELECT m."direction", (m."direction" = 'outbound' AND m."externalMessageId" = '') AS "interna"
      FROM "whatsapp_messages" m WHERE m."conversationId" = c."id" AND m."storeId" = c."storeId"
      ORDER BY m."createdAt" DESC LIMIT 1
    ) u ON TRUE
    LEFT JOIN LATERAL (
      SELECT m."direction" FROM "whatsapp_messages" m
      WHERE m."conversationId" = c."id" AND m."storeId" = c."storeId" AND (m."direction" <> 'outbound' OR m."externalMessageId" <> '')
      ORDER BY m."createdAt" DESC LIMIT 1
    ) r ON TRUE
    LEFT JOIN LATERAL (
      SELECT left(m."body", 400) AS "body", m."createdAt" FROM "whatsapp_messages" m
      WHERE m."conversationId" = c."id" AND m."storeId" = c."storeId" AND m."direction" = 'inbound'
      ORDER BY m."createdAt" DESC LIMIT 1
    ) i ON TRUE
    WHERE c."storeId" = ${storeId} AND c."id" = ANY(${[...ids]}::text[])`
  const telas = linhas.some((l) => l.doCliente && falaDeTela(l.doCliente)) ? await modelosDaLoja(storeId) : []
  return new Map(linhas.map((l) => [l.id, {
    ultimaDe: !l.direcao ? null : l.interna ? "interna" : l.direcao === "outbound" ? "loja" : "cliente",
    esperando: l.ultimaReal !== null && l.ultimaReal !== "outbound",
    assunto: l.doCliente ? assuntoDaMensagem(l.doCliente, telas) : null,
    ultimaDoClienteEm: l.doClienteEm?.toISOString() ?? null,
  }]))
}
