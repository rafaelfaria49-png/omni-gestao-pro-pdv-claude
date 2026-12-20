# OMNI LOYALTY — Runbook de Publicação, Banco (Neon), Piloto Clube RafaCell & Homologação Física

> **Status:** Versão candidata consolidada (`release/omni-loyalty-stock-consolidated`).
> **Gates obrigatórios abertos:** autorização explícita do Founder para merge na `main`, janela controlada de migrations, homologação física (Android / iPhone / Desktop Windows / térmica 80mm), confirmação comercial do piloto Clube RafaCell e parecer contábil/fiscal **D1** para resgate real.

---

## 0. Gate AWS / self-host (atualização de 20/12/2026)

**Esta seção prevalece sobre instruções históricas de deploy Vercel abaixo.** A PR #467 original
(HEAD `962709e`) é preservada. A reconciliação local parte da main `b8627c7f728e` (correção
de venda sem IMEI, infraestrutura self-host). Nenhum merge na main, deploy, ativação ou DDL
de produção está autorizado por esta atualização.

- **Hospedagem:** produção AWS São Paulo (`https://app.omnigestaopro.tech`); staging separado
  em Ohio. Node + Nginx + systemd, banco Neon; compilação GitHub Actions.
  A leitura de `/api/version` confirmou `b8627c7f728e` na AWS. Staging respondeu 401
  (protegido); versão e capacidade do host ainda precisam de conferência autorizada.
  Os relatos de operações indicam coexistência AWS/Vercel enquanto os caixas são transferidos.
  Não presumir que o cutover está encerrado; conferir antes da publicação.
- **Pipeline:** seguir [runbook self-host](../deploy/selfhost/PRODUCTION_RUNBOOK.md) e
  [migrations self-host](../deploy/selfhost/MIGRATIONS.md). Build/release nunca executa migrations.
  Não disparar preview Vercel, não mudar domínio ou contratar serviços. Verificar todos os
  projetos Git-linked e suas regras antes do push/PR. A branch
  `work/omni-loyalty-aws-reconcile-001` tem deploy automático desabilitado por
  `git.deploymentEnabled` em `vercel.json` (somente essa branch; main inalterada).
  Conferir que não houve build Vercel no push. Não contornar se surgir cobrança.
- **Bloqueio de banco:** `DB-MIGRATION-RECONCILIATION-001` permanece bloqueado no baseline.
  Não executar `prisma migrate deploy` indiscriminadamente, nem resolver histórico à força.
  A migration P03 anteriormente tolerada só pode continuar pendente com feature desligada;
  não adicionar as quatro migrations do Clube à lista de exceções para contornar o guard.
  Reconciliar histórico e checksums em ambiente descartável; ensaiar a aplicação seletiva
  das quatro migrations (§2.1) e o registro consistente no histórico. Obter autorização
  específica, janela dos caixas fechados, backup novo Neon + pg_dump verificado e ensaio
  de restauração antes de tocar produção. A leitura do Neon em 20/12 constatou ausência
  das tabelas `loyalty_*` e `stock_*`; o backup de 18/12 não substitui o backup da janela.
- **Runtime:** `OMNI_DEPLOY_PLATFORM=selfhost`, `OMNI_DEPLOY_ENV=preview|production`,
  `OMNI_PUBLIC_URL` oficial de cada ambiente (WebAuthn/CSRF). Nunca misturar marcadores Vercel.
  DEMO só por opt-in em ambiente não produtivo; proibida em produção. O laboratório atômico
  de estoque é recusado em todo self-host, mesmo com flag ou URL local.
- **Navegação:** `NEXT_PUBLIC_LOYALTY_HUB_NAV` é flag de compilação, não runtime. A opção
  manual `loyalty_hub_nav` do workflow `selfhost-linux-release` é false por padrão, e
  `RELEASE.json` registra `loyaltyHubNavEnabledAtBuild`. Em staging, solicitar true para
  homologar atalho; nunca reutilizar uma release de mesmo SHA com outra variante sem
  identificar o run e validar o checksum. Em produção, coordenar com a Vercel **somente
  enquanto houver caixas dependentes dela**; optar pela ativação real só após autorização.
