#!/usr/bin/env node
/**
 * Compila o serviço do Gestor Money no WhatsApp para dentro do pacote self-host Linux.
 *
 * O pacote do Next (standalone) não leva `workers/` nem o `tsx`. Aqui o worker G006 e a ferramenta do operador viram
 * dois arquivos únicos, sem `node_modules` ao lado:
 *   workers/gastos/index.cjs   serviço (rodar com `node --conditions=react-server`, a partir da raiz da release)
 *   workers/gastos/ops.cjs     ferramenta do operador (`scripts/gestor-money-whatsapp-ops.ts`)
 * O engine do Prisma é o que já vai em `generated/prisma/` (achado pelo diretório de trabalho).
 *
 * Usa o esbuild que já vem com o `tsx` do lock: nenhuma dependência nova. Só compila; não lê ambiente nem banco.
 */
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const WORKER_ENTRIES = Object.freeze({
  'workers/gastos/index': 'workers/gastos/index.ts',
  'workers/gastos/ops': 'scripts/gestor-money-whatsapp-ops.ts',
})

export function buildWorker({ root, outDir }) {
  const daRaiz = createRequire(path.join(root, 'package.json'))
  const esbuild = createRequire(daRaiz.resolve('tsx/package.json'))('esbuild')
  const { metafile } = esbuild.buildSync({
    absWorkingDir: root, outdir: outDir, outExtension: { '.js': '.cjs' }, entryPoints: { ...WORKER_ENTRIES },
    bundle: true, platform: 'node', target: 'node24', format: 'cjs', conditions: ['react-server'], tsconfig: 'tsconfig.json',
    // Mesma regra de `workers/gastos/react-server-preload.mjs`: o serviço só existe sob a condição react-server.
    alias: { 'server-only': daRaiz.resolve('next/dist/compiled/server-only/package.json').replace(/package\.json$/, 'empty.js') },
    legalComments: 'none', metafile: true, logLevel: 'error',
  })
  // Dependência que ficou de fora só quebraria no servidor, na primeira mensagem: falha aqui.
  const { builtinModules } = daRaiz('node:module')
  const fora = [...new Set(Object.values(metafile.outputs).flatMap((o) => o.imports)
    .filter((i) => i.external && !i.path.startsWith('node:') && !builtinModules.includes(i.path)).map((i) => i.path))]
  if (fora.length) throw new Error(`WORKER_EXTERNAL_IMPORTS ${fora.sort().join(',')}`)
  return Object.keys(metafile.outputs)
}

const isMain = typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
if (isMain) {
  const outDir = process.argv[2]
  if (!outDir) { console.error('uso: node scripts/selfhost/build-gestor-money-worker.mjs <pasta-da-release>'); process.exit(1) }
  console.log(`SELFHOST_WORKER_OK ${buildWorker({ root: process.cwd(), outDir: path.resolve(outDir) }).length} arquivos`)
}
