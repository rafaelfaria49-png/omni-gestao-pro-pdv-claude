#!/usr/bin/env node
/**
 * No servidor self-host: troca o login de banco do sistema da loja (dono → `omni_loja_app`) e desfaz.
 * Roteiro completo (ordem, autorizações, volta): docs/deploy/selfhost/LOJA_LOGIN_RESTRITO.md
 *
 * Instalar como root em /usr/local/sbin/omni-loja-login (0755 root:root), como o omni-deploy:
 *   git show origin/main:scripts/selfhost/loja-login-servidor.mjs | ssh <servidor> 'sudo install -m 0755 -o root -g root /dev/stdin /usr/local/sbin/omni-loja-login'
 *
 *   guardar    lê do stdin a linha OMNI_LOJA_DATABASE_URL=… (saída de loja-login-banco.mjs) e guarda. Nada muda no ar.
 *   conferir   só leitura: entra com o login novo e compara com o atual o que cada um enxerga. Nada muda no ar.
 *   trocar     confere, troca usuário e senha em DATABASE_URL/DIRECT_URL, reinicia (~5 s); se não subir, volta sozinho.
 *   voltar     repõe só essas linhas, como estavam, e reinicia.
 *
 * Não escreve no banco e nunca imprime valor. Mexe só nessas duas linhas do `runtime.env`: repor o arquivo inteiro traria
 * também um OMNI_GIT_COMMIT_SHA antigo, que o preflight recusa depois de uma publicação.
 */
