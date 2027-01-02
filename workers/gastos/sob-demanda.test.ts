import { afterEach, describe, expect, it, vi } from "vitest"
import { existsSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { carregarConfigWorker, rodarWorker, type ConfigWorker, type EventoWorker } from "@/lib/gastos/worker"
import type { MensageriaClient } from "@/lib/gastos/messaging-types"
import { avisarWorker, consumirSinal, ENV_SINAL } from "./sinal-trabalho"

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

describe("sinal de mensagem nova", () => {
  it("web cria, worker consome uma vez; sem env, caminho relativo ou pasta inexistente é no-op", () => {
    const dir = mkdtempSync(join(tmpdir(), "gm-sinal-")); dirs.push(dir)
    const env = { [ENV_SINAL]: join(dir, "acordar") }
    expect(consumirSinal(env)).toBe(false)
    expect(avisarWorker(env)).toBe(true)
    expect(avisarWorker(env)).toBe(true) // duas mensagens antes de o worker olhar: um aviso basta
    expect(existsSync(env[ENV_SINAL])).toBe(true)
    expect(consumirSinal(env)).toBe(true)
    expect(consumirSinal(env)).toBe(false)
    expect(avisarWorker({})).toBe(false)
    expect(avisarWorker({ [ENV_SINAL]: "acordar" })).toBe(false)
    expect(avisarWorker({ [ENV_SINAL]: join(dir, "nao-existe", "acordar") })).toBe(false)
  })
})

/** Banco mínimo: sem claims; `fila` é a contagem devolvida por `metricasWorker`. */
function bancoOcioso(fila: () => Array<{ estado: string; quantidade: number }>) {
  const db = {
    gastoWorkerPulso: { create: async () => ({}) }, $executeRaw: async () => 1,
    $transaction: async (f: (t: unknown) => unknown) => f({ $executeRaw: async () => 0, $queryRaw: async () => [] }),
    $queryRaw: async (sql: TemplateStringsArray) => {
      const t = sql.join("?")
      if (t.includes("rolsuper AS superuser")) return [{ papel: "omni_gastos_worker", superuser: false, bypass: false }]
      if (t.includes("AS indevido")) return [{ indevido: false, owner: false, rls: true, criado: false }]
      if (t.includes("GROUP BY estado")) return fila()
      return [{ canaisPendentes: 0, pulsosExpirados: 0 }]
    },
  }
  return db as unknown as MensageriaClient
}
const config = (extra: Partial<ConfigWorker>): ConfigWorker => ({ ambiente: "teste", databaseUrl: "postgresql://x", modo: "STAGING", concorrencia: 1,
  leaseMs: 30_000, pollMs: 100, envioTimeoutMs: 5000, shutdownMs: 10_000, ...extra })

async function rodar(db: MensageriaClient, extra: Partial<ConfigWorker>, opcoes: Partial<Parameters<typeof rodarWorker>[2]> = {}, limiteMs = 6000) {
  const eventos: EventoWorker[] = [], inicio = Date.now(), parar = new AbortController()
  const t = setTimeout(() => parar.abort(), limiteMs)
  try { await rodarWorker(db, config(extra), { signal: parar.signal, observar: e => eventos.push(e), ...opcoes }) } finally { clearTimeout(t) }
  return { eventos: eventos.map(e => e.evento), ms: Date.now() - inicio, abortado: parar.signal.aborted }
}

describe("worker sob demanda", () => {
  it("fila vazia: sai sozinho depois do tempo parado; sem a opção continua de plantão", async () => {
    const r = await rodar(bancoOcioso(() => []), { ociosoMs: 1000 })
    expect(r).toMatchObject({ abortado: false })
    expect(r.ms).toBeGreaterThanOrEqual(1000)
    expect(r.eventos.slice(-2)).toEqual(["OCIOSO", "PARADA"])
    expect(await rodar(bancoOcioso(() => []), {}, {}, 1500)).toMatchObject({ abortado: true })
  }, 15_000)

  it("nova tentativa marcada, resposta por enviar ou aviso novo adiam a saída", async () => {
    const inicio = Date.now(), ate = (ms: number) => Date.now() - inicio < ms
    const fila = vi.fn(() => ate(1200) ? [{ estado: "RETENTAVEL", quantidade: 1 }] : [{ estado: "ESTACIONADO", quantidade: 4 }])
    const r = await rodar(bancoOcioso(fila), { ociosoMs: 1000 }, { aposCiclo: async () => ({ pendentes: ate(1800) ? 1 : 0 }), consumirSinal: () => ate(2400) })
    expect(r.abortado).toBe(false)
    expect(r.ms).toBeGreaterThanOrEqual(3200)
    expect(r.eventos).toContain("OCIOSO")
  }, 15_000)

  it("falha que não passa: sai com erro depois do tempo de espera, para o systemd espaçar as tentativas", async () => {
    const quebrado = bancoOcioso(() => { throw new Error("banco fora") })
    await expect(rodar(quebrado, { ociosoMs: 1000 })).rejects.toThrow("DB_INDISPONIVEL")
  }, 15_000)

  it("configuração: tempo parado é opcional e limitado", () => {
    const env = { GASTOS_WORKER_ENV: "teste", GASTOS_WORKER_DATABASE_URL: "postgresql://omni_gastos_worker@127.0.0.1:55516/gastos_g006_test" }
    expect(carregarConfigWorker(env, "24.24.0").ociosoMs).toBeUndefined()
    expect(carregarConfigWorker({ ...env, GASTOS_WORKER_OCIOSO_MS: "180000" }, "24.24.0").ociosoMs).toBe(180_000)
    for (const v of ["0", "abc", "999999999"]) expect(() => carregarConfigWorker({ ...env, GASTOS_WORKER_OCIOSO_MS: v }, "24.24.0")).toThrow("CONFIG_INVALIDA")
  })
})
