# Comandos Exatos de Publicação e Ativação Piloto (Para Aprovação Humana)

**GOAL:** `OMNI-COMMERCIAL-GESTOR-MONEY-RELEASE-CI-002`  
**PR Consolidada (DRAFT):** `#421` (`codex/omni-commercial-gestor-money-release-readiness-001`)  
**Manifesto Canônico:** `MIGRATION_MANIFEST.json`  
**Plano NOBYPASSRLS:** `RUNTIME_NOBYPASSRLS_SECURITY_PLAN.md`  
**IMPORTANTE:** Nenhum comando abaixo foi executado em Production. Cada etapa exige autorização humana explícita.

---

## Etapa 1 — Preflight Read-Only ao Vivo em Production (antes de qualquer escrita)

Definir no ambiente do shell **apenas durante a sessão** (nunca commitar nem logar): `PROD_DIRECT_URL` (conexão direta porta 5432 de `omnigestao_prod`, `sslmode=require`).

```powershell
# 1.1 Conferir identidade, papel efetivo e ausência de objetos pendentes + P03 (estritamente READ ONLY)
$env:PGOPTIONS = "-c default_transaction_read_only=on -c statement_timeout=15000"
psql "$env:PROD_DIRECT_URL" -X -w -v ON_ERROR_STOP=1 -c "
BEGIN TRANSACTION READ ONLY;
SELECT current_database() AS db, current_user, current_setting('transaction_read_only') AS ro,
       (SELECT rolbypassrls FROM pg_roles WHERE rolname = current_user) AS bypassrls;
SELECT count(*) AS total_ledger,
       count(*) FILTER (WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL) AS ok_ledger,
       count(*) FILTER (WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL) AS falhas_ledger
FROM public._prisma_migrations;
SELECT
  to_regclass('public.financeiro_perfis') IS NOT NULL AS g001_presente,
  to_regclass('public.gastos') IS NOT NULL AS g004_presente,
  to_regclass('public.gm_assist_web_conversas') IS NOT NULL AS web_conv_presente,
  to_regclass('public.comercial_custos_lancamentos') IS NOT NULL AS comercial_presente,
  to_regclass('public.identificadores_produto') IS NOT NULL AS p03_presente;
ROLLBACK;"
# Esperado: db=omnigestao_prod, ro=on, total_ledger=31, ok_ledger=31, falhas_ledger=0,
# g001_presente=t, g004_presente=f, web_conv_presente=f, comercial_presente=f, p03_presente=f.
# Qualquer divergência => PARAR.

# 1.2 Validar por NOME + CHECKSUM SHA-256 + ESTADO contra MIGRATION_MANIFEST.json (não só contagem!)
@'
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const manifest = JSON.parse(fs.readFileSync("docs/ai-execution/_evidence/OMNI-COMMERCIAL-GESTOR-MONEY-RELEASE-READINESS-001/MIGRATION_MANIFEST.json", "utf8"));
const raw = execFileSync("psql", [process.env.PROD_DIRECT_URL, "-X", "-w", "-q", "-tA", "-v", "ON_ERROR_STOP=1", "-c",
  "BEGIN TRANSACTION READ ONLY; SELECT json_agg(row_to_json(t) ORDER BY migration_name)::text FROM (SELECT migration_name, checksum, finished_at, rolled_back_at, applied_steps_count FROM public._prisma_migrations) t; ROLLBACK;"
], { env: { ...process.env, PGOPTIONS: "-c default_transaction_read_only=on -c statement_timeout=15000" }, encoding: "utf8" }).trim();
const live = JSON.parse(raw);
const liveMap = new Map(live.map(r => [r.migration_name, r]));
const expected = manifest.expected_pre_release_ledger.entries;
if (live.length !== expected.length) throw new Error(`Count mismatch: live=${live.length} expected=${expected.length}`);
for (const e of expected) {
  const row = liveMap.get(e.migration_name);
  if (!row) throw new Error(`Missing in live: ${e.migration_name}`);
  if (!row.finished_at || row.rolled_back_at) throw new Error(`Bad state: ${e.migration_name}`);
  if (row.checksum !== e.expected_checksum) throw new Error(`Checksum mismatch: ${e.migration_name}`);
}
for (const ex of manifest.excluded_migrations) {
  if (liveMap.has(ex.migration_name)) throw new Error(`Excluded migration present: ${ex.migration_name}`);
}
for (const p of manifest.pending_release_migrations_ordered) {
  if (liveMap.has(p.migration_name)) throw new Error(`Pending migration already applied: ${p.migration_name}`);
}
console.log("PREFLIGHT_LEDGER_EXACT_MATCH_OK (31/31 names+sha256+state, 0 excluded, 11 pending absent)");
'@ | node -

# Limpar PGOPTIONS read-only da sessão ao concluir o preflight (evita bloquear escritas autorizadas nas etapas seguintes)
Remove-Item Env:PGOPTIONS -ErrorAction SilentlyContinue
```

