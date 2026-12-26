#!/usr/bin/env node
/**
 * Cria (ou troca a senha de) os quatro logins de banco do Gestor Money no WhatsApp:
 *   omni_gastos_ingress   web: só grava a mensagem recebida
 *   omni_gastos_worker    serviço: só a fila
 *   omni_gastos_operator  operador: cadastra e liga o canal
 *   omni_gestor_app       serviço: a parte do dinheiro. Herda `omni_runtime_v2` (não é dono, o RLS vale). Existe porque a
 *                         conexão da loja pode ser a do dono do banco, que o serviço recusa, e porque trocar a senha do
 *                         próprio `omni_runtime_v2` derrubaria quem já o usa.
 * Permissões dos três primeiros = `scripts/ci/gestor-money/g006-qa-grants.sql`, o MESMO arquivo provado na CI a cada mudança.
 *
 * ESCREVE NO BANCO (papéis e permissões; nenhuma tabela, linha ou migration): em produção, só com autorização específica.
 *
 *   OMNI_OWNER_DATABASE_URL=<conexão do dono> node scripts/selfhost/gestor-money-papeis.mjs --conferir
 *   OMNI_OWNER_DATABASE_URL=... node scripts/selfhost/gestor-money-papeis.mjs --confirmar=CRIAR_PAPEIS_GESTOR_MONEY \
 *     | ssh ... sudo omni-gestor-whatsapp configurar
 *
 * As conexões prontas saem SÓ no stdout, para um pipe: com terminal na saída, recusa. O relatório (sem segredo) vai no stderr.
 */
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const CONFIRMACAO = 'CRIAR_PAPEIS_GESTOR_MONEY'
export const PAPEIS = Object.freeze([
  { papel: 'omni_gastos_ingress', env: 'GESTOR_MONEY_INGRESS_DATABASE_URL', conexoes: 2 },
  { papel: 'omni_gastos_worker', env: 'GASTOS_WORKER_DATABASE_URL', conexoes: 3 },
  { papel: 'omni_gastos_operator', env: 'GASTOS_OPERATOR_DATABASE_URL', conexoes: 1 },
  { papel: 'omni_gestor_app', env: 'GASTOS_WORKER_APP_DATABASE_URL', conexoes: 3 },
])
export const RUNTIME_RESTRITO = 'omni_runtime_v2'
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const GRANTS = path.join(RAIZ, 'scripts', 'ci', 'gestor-money', 'g006-qa-grants.sql')
const TABELAS = ['whatsapp_canais', 'whatsapp_gestao_inbox', 'gastos_origens_canal', 'gastos_jobs', 'gastos_job_eventos',
  'gastos_worker_pulsos', 'financeiro_operacoes', 'gastos_outbox', 'gm_assist_vinculos', 'gm_assist_respostas']

/** Mesmo banco do dono, outro login. No Neon usa o pooler: a conexão parada não segura nem perde o banco adormecido. */
export function derivarUrl(urlDono, papel, senha, conexoes) {
  const u = new URL(urlDono)
  const local = ['127.0.0.1', 'localhost'].includes(u.hostname)
  u.username = papel
  u.password = senha
  u.search = ''
  if (local) return u.toString()
  if (u.hostname.endsWith('.neon.tech') && !/^[^.]+-pooler\./.test(u.hostname)) u.hostname = u.hostname.replace('.', '-pooler.')
  u.search = new URLSearchParams({ sslmode: 'require', pgbouncer: 'true', connection_limit: String(conexoes), pool_timeout: '20' }).toString()
  return u.toString()
}

/** Um comando por vez (o Prisma não aceita lote). O arquivo só tem GRANT simples: qualquer outra coisa é recusada. */
export function comandosGrant(sql) {
  const comandos = sql.split(/\r?\n/).map((l) => l.replace(/--.*$/, '')).join('\n').split(';').map((c) => c.trim()).filter(Boolean)
  for (const c of comandos) if (!/^GRANT\s[^;]*\sTO\s+omni_gastos_/.test(c)) throw new Error('GRANT_INESPERADO')
  return comandos
}

async function estado(db) {
  const papeis = await db.$queryRawUnsafe(`SELECT rolname AS papel, rolcanlogin AS login, (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole) AS excesso
    FROM pg_roles WHERE rolname = ANY($1::text[]) ORDER BY 1`, PAPEIS.map((p) => p.papel))
  const [{ faltam }] = await db.$queryRawUnsafe(`SELECT count(*)::int AS faltam FROM unnest($1::text[]) t WHERE to_regclass('public.'||t) IS NULL`, TABELAS)
  return { papeis, tabelasFaltando: faltam }
}

