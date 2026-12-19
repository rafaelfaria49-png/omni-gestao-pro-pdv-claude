import type { PrismaClient } from "@/generated/prisma"
import { bancoLaboratorio, laboratorioPermitidoPorAmbiente } from "./disponibilidade"

/**
 * Atestação do banco de LABORATÓRIO dentro da própria conexão (SAAS-001B, item 4 de
 * `disponibilidade.ts`). O preparador (`scripts/saas/prepare-pg.mjs`) grava, num banco recém-criado
 * e vazio, `COMMENT ON DATABASE <banco> IS 'omni-saas-laboratorio:<SAAS_LABORATORIO_ID>'`.
 * Aqui conferimos, pela conexão que o app realmente usa:
 *  - `current_database()` = banco da URL;
 *  - `current_user` = usuário da URL;
 *  - a marca do banco = `omni-saas-laboratorio:` + `SAAS_LABORATORIO_ID` do processo.
 * Um banco real alcançado por túnel em loopback não tem a marca → laboratório recusado.
 * Só o SUCESSO fica em cache (por processo, por identidade); falha é reavaliada a cada pedido.
 */

export const MARCA_LABORATORIO = "omni-saas-laboratorio:"

type Env = Record<string, string | undefined>
type DbLeitura = Pick<PrismaClient, "$queryRaw">

let atestado: string | null = null

export async function atestarBancoLaboratorio(db: DbLeitura, env: Env = process.env): Promise<boolean> {
  if (!laboratorioPermitidoPorAmbiente(env)) return false
  const alvo = bancoLaboratorio(env)
  const id = (env.SAAS_LABORATORIO_ID ?? "").trim()
  if (!alvo) return false
  const chave = `${id}|${alvo.host}|${alvo.porta}|${alvo.banco}|${alvo.usuario}`
  if (atestado === chave) return true
  try {
    const [linha] = await db.$queryRaw<{ banco: string; usuario: string; marca: string | null }[]>`
      SELECT current_database()::text AS banco, current_user::text AS usuario,
             shobj_description(d.oid, 'pg_database') AS marca
      FROM pg_database d WHERE d.datname = current_database()`
    const ok = linha?.banco === alvo.banco && linha?.usuario === alvo.usuario && linha?.marca === MARCA_LABORATORIO + id
    if (ok) atestado = chave
    else console.error(JSON.stringify({ event: "saas_laboratorio_atestacao_recusada", v: 1 }))
    return ok
  } catch {
    console.error(JSON.stringify({ event: "saas_laboratorio_atestacao_failed", v: 1 }))
    return false
  }
}

/** Só para testes. */
export function _reiniciarAtestacaoParaTeste() {
  atestado = null
}
