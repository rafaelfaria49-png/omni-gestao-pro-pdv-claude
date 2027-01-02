/** Troca e volta do login de banco da loja no servidor: mexe só nas duas linhas, desfaz sozinho e nunca mostra valor. */
import { afterEach, describe, expect, it } from "vitest"
import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { ferramenta, IDENTIDADE_CERTA, nomesComSenha, SQL_IDENTIDADE, SQL_LINHAS, SQL_MIGRATIONS } from "./loja-login-servidor.mjs"

const POOLER = "ep-sintetico-123-pooler.sa-east-1.aws.neon.tech", DIRETO = POOLER.replace("-pooler", "")
const SENHA = "Senha_Sintetica-0123456789abcdefghijklmnopqr"
const NOVA = `OMNI_LOJA_DATABASE_URL=postgresql://omni_loja_app:${SENHA}@${POOLER}/banco?sslmode=require&connection_limit=10`
const DONO = `DATABASE_URL="postgresql://dono:senha-do-dono@${POOLER}/banco?sslmode=require&pgbouncer=true&connection_limit=7"`
const DONO_DIRETO = `DIRECT_URL=postgresql://dono:senha-do-dono@${DIRETO}/banco?sslmode=require`
const ENV = ["AUTH_SECRET=a=b=c", DONO, "OPENAI_API_KEY=chave", DONO_DIRETO, `OMNI_GIT_COMMIT_SHA=${"a".repeat(40)}`]

