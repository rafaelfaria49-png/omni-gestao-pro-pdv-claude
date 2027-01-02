/** Configuração do serviço do Gestor Money no servidor: o que o script escreve tem de passar nas travas do próprio worker. */
import { afterEach, describe, expect, it } from "vitest"
import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { autorizarDatasourceWorker, carregarConfigWorker } from "@/lib/gastos/worker"
import { mesmaBaseWorkerEApp } from "@/lib/gestor-money-assistente/whatsapp/worker-assistente"
import { remetentePermitido } from "@/lib/gestor-money-assistente/whatsapp/remetentes"
import { comandosGrant, derivarUrl, PAPEIS } from "./gestor-money-papeis.mjs"

const HOST = "ep-sintetico-123.sa-east-1.aws.neon.tech", DONO = `postgresql://dono:senha-do-dono@${HOST}/banco_sintetico?sslmode=require&channel_binding=require`
const SENHA = "Senha_Sintetica-0123456789abcdefghijklmnopqr"
const conexoes = PAPEIS.map(p => `${p.env}=${derivarUrl(DONO, p.papel, SENHA, p.conexoes)}`)
const DONO_TEL = "+5514990000001"

describe("logins do banco", () => {
  it("cada login vai para o mesmo banco, pelo pooler, só com parâmetros que o serviço aceita", () => {
    for (const p of PAPEIS) {
      const u = new URL(derivarUrl(DONO, p.papel, SENHA, p.conexoes))
      expect([u.username, u.password, u.hostname, u.pathname]).toEqual([p.papel, SENHA, "ep-sintetico-123-pooler.sa-east-1.aws.neon.tech", "/banco_sintetico"])
      expect(() => autorizarDatasourceWorker("producao", u.toString())).not.toThrow()
      expect(derivarUrl(u.toString(), p.papel, SENHA, 1)).not.toContain("pooler-pooler")
    }
  })

  it("arquivo de permissões: só GRANT para os logins da fila; qualquer outro comando é recusado", () => {
    const comandos = comandosGrant(readFileSync("scripts/ci/gestor-money/g006-qa-grants.sql", "utf8"))
    expect(comandos.length).toBeGreaterThan(5)
    expect(comandos.some((c: string) => /\b(DELETE|TRUNCATE|ALL)\b/.test(c))).toBe(false)
    for (const ruim of ["DROP TABLE x;", "GRANT SELECT ON x TO outro;", "GRANT SELECT ON x TO omni_gastos_worker; ALTER ROLE omni_gastos_worker SUPERUSER;"]) {
      expect(() => comandosGrant(ruim)).toThrow("GRANT_INESPERADO")
    }
  })

  it("sem confirmação ou sem conexão do dono não faz nada", () => {
    for (const [args, env] of [[[], { OMNI_OWNER_DATABASE_URL: DONO }], [["--confirmar=CRIAR_PAPEIS_GESTOR_MONEY"], {}]] as const) {
      const r = spawnSync(process.execPath, ["scripts/selfhost/gestor-money-papeis.mjs", ...args], { encoding: "utf8", env: { PATH: process.env.PATH, ...env } as unknown as NodeJS.ProcessEnv })
      expect([r.status, r.stdout, r.stderr.trim()]).toEqual([1, "", "PAPEIS_FALHOU USO_INVALIDO"])
    }
  })
})

