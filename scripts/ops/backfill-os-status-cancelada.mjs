/**
 * OPS-V3-PRODUCT-CLOSURE-A3-001 · D-ENUM — backfill da coluna `status` das OS canceladas.
 *
 * Ordem de implantação (NUNCA pular etapas; Production só com autorização específica do Founder):
 *   1. migration aditiva aplicada (valor `Cancelada` no enum);
 *   2. código compatível no ar (cliente Prisma novo lê `Cancelada`) com a flag DESLIGADA;
 *   3. flag `OS_STATUS_CANCELADA_COLUNA=1` ligada (novos cancelamentos gravam `Cancelada`);
 *   4. este backfill (histórico).
 *
 * Uso:
 *   node scripts/ops/backfill-os-status-cancelada.mjs                       → dry-run (só conta)
 *   node scripts/ops/backfill-os-status-cancelada.mjs --apply               → Aberto → Cancelada
 *   node scripts/ops/backfill-os-status-cancelada.mjs --rollback            → Cancelada → Aberto
 *   opções: --store=<storeId>  --lote=<n>
 * `--apply` exige OS_STATUS_CANCELADA_COLUNA=1 no ambiente do operador (confirma a etapa 3);
 * `--rollback` exige a flag DESLIGADA. Conexão pela política de datasource NÃO-produtiva.
 *
 * PRODUCTION: este CLI recusa Production (scriptDatasource). Rodar em Production exige um
 * procedimento próprio, autorizado pelo Founder, com o mesmo núcleo (`os-status-cancelada-core.mjs`).
 * ATENÇÃO (rollback de deploy): depois que existir QUALQUER linha `Cancelada`, um build ANTERIOR a esta
 * PR (Vercel instant rollback/promote, worker com cliente Prisma antigo) falha ao ler essas OS. Antes de
 * voltar o código para trás: desligar a flag e rodar `--rollback` até zerar as linhas `Cancelada`.
 */
import { PrismaClient } from "../../generated/prisma/index.js";
import { scriptDatasource } from "../prisma-datasource.mjs";
import { executarBackfillCancelada } from "./os-status-cancelada-core.mjs";

const args = process.argv.slice(2);
const arg = (k) => args.find((a) => a.startsWith(`--${k}=`))?.split("=").slice(1).join("=");
const modo = args.includes("--rollback") ? "rollback" : args.includes("--apply") ? "apply" : "dry-run";
const flag = process.env.OS_STATUS_CANCELADA_COLUNA === "1";

if (modo === "apply" && !flag) {
  console.error("[ABORT] --apply exige OS_STATUS_CANCELADA_COLUNA=1 (o código compatível precisa estar no ar com a flag ligada).");
  process.exit(1);
}
if (modo === "rollback" && flag) {
  console.error("[ABORT] --rollback exige a flag OS_STATUS_CANCELADA_COLUNA DESLIGADA (senão novos cancelamentos voltam a gravar Cancelada).");
  process.exit(1);
}

const prisma = new PrismaClient({ datasourceUrl: scriptDatasource() });
executarBackfillCancelada(prisma, { modo, storeId: arg("store"), lote: arg("lote") })
  .then((r) => {
    console.log(`[${r.modo.toUpperCase()}] candidatas=${r.candidatas} alteradas=${r.alteradas} lotes=${r.lotes} restantes=${r.restantes}`);
    // Linha travada por escrita concorrente (SKIP LOCKED) ou gravada durante a execução: NÃO concluído.
    if (r.modo !== "dry-run" && r.restantes > 0) {
      console.error(`[INCOMPLETO] restantes=${r.restantes}. Reexecute até restantes=0 (no rollback: só então volte o código).`);
      process.exitCode = 2;
    }
  })
  .catch((e) => {
    console.error(`[ERRO] ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
