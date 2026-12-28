#!/usr/bin/env node
/**
 * Mapa "módulo → tabela → operação" do sistema web, lido do código (sem banco).
 *
 * Parte de `app/**`, `proxy.ts`, `auth.ts` e `instrumentation*.ts`, segue os imports e, em cada arquivo alcançado, coleta:
 *   - chamadas do Prisma (`db.<modelo>.<operação>`), inclusive relações escritas em `include`/`select`/`data`;
 *   - SQL cru (textos com FROM/JOIN/INSERT/UPDATE/DELETE em tabela conhecida; `FOR UPDATE/SHARE` pede UPDATE no PostgreSQL).
 * Serve para comparar o que o sistema precisa com o que o login restrito da loja alcança
 * (`test/loja-runtime/papel-restrito.postgres.test.ts` e docs/deploy/selfhost/LOJA_LOGIN_RESTRITO.md).
 *
 * Limites: argumento montado em variável não é seguido (a tabela principal entra; a relação escondida, não).
 *
 * Uso: node scripts/ci/loja-runtime/mapa-tabelas.mjs [--json | --matriz]   (--matriz: tabela por módulo, em Markdown)
 */
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync, statSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import ts from "typescript"

const LER = "SELECT", INSERIR = "INSERT", ALTERAR = "UPDATE", APAGAR = "DELETE"
export const OPERACOES = [LER, INSERIR, ALTERAR, APAGAR]
const PRISMA_OPS = {
  findMany: [LER], findFirst: [LER], findUnique: [LER], findFirstOrThrow: [LER], findUniqueOrThrow: [LER],
  count: [LER], aggregate: [LER], groupBy: [LER],
  create: [LER, INSERIR], createMany: [INSERIR], createManyAndReturn: [LER, INSERIR],
  update: [LER, ALTERAR], updateMany: [LER, ALTERAR], updateManyAndReturn: [LER, ALTERAR], upsert: [LER, INSERIR, ALTERAR],
  delete: [LER, APAGAR], deleteMany: [LER, APAGAR],
}
const ANINHADAS = {
  create: [LER, INSERIR], createMany: [INSERIR], connectOrCreate: [LER, INSERIR, ALTERAR], connect: [LER, ALTERAR], disconnect: [LER, ALTERAR],
  set: [LER, ALTERAR], update: [LER, ALTERAR], updateMany: [LER, ALTERAR], upsert: [LER, INSERIR, ALTERAR], delete: [LER, APAGAR], deleteMany: [LER, APAGAR],
}

/** Primeira regra que casa vence. O resto cai em "Outros". */
const MODULOS = [
  ["Gestor Money", /gestor-money|lib\/gastos/], ["Clube (fidelidade)", /loyalty|fidelidade|clube/], ["Contador", /contador/], ["Fiscal", /fiscal/],
  ["Marketplace", /marketplace/], ["WhatsApp", /whatsapp|webhooks/], ["Comercial", /comercial/], ["Aparelhos (IMEI)", /aparelhos?\b|aparelhos-/],
  ["Vestuário e etiquetas", /vestuario|identificac/], ["Tabela de telas e Compat", /\/telas|tabela-telas|compat/], ["Pessoas", /pessoas|\brh\b/],
  ["Relatórios e painel", /relatorio|analytics|painel|dashboard-|dre/], ["Operações (OS)", /operacoes|\/os\b|ordens?-servico|garantia/],
  ["Estoque e inventário", /estoque|inventar|inventory|deposito|stock/], ["PDV, vendas e caixa", /pdv|venda|caixa|trocas|devolucao|sale/],
  ["Financeiro", /financeiro|contas-|carteira|receber|pagar|credito/], ["Cadastros", /cadastro|cliente|produto|fornecedor|catalogo|marca|categoria/],
  ["Acesso, lojas e administração", /auth|admin|stores?\b|loja|platform|plataforma|billing|stripe|supervisor|pin|account|conta\b|settings|configuracoes/],
  ["Assistentes e IA", /omni-agent|ia-mestre|\bai\b|marketing|assistente/],
]
export const moduloDe = (arquivo) => MODULOS.find(([, r]) => r.test(arquivo.toLowerCase()))?.[0] ?? "Outros"