describe("omni-loja-login", () => {
  const dirs: string[] = []
  afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

  function servidor({ env = ENV, deploy = readFileSync("scripts/selfhost/deploy-release.sh", "utf8"), subidas = [true], doLogin = "clube 3\nvendas 9", migrations = "120" } = {}) {
    const etc = mkdtempSync(join(tmpdir(), "omni-loja-")); dirs.push(etc)
    writeFileSync(join(etc, "runtime.env"), env.join("\n") + "\n")
    writeFileSync(join(etc, "omni-deploy"), deploy)
    const falas: string[] = [], fila = [...subidas], reinicios: string[] = []
    const f = ferramenta({ etc, deploy: join(etc, "omni-deploy"), diz: (t: string) => { falas.push(t) },
      sql: (url: string, comando: string) => {
        const novo = new URL(url).username === "omni_loja_app"
        if (comando === SQL_IDENTIDADE) return novo ? IDENTIDADE_CERTA : "dono dono true 200"
        if (comando === SQL_MIGRATIONS) return migrations
        if (comando === SQL_LINHAS) return novo ? doLogin : "clube 3\nvendas 9"
        throw new Error("consulta inesperada")
      },
      reiniciar: () => { reinicios.push(readFileSync(join(etc, "runtime.env"), "utf8")); return true }, saudavel: async () => fila.shift() ?? true })
    return { f, etc, falas, reinicios, env: () => readFileSync(join(etc, "runtime.env"), "utf8") }
  }

  it("troca só usuário e senha das duas linhas e a volta repõe o arquivo igual", async () => {
    const s = servidor(), antes = s.env()
    s.f.guardar(NOVA + "\n")
    expect(s.env()).toBe(antes)
    await s.f.trocar()
    expect(s.env().split("\n")).toEqual([ENV[0], DONO.replace("dono:senha-do-dono", `omni_loja_app:${SENHA}`), ENV[2],
      DONO_DIRETO.replace("dono:senha-do-dono", `omni_loja_app:${SENHA}`), ENV[4], ""])
    expect(s.reinicios).toHaveLength(1)
    await s.f.trocar() // de novo: nada a fazer
    expect(s.reinicios).toHaveLength(1)
    s.f.conferir()
    await s.f.voltar()
    expect(s.env()).toBe(antes)
    await expect(s.f.voltar()).rejects.toThrow("NADA_PARA_VOLTAR")
    expect(s.falas.join("\n")).not.toMatch(/Senha_Sintetica|senha-do-dono|neon\.tech|postgres/)
  })

  it("voltar depois de uma publicação não traz a versão antiga junto", async () => {
    const s = servidor()
    s.f.guardar(NOVA)
    await s.f.trocar()
    writeFileSync(join(s.etc, "runtime.env"), s.env().replace("a".repeat(40), "b".repeat(40)))
    await s.f.voltar()
    expect(s.env()).toContain(DONO)
    expect(s.env()).toContain("b".repeat(40))
  })

  it("se a loja não sobe com o login novo, volta sozinha para o de antes", async () => {
    const s = servidor({ subidas: [false, true] }), antes = s.env()
    s.f.guardar(NOVA)
    await expect(s.f.trocar()).rejects.toThrow("TROCA_DESFEITA")
    expect(s.env()).toBe(antes)
    expect(s.reinicios).toHaveLength(2)
  })

  it("senha nova do mesmo login não apaga o caminho de volta para o de antes", async () => {
    const s = servidor(), antes = s.env()
    s.f.guardar(NOVA)
    await s.f.trocar()
    s.f.guardar(NOVA.replace(SENHA, `${SENHA}2`))
    await s.f.trocar()
    expect(s.env()).toContain(`${SENHA}2`)
    await s.f.voltar()
    expect(s.env()).toBe(antes)
  })

  it.each([
    ["tela que ficaria vazia", { doLogin: "clube 0\nvendas 9" }, "VISAO_DIFERENTE clube(3→0)"],
    ["omni-deploy antigo", { deploy: "sem a linha nova" }, "ATUALIZE_O_OMNI_DEPLOY"],
    ["histórico ilegível", { migrations: "0" }, "NAO_LE_HISTORICO_DE_MIGRATIONS"],
  ])("não troca com %s", async (_, opcoes, esperado) => {
    const s = servidor(opcoes), antes = s.env()
    s.f.guardar(NOVA)
    await expect(s.f.trocar()).rejects.toThrow("CONFERENCIA_REPROVADA")
    expect(s.falas.join("\n")).toContain(esperado)
    expect([s.env(), s.reinicios.length]).toEqual([antes, 0])
  })

  it("recusa conexão de outro banco, de outro login ou fora do formato", async () => {
    const s = servidor()
    expect(() => s.f.guardar(NOVA.replace("/banco", "/outro"))).toThrow("OUTRO_BANCO")
    expect(() => s.f.guardar(NOVA.replace(POOLER, "outro.neon.tech"))).toThrow("OUTRO_BANCO")
    expect(() => s.f.guardar(NOVA.replace("omni_loja_app", "dono"))).toThrow("LOGIN_INESPERADO")
    expect(() => s.f.guardar(`${NOVA}\nOUTRA=1`)).toThrow("ENTRADA_INVALIDA")
    expect(existsSync(join(s.etc, "loja-login.env"))).toBe(false)
    await expect(s.f.trocar()).rejects.toThrow("GUARDE_A_CONEXAO_ANTES")
  })

  it("avisa, só pelo nome, quando outra variável ainda leva a senha do dono", () => {
    const texto = [...ENV, `POSTGRES_URL=postgresql://dono:senha-do-dono@${DIRETO}/banco`, "PGPASSWORD=senha-do-dono"].join("\n")
    expect(nomesComSenha(texto, `postgresql://dono:senha-do-dono@${POOLER}/banco`)).toEqual(["POSTGRES_URL", "PGPASSWORD"])
  })

  it("instalado sem extensão, o comando roda e só aceita o que conhece", () => {
    const dir = mkdtempSync(join(tmpdir(), "omni-bin-")); dirs.push(dir)
    const bin = join(dir, "omni-loja-login")
    writeFileSync(bin, readFileSync("scripts/selfhost/loja-login-servidor.mjs"))
    const r = spawnSync(process.execPath, [bin, "apagar"], { encoding: "utf8" })
    expect([r.status, r.stdout, r.stderr.trim()]).toEqual([1, "", "ERRO USO: guardar | conferir | trocar | voltar"])
  })
})

describe("loja-login-banco", () => {
  it("sem confirmação ou sem conexão do dono não faz nada", () => {
    for (const [args, env] of [[[], { OMNI_OWNER_DATABASE_URL: "postgresql://dono:x@127.0.0.1:1/banco" }], [["--confirmar=CRIAR_LOGIN_DA_LOJA"], {}]] as const) {
      const r = spawnSync(process.execPath, ["scripts/selfhost/loja-login-banco.mjs", ...args], { encoding: "utf8", env: { PATH: process.env.PATH, ...env } as unknown as NodeJS.ProcessEnv })
      expect([r.status, r.stdout, r.stderr.trim()]).toEqual([1, "", "LOGIN_FALHOU USO_INVALIDO"])
    }
  })
})