- **Flags/restart:** inicialmente allowlist vazia, kill switch 1, resgate fiscal desligado,
  DEMO ausente e laboratório ausente. Alterações runtime só após reinício controlado do
  serviço systemd (não requerem rebuild). Confirmar rollback de release e flags, e capacidade
  (memória, disco, swap, carga, systemd, Nginx, espaço para release anterior) antes de instalar.
- **Homologação:** CI integral no novo SHA, release Linux GitHub Actions e staging com banco
  isolado; testar venda com/sem IMEI, cancelamento/devolução, PDV/OS, três temas/resoluções e
  teclado da matriz, autenticação habitual em conta autorizada de staging, portal/PIN/Passkey,
  RLS e rollback. Não utilizar credenciais da produção em staging nem publicar rotas sem login.
  Homologação física, parâmetros comerciais do piloto e D1 (resgate fiscal) permanecem pendentes.
- **Publicação:** só após CI, staging, capacidade, reconciliação do banco, backup, estado do
  cutover e autorização explícita. Não fazer merge da #467 original desatualizada. Na janela
  seguir estratégia atual de publicação, preservar versão dos caixas e validar `/api/version`,
  vendas, login, PIN e permissões. Ativação é gate separado do deploy (somente loja confirmada).

### 0.1 Plano final de publicação AWS (candidata da PR #474, 20/12/2026)

Ordem obrigatória. Cada passo só começa com o anterior verificado; nada disto foi executado.

1. **Pré-janela (sem tocar produção):** CI integral verde no SHA candidato; artefato
   `selfhost-linux-release` (production) do **mesmo SHA** após o merge; homologação em staging
   Ohio com branch Neon isolada (§0, Homologação); conferir em `/api/version` da AWS e da Vercel
   qual SHA atende os caixas e se a Vercel ainda serve algum caixa (o merge na `main` dispara o
   build Vercel de produção enquanto o projeto estiver ligado ao Git; decidir antes se ele deve
   acontecer).
2. **Preflight read-only (§2.1.2)** como `neondb_owner`, conexão direta: banco `omnigestao_prod`,
   `omni_runtime_v2` existente `f|f`, 0 linhas `loyalty_*`/`stock_*`, nenhuma migration com
   `finished_at` nulo, sem transação longa. Divergência = aborta.
3. **Backup da janela (§2.2):** branch Neon `backup-pre-loyalty-AAAAMMDD-HHMM` sem compute **e**
   `pg_dump --format=custom` verificado (`pg_restore --list` + SHA-256), fora do repositório.
   O backup de 18/12 não serve.
4. **Migrations antes do código.** O `schema_guard` do `omni-deploy` recusa release que conhece
   migration não aplicada; as 5 do Clube **não** entram em `OMNI_MIGRATIONS_ALLOWED_PENDING`
   (só a P03 continua lá). Com caixas fechados, da estação de operação, no checkout do SHA da
   release, usar **`scripts/selfhost/loyalty-migrations.sh`** com `OMNI_MIGRATION_DIRECT_URL`
   (owner, conexão direta):
   `check` (só leitura; exige exatamente P03 + as 5 pendentes) → `backup <arquivo>` →
   `OMNI_CONFIRM_LOYALTY_MIGRATIONS=apply-5 … apply` (cada migration em transação própria via
   psql, `lock_timeout=5s`, seguida de `prisma migrate resolve --applied`; ao fim exige que só a
   P03 reste) → `verify`. **Nunca `prisma migrate deploy`**: com a P03 pendente ele a aplicaria
   junto. Os avisos `there is already a transaction in progress` são esperados (os arquivos têm
   `BEGIN/COMMIT` próprios). São aditivas e nenhuma tem marcador `CONTRACT`.
   **Ensaio 20/12/2026** sobre `pg_dump` somente leitura da produção restaurado em PG 17.12
   descartável (`neondb_owner` com `BYPASSRLS`, como no Neon): o plano antigo de 4 migrations
   **falhava** — a FK de `stock_positions` exige o índice único
   `vestuario_variantes_id_storeId_produtoId_key`, criado só pela P03. Corrigido com a migration
   `20261213100000_stock_variant_scope_key` (índice `IF NOT EXISTS`, no-op onde a P03 existe) e
   `IF NOT EXISTS` no mesmo índice da P03 (que continua aplicável depois; provado). Resultado do
   ensaio: SQL das 5 em < 1,2 s, `verify` = 30 tabelas com RLS, 30 policies, 3 cercas legadas,
   0 coortes; `UPDATE` legado de estoque passou; o `prisma migrate deploy` tolera o checksum
   novo da P03 onde ela já estava aplicada.