export function lerModelos(schema = readFileSync("prisma/schema.prisma", "utf8")) {
  const modelos = new Map()
  for (const m of schema.matchAll(/^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm)) {
    modelos.set(m[1], { nome: m[1], tabela: /@@map\("([^"]+)"\)/.exec(m[2])?.[1] ?? m[1], corpo: m[2], relacoes: new Map() })
  }
  for (const modelo of modelos.values()) {
    for (const c of modelo.corpo.matchAll(/^\s+(\w+)\s+(\w+)(\[\]|\?)?/gm)) if (modelos.has(c[2])) modelo.relacoes.set(c[1], c[2])
    delete modelo.corpo
  }
  return modelos
}

const EXT = ["", ".ts", ".tsx", ".mjs", ".js", "/index.ts", "/index.tsx"]
function criarResolvedor() {
  const paths = Object.entries(ts.parseConfigFileTextToJson("tsconfig.json", readFileSync("tsconfig.json", "utf8")).config.compilerOptions.paths ?? {})
    .sort((a, b) => b[0].length - a[0].length)
  const arquivo = (base) => EXT.map((e) => base + e).find((p) => existsSync(p) && statSync(p).isFile())
  return (de, alvo) => {
    if (alvo.startsWith(".")) return arquivo(join(dirname(de), alvo).replaceAll("\\", "/"))
    for (const [chave, destinos] of paths) {
      const curinga = chave.endsWith("*"), prefixo = chave.replace(/\*$/, "")
      if (curinga ? !alvo.startsWith(prefixo) : alvo !== chave) continue
      for (const d of destinos) {
        const achado = arquivo(join(".", d.replace("*", curinga ? alvo.slice(prefixo.length) : "")).replaceAll("\\", "/"))
        if (achado) return achado
      }
    }
    return undefined
  }
}

const texto = (n) => ts.isStringLiteralLike(n) ? n.text
  : ts.isTemplateExpression(n) ? n.head.text + n.templateSpans.map((s) => ` ? ${s.literal.text}`).join("") : null

function analisarSql(sql, tabelas, anotar) {
  const nome = String.raw`(?:only\s+)?(?:public\s*\.\s*)?"?([a-z_][a-z0-9_]*)"?`
  const achar = (re, ops) => { for (const m of sql.matchAll(new RegExp(re, "gi"))) if (tabelas.has(m[1])) anotar(m[1], ops) }
  achar(String.raw`\b(?:from|join|using)\s+${nome}`, [LER])
  achar(String.raw`\binsert\s+into\s+${nome}`, [INSERIR])
  achar(String.raw`\bupdate\s+${nome}(?=\s+(?:as\s+)?(?:\w+\s+)?set\b)`, [LER, ALTERAR])
  achar(String.raw`\bdelete\s+from\s+${nome}`, [LER, APAGAR])
  if (/\bfor\s+(no\s+key\s+update|update|key\s+share|share)\b/i.test(sql)) achar(String.raw`\b(?:from|join)\s+${nome}`, [LER, ALTERAR])
  const conflito = /\binsert\s+into\s+(?:public\.)?"?([a-z_][a-z0-9_]*)"?[\s\S]*\bon\s+conflict\b[\s\S]*\bdo\s+update\b/i.exec(sql)
  if (conflito && tabelas.has(conflito[1])) anotar(conflito[1], [LER, INSERIR, ALTERAR])
}

const IGNORAR = /\.(test|spec)\.|^(test|e2e|scripts|apps|docs|generated)\/|pdv-github-original|-fake\.ts$|homologation\//

/** @returns {{ usos: Map<string, Map<string, Set<string>>>, arquivos: number, dinamicos: string[] }} tabela → operação → arquivos */
export function mapear({ inclusiveWorker = false } = {}) {
  const modelos = lerModelos(), tabelas = new Set([...modelos.values()].map((m) => m.tabela))
  const porAcesso = new Map([...modelos.values()].map((m) => [m.nome[0].toLowerCase() + m.nome.slice(1), m]))
  const versionados = execFileSync("git", ["ls-files", "app", "proxy.ts", "auth.ts", "auth.config.ts", "instrumentation*.ts", ...(inclusiveWorker ? ["workers/gastos"] : [])],
    { maxBuffer: 1 << 26 }).toString().split("\n").filter((f) => /\.(ts|tsx|mjs)$/.test(f) && !IGNORAR.test(f))
  const achar = criarResolvedor(), fila = [...versionados], vistos = new Set(fila)
  const usos = new Map(), dinamicos = new Set()
  while (fila.length) {
    const arq = fila.pop(), codigo = readFileSync(arq, "utf8")
    const anotar = (tabela, ops) => {
      const t = usos.get(tabela) ?? usos.set(tabela, new Map()).get(tabela)
      for (const op of ops) (t.get(op) ?? t.set(op, new Set()).get(op)).add(arq)
    }
    const seguir = (alvo) => {
      const p = achar(arq, alvo)
      if (p && !vistos.has(p) && !IGNORAR.test(p) && !p.startsWith("generated/")) { vistos.add(p); fila.push(p) }
    }
    const nomeDe = (p) => ts.isPropertyAssignment(p) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : null
    /** Relações citadas em include/select (leitura) e em data/create/update (gravação aninhada). */
    const relacoes = (no, modelo, gravando) => {
      if (!no || !ts.isObjectLiteralExpression(no)) {
        if (no && ts.isConditionalExpression(no)) { relacoes(no.whenTrue, modelo, gravando); relacoes(no.whenFalse, modelo, gravando) }
        if (no && ts.isArrayLiteralExpression(no)) no.elements.forEach((e) => relacoes(e, modelo, gravando))
        return
      }
      for (const p of no.properties) {
        const chave = nomeDe(p); if (!chave) continue
        const alvo = modelos.get(modelo.relacoes.get(chave) ?? "")
        if (alvo) {
          if (!gravando) { anotar(alvo.tabela, [LER]); relacoes(p.initializer, alvo, false); continue }
          if (ts.isObjectLiteralExpression(p.initializer)) for (const q of p.initializer.properties) {
            const op = nomeDe(q); if (!op || !ANINHADAS[op]) continue
            anotar(alvo.tabela, ANINHADAS[op]); relacoes(q.initializer, alvo, true)
          }
        } else if (["include", "select", "where", "orderBy", "_count", "some", "none", "every", "is", "isNot", "AND", "OR", "NOT"].includes(chave)) relacoes(p.initializer, modelo, false)
        else if (["data", "create", "update"].includes(chave)) relacoes(p.initializer, modelo, true)
      }
    }
    const visitar = (no) => {
      if ((ts.isImportDeclaration(no) || ts.isExportDeclaration(no)) && no.moduleSpecifier && !(ts.isImportDeclaration(no) && no.importClause?.isTypeOnly)) seguir(no.moduleSpecifier.text)
      if (ts.isCallExpression(no)) {
        const c = no.expression
        if ((c.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(c) && c.text === "require")) && no.arguments[0] && ts.isStringLiteralLike(no.arguments[0])) seguir(no.arguments[0].text)
        if (ts.isPropertyAccessExpression(c) && PRISMA_OPS[c.name.text]) {
          const dono = c.expression
          const modelo = ts.isPropertyAccessExpression(dono) ? porAcesso.get(dono.name.text) : undefined
          if (modelo) { anotar(modelo.tabela, PRISMA_OPS[c.name.text]); no.arguments.forEach((a) => relacoes(a, modelo, false)) }
          else if (ts.isElementAccessExpression(dono)) dinamicos.add(arq)
        }
      }
      const sql = texto(no)
      if (sql && /\b(from|join|into|update)\s+["a-z(]/i.test(sql)) analisarSql(sql, tabelas, anotar)
      ts.forEachChild(no, visitar)
    }
    visitar(ts.createSourceFile(arq, codigo, ts.ScriptTarget.Latest, false, arq.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS))
  }
  return { usos, arquivos: vistos.size, dinamicos: [...dinamicos], tabelas }
}

/** Cada tabela aparece uma vez por módulo, na operação mais forte que ele faz nela. */
function matriz(linhas) {
  const modulos = new Map()
  for (const l of linhas) {
    for (const m of new Set(Object.values(l.modulos).flat())) {
      const faz = (o) => l.modulos[o]?.includes(m)
      const grupo = faz(APAGAR) ? 2 : faz(INSERIR) || faz(ALTERAR) ? 1 : 0
      if (!modulos.has(m)) modulos.set(m, [[], [], []])
      modulos.get(m)[grupo].push(`\`${l.tabela}\`${grupo === 1 && !faz(ALTERAR) ? " (só inclui)" : ""}`)
    }
  }
  return ["| Módulo | Só lê | Lê e grava | Lê, grava e apaga |", "|---|---|---|---|",
    ...[...modulos].sort().map(([m, g]) => `| **${m}** | ${g.map((x) => x.join(", ") || "—").join(" | ")} |`)].join("\n")
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { usos, arquivos, dinamicos, tabelas } = mapear()
  const linhas = [...usos].sort().map(([tabela, ops]) => ({
    tabela, operacoes: OPERACOES.filter((o) => ops.has(o)),
    modulos: Object.fromEntries(OPERACOES.filter((o) => ops.has(o)).map((o) => [o, [...new Set([...ops.get(o)].map(moduloDe))].sort()])),
    arquivos: Object.fromEntries(OPERACOES.filter((o) => ops.has(o)).map((o) => [o, [...ops.get(o)].sort()])),
  }))
  if (process.argv.includes("--json")) process.stdout.write(JSON.stringify({ arquivos, dinamicos, semUso: [...tabelas].filter((t) => !usos.has(t)).sort(), linhas }, null, 1))
  else if (process.argv.includes("--matriz")) console.log(matriz(linhas))
  else for (const l of linhas) console.log(`${l.tabela.padEnd(42)} ${l.operacoes.map((o) => o[0]).join("").padEnd(5)} ${[...new Set(Object.values(l.modulos).flat())].join(" · ")}`)
}
