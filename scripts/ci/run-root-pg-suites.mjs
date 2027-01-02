#!/usr/bin/env node
/**
 * FISCAL-XSD-SUITE-RAIZ-247-FIX-002 — execução própria das suítes da raiz que EXIGEM PostgreSQL.
 *
 * Essas suítes falham de propósito sem banco (`BLOQUEIO_EXPLICITO_PG`: "ausência de ambiente é
 * impedimento, não aprovação"). Por isso a suíte da raiz sem banco (`npm run test:root:sem-pg`,
 * usada pelo job Container do Fiscal XSD) as exclui, e ESTE runner as roda contra bancos
 * descartáveis — nenhuma fica sem execução:
 *
 * 1. Trava de cobertura: todo arquivo de teste versionado que contém `BLOQUEIO_EXPLICITO_PG` precisa
 *    estar no MANIFESTO abaixo, e todo arquivo do manifesto precisa existir. Suíte PG nova sem
 *    entrada aqui faz o job falhar (nunca é excluída em silêncio).
 * 2. Um banco por grupo, recriado do zero. Os nomes seguem as travas dos próprios testes (ex.:
 *    FRG exige `ops_v4_frg_qa*`, 006/007 exigem `ops_v4_fluxo_00N_qa*`).
 * 3. Schema: `aparelhos` usa o preparador oficial (baseline + migrations + drift zero, por causa dos
 *    CHECKs que não estão no datamodel); os demais recebem o datamodel vigente de
 *    `prisma/schema.prisma` (`migrate diff --from-empty`), como nos runs locais dessas trilhas.
 * 4. Cada grupo roda isolado (`--maxWorkers=1`); qualquer falha reprova o job ao final.
 *
 * Recusa host que não seja loopback. Nunca toca banco real.
 * Uso: PG_ADMIN_URL=postgresql://user:senha@127.0.0.1:5432/postgres node scripts/ci/run-root-pg-suites.mjs
 */
