/**
 * Sinal "chegou mensagem" entre o servidor web e o worker G006 na MESMA máquina (self-host Linux).
 *
 * O worker não fica de plantão: consultar a fila a cada segundo manteria o banco acordado 24 horas (Neon cobra por
 * hora ligada). O webhook cria este arquivo DEPOIS do COMMIT; o systemd (`omni-gestor-money-worker.path`,
 * `PathExists=`) sobe o worker, que apaga o sinal antes de cada volta e sai sozinho depois de um tempo parado.
 * Sinal criado entre a última conferência e a saída não se perde: o arquivo continua lá e o systemd sobe de novo.
 *
 * O sinal é só um aviso, vazio e sem dado de mensagem. A verdade continua na fila do PostgreSQL: se o aviso falhar,
 * a mensagem está gravada e a partida diária (`.timer`) a processa. Sem a env, tudo é no-op (Vercel, Windows, testes).
 */
import { closeSync, openSync, unlinkSync } from "node:fs"
import { isAbsolute } from "node:path"

export const ENV_SINAL = "GESTOR_MONEY_WHATSAPP_SINAL"

type Env = Record<string, string | undefined>

function caminho(env: Env): string | null {
  const c = env[ENV_SINAL]?.trim()
  return c && isAbsolute(c) ? c : null
}

/** Web: avisa o worker. `false` = não avisou (sem env ou sem permissão); nunca lança. */
export function avisarWorker(env: Env = process.env): boolean {
  const c = caminho(env)
  if (!c) return false
  try { closeSync(openSync(c, "a", 0o600)); return true } catch { return false }
}

/** Worker: consome o aviso. `true` = havia mensagem nova. */
export function consumirSinal(env: Env = process.env): boolean {
  const c = caminho(env)
  if (!c) return false
  try { unlinkSync(c); return true } catch { return false }
}
