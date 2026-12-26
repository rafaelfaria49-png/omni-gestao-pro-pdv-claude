#!/usr/bin/env node
/**
 * Gate do bundle público (INFRA-OMNI-LINUX-RELEASE-004).
 *
 * Falha se qualquer arquivo servido ao navegador (`.next/static/**`, `public/**`)
 * contiver Prisma Client, a política de datasource, IDs de projeto Vercel,
 * hosts Neon ou a identidade canônica do self-host. Não carrega o app nem abre
 * conexão. Loga só o nome do marcador e o caminho relativo — nunca o conteúdo.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const CLIENT_BUNDLE_MARKERS = Object.freeze([
  ['prisma-browser-stub', /PrismaClient is unable to run in this browser environment/],
  ['prisma-runtime', /@prisma\/client\/runtime|query_engine-[a-z0-9-]+\.(?:node|dll)/],
  ['datasource-policy', /ISOLATION_SCOPE_BLOCKED|DatasourcePolicyError/],
  ['vercel-project-id', /\bprj_[A-Za-z0-9]{20,}\b/],
  ['neon-host', /\.aws\.neon\.tech\b/],
  ['selfhost-canonical-id', /omni-gestao-pro-selfhost-production/],
  ['migration-guard', /MIGRATION_AUTHORITY_ENABLED|evaluateMigrationAuthority/],
])

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name)
    if (e.isDirectory()) walk(f, out)
    else if (e.isFile() && /\.(m?js|css|html|json|txt|map|webmanifest)$/i.test(e.name)) out.push(f)
  }
  return out
}

/** @returns {{ files: number, findings: Array<{ marker: string, file: string }> }} */
export function verifyClientBundle(root = process.cwd()) {
  const dirs = [path.join(root, '.next', 'static'), path.join(root, 'public')]
  if (!fs.existsSync(dirs[0])) throw new Error('CLIENT_BUNDLE_MISSING')
  const findings = []
  let files = 0
  for (const dir of dirs) {
    for (const file of walk(dir)) {
      files++
      const text = fs.readFileSync(file, 'utf8')
      for (const [marker, re] of CLIENT_BUNDLE_MARKERS) {
        if (re.test(text)) findings.push({ marker, file: path.relative(root, file).split(path.sep).join('/') })
      }
    }
  }
  return { files, findings }
}

const isMain = typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
if (isMain) {
  try {
    const { files, findings } = verifyClientBundle()
    for (const f of findings) console.error(`CLIENT_BUNDLE_LEAK ${f.marker} ${f.file}`)
    if (findings.length === 0) console.log(`CLIENT_BUNDLE_VERIFIED files=${files}`)
    process.exitCode = findings.length ? 1 : 0
  } catch {
    console.error('CLIENT_BUNDLE_MISSING')
    process.exitCode = 1
  }
}
