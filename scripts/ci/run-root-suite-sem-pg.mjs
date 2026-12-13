#!/usr/bin/env node
/**
 * FISCAL-XSD-SUITE-RAIZ-247-FIX-002 — suíte completa da raiz SEM as suítes que exigem PostgreSQL.
 *
 * Exclui exatamente os arquivos do MANIFESTO de `run-root-pg-suites.mjs` (que os roda contra bancos
 * descartáveis no workflow "Suítes PostgreSQL da raiz") — nada além disso. A trava de cobertura
 * roda aqui também: suíte nova com `BLOQUEIO_EXPLICITO_PG` fora do manifesto reprova antes do vitest.
 * Argumentos extras são repassados ao vitest.
 */
import { execFileSync, spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { MANIFESTO, verificarCobertura } from "./run-root-pg-suites.mjs"
import { FORA_DO_RUNNER, GRUPOS } from "./run-gestor-money-pg-suites.mjs"

const cobertura = verificarCobertura()
if (cobertura.ausentes.length || cobertura.foraDoManifesto.length) {
  console.error("COBERTURA_PG_INVALIDA", JSON.stringify(cobertura, null, 2))
  process.exit(2)
}
// Gestor Money: as suítes PG rodam em gestor-money-pg.yml (GRUPOS) ou à mão (FORA_DO_RUNNER) e as fixtures
// G006/G007 recusam destino não identificado. Trava de cobertura própria: toda suíte PG/integração versionada
// em test/gastos precisa estar em um dos dois, e todo arquivo listado precisa existir.
const gestorMoney = [...GRUPOS.flatMap((g) => g.arquivos), ...FORA_DO_RUNNER]
const gmVersionadas = execFileSync("git", ["ls-files", "test/gastos/*.postgres.test.ts", "test/gastos/*.integration.test.ts"])
  .toString().split("\n").filter(Boolean)
const gmCobertura = { foraDoManifesto: gmVersionadas.filter((f) => !gestorMoney.includes(f)), ausentes: gestorMoney.filter((f) => !existsSync(f)) }
if (gmCobertura.foraDoManifesto.length || gmCobertura.ausentes.length) {
  console.error("COBERTURA_PG_GESTOR_MONEY_INVALIDA", JSON.stringify(gmCobertura, null, 2))
  process.exit(2)
}
const excluir = [...new Set([...MANIFESTO.flatMap((g) => g.arquivos), ...gestorMoney])]
console.log(`Suíte da raiz sem PostgreSQL: ${excluir.length} suítes PG excluídas (rodam no workflow próprio).`)
const r = spawnSync(
  process.execPath,
  ["node_modules/vitest/vitest.mjs", "run", ...excluir.flatMap((f) => ["--exclude", f]), ...process.argv.slice(2)],
  { stdio: "inherit" },
)
process.exit(r.status ?? 1)