import { spawnSync } from 'node:child_process'
import { chmodSync, chownSync, existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'

export const LOGIN_LOJA = 'omni_loja_app'
const RUNTIME = 'omni_runtime_v2'
const NOMES = ['DATABASE_URL', 'DIRECT_URL']
const ENTRADA = 'OMNI_LOJA_DATABASE_URL'

export const SQL_IDENTIDADE = `SELECT current_user||' '||session_user||' '||(SELECT bool_or(rolsuper OR rolbypassrls OR rolcreaterole OR rolinherit AND rolname=session_user)
  FROM pg_roles WHERE rolname IN (current_user, session_user))||' '||(SELECT count(*) FROM pg_class c WHERE c.relnamespace='public'::regnamespace
  AND pg_has_role(session_user, c.relowner, 'MEMBER'));`
export const IDENTIDADE_CERTA = `${RUNTIME} ${LOGIN_LOJA} false 0`
/** A mesma leitura da trava de schema do `omni-deploy`. */
export const SQL_MIGRATIONS = `BEGIN READ ONLY; SET LOCAL ROLE NONE;
  SELECT count(migration_name) FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL; COMMIT;`
/**
 * Linhas que cada login enxerga nas tabelas com RLS. Ficam fora as linhas sem loja (financeiro PESSOAL: aí o login novo
 * TEM de ver menos que o dono) e duas tabelas que não são da loja: a conversa por pessoa e as origens do serviço do WhatsApp.
 */
export const SQL_LINHAS = `SELECT c.relname||' '||(xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM public.%I %s', c.relname,
    CASE WHEN EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid=c.oid AND a.attname='storeId') THEN 'WHERE "storeId" IS NOT NULL' ELSE '' END),
    false, true, '')))[1]::text
  FROM pg_class c WHERE c.relnamespace='public'::regnamespace AND c.relkind='r' AND c.relrowsecurity
    AND c.relname NOT IN ('gm_assist_web_conversas','gastos_origens_canal') AND has_table_privilege('${RUNTIME}', c.oid, 'SELECT') ORDER BY 1;`

const semAspas = (v) => v.replace(/^(["'])(.*)\1$/, '$2')
/** Como o systemd: vale a última linha com o nome. */
const linhaDe = (texto, nome) => texto.split(/\r?\n/).findLast((l) => l.startsWith(`${nome}=`)) ?? ''
const valorDe = (texto, nome) => semAspas(linhaDe(texto, nome).slice(nome.length + 1))
const semPooler = (host) => host.replace('-pooler.', '.')
const abrir = (valor, codigo) => { try { return new URL(valor) } catch { throw new Error(codigo) } }

function comLogin(valor, novo) {
  const u = abrir(valor, 'CONEXAO_ATUAL_INVALIDA'), n = abrir(novo, 'CONEXAO_NOVA_INVALIDA')
  if (n.username !== LOGIN_LOJA || !n.password) throw new Error('LOGIN_INESPERADO')
  if (semPooler(u.hostname) !== semPooler(n.hostname) || u.pathname !== n.pathname) throw new Error('OUTRO_BANCO')
  u.username = n.username
  u.password = n.password
  return String(u)
}

/** Troca só usuário e senha; servidor, banco e parâmetros de cada linha ficam os mesmos. Devolve também as linhas de antes. */
export function trocarLinhas(texto, novo) {
  if (!valorDe(texto, 'DATABASE_URL')) throw new Error('CONEXAO_ATUAL_INVALIDA')
  const usados = NOMES.filter((n) => valorDe(texto, n)), antes = usados.map((n) => linhaDe(texto, n))
  return { texto: reporLinhas(texto, usados.map((n, i) => { const v = valorDe(texto, n); return antes[i].replace(v, () => comLogin(v, novo)) })), antes }
}

/** Cada nome fica com uma linha só, no lugar da primeira. */
export function reporLinhas(texto, linhas) {
  const faltam = new Map(linhas.map((l) => [l.slice(0, l.indexOf('=')), l]))
  const nomes = new Set(faltam.keys())
  const saida = texto.replace(/\r?\n$/, '').split(/\r?\n/).flatMap((l) => {
    const nome = l.slice(0, Math.max(0, l.indexOf('=')))
    if (!nomes.has(nome)) return [l]
    const nova = faltam.get(nome)
    faltam.delete(nome)
    return nova ? [nova] : []
  })
  return [...saida, ...faltam.values()].join('\n') + '\n'
}

/** Outros nomes do arquivo que ainda carregam a senha antiga (ex.: POSTGRES_URL trazido da Vercel). Só o nome sai daqui. */
export function nomesComSenha(texto, urlAntiga) {
  const senha = abrir(urlAntiga, 'CONEXAO_ATUAL_INVALIDA').password
  return !senha ? [] : [...new Set(texto.split(/\r?\n/).filter((l) => /^[A-Za-z_]\w*=/.test(l) && !NOMES.includes(l.slice(0, l.indexOf('='))) &&
    (l.includes(senha) || l.includes(decodeURIComponent(senha)))).map((l) => l.slice(0, l.indexOf('='))))]
}

function psql(url, comando) {
  const u = new URL(url), p = u.searchParams
  const r = spawnSync('psql', ['-XqAt', '-v', 'ON_ERROR_STOP=1', '-f', '-'], { input: comando, encoding: 'utf8', env: {
    PATH: process.env.PATH, PGHOST: u.hostname, PGPORT: u.port || '5432', PGUSER: decodeURIComponent(u.username), PGPASSWORD: decodeURIComponent(u.password),
    PGDATABASE: decodeURIComponent(u.pathname.slice(1)), PGCONNECT_TIMEOUT: '15', PGSSLMODE: p.get('sslmode') ?? 'require',
    ...(p.get('channel_binding') ? { PGCHANNELBINDING: p.get('channel_binding') } : {}) } })
  // Erro de conexão traz servidor e usuário: só o erro de SQL é mostrado.
  if (r.status !== 0) { console.error(/ERROR: .*/.exec(r.stderr ?? '')?.[0] ?? 'sem conexão com esse login'); throw new Error('CONSULTA_FALHOU') }
  return r.stdout.trim()
}

const REAL = {
  sql: psql,
  reiniciar: () => spawnSync('systemctl', ['restart', 'omni-gestao'], { stdio: 'ignore' }).status === 0,
  async saudavel() {
    for (let i = 0; i < 30; i++) {
      if (await fetch('http://127.0.0.1:3000/api/version', { signal: AbortSignal.timeout(3000) }).then((r) => r.ok, () => false)) return true
      await new Promise((ok) => setTimeout(ok, 2000))
    }
    return false
  },
}

/**
 * As opções só mudam no teste automático.
 * @param {{ etc?: string, deploy?: string, diz?: (texto: string) => void } & Partial<typeof REAL>} [opcoes]
 */
export function ferramenta({ etc = '/etc/omni-gestao', deploy = '/usr/local/sbin/omni-deploy', diz = console.log, ...ligacoes } = {}) {
  const { sql, reiniciar, saudavel } = { ...REAL, ...ligacoes }
  const ENV = path.join(etc, 'runtime.env'), NOVO = path.join(etc, 'loja-login.env'), ANTES = path.join(etc, 'loja-login.anterior')
  const ler = (arq) => (existsSync(arq) ? readFileSync(arq, 'utf8') : '')
  /** Grava ao lado e renomeia, com o mesmo dono e modo: nunca existe arquivo pela metade. */
  const gravar = (arq, texto) => {
    const { uid, gid, mode } = existsSync(arq) ? statSync(arq) : { uid: 0, gid: 0, mode: 0o600 }
    writeFileSync(`${arq}.novo`, texto, { mode: 0o600 })
    if (process.getuid?.() === 0) chownSync(`${arq}.novo`, uid, gid)
    chmodSync(`${arq}.novo`, mode & 0o777)
    renameSync(`${arq}.novo`, arq)
  }
  const conexaoNova = () => valorDe(ler(NOVO), ENTRADA) || (() => { throw new Error('GUARDE_A_CONEXAO_ANTES') })()
  const jaTrocado = () => abrir(valorDe(ler(ENV), 'DATABASE_URL'), 'CONEXAO_ATUAL_INVALIDA').username === LOGIN_LOJA
  const subir = async () => reiniciar() && await saudavel()

  function guardar(entrada) {
    const linhas = entrada.split(/\r?\n/).filter((l) => l.trim())
    if (linhas.length !== 1 || !linhas[0].startsWith(`${ENTRADA}=`)) throw new Error('ENTRADA_INVALIDA')
    comLogin(valorDe(ler(ENV), 'DATABASE_URL'), linhas[0].slice(ENTRADA.length + 1))
    gravar(NOVO, `${linhas[0]}\n`)
    diz('GUARDADO: nada mudou no ar')
  }

  function conferir() {
    const texto = ler(ENV), problemas = []
    const { texto: comNovo, antes } = trocarLinhas(texto, conexaoNova())
    for (const nome of NOMES.filter((n) => valorDe(comNovo, n))) {
      if (sql(valorDe(comNovo, nome), SQL_IDENTIDADE) !== IDENTIDADE_CERTA) problemas.push(`IDENTIDADE_ERRADA ${nome}`)
    }
    const nova = valorDe(comNovo, 'DATABASE_URL')
    if (!(Number(sql(nova, SQL_MIGRATIONS)) > 0)) problemas.push('NAO_LE_HISTORICO_DE_MIGRATIONS')
    if (!ler(deploy).includes('set local role none')) problemas.push('ATUALIZE_O_OMNI_DEPLOY')
    // Depois da troca, quem enxerga tudo é a conexão guardada em ANTES.
    const dono = jaTrocado() ? valorDe(ler(ANTES), 'DATABASE_URL') : valorDe(antes.join('\n'), 'DATABASE_URL')
    if (dono) {
      const [doDono, doNovo] = [dono, nova].map((u) => new Map(sql(u, SQL_LINHAS).split('\n').filter(Boolean).map((l) => l.split(' '))))
      const diferentes = [...doDono].filter(([t, n]) => doNovo.get(t) !== n).map(([t, n]) => `${t}(${n}→${doNovo.get(t) ?? 'sem acesso'})`)
      if (!doDono.size || diferentes.length) problemas.push(`VISAO_DIFERENTE ${diferentes.join(' ')} (se houve gravação no meio, confira de novo)`)
      else diz(`${doDono.size} tabelas com RLS: o login novo enxerga as mesmas linhas da loja`)
      const outros = nomesComSenha(texto, dono)
      if (outros.length) diz(`AVISO: ainda levam a senha do dono: ${outros.join(' ')}`)
    }
    for (const p of problemas) diz(`PROBLEMA ${p}`)
    if (problemas.length) throw new Error('CONFERENCIA_REPROVADA')
    diz(`CONFERIDO: ${jaTrocado() ? 'a loja já entra com o login novo' : 'pronto para trocar; nada mudou no ar'}`)
  }

  async function trocar() {
    const { texto, antes } = trocarLinhas(ler(ENV), conexaoNova())
    if (texto === ler(ENV)) { diz('A loja já entra com o login novo; nada a fazer'); return }
    conferir()
    // Senha nova do mesmo login: a volta continua sendo a conexão de antes da primeira troca.
    if (!jaTrocado() || !existsSync(ANTES)) gravar(ANTES, `${antes.join('\n')}\n`)
    gravar(ENV, texto)
    if (await subir()) { diz('TROCADO: a loja entra com o login novo'); return }
    diz('A loja não subiu com o login novo; voltando')
    await voltar()
    throw new Error('TROCA_DESFEITA')
  }

  async function voltar() {
    const antes = ler(ANTES).split('\n').filter(Boolean)
    if (!antes.length) throw new Error('NADA_PARA_VOLTAR')
    gravar(ENV, reporLinhas(ler(ENV), antes))
    if (!(await subir())) throw new Error('LOJA_NAO_SUBIU_VEJA_JOURNALCTL')
    rmSync(ANTES)
    diz('VOLTOU: a loja entra com o login de antes')
  }

  return { guardar, conferir, trocar, voltar }
}

async function main() {
  const [comando] = process.argv.slice(2)
  const f = ferramenta()
  if (!['guardar', 'conferir', 'trocar', 'voltar'].includes(comando)) throw new Error('USO: guardar | conferir | trocar | voltar')
  if (process.getuid?.() !== 0) throw new Error('RODE_COM_SUDO')
  if (comando === 'guardar' && process.stdin.isTTY) throw new Error('ENVIE_POR_STDIN')
  await f[comando](comando === 'guardar' ? readFileSync(0, 'utf8') : undefined)
}

// Instalado sem extensão: o nome do arquivo muda, então vale o caminho por onde foi chamado.
if (/(^|[\\/])(omni-loja-login|loja-login-servidor\.mjs)$/.test(process.argv[1] ?? '')) {
  main().catch((e) => { console.error(`ERRO ${/^[A-Z_]+(: [a-z |]+)?$/.test(e?.message ?? '') ? e.message : 'FALHOU'}`); process.exitCode = 1 })
}