---

## Etapa 2 — Snapshot PITR (Neon) + Backup Cifrado (Janela sem Movimento)

1. No Console Neon (projeto `dry-mouse-36002471`, branch `br-muddy-meadow-ac7ah2wl`): criar **branch snapshot** `pre-release-gm-comercial-2026-12-01` (ponto PITR explícito).
2. Executar dump lógico fora do repositório (`C:\Projetos\backups\release-gm-comercial-2026-12-01\`) com `pg_dump --format=custom`, gerar `SHA256SUMS` e testar leitura com `pg_restore --list`.

---

## Etapa 3 — Aplicação Curada das 11 Migrations (PROIBIDO `migrate deploy` Global)

Executar a partir da worktree no commit final da PR `#421` (nunca usar `prisma/migrations/` diretamente, pois puxaria `20261116090000_identificadores_etiquetas_p03`):

```powershell
# Montar diretório curado temporário fora do repo contendo:
# - as 31 migrations já aplicadas (bytes exatos do checksum de Production)
# - aplicar UMA POR VEZ apenas as 11 migrations de MIGRATION_MANIFEST.json (excluindo P03!)
@'
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");

const sha256 = (b) => crypto.createHash("sha256").update(b).digest("hex");
const manifest = JSON.parse(fs.readFileSync("docs/ai-execution/_evidence/OMNI-COMMERCIAL-GESTOR-MONEY-RELEASE-READINESS-001/MIGRATION_MANIFEST.json", "utf8"));
const stage = fs.mkdtempSync(path.join(os.tmpdir(), "omni-curated-release-"));
const migDir = path.join(stage, "migrations");
fs.mkdirSync(migDir, { recursive: true });
fs.writeFileSync(path.join(stage, "schema.prisma"), "datasource db {\n  provider = \"postgresql\"\n  url = env(\"PROD_DIRECT_URL\")\n  directUrl = env(\"PROD_DIRECT_URL\")\n}\n");
fs.writeFileSync(path.join(migDir, "migration_lock.toml"), "provider = \"postgresql\"\n");

function stageOne(name, expectedSha) {
  let bytes = execFileSync("git", ["show", `HEAD:prisma/migrations/${name}/migration.sql`]);
  if (sha256(bytes) !== expectedSha) {
    const crlf = Buffer.from(bytes.toString("utf8").replace(/\r?\n/g, "\r\n"));
    if (sha256(crlf) !== expectedSha) throw new Error(`SHA mismatch staging ${name}`);
    bytes = crlf;
  }
  const dir = path.join(migDir, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "migration.sql"), bytes);
}

for (const e of manifest.expected_pre_release_ledger.entries) stageOne(e.migration_name, e.expected_checksum);

for (const p of manifest.pending_release_migrations_ordered) {
  stageOne(p.migration_name, p.expected_checksum_lf);
  console.log(`[${p.order}/11] Applying ${p.migration_name} ...`);
  execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy", "--schema", path.join(stage, "schema.prisma")], {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: process.env.PROD_DIRECT_URL, DIRECT_URL: process.env.PROD_DIRECT_URL }
  });
}
console.log("ALL_11_CURATED_MIGRATIONS_APPLIED_OK. Stage:", stage);
'@ | node -
```

- **Em caso de `lock_timeout` (P3009):** conferir `_prisma_migrations WHERE finished_at IS NULL`, rodar `npx prisma migrate resolve --rolled-back <migration_name> --schema <stage>/schema.prisma`, aguardar cessar contenção e repetir o passo daquela migration.
- **Pós-checagem obrigatória (por nome + SHA-256 + estado):** verificar todas as **42 migrations** (31 anteriores + 11 novas) com `finished_at IS NOT NULL AND rolled_back_at IS NULL`, checksum exato do `MIGRATION_MANIFEST.json`, `20261116090000_identificadores_etiquetas_p03` **AUSENTE**, e catálogo = `27` tabelas RLS / `38` policies / `72` triggers.

---

## Etapa 4 — Publicação do Código (Merge da PR `#421` com Flags OFF)

Somente após **Etapa 3 = 100% VERIFICADA**:

```bash
# 4.1 Marcar PR #421 pronta para revisão e mergear na main (preservando histórico ou merge commit)
gh pr ready 421 --repo rafaelfaria49-png/omni-gestao-pro-pdv-claude
gh pr merge 421 --merge --repo rafaelfaria49-png/omni-gestao-pro-pdv-claude
```

1. Acompanhar o deploy Production na Vercel (`omni-gestao-pro`): confirmar `MIGRATION_SKIPPED`, `Compiled successfully`, `PROXY_PRISMA_ARTIFACT_VERIFIED` e `Ready`.
2. Smoke read-only em Production (flags OFF):
   - `GET /api/gestor-money/status` → `moduleEnabled: false`, `state: "MODULE_DISABLED"`
   - `POST /api/gestor-money/operacoes` → `404` (`module_disabled`)
   - `GET /api/stores`, `/dashboard/pdv`, `/dashboard/financeiro`, `/dashboard/operacoes-v4-preview`, `/dashboard/cadastros-v2` → sem erro `500` nem regressão.

---

## Etapa 5 — Troca para Runtime Não-Dono `omni_runtime_v2` (`NOBYPASSRLS`)

Executar o roteiro completo de [RUNTIME_NOBYPASSRLS_SECURITY_PLAN.md](./RUNTIME_NOBYPASSRLS_SECURITY_PLAN.md):
1. Ensaiar em branch clone Neon.
2. Aplicar os grants mínimos (§2.2) em `omnigestao_prod`.
3. Validar as sondas negativas de RLS (§3) conectando como `omni_runtime_v2`.
4. Atualizar `DATABASE_URL` na Vercel Production para `omni_runtime_v2` (pooler, `sslmode=require`), manter `DIRECT_URL` separado, fazer redeploy e executar a matriz de regressão (§5).

---

## Etapa 6 — Ativação Piloto Seletiva na RafaCell (`loja-1`)

Somente após **Etapas 3, 4 e 5 concluídas**:

1. **Provisionamento governado em `omnigestao_prod`** (apenas `loja-1` e proprietário):
   - Criar `FinanceiroPerfil` `EMPRESA` (`storeId = 'loja-1'`, `ativo = true`) + `PerfilMembro` (`revogadoEm = NULL`) para os usuários autorizados da `loja-1` (garantindo vínculo em `admin_user_stores`).
   - Criar `FinanceiroPerfil` `PESSOAL` (`ownerAdminUserId = <id_do_proprietario>`, `storeId = NULL`, `ativo = true`).
2. **Flags Vercel Production (`omni-gestao-pro`):**
   - `GESTOR_MONEY_ENABLED=true`
   - `GESTOR_MONEY_PILOT_STORE_IDS=loja-1`  *(mantém todas as demais lojas legadas 100% inalteradas!)*
   - **Manter DESLIGADAS/AUSENTES:** `GESTOR_MONEY_STORAGE_G003_ENABLED` (armazenamento permanente R2 bloqueado até prova de privacidade), `GESTOR_MONEY_WHATSAPP_GESTAO`, `GESTOR_MONEY_WHATSAPP_ENVIO_REAL`, `GESTOR_MONEY_INGRESS_DATABASE_URL`.
   - **Não contratar provedores de IA:** gestão manual e chat web textual funcionam 100% sem `OPENAI_API_KEY` (áudio G009 e OCR G010 respondem `503` honesto).
   - Disparar redeploy da Production.
3. **Capacidades comerciais (somente `loja-1`, em Configurações → Ramo e recursos):**
   - Ligar: `catalog.serializedDevices`, `sales.retroactive`, `commercial.refurbishment`, `commercial.historicalCost`, `commercial.osCosts` (e `commercial.implantationMode` somente se for registrar saldo inicial).
4. **Homologação assistida na RafaCell (`loja-1`) + verificação negativa na `loja-2`:**
   - Na `loja-1`: validar gestão manual, chat web textual, cadastro/venda de aparelhos, vendas retroativas, preparação/custos, custos/margem por OS e vínculo comercial ↔ Gestor Money.
   - Na `loja-2`: confirmar que Financeiro, PDV e Contas a Pagar seguem 100% no fluxo legado sem `403`.