5. **Verificação pós-DDL (§2.3):** `loyalty-migrations.sh verify` — 22 `loyalty_*` + 8 `stock_*`
   com 0 linhas, RLS + policy `omni_runtime_access`. Na AWS São Paulo o runtime conecta como
   `neondb_owner` (dono das tabelas, `BYPASSRLS`; o RLS não tem `FORCE`), então a policy não
   restringe o app; a matriz de GRANT de `omni_runtime_v2` vale para quem usar esse papel.
6. **Publicação do código:** `publish-production.sh applied` → `OMNI_CONFIRM_PRODUCTION=<sha12>
   publish-production.sh <run-id>`. `runtime.env` com o Clube **desligado**: sem
   `LOYALTY_ENABLED_STORE_IDS`, `LOYALTY_KILL_SWITCH=1`, sem `LOYALTY_REDEEM_FISCAL_APPROVED`,
   sem `LOYALTY_UI_DEMO`, sem `STOCK_ATOMIC_HOLDS_LAB`, `PIN_HASH_PEPPER` preservado.
   Validar `/api/version`, login, PIN de supervisor, venda com e sem IMEI, OS e Caixa.
7. **Ativação (gate separado, autorização própria):** só a loja confirmada em §3.2, retirando o
   kill switch e incluindo o `storeId` na allowlist; reinício controlado do systemd (flag de
   runtime não exige rebuild; a navegação do HUB é flag de build, ver §0). Resgate em dinheiro só
   após D1.

**Rollback (do mais leve ao mais pesado):** (a) programa em `ACUMULO_PAUSADO`/`ENCERRANDO` no
HUB, sem deploy; (b) `LOYALTY_KILL_SWITCH=1` + `systemctl restart`, sem rebuild; (c)
`publish-production.sh rollback` para a release anterior: permitido porque as 4 migrations são
aditivas e o código anterior ignora as tabelas novas; (d) restaurar a branch Neon só em caso de
dano ao dado de core, nunca por causa de código. `down.sql` é proibido em banco com dados reais.

---

## 1. Infraestrutura Confirmada (Evidência do Repositório — histórico anterior ao self-host)

| Componente | Configuração Confirmada | Evidência |
|---|---|---|
| **Provedor PostgreSQL** | **Neon** (gerenciado) — Produção `dry-mouse-36002471` / `br-muddy-meadow-ac7ah2wl` / banco `omnigestao_prod`; Preview QA `nameless-frost-19035275` / banco `omnigestao_preview` (`omnigestao_prod_candidate`) | `docs/ai/START_HERE.md`, `docs/ai/CURRENT_STATUS.md`, `docs/catalogo/rollout/ROLLOUT_20261107120000_catalogo_aparelhos_loja.md` |
| **Owner de migrations** | `neondb_owner` (conexão direta `DIRECT_URL`) | `docs/catalogo/rollout/ROLLOUT_20261107120000_catalogo_aparelhos_loja.md` |
| **Role de runtime (menor privilégio)** | `omni_runtime_v2` (Produção, `NOSUPERUSER NOBYPASSRLS`) e `preview_runtime` (Preview QA, `NOSUPERUSER NOBYPASSRLS`) | `docs/catalogo/rollout/ROLLOUT_20261107120000_catalogo_aparelhos_loja.md`, `docs/ai-execution/FINANCEIRO-F9-HUB-RECONCILIACAO-MAIN-001.md` |
| **Projeto Vercel canônico** | `omni-gestao-pro` (`omni-gestao-pro.vercel.app`, `VERCEL_PROJECT_ID=prj_wjkHKw2jFQfY8regMYtkYXwgavuz`), máquina **Standard** | `scripts/migration-authority-guard.mjs` |
| **Projeto Vercel legado** | `omni-gestao` (`omni-gestao-pi.vercel.app`) — **sem autoridade de migrations** (sempre `MIGRATION_SKIPPED` por mismatch de `VERCEL_PROJECT_ID`) | `scripts/migration-authority-guard.mjs`, `docs/audits/DEPLOY_LEGACY_PROJECT_REAL_USAGE_AUDIT_001.md` |
| **Disparo de `prisma migrate deploy`** | Executado em `scripts/vercel-build.mjs` **exclusivamente** quando `VERCEL_ENV=production` **E** `VERCEL_PROJECT_ID=prj_wjkHKw2jFQfY8regMYtkYXwgavuz` **E** `MIGRATION_AUTHORITY_ENABLED=true`. Fora disso (Preview, dev, legado, ou flag diferente de `"true"`): `MIGRATION_SKIPPED`. | `scripts/vercel-build.mjs`, `scripts/migration-authority-guard.mjs` |
| **Build & Memória Webpack** | `config.cache = false` em produção (`next.config.mjs`), `webpackBuildWorker`, `webpackMemoryOptimizations`, typecheck integral serial (`scripts/ci/typecheck-serial.mjs`), PWA (`public/sw.js`), `PROXY_PRISMA_ARTIFACT_VERIFIED`, headers `private, no-store` em `/api/loyalty/:path*`, `/clube/carteira/:path*` e `/clube/ativar` | `next.config.mjs`, `proxy.ts`, `scripts/vercel-build.mjs` |

