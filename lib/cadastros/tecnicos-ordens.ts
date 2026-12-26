/**
 * Ordens de serviço por técnico cadastrado (leitura). O técnico da OS mora em
 * `payload.tecnico` ({ id, nome }): quando a OS foi atribuída pelo nome, o id é
 * derivado (`tec:…`), então o cadastro é achado pelo id e, na falta, pelo nome.
 */

import { prisma } from "@/lib/prisma"
import { chaveNomeCadastro } from "@/lib/cadastros/nome-cadastro"
import { statusV3FromOS } from "@/lib/operacoes-v3/status-machine"

export type OrdensDoTecnico = { abertas: number; entregues: number }

export type GrupoOrdensTecnico = {
  tecnicoId: string | null
  tecnicoNome: string | null
  statusV3: string | null
  operacaoStatus: string | null
  status: string | null
  quantidade: number | bigint
}

/** Puro: junta os grupos do banco aos técnicos. OS cancelada não conta. */
export function somarOrdensPorTecnico(
  tecnicos: ReadonlyArray<{ id: string; name: string }>,
  grupos: readonly GrupoOrdensTecnico[],
): Record<string, OrdensDoTecnico> {
  const out: Record<string, OrdensDoTecnico> = {}
  const idPorNome = new Map<string, string>()
  for (const t of tecnicos) {
    out[t.id] = { abertas: 0, entregues: 0 }
    const chave = chaveNomeCadastro(t.name)
    if (chave && !idPorNome.has(chave)) idPorNome.set(chave, t.id)
  }
  for (const g of grupos) {
    const alvo = g.tecnicoId && Object.hasOwn(out, g.tecnicoId) ? g.tecnicoId : idPorNome.get(chaveNomeCadastro(g.tecnicoNome))
    if (!alvo) continue
    const status = statusV3FromOS({
      operacaoStatusV3: g.statusV3 ?? undefined,
      operacaoStatus: g.operacaoStatus ?? undefined,
      status: g.status ?? undefined,
    } as Parameters<typeof statusV3FromOS>[0])
    if (status === "cancelada") continue
    out[alvo][status === "entregue" ? "entregues" : "abertas"] += Number(g.quantidade)
  }
  return out
}

export async function consultarOrdensPorTecnico(storeId: string): Promise<Record<string, OrdensDoTecnico>> {
  const [tecnicos, grupos] = await Promise.all([
    prisma.tecnico.findMany({ where: { storeId }, select: { id: true, name: true } }),
    prisma.$queryRaw<GrupoOrdensTecnico[]>`
      SELECT o."payload" #>> '{tecnico,id}' AS "tecnicoId",
             o."payload" #>> '{tecnico,nome}' AS "tecnicoNome",
             o."payload" ->> 'operacaoStatusV3' AS "statusV3",
             o."payload" ->> 'operacaoStatus' AS "operacaoStatus",
             COALESCE(o."payload" ->> 'status', o."status"::text) AS "status",
             COUNT(*)::int AS "quantidade"
      FROM "ordens_servico" o
      WHERE o."storeId" = ${storeId}
        AND COALESCE(o."payload" #>> '{tecnico,nome}', '') <> ''
      GROUP BY 1, 2, 3, 4, 5
    `,
  ])
  return somarOrdensPorTecnico(tecnicos, grupos)
}