export async function criarPapeis(db, urlDono, { gerarSenha = () => randomBytes(32).toString('base64url') } = {}) {
  const grants = comandosGrant(fs.readFileSync(GRANTS, 'utf8'))
  const antes = await estado(db)
  if (antes.tabelasFaltando) throw new Error('MIGRATIONS_GESTOR_MONEY_AUSENTES')
  // Papel herdado: nunca dono, nunca acima do RLS, e sem outra herança por trás.
  const [base] = await db.$queryRawUnsafe(`SELECT (r.rolsuper OR r.rolbypassrls OR r.rolcreatedb OR r.rolcreaterole
      OR EXISTS(SELECT 1 FROM pg_class c WHERE c.relowner=r.oid) OR EXISTS(SELECT 1 FROM pg_auth_members m WHERE m.member=r.oid)) AS excesso
    FROM pg_roles r WHERE r.rolname=$1`, RUNTIME_RESTRITO)
  if (!base || base.excesso) throw new Error('RUNTIME_RESTRITO_INVALIDO')
  const [{ banco }] = await db.$queryRawUnsafe('SELECT current_database() AS banco')
  if (!/^[a-z0-9_]{1,63}$/.test(banco)) throw new Error('BANCO_INVALIDO')
  const saida = PAPEIS.map((p) => ({ ...p, senha: gerarSenha() }))
  for (const { senha } of saida) if (!/^[A-Za-z0-9_-]{40,}$/.test(senha)) throw new Error('SENHA_INVALIDA')
  await db.$transaction(async (tx) => {
    for (const { papel, senha } of saida) {
      await tx.$executeRawUnsafe(antes.papeis.some((p) => p.papel === papel)
        ? `ALTER ROLE ${papel} LOGIN PASSWORD '${senha}'`
        : `CREATE ROLE ${papel} LOGIN NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE PASSWORD '${senha}'`)
      await tx.$executeRawUnsafe(`ALTER ROLE ${papel} SET timezone='UTC'`)
      await tx.$executeRawUnsafe(`GRANT CONNECT ON DATABASE "${banco}" TO ${papel}`)
    }
    for (const c of grants) await tx.$executeRawUnsafe(c)
    await tx.$executeRawUnsafe(`GRANT ${RUNTIME_RESTRITO} TO omni_gestor_app WITH INHERIT TRUE, SET FALSE`)
  }, { timeout: 60_000, maxWait: 20_000 })
  const depois = await estado(db)
  if (depois.papeis.length !== PAPEIS.length || depois.papeis.some((p) => !p.login || p.excesso)) throw new Error('PAPEL_COM_EXCESSO')
  return saida.map((p) => `${p.env}=${derivarUrl(urlDono, p.papel, p.senha, p.conexoes)}`)
}

async function main() {
  const urlDono = process.env.OMNI_OWNER_DATABASE_URL?.trim()
  const conferir = process.argv.includes('--conferir')
  if (!urlDono || (!conferir && !process.argv.includes(`--confirmar=${CONFIRMACAO}`))) throw new Error('USO_INVALIDO')
  if (!conferir && process.stdout.isTTY) throw new Error('SAIDA_NO_TERMINAL_RECUSADA')
  const { PrismaClient } = createRequire(import.meta.url)(path.join(RAIZ, 'generated', 'prisma'))
  const db = new PrismaClient({ datasources: { db: { url: urlDono } }, log: [] })
  try {
    if (conferir) { console.error(JSON.stringify(await estado(db))); return }
    const linhas = await criarPapeis(db, urlDono)
    process.stdout.write(linhas.join('\n') + '\n')
    console.error(`PAPEIS_OK ${PAPEIS.map((p) => p.papel).join(' ')}`)
  } finally { await db.$disconnect() }
}

const isMain = typeof process.argv[1] === 'string' && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
if (isMain) {
  main().catch((e) => {
    // Erro do banco pode carregar a senha do comando: só código conhecido vai para a tela.
    const m = String(e?.message ?? '')
    console.error(`PAPEIS_FALHOU ${/^[A-Z_]{4,60}$/.test(m) ? m : (e?.code ?? 'ERRO_BANCO')}`)
    process.exitCode = 1
  })
}