---

## 2. Sequência de Migrations, Backup, Locks, RLS e GRANTs Mínimos

### 2.1 Ordem Exata das 5 Migrations Aditivas
0. `20261213100000_stock_variant_scope_key` — índice único `vestuario_variantes(id, storeId, produtoId)` `IF NOT EXISTS`, pré-requisito da FK de `stock_positions` enquanto a P03 estiver pendente.
1. `20261213103000_omni_stock_position_foundation` — 5 tabelas `stock_*`, enums, CHECKs, 2 gatilhos append-only (`lock_timeout = 5s`).
2. `20261213113000_omni_stock_atomic_holds` — 3 tabelas `stock_atomic_*`, funções e gatilhos de proteção condicional (`lock_timeout = 5s`).
3. `20261214090000_omni_loyalty_foundation` — 17 tabelas `loyalty_*`, CHECKs e 11 gatilhos de integridade (`lock_timeout = 500ms`).
4. `20261216090000_omni_loyalty_portal_and_offers` — 5 tabelas C1-B (`loyalty_portal_*` + `loyalty_pending_offers`), consentimento `AVISOS_SALDO`, 3 gatilhos `BEFORE TRUNCATE` complementares (15 gatilhos `loyalty_*` no total), `SET search_path = public, pg_temp` nas funções, `ENABLE ROW LEVEL SECURITY` + `REVOKE ALL FROM PUBLIC` + policy estrita `omni_runtime_access` (`current_user IN ('omni_runtime_v2', 'preview_runtime', 'staging_runtime')`) + `REVOKE ALL` da role de runtime seguido de `GRANT`s mínimos automáticos quando as roles existirem — determinístico mesmo com `ALTER DEFAULT PRIVILEGES` (`lock_timeout = 500ms`).

### 2.1.1 Autoridade de migrations (confirmada em 2026-12-17, sem ler o valor)
- `MIGRATION_AUTHORITY_ENABLED` existe em Production do `omni-gestao-pro` (criptografada, criada há ~135 dias).
- **Valor efetivo:** o último build de Production (`omni-gestao-57ljlp8h4`, 13/12, commit `2f15e48`) registrou `MIGRATION_SKIPPED`. Pelo `evaluateMigrationAuthority`, num build Production do projeto canônico isso só ocorre com a flag **ausente, vazia ou `"false"`** (`authority-disabled`). `"true"` rodaria o migrate e qualquer outro valor daria `MIGRATION_GUARD_BLOCKED`.
- **Consequência:** o merge da #467 **não** aplica as migrations. O deploy sobe código novo sobre o banco sem as tabelas `loyalty_*`/`stock_*`. Com as flags ausentes, o Clube fica desligado. O caminho de venda não depende das tabelas novas: o estoque atômico só abre com `STOCK_ATOMIC_HOLDS_LAB=1` e recusa `VERCEL_ENV` preview/production, e o Loyalty fica atrás de `LOYALTY_ENABLED_STORE_IDS`. Mesmo assim, **recomenda-se** aplicar as 4 migrations manualmente pelo `neondb_owner` (ordem 2.1, após backup 2.2 e preflight 2.1.2) **antes** do merge, para que rotas do HUB/portal nunca consultem tabelas inexistentes.
- Ressalva: a Vercel não expõe data de *atualização* da env. Se ela for alterada depois de 13/12, o próximo build é que vale. Reconfirmar no log do build de Production pós-merge (`MIGRATION_SKIPPED` esperado).

