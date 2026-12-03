/**
 * Instância única do worker G006 na MESMA máquina (ex.: Windows da loja com Tarefa Agendada).
 *
 * A fila PostgreSQL já tolera vários workers (lease + token por claim), então isto não é requisito de
 * correção: evita dois processos disputando a mesma credencial Meta e o mesmo limite de mídia/IA.
 * Arquivo de trava criado com `wx` (atômico). Trava órfã é retomada quando:
 * - o processo dono não existe mais; ou
 * - a trava é anterior ao último boot (no Windows o PID é reaproveitado após reiniciar; sem isso o worker
 *   ficaria recusando para sempre por causa de um processo alheio com o mesmo PID).
 * Ativado só com `GASTOS_WORKER_LOCK_FILE` definido (caminho absoluto). Sem segredo no arquivo: só PID e início.
 */
import { closeSync, openSync, readFileSync, unlinkSync, writeSync } from "node:fs"
import { uptime } from "node:os"
import { isAbsolute } from "node:path"

export type PortasInstancia = {
  pid: number
  vivo: (pid: number) => boolean
  agora?: () => number
  /** Epoch (ms) do último boot da máquina. */
  boot?: () => number
}

const portasPadrao: PortasInstancia = {
  pid: process.pid,
  vivo: (pid) => {
    try { process.kill(pid, 0); return true } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM" }
  },
}

export type TravaInstancia = { liberar(): void }

type Conteudo = { pid?: unknown; inicioMs?: unknown }

function ler(caminho: string): { bruto: string; dono: Conteudo } | null {
  try {
    const bruto = readFileSync(caminho, "utf8")
    try { return { bruto, dono: JSON.parse(bruto) as Conteudo } } catch { return { bruto, dono: {} } }
  } catch { return null }
}

export function adquirirInstanciaUnica(caminho: string, portas: PortasInstancia = portasPadrao): TravaInstancia | null {
  if (!isAbsolute(caminho)) throw new Error("GASTOS_WORKER_LOCK_FILE precisa ser caminho absoluto")
  const agora = portas.agora ?? Date.now
  const boot = portas.boot ?? (() => Date.now() - uptime() * 1000)
  for (let tentativa = 0; tentativa < 2; tentativa++) {
    try {
      const fd = openSync(caminho, "wx")
      try { writeSync(fd, JSON.stringify({ pid: portas.pid, inicioMs: agora() })) } finally { closeSync(fd) }
      let liberada = false
      return {
        liberar() {
          if (liberada) return
          liberada = true
          if (ler(caminho)?.dono.pid === portas.pid) { try { unlinkSync(caminho) } catch { /* já removida */ } }
        },
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e
      const atual = ler(caminho)
      if (!atual) continue // removida entre o wx e a leitura: tenta de novo
      const { pid, inicioMs } = atual.dono
      const pidValido = typeof pid === "number" && Number.isSafeInteger(pid) && pid > 0
      const anteriorAoBoot = typeof inicioMs !== "number" || inicioMs < boot() - 60_000
      if (pidValido && pid !== portas.pid && !anteriorAoBoot && portas.vivo(pid)) return null
      // Órfã: só remove se ainda for a MESMA trava lida (evita apagar a trava nova de um concorrente).
      if (ler(caminho)?.bruto === atual.bruto) { try { unlinkSync(caminho) } catch { /* corrida: a 2ª tentativa decide */ } }
    }
  }
  return null
}
