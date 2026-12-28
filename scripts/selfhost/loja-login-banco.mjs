#!/usr/bin/env node
/**
 * Login de banco do sistema da loja: `omni_loja_app`, no lugar do dono do banco (que ignora o RLS).
 * Não é dono, não ignora RLS e já entra trabalhando como `omni_runtime_v2`.
 *
 * Por que "entrar no papel" e não só herdar: as políticas do Clube, da posição de estoque e da tabela de telas liberam
 * `current_user IN ('omni_runtime_v2', …)`. Quem apenas herda tem outro `current_user`: vê essas tabelas VAZIAS, sem erro.
 * `ALTER ROLE … SET role` resolve sem mexer em política nem migration (PostgreSQL 17.2 ou mais novo). A herança fica
 * desligada de propósito: se um dia o papel não for assumido, o sistema dá erro em vez de mostrar tela vazia.
 *
 * ESCREVE NO BANCO com --confirmar (um papel e permissões; nenhuma tabela, linha ou migration): em produção, só com
 * autorização específica. Nunca muda a senha do `omni_runtime_v2`. Roteiro: docs/deploy/selfhost/LOJA_LOGIN_RESTRITO.md
 *
 *   OMNI_OWNER_DATABASE_URL=<conexão do dono> node scripts/selfhost/loja-login-banco.mjs --conferir      (só leitura)
 *   OMNI_OWNER_DATABASE_URL=... node scripts/selfhost/loja-login-banco.mjs --confirmar=CRIAR_LOGIN_DA_LOJA \
 *     | ssh ... sudo omni-loja-login guardar
 * Se o login já existe, recusa: senha nova derruba a loja que estiver usando a antiga. Para trocar mesmo assim, `--trocar-senha`.
 *
 * A conexão pronta sai SÓ no stdout, para um pipe: com terminal na saída, recusa. O relatório (sem segredo) vai no stderr.
 */
import { randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { derivarUrl, RUNTIME_RESTRITO } from './gestor-money-papeis.mjs'

export const CONFIRMACAO = 'CRIAR_LOGIN_DA_LOJA'
export const LOGIN_LOJA = 'omni_loja_app'
/** Tabelas que o site cita mas acessa com outro login (webhook do Gestor Money = `omni_gastos_ingress`) ou não acessa. */
export const DE_OUTRO_LOGIN = Object.freeze(['_prisma_migrations', 'whatsapp_canais', 'whatsapp_gestao_inbox', 'gastos_jobs',
  'gastos_job_eventos', 'gastos_worker_pulsos'])
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

/**
 * Só leitura. `usos` (tabela → operações) vem do mapa do código; sem ele, confere só se há tabela inteira fora do alcance.
 * @param {Pick<import('../../generated/prisma').PrismaClient, '$queryRawUnsafe'>} db
 * @param {Map<string, Map<string, Set<string>>> | null} [usos]
 */
export async function conferir(db, usos = null) {
  const [base] = await db.$queryRawUnsafe(`SELECT current_setting('server_version_num')::int AS versao, r.rolname IS NOT NULL AS existe,
      coalesce(r.rolsuper OR r.rolbypassrls OR r.rolcreatedb OR r.rolcreaterole OR EXISTS(SELECT 1 FROM pg_class c WHERE c.relowner=r.oid)
        OR EXISTS(SELECT 1 FROM pg_auth_members m WHERE m.member=r.oid), true) AS excesso
    FROM (SELECT 1) u LEFT JOIN pg_roles r ON r.rolname=$1`, RUNTIME_RESTRITO)
  const [login] = await db.$queryRawUnsafe(`SELECT rolcanlogin AS login, (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolinherit) AS excesso,
      coalesce(array_to_string(rolconfig, ' '), '') AS ajustes FROM pg_roles WHERE rolname=$1`, LOGIN_LOJA)
  const tabelas = base.existe ? await db.$queryRawUnsafe(`SELECT c.relname AS tabela, has_table_privilege($1, c.oid, 'SELECT') AS "SELECT",
      has_table_privilege($1, c.oid, 'INSERT') AS "INSERT", has_table_privilege($1, c.oid, 'UPDATE') AS "UPDATE", has_table_privilege($1, c.oid, 'DELETE') AS "DELETE"
    FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind IN ('r','p') ORDER BY 1`, RUNTIME_RESTRITO) : []
  const semLeitura = tabelas.filter((t) => !t.SELECT && !DE_OUTRO_LOGIN.includes(t.tabela)).map((t) => t.tabela)
  const semPermissao = tabelas.filter((t) => t.SELECT && !DE_OUTRO_LOGIN.includes(t.tabela))
    .map((t) => [t.tabela, [...(usos?.get(t.tabela)?.keys() ?? [])].filter((op) => !t[op])]).filter(([, ops]) => ops.length).map(([t, ops]) => `${t}:${ops.join('+')}`)
  // Política que cita papel pelo nome, mas esquece o do sistema: a tabela ficaria vazia na loja, sem erro.
  const vazias = await db.$queryRawUnsafe(`SELECT p.tablename AS tabela FROM pg_policies p WHERE p.schemaname='public' AND NOT (p.tablename = ANY($2::text[]))
    GROUP BY 1 HAVING bool_and(coalesce(p.qual, p.with_check) ~ 'CURRENT_USER' AND coalesce(p.qual, p.with_check) !~ ($1||'\\M')) ORDER BY 1`,
  RUNTIME_RESTRITO, [...DE_OUTRO_LOGIN, 'gastos_origens_canal'])
  const sequencias = base.existe ? await db.$queryRawUnsafe(`SELECT c.relname AS nome FROM pg_class c WHERE c.relnamespace='public'::regnamespace
    AND CASE WHEN c.relkind='S' THEN NOT has_sequence_privilege($1, c.oid, 'USAGE') ELSE false END ORDER BY 1`, RUNTIME_RESTRITO) : []
  const pendencias = [
    ...(base.versao < 170002 ? ['POSTGRES_ANTERIOR_A_17_2'] : []), ...(!base.existe || base.excesso ? ['RUNTIME_RESTRITO_INVALIDO'] : []),
    ...(semLeitura.length ? [`SEM_LEITURA ${semLeitura.join(' ')}`] : []), ...(semPermissao.length ? [`SEM_PERMISSAO ${semPermissao.join(' ')}`] : []),
    ...(vazias.length ? [`POLITICA_ESCONDE ${vazias.map((v) => v.tabela).join(' ')}`] : []),
    ...(sequencias.length ? [`SEQUENCIA_SEM_USO ${sequencias.map((s) => s.nome).join(' ')}`] : []),
  ]
  return { pendencias, login: login ? { ok: login.login && !login.excesso && login.ajustes.includes(`role=${RUNTIME_RESTRITO}`) } : null, tabelas: tabelas.length }
}

export async function criarLogin(db, urlDono, { gerarSenha = () => randomBytes(32).toString('base64url'), trocarSenha = false } = {}) {
  const antes = await conferir(db)
  if (antes.pendencias.length) throw new Error(antes.pendencias[0].split(' ')[0])
  if (antes.login && !trocarSenha) throw new Error('LOGIN_JA_EXISTE')
  const [{ banco }] = await db.$queryRawUnsafe('SELECT current_database() AS banco')
  if (!/^[a-z0-9_]{1,63}$/.test(banco)) throw new Error('BANCO_INVALIDO')
  const senha = gerarSenha()
  if (!/^[A-Za-z0-9_-]{40,}$/.test(senha)) throw new Error('SENHA_INVALIDA')
  const [{ migrations }] = await db.$queryRawUnsafe(`SELECT to_regclass('public._prisma_migrations') IS NOT NULL AS migrations`)
  await db.$transaction(async (tx) => {
    await tx.$executeRawUnsafe(antes.login ? `ALTER ROLE ${LOGIN_LOJA} LOGIN PASSWORD '${senha}'`
      : `CREATE ROLE ${LOGIN_LOJA} LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD '${senha}'`)
    await tx.$executeRawUnsafe(`GRANT ${RUNTIME_RESTRITO} TO ${LOGIN_LOJA} WITH INHERIT FALSE, SET TRUE`)
    await tx.$executeRawUnsafe(`ALTER ROLE ${LOGIN_LOJA} SET role='${RUNTIME_RESTRITO}'`)
    await tx.$executeRawUnsafe(`ALTER ROLE ${LOGIN_LOJA} SET timezone='UTC'`)
    await tx.$executeRawUnsafe(`GRANT CONNECT ON DATABASE "${banco}" TO ${LOGIN_LOJA}`)
    // Fora do papel, o login só enxerga o histórico de migrations: é o que a trava de schema do `omni-deploy` lê.
    await tx.$executeRawUnsafe(`GRANT USAGE ON SCHEMA public TO ${LOGIN_LOJA}`)
    if (migrations) await tx.$executeRawUnsafe(`GRANT SELECT (migration_name, finished_at, rolled_back_at) ON public._prisma_migrations TO ${LOGIN_LOJA}`)
  }, { timeout: 60_000, maxWait: 20_000 })
  if (!(await conferir(db)).login?.ok) throw new Error('LOGIN_COM_EXCESSO')
  return `OMNI_LOJA_DATABASE_URL=${derivarUrl(urlDono, LOGIN_LOJA, senha, 10)}`
}

async function main() {
  const urlDono = process.env.OMNI_OWNER_DATABASE_URL?.trim()
  const soConferir = process.argv.includes('--conferir')
  if (!urlDono || (!soConferir && !process.argv.includes(`--confirmar=${CONFIRMACAO}`))) throw new Error('USO_INVALIDO')
  if (!soConferir && process.stdout.isTTY) throw new Error('SAIDA_NO_TERMINAL_RECUSADA')
  const { PrismaClient } = createRequire(import.meta.url)(path.join(RAIZ, 'generated', 'prisma'))
  const db = new PrismaClient({ datasources: { db: { url: urlDono } }, log: [] })
  try {
    if (soConferir) {
      const { mapear } = await import('../ci/loja-runtime/mapa-tabelas.mjs')
      const r = await conferir(db, mapear().usos)
      console.error(JSON.stringify(r, null, 1))
      if (r.pendencias.length) process.exitCode = 1
      return
    }
    process.stdout.write(`${await criarLogin(db, urlDono, { trocarSenha: process.argv.includes('--trocar-senha') })}\n`)
    console.error(`LOGIN_OK ${LOGIN_LOJA}`)
  } finally { await db.$disconnect() }
}

const isMain = typeof process.argv[1] === 'string' && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
if (isMain) {
  main().catch((e) => {
    // Erro do banco pode carregar a senha do comando: só código conhecido vai para a tela.
    const m = String(e?.message ?? '')
    console.error(`LOGIN_FALHOU ${/^[A-Z0-9_]{4,60}$/.test(m) ? m : (e?.code ?? 'ERRO_BANCO')}`)
    process.exitCode = 1
  })
}