### 2.1.2 Preflight read-only em produção (pendente de autorização de acesso ao banco operacional)
Executar como `neondb_owner`, conexão direta, em transação somente leitura (`psql "$env:PROD_DIRECT_URL" -v ON_ERROR_STOP=1 -1 -f preflight.sql`):
```sql
SET TRANSACTION READ ONLY;
-- 1. Banco correto
SELECT current_database() AS banco, current_user AS usuario, inet_server_addr() IS NOT NULL AS remoto, version();
-- esperado: omnigestao_prod
-- 2. Role de runtime existe, sem superpoderes
SELECT rolname, rolsuper, rolbypassrls, rolcreaterole, rolcreatedb, rolcanlogin
FROM pg_roles WHERE rolname IN ('omni_runtime_v2', 'preview_runtime', 'staging_runtime');
-- esperado: omni_runtime_v2 | f | f | f | f | t
-- 3. Migrations pendentes: nenhuma das 4 aplicada e nenhuma migration falha
SELECT migration_name, finished_at, rolled_back_at FROM _prisma_migrations
WHERE migration_name LIKE '202612%' OR finished_at IS NULL ORDER BY started_at;
-- esperado: 0 linhas para 20261213103000/20261213113000/20261214090000/20261216090000 e 0 linhas com finished_at NULL
-- 4. Tabelas novas ainda não existem (sem colisão)
SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND (tablename LIKE 'loyalty_%' OR tablename LIKE 'stock_%');
-- esperado: 0 linhas
-- 5. Permissões efetivas do runtime nas tabelas de core que as migrations referenciam
SELECT t, has_table_privilege('omni_runtime_v2', t, 'SELECT') sel, has_table_privilege('omni_runtime_v2', t, 'INSERT') ins,
       has_table_privilege('omni_runtime_v2', t, 'UPDATE') upd
FROM unnest(ARRAY['public.stores','public.clientes_importados','public.estoque_produtos','public.vendas']) t;
-- esperado: todos t
-- 6. Default privileges que dariam acesso amplo a tabelas novas (a migration revoga, mas registrar)
SELECT pg_get_userbyid(defaclrole) dono, defaclobjtype, defaclacl FROM pg_default_acl;
-- 7. Locks/transações longas no momento (decide a janela)
SELECT pid, state, now() - xact_start AS idade, left(query, 80) FROM pg_stat_activity
WHERE datname = current_database() AND xact_start < now() - interval '30 seconds';
```
Critério para seguir: itens 1–5 como esperado e item 7 sem transação longa. Qualquer divergência interrompe a janela.

### 2.2 Estratégia de Backup & Ponto de Recuperação (Antes de Qualquer DDL)
Procedimento exato, **antes do merge** e com autorização do Founder (nada disso foi executado):

1. **Branch de backup Neon** (ponto de recuperação instantâneo, sem tocar a produção):
   - Console: projeto `dry-mouse-36002471` → *Branches* → *Create branch* → *Parent* = `br-muddy-meadow-ac7ah2wl` (produção), *Include data up to* = *Current point in time*, nome `backup-pre-loyalty-AAAAMMDD-HHMM`, **sem compute**.
   - CLI equivalente: `neonctl branches create --project-id dry-mouse-36002471 --parent br-muddy-meadow-ac7ah2wl --name backup-pre-loyalty-AAAAMMDD-HHMM --no-compute`.
   - Anotar o ID da branch e o LSN/horário exibido. Esse é o ponto de restauração (*Restore* da branch de produção a partir dele).
