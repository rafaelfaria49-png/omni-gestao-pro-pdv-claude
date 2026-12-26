/** Node24 + tsx já fixado no lock. Nenhum request Next, browser, .env ou envio Meta.
 * G007/G008 opt-in: `GASTOS_WORKER_ASSISTENTE=ligado` + `node --conditions=react-server` + `GASTOS_WORKER_APP_DATABASE_URL`. */
import { PrismaClient } from "../../generated/prisma"
import { carregarConfigWorker, healthWorker, rodarWorker } from "../../lib/gastos/worker"
import { codigoRedigido } from "../../lib/gastos/messaging-types"
import { consumirSinal } from "./sinal-trabalho"

async function main() {
  const config = carregarConfigWorker(process.env)
  const db = new PrismaClient({ datasources: { db: { url: config.databaseUrl } }, log: [] })
  const parar = new AbortController()
  let trava: { liberar(): void } | null = null
  let deadline: ReturnType<typeof setTimeout> | undefined
  const shutdown = () => {
    if (parar.signal.aborted) return
    parar.abort()
    // Deadline do processo, sem marcar jobs como sucesso: lease/INICIADO ficam duráveis.
    deadline = setTimeout(() => { process.exitCode = 1; process.exit(1) }, config.shutdownMs)
    deadline.unref()
  }
  process.once("SIGTERM", shutdown); process.once("SIGINT", shutdown)
  try {
    await db.$connect()
    if (process.argv.includes("--health")) {
      const health = await healthWorker(db, config)
      process.stdout.write(JSON.stringify(health) + "\n")
      if (!health.ok) process.exitCode = 1
    } else {
      // Instância única por máquina (opt-in): segundo processo sai sem tocar na fila.
      const caminhoTrava = process.env.GASTOS_WORKER_LOCK_FILE?.trim()
      if (caminhoTrava) {
        const { adquirirInstanciaUnica } = await import("./instancia-unica")
        trava = adquirirInstanciaUnica(caminhoTrava)
        if (!trava) {
          process.stdout.write(JSON.stringify({ evento: "INSTANCIA_DUPLICADA", versao: "g006-1" }) + "\n")
          process.exitCode = 3
          return
        }
      }
      const observar = (evento: object) => process.stdout.write(JSON.stringify(evento) + "\n")
      // G007/G008 opt-in (worker-assistente.ts): exige --conditions=react-server, modo SIMULADO e a 2ª conexão.
      const assistente = process.env.GASTOS_WORKER_ASSISTENTE === "ligado"
        ? await (await import("../../lib/gestor-money-assistente/whatsapp/worker-assistente")).prepararAssistenteWorker(db, config, process.env, observar)
        : null
      try {
        await rodarWorker(db, config, { signal: parar.signal, once: process.argv.includes("--once"), observar,
          ...(config.ociosoMs ? { consumirSinal } : {}),
          ...(assistente ? { staging: assistente.staging, aposCiclo: assistente.aposCiclo, envio: assistente.envio } : {}) })
      } finally { await assistente?.encerrar() }
    }
  } finally {
    trava?.liberar()
    clearTimeout(deadline); process.removeListener("SIGTERM", shutdown); process.removeListener("SIGINT", shutdown)
    await db.$disconnect()
  }
}

main().catch(error => {
  process.stderr.write(JSON.stringify({ evento: "FALHA_BOOTSTRAP", codigo: codigoRedigido(error) }) + "\n")
  process.exitCode = 1
})