// No Windows só sob Git Bash: fora dele `bash` pode ser o do WSL.
describe.skipIf(process.platform === "win32" && !process.env.MSYSTEM)("configurar", () => {
  const dirs: string[] = []
  afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
  const LOJA = [`DATABASE_URL="postgresql://dono_do_banco:senha-da-loja@ep-sintetico-123-pooler.sa-east-1.aws.neon.tech/banco_sintetico?sslmode=require&pgbouncer=true&connect_timeout=15&connection_limit=10"`,
    "DIRECT_URL=postgresql://nao-deve-sair", "AUTH_SECRET=nao-deve-sair", "WHATSAPP_ACCESS_TOKEN=token-da-loja", "WHATSAPP_APP_SECRET=segredo-da-loja", "OPENAI_API_KEY=chave-ia",
    "GESTOR_MONEY_ENABLED=true", "GESTOR_MONEY_TEXTO_IA=ligado", "GESTOR_MONEY_PILOT_STORE_IDS=loja-1", "R2_BUCKET=balde"]
  const pasta = (loja = LOJA) => { const d = mkdtempSync(join(tmpdir(), "gm-etc-")); dirs.push(d); writeFileSync(join(d, "runtime.env"), loja.join("\n") + "\n"); return d }
  const configurar = (etc: string, linhas: string[]) => spawnSync("bash", ["scripts/selfhost/gestor-money-whatsapp.sh", "configurar"],
    { input: linhas.join("\n") + "\n", encoding: "utf8", env: { ...process.env, OMNI_ETC: etc.replaceAll("\\", "/") } })
  const ler = (etc: string, nome: string) => Object.fromEntries(readFileSync(join(etc, nome), "utf8").trim().split("\n").map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]))
  const COMPLETO = [...conexoes, `GESTOR_MONEY_WHATSAPP_REMETENTES=${DONO_TEL}`, "GESTOR_MONEY_WHATSAPP_NUMERO_EXIBICAO=+5514990009999"]

  it("gera ambiente que o serviço aceita em produção, sem imprimir valor nem levar segredo alheio", () => {
    const etc = pasta(), r = configurar(etc, COMPLETO)
    expect(r.status, r.stderr).toBe(0)
    expect(r.stdout + r.stderr).not.toMatch(/Senha_Sintetica|senha-da-loja|token-da-loja|segredo-da-loja|chave-ia|postgres|\+55/)
    const worker = ler(etc, "gestor-money-worker.env"), web = ler(etc, "gestor-money-whatsapp.env"), ops = ler(etc, "gestor-money-operador.env")
    expect(carregarConfigWorker(worker, "24.24.0")).toMatchObject({ ambiente: "producao", modo: "OFICIAL", ociosoMs: 180_000 })
    expect(() => autorizarDatasourceWorker("producao", worker.GASTOS_WORKER_APP_DATABASE_URL)).not.toThrow()
    // A loja pode entrar como dona do banco; o serviço nunca herda esse login.
    expect(new URL(worker.GASTOS_WORKER_APP_DATABASE_URL).username).toBe("omni_gestor_app")
    expect(JSON.stringify([worker, web, ops])).not.toMatch(/dono_do_banco|senha-da-loja/)
    expect(mesmaBaseWorkerEApp(worker.GASTOS_WORKER_DATABASE_URL, worker.GASTOS_WORKER_APP_DATABASE_URL)).toBe(true)
    expect(worker).toMatchObject({ OPENAI_API_KEY: "chave-ia", GESTOR_MONEY_TEXTO_IA: "ligado", GESTOR_MONEY_PILOT_STORE_IDS: "loja-1", R2_BUCKET: "balde",
      WHATSAPP_CANAL_TOKEN_GESTAO_PROD: "token-da-loja" })
    expect(web.GESTOR_MONEY_WHATSAPP_APP_SECRET).toBe("segredo-da-loja")
    expect(web.GESTOR_MONEY_WHATSAPP_VERIFY_TOKEN.length).toBeGreaterThanOrEqual(32)
    expect(ops.GESTOR_MONEY_WHATSAPP_VERIFY_TOKEN).toBe(web.GESTOR_MONEY_WHATSAPP_VERIFY_TOKEN)
    for (const env of [worker, { ...web, OMNI_DEPLOY_PLATFORM: "selfhost", OMNI_DEPLOY_ENV: "production" }]) {
      expect(remetentePermitido(env, DONO_TEL)).toBe(true)
      expect(remetentePermitido(env, "+5514990000002")).toBe(false)
    }
    // Cada arquivo só com o que o seu processo usa.
    expect(Object.keys(web).filter(k => /WORKER|OPERATOR|TOKEN_GESTAO|OPENAI/.test(k))).toEqual([])
    expect(Object.keys(worker).filter(k => /INGRESS|OPERATOR|APP_SECRET|AUTH_SECRET|DIRECT_URL|^DATABASE_URL/.test(k))).toEqual([])
    if (process.platform !== "win32") expect(statSync(join(etc, "gestor-money-worker.env")).mode & 0o777).toBe(0o600)
  })

  it("repetir só com a senha nova mantém o resto; faltando ou errado, recusa sem escrever", () => {
    const etc = pasta()
    expect(configurar(etc, COMPLETO).status).toBe(0)
    const antes = ler(etc, "gestor-money-whatsapp.env")
    expect(configurar(etc, conexoes.map(l => l.replace(SENHA, SENHA + "2"))).status).toBe(0)
    const depois = ler(etc, "gestor-money-whatsapp.env")
    expect(depois.GESTOR_MONEY_INGRESS_DATABASE_URL).toContain(SENHA + "2")
    expect({ ...depois, GESTOR_MONEY_INGRESS_DATABASE_URL: "" }).toEqual({ ...antes, GESTOR_MONEY_INGRESS_DATABASE_URL: "" })

    const casos: Array<[string[], string[] | undefined, RegExp]> = [
      [conexoes, undefined, /faltam: .*REMETENTES/],
      [[...COMPLETO, "AUTH_SECRET=x"], undefined, /entrada recusada: AUTH_SECRET/],
      [COMPLETO.map(l => l.replace(DONO_TEL, "todos")), undefined, /REMETENTES fora do formato/],
      [COMPLETO.map(l => l.replace("/banco_sintetico", "/outro_banco")), undefined, /outro banco ou papel/],
      [COMPLETO.map(l => l.replace("//omni_gastos_ingress:", "//dono:")), undefined, /outro banco ou papel: ingress/],
      [COMPLETO.map(l => l.replace("//omni_gestor_app:", "//dono:")), undefined, /outro banco ou papel: app/],
      [COMPLETO.filter(l => !l.startsWith("GASTOS_WORKER_APP_DATABASE_URL")), undefined, /faltam: GASTOS_WORKER_APP_DATABASE_URL/],
      [COMPLETO, LOJA.filter(l => !l.startsWith("GESTOR_MONEY_ENABLED")), /GESTOR_MONEY_ENABLED \(na loja\)/],
    ]
    for (const [linhas, loja, esperado] of casos) {
      const novo = pasta(loja), r = configurar(novo, linhas)
      expect(r.status).toBe(1)
      expect(r.stderr).toMatch(esperado)
      expect(r.stderr).not.toContain(SENHA)
      expect(existsSync(join(novo, "gestor-money-worker.env"))).toBe(false)
    }
  }, 60_000)
})
