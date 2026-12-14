#!/usr/bin/env node
/**
 * TypeScript integral em lotes sequenciais (SAAS-001B-FINAL-CI-SECURITY-CLOSURE-002).
 *
 * Base: solução de infraestrutura da PR #453 (somente o runner, sem código de domínio).
 *
 * Por que: o grafo de tipos (Prisma Client + @aws-sdk) não cabe mais em um único
 * heap de 6 GB nos runners nem na máquina local de 8 GB. Cada processo-filho carrega
 * o PROGRAMA INTEIRO (mesmo tsconfig, mesmos arquivos, mesmas declarações globais e
 * mesma resolução de módulos) e calcula diagnósticos de apenas um lote de arquivos.
 * O checker é liberado ao fim de cada filho, limitando o pico de memória.
 *
 * Cobertura (o que garante equivalência com `tsc --noEmit`):
 *  - inventário único de todos os arquivos do programa, ordenado de forma estável;
 *  - todos os arquivos não-declaração são divididos em lotes; os arquivos `.d.ts`
 *    entram no lote 0 (com skipLibCheck o checker os ignora, como o tsc);
 *  - diagnósticos sintáticos + semânticos de cada arquivo do lote;
 *  - diagnósticos de opções/config no lote 0;
 *  - diagnósticos GLOBAIS coletados em TODOS os lotes (o checker pode produzi-los
 *    durante a checagem de qualquer arquivo) e deduplicados pelo processo-pai;
 *  - o pai soma os arquivos checados por cada lote e FALHA se a soma não for igual
 *    ao inventário (nenhum arquivo fica de fora silenciosamente);
 *  - lote morto por memória é repetido inteiro em duas metades (nunca é "pulado").
 *
 * Orçamento: TYPECHECK_BATCH_HEAP_MB (padrão 4608) e TYPECHECK_BATCH_SIZE (padrão 360).
 */

import { spawnSync } from "node:child_process"
import path from "node:path"
import { fileURLToPath } from "node:url"
import ts from "typescript"

const script = fileURLToPath(import.meta.url)
const cwd = process.cwd()
const batchSize = positiveInt(process.env.TYPECHECK_BATCH_SIZE, 360)
const heapMb = positiveInt(process.env.TYPECHECK_BATCH_HEAP_MB, 4608)
const GLOBAL_MARK = "@@TS_GLOBAL@@"
const CHECKED_MARK = "@@TS_CHECKED@@"

function positiveInt(raw, fallback) {
  const n = Number(raw)
  return Number.isSafeInteger(n) && n > 0 ? n : fallback
}

const diagnosticHost = {
  getCanonicalFileName: (name) => name,
  getCurrentDirectory: () => cwd,
  getNewLine: () => ts.sys.newLine,
}

const format = (diagnostics) => ts.formatDiagnostics(diagnostics, diagnosticHost)

function createProgram(args) {
  const command = ts.parseCommandLine(args)
  const project = command.options.project
  const configPath = project
    ? path.resolve(cwd, ts.sys.directoryExists(project) ? path.join(project, "tsconfig.json") : project)
    : ts.findConfigFile(cwd, ts.sys.fileExists)
  if (!configPath) throw new Error("tsconfig.json não encontrado.")
  const config = ts.readConfigFile(configPath, ts.sys.readFile)
  const parsed = ts.parseJsonConfigFileContent(config.config, ts.sys, path.dirname(configPath), {
    ...command.options, incremental: false, noEmit: true,
  }, configPath)
  const diagnostics = [...command.errors, ...(config.error ? [config.error] : []), ...parsed.errors]
  if (diagnostics.length) {
    process.stderr.write(format(diagnostics))
    process.exit(1)
  }
  return ts.createProgram({
    rootNames: parsed.fileNames,
    options: parsed.options,
    projectReferences: parsed.projectReferences,
    configFileParsingDiagnostics: ts.getConfigFileParsingDiagnostics(parsed),
  })
}

/** Inventário estável: [declarações..., implementação ordenadas]. */
function inventory(program) {
  const byName = (a, b) => a.fileName.localeCompare(b.fileName, "en")
  const all = program.getSourceFiles().slice()
  const declarations = all.filter((f) => f.isDeclarationFile).sort(byName)
  const implementations = all.filter((f) => !f.isDeclarationFile).sort(byName)
  return { declarations, implementations, total: all.length }
}

