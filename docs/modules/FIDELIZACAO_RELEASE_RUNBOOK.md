# OMNI LOYALTY — Runbook de Publicação, Banco (Neon), Piloto Clube RafaCell & Homologação Física

> **Status:** Versão candidata consolidada (`release/omni-loyalty-stock-consolidated`).
> **Gates obrigatórios abertos:** autorização explícita do Founder para merge na `main`, janela controlada de migrations, homologação física (Android / iPhone / Desktop Windows / térmica 80mm), confirmação comercial do piloto Clube RafaCell e parecer contábil/fiscal **D1** para resgate real.

---

## 1. Infraestrutura Confirmada (Evidência do Repositório)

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

### 2.1 Ordem Exata das 4 Migrations Aditivas
1. `20261213103000_omni_stock_position_foundation` — 5 tabelas `stock_*`, enums, CHECKs, 2 gatilhos append-only (`lock_timeout = 5s`).
2. `20261213113000_omni_stock_atomic_holds` — 3 tabelas `stock_atomic_*`, funções e gatilhos de proteção condicional (`lock_timeout = 5s`).
3. `20261214090000_omni_loyalty_foundation` — 17 tabelas `loyalty_*`, CHECKs e 11 gatilhos de integridade (`lock_timeout = 500ms`).
4. `20261216090000_omni_loyalty_portal_and_offers` — 5 tabelas C1-B (`loyalty_portal_*` + `loyalty_pending_offers`), consentimento `AVISOS_SALDO`, 3 gatilhos `BEFORE TRUNCATE` complementares (15 gatilhos `loyalty_*` no total), `SET search_path = public, pg_temp` nas funções, `ENABLE ROW LEVEL SECURITY` + `REVOKE ALL FROM PUBLIC` + policy estrita `omni_runtime_access` (`current_user IN ('omni_runtime_v2', 'preview_runtime')`) + `REVOKE ALL` da role de runtime seguido de `GRANT`s mínimos automáticos quando as roles existirem — determinístico mesmo com `ALTER DEFAULT PRIVILEGES` (`lock_timeout = 500ms`).

### 2.2 Estratégia de Backup & Ponto de Recuperação (Antes de Qualquer DDL)
1. **Ponto de recuperação instantâneo no Neon:** criar branch de backup imutável a partir da branch de produção (`br-muddy-meadow-ac7ah2wl`) antes da janela (ex.: `backup-pre-loyalty-YYYYMMDD-HHMM`).
2. **Backup lógico complementar:** `pg_dump --format=custom --no-owner --no-acl` em armazenamento seguro fora do repositório.
3. **Flags fail-closed obrigatórias antes do merge/deploy:**
   - `LOYALTY_ENABLED_STORE_IDS` **vazio** (nenhuma loja habilitada).
   - `LOYALTY_KILL_SWITCH=1` (ou flag ausente).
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
- **Nível 1 — Contenção imediata sem deploy (< 1 min):** definir `LOYALTY_KILL_SWITCH=1` ou esvaziar `LOYALTY_ENABLED_STORE_IDS` no `omni-gestao-pro`. O PDV, OS, Caixa e Financeiro operam 100% sem o Clube; eventos pendentes na fila C3 são adiados sem perda.
- **Nível 2 — Contenção comercial preservando direitos:** mudar estado do programa no HUB para `ACUMULO_PAUSADO` (cessa novas adesões e novos acúmulos preservando saldo já liberado) ou `ENCERRANDO` com data marcada.
- **Nível 3 — Rollback de código:** promover deployment anterior na Vercel (`omni-gestao-pro`). Como as 4 migrations são estritamente aditivas, o código anterior continua compatível com o banco migrado sem tocar nas tabelas novas.
- **Proibição absoluta:** `down.sql` só existe para bancos descartáveis de QA (`prepare-pg.mjs --down-up`); **nunca** executar `down.sql` ou `DROP TABLE` em banco com dados reais.

---

## 3. Configuração Inicial do Piloto — Clube RafaCell (Aguardando Confirmação do Founder)

### 3.1 Parâmetros Iniciais Padrão (`PILOT_DEFAULT_RULES`)
- **Nome / Identidade:** `Clube RafaCell` (nome curto recibo: `Clube RafaCell`, cor de destaque: token `primary`, fuso `America/Sao_Paulo`).
- **Níveis (12 meses):** `Bronze` (0 pts), `Prata` (300 pts / 2 dias de compra), `Ouro` (800 pts / 4 dias de compra).
- **Cashback normal por categoria:** Capinhas e Películas (5% / 7% / 10%), Cabos e Carregadores (3% / 5% / 6%), Áudio e Acessórios (3% / 4% / 5%), Serviços de Assistência (0% cashback — gera pontos e bônus pós-OS), Aparelhos/Liquidação (0%).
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
