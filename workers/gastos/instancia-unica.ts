/**
 * Instância única do worker G006 na MESMA máquina (ex.: Windows da loja com Tarefa Agendada).
 *
 * A fila PostgreSQL já tolera vários workers (lease + token por claim), então isto não é requisito de
 * correção: evita dois processos disputando a mesma credencial Meta e o mesmo limite de mídia/IA.
 * Arquivo de trava criado com `wx` (atômico). Trava órfã (processo morto) é retomada; trava viva recusa.
 * Ativado só com `GASTOS_WORKER_LOCK_FILE` definido (caminho absoluto). Sem segredo no arquivo: só PID e início.
 */
import { closeSync, openSync, readFileSync, unlinkSync, writeSync } from "node:fs"
import { isAbsolute } from "node:path"

export type PortasInstancia = {
  pid: number
  vivo: (pid: number) => boolean
}

const portasPadrao: PortasInstancia = {
  pid: process.pid,
  vivo: (pid) => {
    try { process.kill(pid, 0); return true } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM" }
  },
}

export type TravaInstancia = { liberar(): void }

export function adquirirInstanciaUnica(caminho: string, portas: PortasInstancia = portasPadrao): TravaInstancia | null {
  if (!isAbsolute(caminho)) throw new Error("GASTOS_WORKER_LOCK_FILE precisa ser caminho absoluto")
  for (let tentativa = 0; tentativa < 2; tentativa++) {
    try {
      const fd = openSync(caminho, "wx")
      try { writeSync(fd, JSON.stringify({ pid: portas.pid, inicio: new Date().toISOString() })) } finally { closeSync(fd) }
      let liberada = false
      return {
        liberar() {
          if (liberada) return
          liberada = true
          try {
            const dono = JSON.parse(readFileSync(caminho, "utf8")) as { pid?: unknown }
            if (dono.pid === portas.pid) unlinkSync(caminho)
          } catch { /* já removida */ }
        },
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e
      let pid: unknown = null
      try { pid = (JSON.parse(readFileSync(caminho, "utf8")) as { pid?: unknown }).pid } catch { pid = null }
      if (typeof pid === "number" && Number.isSafeInteger(pid) && pid > 0 && pid !== portas.pid && portas.vivo(pid)) return null
      // Órfã (processo encerrado, arquivo corrompido ou do próprio PID reaproveitado): remove e tenta uma vez.
      try { unlinkSync(caminho) } catch { /* corrida com outro processo: a 2ª tentativa decide */ }
    }
  }
  return null
}