function runChild(args, capture) {
  return spawnSync(process.execPath, [`--max-old-space-size=${heapMb}`, script, ...args], {
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit",
  })
}

const globals = new Set()
let checkedTotal = 0

function absorb(stdout) {
  for (const line of (stdout ?? "").split(/\r?\n/)) {
    if (line.startsWith(GLOBAL_MARK)) globals.add(JSON.parse(line.slice(GLOBAL_MARK.length)))
    else if (line.startsWith(CHECKED_MARK)) checkedTotal += Number(line.slice(CHECKED_MARK.length))
    else if (line) console.log(line)
  }
}

function runBatch(first, end, args) {
  const result = runChild(["--internal-diagnostics", String(first), String(end), ...args], true)
  if (result.status === 0 || result.status === 1) {
    absorb(result.stdout)
    return result.status === 0
  }
  if (result.error || end - first < 2) {
    throw result.error ?? new Error(`TypeScript interrompido no lote ${first + 1}–${end} (status ${result.status}, sinal ${result.signal}).`)
  }
  // Processo encerrado (ex.: limite de heap) não concluiu o lote: repete-o INTEIRO em duas metades.
  const midpoint = Math.floor((first + end) / 2)
  console.warn(`TypeScript interrompido no lote ${first + 1}–${end} (sinal ${result.signal ?? result.status}). Repetindo em dois lotes menores.`)
  const left = runBatch(first, midpoint, args)
  const right = runBatch(midpoint, end, args)
  return left && right
}

const [mode, start, end, ...workerArgs] = process.argv.slice(2)

if (mode === "--internal-count") {
  const { implementations, declarations, total } = inventory(createProgram(process.argv.slice(3)))
  console.log(JSON.stringify({ implementations: implementations.length, declarations: declarations.length, total }))
} else if (mode === "--internal-diagnostics") {
  const program = createProgram(workerArgs)
  const { implementations, declarations } = inventory(program)
  const first = Number(start)
  const files = implementations.slice(first, Number(end))
  const diagnostics = []
  if (first === 0) {
    files.unshift(...declarations)
    diagnostics.push(...program.getConfigFileParsingDiagnostics(), ...program.getOptionsDiagnostics())
  }
  for (const source of files) {
    diagnostics.push(...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source))
  }
  // Globais só são completos depois de checar os arquivos do lote.
  const global = program.getGlobalDiagnostics()
  if (diagnostics.length) process.stderr.write(format(diagnostics))
  for (const d of global) console.log(GLOBAL_MARK + JSON.stringify(format([d])))
  console.log(CHECKED_MARK + files.length)
  console.log(`TypeScript lote ${first + 1}–${end} | ${files.length} arquivo(s) | ${diagnostics.length} diagnóstico(s)`)
  process.exitCode = diagnostics.length || global.length ? 1 : 0
} else {
  const args = process.argv.slice(2)
  const inv = runChild(["--internal-count", ...args], true)
  let counts
  try { counts = JSON.parse(inv.stdout?.trim() ?? "") } catch { counts = null }
  if (inv.status !== 0 || !counts || !Number.isSafeInteger(counts.implementations) || counts.implementations < 1) {
    throw inv.error ?? new Error("Inventário integral de arquivos TypeScript indisponível.")
  }
  console.log(`TypeScript integral: ${counts.total} arquivos (${counts.implementations} de implementação, ${counts.declarations} declarações) | lotes de ${batchSize} | heap ${heapMb} MB por lote`)
  let passed = true
  for (let first = 0; first < counts.implementations; first += batchSize) {
    if (!runBatch(first, Math.min(counts.implementations, first + batchSize), args)) passed = false
  }
  if (globals.size) {
    passed = false
    process.stderr.write([...globals].join(""))
  }
  if (checkedTotal !== counts.total) {
    console.error(`COBERTURA INCOMPLETA: ${checkedTotal} de ${counts.total} arquivos checados.`)
    passed = false
  }
  if (passed) console.log(`TYPECHECK_INTEGRAL_OK | ${checkedTotal}/${counts.total} arquivos | 0 diagnósticos`)
  else console.error(`TYPECHECK_INTEGRAL_FALHOU | ${checkedTotal}/${counts.total} arquivos checados`)
  process.exitCode = passed ? 0 : 1
}