2. **Backup lógico (`pg_dump`)** pela conexão **direta** (não pooler) do `neondb_owner`, com a URL lida de variável de ambiente local (nunca colada em arquivo ou chat):
   ```powershell
   & "C:\Program Files\PostgreSQL\17\bin\pg_dump.exe" --dbname=$env:PROD_DIRECT_URL --format=custom --no-owner --no-acl --file "D:\omni-backups\omnigestao_prod-pre-loyalty-AAAAMMDD-HHMM.dump"
   & "C:\Program Files\PostgreSQL\17\bin\pg_restore.exe" --list "D:\omni-backups\omnigestao_prod-pre-loyalty-AAAAMMDD-HHMM.dump" | Measure-Object -Line
   Get-FileHash "D:\omni-backups\omnigestao_prod-pre-loyalty-AAAAMMDD-HHMM.dump" -Algorithm SHA256
   ```
   - Guardar fora do repositório (pasta de backup + OneDrive/OmniArchive), registrando o SHA-256 e a contagem do `--list`.
   - Versão do `pg_dump` ≥ versão do servidor (17).
3. **Flags fail-closed obrigatórias antes do merge/deploy** (estado confirmado em 2026-12-17: todas as `LOYALTY_*` e `NEXT_PUBLIC_LOYALTY_HUB_NAV` **ausentes** em Production; ausência já significa Clube desligado):
   - `LOYALTY_ENABLED_STORE_IDS` **ausente/vazio** (nenhuma loja habilitada).
   - `LOYALTY_KILL_SWITCH` ausente é aceitável: com allowlist vazia nada liga. `=1` desliga tudo mesmo com loja na allowlist.
   - `LOYALTY_REDEEM_FISCAL_APPROVED` **ausente / `0`** (resgate financeiro bloqueado até parecer D1).
   - `LOYALTY_UI_DEMO` **nunca** habilitado em produção (e já ignorado em `VERCEL_ENV=production`).

### 2.3 Verificação de Locks, Integridade e Role de Runtime (Pós-Migration)
- **Locks:** as migrations aplicam `SET LOCAL lock_timeout` (`5s` nas de estoque, `500ms` nas de fidelização). Se houver transação concorrente longa em `stores`/`clientes_importados`/`estoque_produtos`, o DDL aborta sem fila de bloqueio.
- **Integridade pós-aplicação (read-only):**
  1. Confirmar `prisma migrate status` = `Database schema is up to date!`.
  2. Confirmar `22` tabelas `loyalty_*` criadas e **todas com `0` linhas**.
  3. Confirmar `15` gatilhos `loyalty_*` ativos (`NOT tgisinternal`).
  4. Confirmar `relrowsecurity = true` e policy `omni_runtime_access` nas `22` tabelas `loyalty_*` e `8` tabelas `stock_*`.
  5. Confirmar privilégios mínimos em `omni_runtime_v2` (e `preview_runtime` no Preview):
     - **Append-only** (`loyalty_ledger_entries`, `loyalty_tier_history`, `loyalty_consents`, `loyalty_audit_logs`, `stock_position_observations`, `stock_physical_ledger_lines`): somente `SELECT, INSERT` (sem `UPDATE`, sem `DELETE`, sem `TRUNCATE`).
     - **Sem exclusão** (`loyalty_members`, `loyalty_lots`): somente `SELECT, INSERT, UPDATE`.
     - **Operacionais mutáveis restantes:** `SELECT, INSERT, UPDATE, DELETE` (sem `TRUNCATE`, sem DDL, sem `BYPASSRLS`).
     - **Funções auxiliares de estoque:** `EXECUTE` em `stock_atomic_lab`, `stock_atomic_authorized`, `stock_atomic_has_cohort`, `stock_atomic_pending`, `stock_atomic_enrolled_store`.

### 2.3.1 Prova em PostgreSQL 17 descartável (2026-12-17)
- `prepare-pg.mjs --down-up`: 4 migrations aplicadas, `down.sql` remove só o Clube, reaplicação OK, 22 policies `omni_runtime_access`.
- Banco com `omni_runtime_v2` (NOSUPERUSER NOBYPASSRLS) pré-existente **e** `ALTER DEFAULT PRIVILEGES ... GRANT ALL`: matriz final = append-only `SELECT,INSERT`; members/lots `SELECT,INSERT,UPDATE`; demais `SELECT,INSERT,UPDATE,DELETE`; RLS + policy em 8/8 `stock_*`.
- Suítes `test/loyalty/*.pg.test.ts`: 60/60 (inclui teste 9: venda PDV + gatilho de estoque + acúmulo executados como `omni_runtime_v2`; role não autorizada recebe 0 linhas / 42501).
- **Pré-checagem read-only em produção (na janela, com autorização):** `SELECT rolname, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = 'omni_runtime_v2';` deve retornar 1 linha `f|f`. Se a role não existir, a migration cria a policy mas **não** concede GRANT, e Clube/estoque ficam inacessíveis ao runtime.