import { randomBytes } from "node:crypto"
import { execFileSync, spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { localFixtureDatasource } from "../../lib/db/datasource-policy.mjs"

const FLUXO = "OPS_V4_FLUXO_CURTO_TEST_DATABASE_URL"
const FRG = "OPS_V4_FRG_TEST_DATABASE_URL"

/** Manifesto: grupo → banco, variáveis que apontam para ele, preparo e arquivos. */
export const MANIFESTO = [
  {
    db: "ops_v4_fluxo_qa_ci",
    envs: [FLUXO],
    preparo: "datamodel",
    arquivos: [
      "test/ops-v4-fluxo-curto-002/garantia-pg.test.ts",
      "test/ops-v4-fluxo-curto-004/entrada-complementar.pg.test.ts",
      "test/ops-v4-fluxo-curto-005/proxima-acao.pg.test.ts",
      "lib/operacoes-v4/entrada-readback.integration.test.ts",
      "lib/operacoes-v3/workspace-actions.pg.test.ts",
    ],
  },
  // OPS-V3-PRODUCT-CLOSURE-A3-001 · D-CAIXA-1/2: Caixa recebe e entrega OS pelos writers oficiais (sem HUB Operações).
  { db: "ops_v3_a3_caixa_qa_ci", envs: ["OPS_V3_A3_CAIXA_TEST_DATABASE_URL"], preparo: "datamodel", arquivos: ["test/ops-v3-a3-caixa/caixa-os.pg.test.ts"] },
  // OMNI-SUPERVISOR-PIN-STRUCTURAL-SECURITY-004: supervisor individual (PIN próprio + vínculo por loja + transição do PIN global).
  { db: "supervisor_pin_004_qa_ci", envs: ["SUPERVISOR_PIN_004_TEST_DATABASE_URL"], preparo: "datamodel", arquivos: ["test/supervisor-pin-structural-004/supervisor-pin.pg.test.ts"] },
  { db: "ops_v4_fluxo_006_qa_ci", envs: [FLUXO], preparo: "datamodel", arquivos: ["test/ops-v4-fluxo-curto-006/retirada.pg.test.ts"] },
  { db: "ops_v4_fluxo_007_qa_ci", envs: [FLUXO], preparo: "datamodel", arquivos: ["test/ops-v4-fluxo-curto-007/retorno.pg.test.ts"] },
  // OPS-V3-PRODUCT-CLOSURE-A3-001 · D-ESTOQUE: movimentaEstoqueV3 explícito (sim/nao/ausente) pelos caminhos oficiais.
  { db: "ops_v3_a3_estoque_qa_ci", envs: ["OPS_V3_A3_ESTOQUE_TEST_DATABASE_URL"], preparo: "datamodel", arquivos: ["test/ops-v3-a3-estoque/movimenta-estoque.pg.test.ts"] },
  {
    db: "ops_v4_frg_qa_ci",
    envs: [FRG],
    preparo: "datamodel",
    arquivos: [
      "test/ops-v4-financeiro-retirada-garantia-001/projecao.pg.test.ts",
      "test/ops-v4-financeiro-retirada-garantia-002/recebimento-elegivel.pg.test.ts",
    ],
  },
  // OPS-V3-PRODUCT-CLOSURE-A3-001 · D-AR-CLIENTE: cliente idempotente por loja + operação; AR conclui pela entrega oficial.
  { db: "ops_v3_a3_ar_qa_ci", envs: ["OPS_V3_A3_AR_TEST_DATABASE_URL"], preparo: "datamodel", arquivos: ["test/ops-v3-a3-ar/ar-cliente-entrega.pg.test.ts"] },
  // OPS-V3-CRITICAL-INTEGRITY-HARDENING-A1-001: saga do Atendimento Rápido, RBAC financeiro, patch genérico.
  { db: "ops_v3_a1_qa_ci", envs: ["OPS_V3_A1_TEST_DATABASE_URL"], preparo: "datamodel", arquivos: ["test/ops-v3-critical-integrity-a1-001/integridade.pg.test.ts"] },
  // C6 · Central de Correção (BE-02..BE-05) sobre os serviços oficiais de Financeiro, Caixa e Estoque.
  { db: "ops_v3_c6_qa_ci", envs: ["OPS_V3_C6_TEST_DATABASE_URL"], preparo: "datamodel", arquivos: ["test/ops-v3-c6-central-correcao/central-correcao.pg.test.ts"] },
  // OPS-V3-FOUNDATION-COMPLETENESS-A2-001: entrega/cancelamento legados pelo contrato oficial, N02 autorizado, DTO de listagem, baixa de estoque.
  { db: "ops_v3_a2_qa_ci", envs: ["OPS_V3_A2_TEST_DATABASE_URL"], preparo: "datamodel", arquivos: ["test/ops-v3-foundation-a2-001/entrega-cancelamento.pg.test.ts"] },
  // OPS-V3-PRODUCT-CLOSURE-A3-001: corrida recusa do orçamento (HUB) × recebimento em lote do PDV no mesmo título.
  { db: "ops_v3_a3_qa_ci", envs: ["OPS_V3_A3_TEST_DATABASE_URL"], preparo: "datamodel", arquivos: ["test/ops-v3-product-closure-a3-001/recusa-x-recebimento-lote.pg.test.ts"] },
  { db: "aparelhos_pg_ci", envs: ["APARELHOS_TEST_DATABASE_URL"], preparo: "aparelhos", arquivos: ["test/aparelhos/aparelhos.pg.test.ts", "test/aparelhos/imei-opcional.pg.test.ts"] },
  // OMNI-PDV-DOCUMENTOS-WHATSAPP-001: central de documentos (PDF/WhatsApp) sem efeito em estoque/caixa/financeiro/garantia.
  { db: "vendas_documentos_pg_ci", envs: ["APARELHOS_TEST_DATABASE_URL"], preparo: "aparelhos", arquivos: ["test/vendas-documentos/documentos-whatsapp.pg.test.ts"] },
  // OMNI-COMMERCIAL-ENTERPRISE-EVOLUTION-001: custos comerciais, preparação, implantação, brindes e retroativa.
  { db: "comercial_pg_ci", envs: ["APARELHOS_TEST_DATABASE_URL"], preparo: "aparelhos", arquivos: ["test/comercial/comercial.pg.test.ts", "test/comercial/negociacao.pg.test.ts", "test/comercial/cadastro-rapido.pg.test.ts", "test/comercial/os-aquisicao.pg.test.ts", "test/comercial/os-custos.pg.test.ts"] },
  // Compatibilidade com o banco ANTERIOR à migration comercial (o teste aplica o down.sql no banco próprio).
  // Upgrade de banco legado (schema da base + dados) → migrations da branch, recursos desligados; o teste recria o schema.
  { db: "comercial_legacy_upgrade_ci", envs: ["COMERCIAL_LEGACY_DATABASE_URL"], preparo: "datamodel", arquivos: ["test/comercial/legacy-upgrade.pg.test.ts"] },
  // OPS-V3-PRODUCT-CLOSURE-A3-001 · P-4: leitura da OS (getOrdem) não grava garantia; status efetivo calculado.
  { db: "ops_v3_a3_garantia_qa_ci", envs: ["OPS_V3_A3_GARANTIA_TEST_DATABASE_URL"], preparo: "datamodel", arquivos: ["test/ops-v3-a3-garantia/leitura-pura.pg.test.ts"] },
  { db: "comercial_pre_migration_ci", envs: ["APARELHOS_TEST_DATABASE_URL", "COMERCIAL_PRE_MIGRATION_DATABASE_URL"], preparo: "aparelhos", arquivos: ["test/comercial/pre-migration.pg.test.ts"] },
  // OMNI-PDV-TROCAS-…-P1-002: troca atômica, regularização, a prazo/carnê, fechamento × devolução.
  { db: "pdv_trocas_qa_ci", envs: ["TROCAS_PG_URL"], preparo: "datamodel", arquivos: ["lib/pdv/trocas/troca-service.pg.test.ts"] },
  // OPS-V3-PRODUCT-CLOSURE-A3-001 · D-ENUM: `Cancelada` na coluna (migration aditiva, flag, leitores, backfill/rollback).
  { db: "ops_v3_a3_enum_qa_ci", envs: ["OPS_V3_A3_ENUM_TEST_DATABASE_URL"], preparo: "datamodel", arquivos: ["test/ops-v3-a3-enum/cancelada.pg.test.ts"] },
  // OMNI-GESTOR-MONEY-LEGACY-COMPATIBILITY-FINAL-004: gatilho G002 venda × título com legado cruzado.
  // Preparo "aparelhos" = migrations REAIS (os gatilhos não estão no datamodel).
  { db: "omni_stock_position_ci", envs: ["STOCK_POSITION_TEST_DATABASE_URL"], preparo: "stock-position", arquivos: ["test/estoque/stock-position.pg.test.ts"] },
  { db: "omni_stock_position_atomicci", envs: ["STOCK_POSITION_TEST_DATABASE_URL"], preparo: "stock-atomic", arquivos: ["test/estoque/stock-atomic-holds.pg.test.ts"] },
  // MARKETPLACE-MELI-M01-CLOSURE-M02-FOUNDATION-002: importação paginada, sugestões, vínculos e isolamento.
  // Preparo "aparelhos" = migrations REAIS (prova a migration M02 com drift zero).
  { db: "omni_meli_lifecycle_ci", envs: ["MELI_LIFECYCLE_TEST_DATABASE_URL"], preparo: "meli-lifecycle", arquivos: ["test/marketplace/meli-commercial.pg.test.ts"] },
  { db: "omni_stock_position_meliparityci", envs: ["STOCK_POSITION_TEST_DATABASE_URL", "MELI_LIFECYCLE_TEST_DATABASE_URL"], preparo: "meli-parity", arquivos: ["test/marketplace/meli-lifecycle.pg.test.ts", "test/marketplace/meli-commercial.pg.test.ts"] },
  { db: "marketplace_meli_m02_ci", envs: ["APARELHOS_TEST_DATABASE_URL"], preparo: "aparelhos", arquivos: ["test/marketplace/meli-m02.pg.test.ts"] },
  { db: "gastos_venda_titulo_legado_ci", envs: ["APARELHOS_TEST_DATABASE_URL", "GASTOS_LEGADO_PG_URL"], preparo: "aparelhos", arquivos: ["test/gastos/venda-titulo-legado.pg.test.ts"] },
  // OPS-V3-PRODUCT-CLOSURE-A3-001 · P-2: GET das rotas REST legadas de OS sem senha/credenciais/imagens.
  { db: "ops_v3_a3_rest_qa_ci", envs: ["OPS_V3_A3_REST_TEST_DATABASE_URL"], preparo: "datamodel", arquivos: ["test/ops-v3-a3-rest/rotas-legadas-dto.pg.test.ts"] },
  // OPS-V3-PREMIUM-PRODUCTION-POLISH-001: regra canônica da garantia na abertura (servidor × cadastro real).
  { db: "ops_v3_polish_qa_ci", envs: ["OPS_V3_POLISH_TEST_DATABASE_URL"], preparo: "datamodel", arquivos: ["test/ops-v3-production-polish-001/garantia-abertura.pg.test.ts"] },
  // OMNI-OPERACOES-ORCAMENTO-RAPIDO-PREMIUM-001: orçamento direto (complementares/alternativas, garantia CDC, versões, custos, aprovação sem entrada, conversão idempotente).
  { db: "ops_v3_orc_prem_qa_ci", envs: ["OPS_V3_ORC_PREMIUM_TEST_DATABASE_URL"], preparo: "datamodel", arquivos: ["test/ops-v3-orcamento-rapido-premium/orcamento-rapido.pg.test.ts"] },
  // OMNI-OPERACOES-V3-RECEBIMENTO-SEGURO-P0-001: padrão Receber na retirada, confirmação explícita na abertura, sinal/misto/crediário, estorno, estoque e isolamento.
  { db: "ops_v3_rec_seg_qa_ci", envs: ["OPS_V3_REC_SEG_TEST_DATABASE_URL"], preparo: "datamodel", arquivos: ["test/ops-v3-recebimento-seguro-p0/recebimento-seguro.pg.test.ts"] },
  { db: "caixa_sessao_b2_qa_ci", envs: ["CAIXA_SESSAO_B2_TEST_DATABASE_URL"], preparo: "datamodel", arquivos: ["test/caixa-sessao-b2/sessao-posse.pg.test.ts"] },
  // TABELA-TELAS-001: preços de telas por loja; a suíte reaplica a migration real (down + up) sobre o datamodel.
  { db: "tabela_telas_ci", envs: ["TELAS_TEST_DATABASE_URL"], preparo: "datamodel", arquivos: ["test/telas/telas.pg.test.ts"] },
  // MARKETING-ETAPA-1: ideias tiradas do estoque real, marca sem apagar ajustes do PDV, limite de fotos com IA e isolamento por loja.
  { db: "marketing_estudio_ci", envs: ["MARKETING_TEST_DATABASE_URL"], preparo: "datamodel", arquivos: ["test/marketing/estudio.pg.test.ts"] },
  // OMNI-LOYALTY GOAL 003 · C2/C3/C4-C8: carteira, ledger append-only, campanhas, fila, PDV, OS e reconciliação.
  // Preparo "aparelhos" = migrations REAIS (CHECKs e gatilhos do Clube não estão no datamodel). Banco loyalty_* exigido pela fixture.
  { db: "loyalty_pg_ci", envs: ["APARELHOS_TEST_DATABASE_URL", "LOYALTY_TEST_DATABASE_URL"], preparo: "aparelhos", arquivos: ["test/loyalty/c2-carteira.pg.test.ts", "test/loyalty/c3-fila.pg.test.ts", "test/loyalty/c4-c9-integration.pg.test.ts", "test/loyalty/c4-c8-core-integration.pg.test.ts", "test/loyalty/goal004-audit-hardening.pg.test.ts"] },
]

const npx = process.platform === "win32" ? "npx.cmd" : "npx"

function exigirAdminLocal() {
  const raw = (process.env.PG_ADMIN_URL ?? "").trim()
  if (!raw) throw new Error("BLOQUEIO_EXPLICITO_PG: defina PG_ADMIN_URL (PostgreSQL descartável, banco de manutenção).")
  const url = new URL(localFixtureDatasource(raw))
  if (url.hostname === "localhost") url.hostname = "127.0.0.1"
  return url
}

/** Arquivos de teste versionados que travam sem banco — todos precisam estar no manifesto. */
export function verificarCobertura(manifesto = MANIFESTO) {
  const listados = new Set(manifesto.flatMap((g) => g.arquivos))
  const ausentes = [...listados].filter((f) => !existsSync(f))
  const versionados = execFileSync("git", ["ls-files", "*.test.ts", "*.test.tsx", "*.spec.ts"]).toString().split("\n").filter(Boolean)
  const exigemPg = versionados.filter((f) => readFileSync(f, "utf8").includes("BLOQUEIO_EXPLICITO_PG"))
  const foraDoManifesto = exigemPg.filter((f) => !listados.has(f))
  return { exigemPg, ausentes, foraDoManifesto }
}

function urlDoBanco(admin, db) {
  const u = new URL(admin.href)
  u.pathname = `/${db}`
  return u.href
}

function sql(admin, comando) {
  // libpq environment defaults and psql startup files can otherwise replace
  // the validated destination or execute an additional connection command.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^PG/i.test(key)))
  const host = admin.hostname.replace(/^\[|\]$/g, "")
  Object.assign(env, {
    PGHOST: host,
    PGHOSTADDR: host,
    PGPORT: admin.port || "5432",
    PGUSER: decodeURIComponent(admin.username),
    PGPASSWORD: decodeURIComponent(admin.password),
    PGDATABASE: decodeURIComponent(admin.pathname.slice(1)),
    PGSSLMODE: admin.searchParams.get("sslmode") ?? "prefer",
    PGCONNECT_TIMEOUT: admin.searchParams.get("connect_timeout") ?? "10",
  })
  // CREATE/DROP DATABASE não rodam em transação: um comando por execução.
  const r = spawnSync(process.env.PSQL || "psql", ["-X", "-w", "-v", "ON_ERROR_STOP=1", "-qAtc", comando], {
    env,
    stdio: ["ignore", "inherit", "inherit"],
  })
  if (r.status !== 0) throw new Error(`psql falhou: ${comando}`)
}

function prisma(args, env) {
  execFileSync(npx, ["prisma", ...args], { env: { ...process.env, ...env }, stdio: ["ignore", "inherit", "inherit"], shell: process.platform === "win32" })
}

function main() {
  const admin = exigirAdminLocal()
  const cobertura = verificarCobertura()
  if (cobertura.ausentes.length || cobertura.foraDoManifesto.length) {
    console.error("COBERTURA_PG_INVALIDA", JSON.stringify(cobertura, null, 2))
    process.exit(2)
  }
  console.log(`COBERTURA_PG_OK: ${cobertura.exigemPg.length} suítes com BLOQUEIO_EXPLICITO_PG, todas no manifesto.`)

  const tmp = mkdtempSync(join(tmpdir(), "root-pg-"))
  const falhas = []
  try {
    const datamodel = join(tmp, "datamodel.sql")
    writeFileSync(datamodel, execFileSync(npx, ["prisma", "migrate", "diff", "--from-empty", "--to-schema-datamodel", "prisma/schema.prisma", "--script"], { shell: process.platform === "win32" }))
    for (const grupo of MANIFESTO) {
      const url = urlDoBanco(admin, grupo.db)
      console.log(`\n=== ${grupo.db} (${grupo.arquivos.length} arquivo(s))`)
      sql(admin, `DROP DATABASE IF EXISTS ${grupo.db} WITH (FORCE)`)
      sql(admin, `CREATE DATABASE ${grupo.db}`)
      const env = { DATABASE_URL: url, DIRECT_URL: url, ...Object.fromEntries(grupo.envs.map((k) => [k, url])) }
      if (grupo.preparo === "aparelhos") {
        execFileSync(process.execPath, ["scripts/aparelhos/prepare-pg.mjs"], { env: { ...process.env, ...env }, stdio: ["ignore", "inherit", "inherit"] })
      } else {
        prisma(["db", "execute", "--schema", "prisma/schema.prisma", "--file", datamodel], env)
        if (["stock-position", "stock-atomic", "meli-lifecycle", "meli-parity"].includes(grupo.preparo)) {
          if (grupo.preparo !== "meli-lifecycle") {
            const token = randomBytes(16).toString("hex")
            sql(admin, `ALTER DATABASE ${grupo.db} SET "omni.stock_position_fixture" TO '${token}'`)
            env.STOCK_POSITION_FIXTURE_TOKEN = token
            env.STOCK_ATOMIC_HOLDS_LAB = grupo.preparo === "stock-position" ? "0" : "1"
          }
          const lifecycle = "prisma/migrations/20261212100000_marketplace_meli_lifecycle"
          const commercial = "prisma/migrations/20261212170000_marketplace_meli_commercial"
          const foundation = "prisma/migrations/20261213103000_omni_stock_position_foundation"
          const atomic = "prisma/migrations/20261213113000_omni_stock_atomic_holds"
          const parity = "prisma/migrations/20261213123000_omni_meli_stock_shadow_parity"
          const migrations = [lifecycle, commercial, foundation, atomic, parity]
          const execute = (folder, file) => prisma(["db", "execute", "--schema", "prisma/schema.prisma", "--file", join(folder, file)], env)
          // Em um datamodel vazio, a FK do Marketplace pode escolher o índice de depósito da fundação.
          const teardown = [parity, commercial, lifecycle, atomic, foundation]
          for (const migration of teardown) execute(migration, "down.sql")
          for (const migration of migrations) execute(migration, "migration.sql")
          for (const migration of grupo.preparo === "stock-atomic" ? migrations.slice(-2).reverse() : migrations.slice(-1)) {
            execute(migration, "down.sql")
          }
          for (const migration of grupo.preparo === "stock-atomic" ? migrations.slice(-2) : migrations.slice(-1)) {
            execute(migration, "migration.sql")
          }
          prisma(["migrate", "diff", "--from-url", url, "--to-schema-datamodel", "prisma/schema.prisma", "--exit-code"], env)
          console.log("STOCK_MARKETPLACE_MIGRATION_DRIFT_ZERO")
        }
      }
      const childEnv = { ...process.env, ...env }
      if (["stock-position", "stock-atomic", "meli-parity"].includes(grupo.preparo)) {
        // O laboratório de estoque recusa QUALQUER marcador VERCEL* (lab-env.mjs). O workflow
        // declara VERCEL=0/VERCEL_ENV=development para as demais suítes; aqui o banco é
        // descartável no loopback, então os marcadores saem só do processo destas suítes.
        for (const k of Object.keys(childEnv)) if (/^(NEXT_PUBLIC_)?VERCEL(_|$)/.test(k)) delete childEnv[k]
      }
      const r = spawnSync(process.execPath, ["node_modules/vitest/vitest.mjs", "run", ...grupo.arquivos, "--maxWorkers=1",
          "--testTimeout=" + (grupo.preparo === "stock-atomic" ? "180000" : "120000"), "--hookTimeout=120000"], {
        env: childEnv,
        stdio: "inherit",
      })
      if (r.status !== 0) {
        falhas.push(grupo.db)
      } else if (grupo.preparo === "meli-parity") {
        const populatedRollback = "prisma/migrations/20261213123000_omni_meli_stock_shadow_parity/down.sql"
        const rollback = spawnSync(npx, ["prisma", "db", "execute", "--schema", "prisma/schema.prisma", "--file", populatedRollback], {
          env: { ...process.env, ...env }, encoding: "utf8", shell: process.platform === "win32",
        })
        if (rollback.status === 0 || !rollback.stderr?.includes("stock_meli_parity_rollback_has_evidence")) {
          console.error("STOCK_MARKETPLACE_POPULATED_ROLLBACK_INVALID")
          falhas.push(grupo.db)
        } else {
          console.log("STOCK_MARKETPLACE_POPULATED_ROLLBACK_REFUSED")
        }
      }
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
  if (falhas.length) {
    console.error(`\nSUITES_PG_FALHARAM: ${falhas.join(", ")}`)
    process.exit(1)
  }
  console.log("\nSUITES_PG_OK")
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("run-root-pg-suites.mjs")) main()
