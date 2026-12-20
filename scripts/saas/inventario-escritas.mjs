#!/usr/bin/env node
/**
 * OMNI-SAAS-002 — inventário VERIFICÁVEL das entradas de escrita (R-P0-01).
 *
 * Varre o código (sem executar nada) e lista:
 *   · rotas HTTP (`app/**\/route.ts`) × métodos exportados — todo método que não seja GET/HEAD/OPTIONS
 *     e também GETs com efeito declarados no manifesto;
 *   · Server Actions (`"use server"`) × funções exportadas;
 * com o gate encontrado no arquivo e o módulo pedido a `requireModuleApi`.
 *
 * O manifesto classificado fica em `lib/saas/inventario-escritas.ts`; o teste
 * `lib/saas/inventario-escritas.test.ts` usa este gerador e FALHA quando surge entrada sem
 * classificação (ou classificação de entrada que não existe mais).
 *
 * Uso: node scripts/saas/inventario-escritas.mjs [--json]
 */
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")
const IGNORAR = new Set(["node_modules", ".next", ".git", ".worktrees", ".claude", "generated", "e2e", "pdv-github-original", "lovable"])
const METODOS_LEITURA = new Set(["GET", "HEAD", "OPTIONS"])

function percorrer(dir, filtro, saida = []) {
  if (!fs.existsSync(dir)) return saida
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORAR.has(e.name)) continue
    const p = path.join(dir, e.name)
    if (e.isDirectory()) percorrer(p, filtro, saida)
    else if (filtro(p, e.name)) saida.push(p)
  }
  return saida
}

const rel = (p) => path.relative(RAIZ, p).split(path.sep).join("/")

export function metodosExportados(fonte) {
  const ms = new Set()
  for (const m of fonte.matchAll(/export\s+(?:async\s+)?(?:function|const|let)\s+(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)\b/g)) ms.add(m[1])
  for (const m of fonte.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const parte of m[1].split(",")) {
      const nome = parte.trim().split(/\s+as\s+/).pop()?.trim()
      if (nome && /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/.test(nome)) ms.add(nome)
    }
  }
  return [...ms].sort()
}

/** GET com escrita direta no banco (heurística conservadora: chamada de escrita do Prisma ou SQL de escrita no corpo do GET). */
export function getComEfeito(fonte) {
  const m = fonte.match(/export\s+(?:async\s+)?function\s+GET\b[\s\S]*?(?=\nexport\s|$)/)
  return !!m && /\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\(|\$executeRaw|INSERT INTO|DELETE FROM/.test(m[0])
}

export function acessoModuleApi(fonte) {
  return [...new Set([...fonte.matchAll(/requireModuleApi\(\s*\w+\s*,\s*"([^"]+)"/g)].map((m) => m[1]))].sort()
}

export function funcoesServerAction(fonte) {
  const nomes = new Set()
  for (const m of fonte.matchAll(/export\s+async\s+function\s+(\w+)/g)) nomes.add(m[1])
  for (const m of fonte.matchAll(/export\s+const\s+(\w+)\s*=\s*async\b/g)) nomes.add(m[1])
  return [...nomes].sort()
}

function ehUseServer(fonte) {
  const inicio = fonte.replace(/^\s*(\/\/[^\n]*\n|\/\*[\s\S]*?\*\/\s*)*/, "")
  return /^["']use server["']/.test(inicio)
}

export function gerarInventario(raiz = RAIZ) {
  const rotas = percorrer(path.join(raiz, "app"), (_p, n) => n === "route.ts" || n === "route.tsx")
  const entradas = []
  for (const arq of rotas) {
    const fonte = fs.readFileSync(arq, "utf8")
    const arquivo = path.relative(raiz, arq).split(path.sep).join("/")
    for (const metodo of metodosExportados(fonte)) {
      const escrita = !METODOS_LEITURA.has(metodo) || (metodo === "GET" && getComEfeito(fonte))
      entradas.push({ tipo: "rota", chave: `${arquivo} ${metodo}`, arquivo, metodo, escrita, acesso: acessoModuleApi(fonte) })
    }
  }
  const fontes = percorrer(raiz, (p, n) => /\.(ts|tsx)$/.test(n) && !/\.(test|spec)\.tsx?$/.test(n) && !n.endsWith(".d.ts"))
  for (const arq of fontes) {
    const fonte = fs.readFileSync(arq, "utf8")
    if (!ehUseServer(fonte)) continue
    const arquivo = path.relative(raiz, arq).split(path.sep).join("/")
    for (const nome of funcoesServerAction(fonte)) {
      entradas.push({ tipo: "acao", chave: `${arquivo}#${nome}`, arquivo, metodo: "ACTION", escrita: true, acesso: [] })
    }
  }
  return entradas.sort((a, b) => a.chave.localeCompare(b.chave))
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const inv = gerarInventario()
  if (process.argv.includes("--json")) console.log(JSON.stringify(inv, null, 2))
  else {
    for (const e of inv) console.log(`${e.escrita ? "W" : "R"} ${e.chave}${e.acesso.length ? `  [${e.acesso.join(",")}]` : ""}`)
    console.log(`TOTAL ${inv.length} · rotas ${inv.filter((e) => e.tipo === "rota").length} · escrita-rota ${inv.filter((e) => e.tipo === "rota" && e.escrita).length} · acoes ${inv.filter((e) => e.tipo === "acao").length}`)
  }
}