### 2.4 Procedimento de Contingência (NUNCA usar `down.sql` com Dados Reais)
- **Nível 1 — Contenção imediata sem deploy (dados, efeito na próxima requisição):** mudar o estado do programa no HUB para `ACUMULO_PAUSADO` (cessa novas adesões e acúmulos, preservando o saldo já liberado) ou `ENCERRANDO` com data marcada. Fica no banco, então não depende de deploy.
- **Nível 2 — Desligamento por flag (exige novo deployment):** `lib/loyalty/flags.ts` lê `LOYALTY_KILL_SWITCH` / `LOYALTY_ENABLED_STORE_IDS` de `process.env`, sem mecanismo dinâmico. Na Vercel, alterar a env **só vale após um novo deployment de Production** (*Redeploy* do último deployment, ~3 min de build). Com o Clube desligado, PDV, OS, Caixa e Financeiro seguem operando; eventos pendentes da fila C3 são adiados sem perda.
- **Nível 3 — Rollback de código:** promover deployment anterior na Vercel (`omni-gestao-pro`). Como as 4 migrations são estritamente aditivas, o código anterior continua compatível com o banco migrado sem tocar nas tabelas novas.
- **Proibição absoluta:** `down.sql` só existe para bancos descartáveis de QA (`prepare-pg.mjs --down-up`); **nunca** executar `down.sql` ou `DROP TABLE` em banco com dados reais.

---

## 3. Configuração Inicial do Piloto — Clube RafaCell (Aguardando Confirmação do Founder)

> **Atualização 20/12/2026:** configuração recomendada, mapeamento das categorias reais da `loja-1`,
> nomes dos níveis em português e roteiro de homologação física em
> [FIDELIZACAO_PILOTO_LOJA1.md](./FIDELIZACAO_PILOTO_LOJA1.md); regras prontas em
> [fidelizacao-piloto-loja-1.rules.json](./fidelizacao-piloto-loja-1.rules.json) (prevalecem sobre §3.1).

### 3.1 Parâmetros Iniciais Padrão (`PILOT_DEFAULT_RULES`)
- **Nome / Identidade:** `Clube RafaCell` (nome curto recibo: `Clube RafaCell`, cor de destaque: token `primary`, fuso `America/Sao_Paulo`).
> Conferido contra `lib/loyalty/contracts/rules.ts` (`PILOT_DEFAULT_RULES`) em 20/12/2026: é o que o
> botão "Criar programa inicial (v1)" grava. Rótulos e taxas são editáveis no HUB antes da ativação;
> os rótulos em inglês (`Member`, `Silver`, `Gold VIP`) precisam de decisão do Founder.
- **Níveis (12 meses):** `Member` T0 (0 pts), `Bronze` T1 (100 pts), `Silver` T2 (300 pts / 2 dias de compra), `Gold VIP` T3 (500 pts / 3 dias de compra); queda de no máximo 1 nível por revisão.
- **Cashback normal por categoria (T0 / T1 / T2 / T3):** Capinhas, películas e hidrogel (5% / 10% / 12% / 15%), Cabos (3% / 4% / 5% / 7%), Carregadores e fones (2% / 3% / 4% / 5%), Caixas de som (1% / 2% / 3% / 4%), Assistência técnica (0% — 0,5 pt/R$ e bônus pós-OS), Celulares novos/seminovos e Liquidação (0%).
- **Orçamento promocional:** R$ 2.500,00/mês, alerta em 80%, ao esgotar pausa as campanhas.
- **Tetos rígidos (contrato + motor):** resgate normal ≤ **25%**, resgate promocional/combinado ≤ **50%** (nunca soma limites), taxa especial de campanha ≤ **20%**, Margin Guard ≥ **35%** (piso contratual 5%), sem custo = inelegível (`SEM_CUSTO`).
- **Carência & Validade:** liberação após **7 dias**, validade de **90 dias** (FEFO), teto diário de **150 pontos/dia**, 1 ponto por R$ 1,00 em mercadorias (0,5 pt/R$ em serviços).
- **Gate Fiscal D1:** `LOYALTY_REDEEM_FISCAL_APPROVED` **desligado** na ativação inicial (piloto inicia em modo acúmulo + pontos + níveis + benefícios/cupons; resgate de cashback só liga após parecer contábil/fiscal formal).

