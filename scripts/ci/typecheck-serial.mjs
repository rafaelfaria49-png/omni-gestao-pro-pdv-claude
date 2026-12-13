#!/usr/bin/env node

import { spawnSync } from "node:child_process"
import path from "node:path"
import { fileURLToPath } from "node:url"
import ts from "typescript"

const script = fileURLToPath(import.meta.url)
const cwd = process.cwd()
const batchSize = 360
const memoryBudget = "--max-old-space-size=4608"

const diagnosticHost = {
  getCanonicalFileName: (name) => name,
  getCurrentDirectory: () => cwd,
  getNewLine: () => ts.sys.newLine,
}

function report(diagnostics) {
  if (diagnostics.length) process.stderr.write(ts.formatDiagnostics(diagnostics, diagnosticHost))
}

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
    report(diagnostics)
    process.exit(1)
  }
  return ts.createProgram(parsed.fileNames, parsed.options)
}

function sourceFiles(program) {
  // Cada processo lê o programa inteiro para manter declarações globais e resolução de módulos.
  // A divisão determina apenas quais arquivos terão seus diagnósticos calculados neste processo.
  return program.getSourceFiles().slice().sort((left, right) => left.fileName.localeCompare(right.fileName, "en"))
}

function runChild(args, reportToConsole) {
  return spawnSync(process.execPath, [memoryBudget, script, ...args], {
    encoding: "utf8", stdio: reportToConsole ? "inherit" : ["ignore", "pipe", "inherit"],
  })
}

function runBatch(first, end, args) {
  const result = runChild(["--internal-diagnostics", String(first), String(end), ...args], true)
  if (result.status === 0) return true
  if (result.status === 1) return false
  if (result.error || end - first < 2) throw result.error ?? new Error(`TypeScript interrompido no lote ${first + 1}–${end}.`)
  // Um processo encerrado pelo limite de memória não concluiu diagnósticos. Divide e repete o lote inteiro.
  const midpoint = Math.floor((first + end) / 2)
  console.warn(`TypeScript interrompido no lote ${first + 1}–${end}. Repetindo em dois lotes menores.`)
  const left = runBatch(first, midpoint, args)
  const right = runBatch(midpoint, end, args)
  return left && right
}

const [mode, start, end, ...workerArgs] = process.argv.slice(2)
if (mode === "--internal-count") {
  const program = createProgram(process.argv.slice(3))
  console.log(sourceFiles(program).length)
} else if (mode === "--internal-diagnostics") {
  const program = createProgram(workerArgs)
  const files = sourceFiles(program).slice(Number(start), Number(end))
  const diagnostics = Number(start) === 0 ? [
    ...program.getOptionsDiagnostics(), ...program.getGlobalDiagnostics(),
  ] : []
  for (const source of files) {
    diagnostics.push(...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source))
  }
  report(diagnostics)
  console.log(`TypeScript ${Number(start) + 1}–${end} | ${diagnostics.length} diagnóstico(s)`)
  process.exitCode = diagnostics.length ? 1 : 0
} else {
  const args = process.argv.slice(2)
  const inventory = runChild(["--internal-count", ...args], false)
  const count = Number(inventory.stdout?.trim())
  if (inventory.status !== 0 || !Number.isSafeInteger(count) || count < 1) {
    throw inventory.error ?? new Error("Inventário integral de arquivos TypeScript indisponível.")
  }
  let passed = true
  for (let first = 0; first < count; first += batchSize) {
    if (!runBatch(first, Math.min(count, first + batchSize), args)) passed = false
  }
  if (passed) console.log(`TYPECHECK_INTEGRAL_OK | ${count} arquivos`)
  process.exitCode = passed ? 0 : 1
}
