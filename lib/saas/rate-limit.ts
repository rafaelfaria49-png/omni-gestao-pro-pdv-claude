import type { PrismaClient } from "@/generated/prisma"

/**
 * Limite de taxa PERSISTENTE (SAAS-001B) — janela fixa em `saas_rate_limits`.
 *
 * Cada consumo é UM `INSERT … ON CONFLICT DO UPDATE SET contagem = contagem + 1 RETURNING`:
 * atômico no Postgres, então N requisições simultâneas em N instâncias serverless recebem
 * contagens distintas 1..N e no máximo `limite` passam (provado em PG). Contador em memória não
 * serviria (cada instância tem a sua). A janela é calculada pelo relógio do BANCO.
 *
 * `chave` deve ser um HMAC (nunca IP ou email cru).
 */

export type RateLimitDb = Pick<PrismaClient, "$queryRaw">

export type RegraLimite = { escopo: string; chave: string; limite: number; janelaSegundos: number }

export type ResultadoLimite = { permitido: boolean; contagem: number; escopo: string }

export async function consumirLimite(db: RateLimitDb, r: RegraLimite): Promise<ResultadoLimite> {
  if (!Number.isInteger(r.janelaSegundos) || r.janelaSegundos < 1) throw new Error("RATE_LIMIT_JANELA_INVALIDA")
  const linhas = await db.$queryRaw<{ contagem: number }[]>`
    INSERT INTO "saas_rate_limits" ("escopo", "chave", "janelaInicio", "contagem", "atualizadoEm")
    VALUES (
      ${r.escopo}, ${r.chave},
      to_timestamp(floor(extract(epoch FROM clock_timestamp()) / ${r.janelaSegundos}::int) * ${r.janelaSegundos}::int),
      1, clock_timestamp()
    )
    ON CONFLICT ("escopo", "chave", "janelaInicio")
    DO UPDATE SET "contagem" = "saas_rate_limits"."contagem" + 1, "atualizadoEm" = clock_timestamp()
    RETURNING "contagem"`
  const contagem = Number(linhas[0]?.contagem ?? Number.MAX_SAFE_INTEGER)
  return { permitido: contagem <= r.limite, contagem, escopo: r.escopo }
}

/** Consome todas as regras (todas contam, mesmo depois de uma recusar) e diz qual recusou primeiro. */
export async function consumirLimites(db: RateLimitDb, regras: RegraLimite[]): Promise<{ permitido: boolean; recusadoPor: string | null }> {
  let recusadoPor: string | null = null
  for (const r of regras) {
    const res = await consumirLimite(db, r)
    if (!res.permitido && !recusadoPor) recusadoPor = r.escopo
  }
  return { permitido: recusadoPor === null, recusadoPor }
}

/** Limpeza do cron: janelas encerradas há mais de 2 dias. */
export async function limparLimitesAntigos(db: Pick<PrismaClient, "$executeRaw">): Promise<number> {
  return db.$executeRaw`DELETE FROM "saas_rate_limits" WHERE "janelaInicio" < clock_timestamp() - interval '2 days'`
}