### 3.2 Confirmações Obrigatórias do Founder Antes da Ativação
1. **`storeId` exato** da unidade piloto Clube RafaCell (conferido pelo cadastro real autorizado).
2. **Município e UF** oficiais da unidade piloto (para regulamento e comprovantes).
3. **PDV utilizado no balcão:** confirmar se a operação piloto usa o **PDV Assistência** (`/dashboard/vendas` com `pdvClassicLayout=services`, onde a Variante A já está montada) ou outra superfície (Classic / Supermercado / Next / Rápido).
4. **Responsáveis administrativos:** e-mails dos gerentes com permissão `Fidelização + Financeiro` (publicação de regras) e supervisores com PIN individual para ajustes manuais.
5. **Mapeamento de categorias (`categoryMapping`):** confirmar nomes exatos das categorias de produtos cadastradas na loja piloto.
6. **Qualidade dos custos (`precoCusto`):** confirmar revisão de SKUs sem custo cadastrado (SKUs sem custo ficam bloqueados pelo Margin Guard).
7. **Texto final do Regulamento v1** (vigência, carência, expiração, política de encerramento, LGPD).
8. **Campanhas iniciais aprovadas:** confirmar valores/teto mensal de `BOAS_VINDAS_OS`, `TROCA_CAPINHA`, `CUPOM` (ex.: Instagram) e `INDICACAO`.

---

## 4. Roteiro de Homologação Física (Obrigatório Antes do Lançamento Comercial)

1. **Android (Chrome) — Portal do Cliente:**
   - Ler QR Code do balcão/recibo → abrir `/clube?loja=<storeId>` → conferir carregamento, tema e ausência de dados internos.
   - Ativar carteira com código presencial de uso único em `/clube/ativar` → cadastrar PIN de 6 dígitos → registrar **Passkey biométrica (digital/rosto)**.
   - Fechar navegador, reabrir `/clube/carteira`, desbloquear com biometria e depois testar fallback por PIN.
   - Testar revogação remota pelo gerente no HUB (`Membros → Revogar sessões do portal`) e confirmar bloqueio imediato do aparelho até novo código presencial.
2. **iPhone (Safari / iOS) — Portal do Cliente:**
   - Repetir ativação por QR Code, PIN de 6 dígitos e **Face ID / Touch ID (WebAuthn Passkey)** em Safari.
   - Conferir responsividade mobile (`390px`), navegação inferior, cópia de código de indicação e preferências de consentimento.
3. **Desktop Windows (OmniGestão Pro Electron / MSIX):**
   - Abrir HUB (`/dashboard/fidelizacao`), PDV Assistência (`/dashboard/vendas`) e Operações V3 (`/dashboard/operacoes-v3`).
   - Testar atalhos `F2` (Cliente), `Alt+C` (expandir/focar Clube), `Esc` (recolher Clube sem apagar item no Modo Rápido) e `F1–F12` sem conflito.
   - Conferir os 4 temas oficiais (`light`, `soft-ice`, `midnight`, `black-edition`).
4. **Impressora Térmica 80mm (ESC/POS — TM-T20 / TM-T88):**
   - Imprimir cupom de venda identificada de membro via spooler direto (`/api/print/raw`) e via impressão web.
   - Conferir legibilidade CP1252 (acentos, reticências `0x85`), corte, alinhamento, bloco `CLUBE RAFACELL`, cashback previsto, pontos, prazo de liberação e URL `/clube?loja=<storeId>` completa sem truncamento e **sem tokens secretos**.
   - Imprimir **2ª via** pelo Histórico de Vendas e confirmar ausência de duplicação no extrato do membro.
5. **Adesão, OS & Recuperação de Acesso no Balcão:**
   - Aderir cliente na Nova OS, quitar OS pelos caminhos reais, confirmar crédito único após entrega+quitação e testar recuperação presencial após 5 tentativas inválidas de PIN.
