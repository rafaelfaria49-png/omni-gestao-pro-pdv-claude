# SAAS-006C — Procedimento Operacional de Publicação e Migrations em Production

> **AVISO CRÍTICO:** Este documento é um **roteiro operacional preparado para execução futura pelo Founder / operador autorizado**. NENHUMA etapa abaixo foi executada em Production nesta entrega (`PRODUCTION_MUTATIONS=0`). É **PROIBIDO** rodar `prisma migrate deploy` indiscriminadamente em Production sem seguir este procedimento passo a passo.

---

## 1. Pré-condições Obrigatórias (Gates Humanos)

Antes de iniciar qualquer etapa em Production, todas as condições abaixo devem estar concluídas e registradas:

1. **SAAS-006A:** Candidata consolidada revisada e mergeada na `main` (com flags comerciais **OFF** por padrão).
2. **SAAS-006B:** Homologação externa de Asaas Sandbox, Resend (SPF/DKIM/DMARC + textos aprovados) e Cloudflare Turnstile concluída e aprovada.
3. **Decisões bloqueantes do Founder ratificadas:** D-01, D-03, D-04, D-07, D-10, D-11, D-12, D-13, D-15, D-16 (ver `SAAS_006A_RELEASE_READINESS.md` §7).
4. **Identidade jurídica e `/privacy`:** Substituição de `rafacellassistec49@gmail.com` em `app/privacy/page.tsx` e publicação dos textos aprovados de Termos e Privacidade.
5. **Nenhuma operação financeira em pico:** escolher janela de baixo movimento das lojas pilotos (RafaCell e Rafa Brinquedos).

---

## 2. Identificação Inequívoca do Banco e Backup (Neon)

> **Revisão 2026-12-17:** a primeira versão deste roteiro citava tabelas inexistentes (`"Store"`, `"Sale"`,
> `"CashRegisterSession"`, `"Product"`, `"FinancialTransaction"`, `internal_commercial_notices`) e
> omitia o GRANT ao papel de runtime. Corrigido abaixo contra os arquivos reais das migrations e contra o
> procedimento canônico já executado em Production
> (`docs/ai-execution/_evidence/OPS-V3-PREMIUM-FINAL-INTEGRATION-RELEASE-READINESS-001/PUBLICACAO_PRODUCAO_CLOSURE_003.md`).

**Por que não `prisma migrate deploy`:** o build de Production dá `MIGRATION_SKIPPED` por desenho
(`MIGRATION_AUTHORITY_ENABLED` desligada) e o runtime conecta como `omni_runtime_v2` (não dono,
`NOBYPASSRLS`), **sem privilégio padrão** para tabelas novas de `neondb_owner`. Um `migrate deploy` cru
criaria tabelas que o app não consegue ler — e aplicaria qualquer outra migration pendente da `main`.

1. Trava de identidade **dentro da mesma transação** de cada passo (papel `neondb_owner`, conexão
   direta, nunca pooler): `current_database()`, `current_user`, `current_setting('neon.project_id')`,
   `current_setting('neon.branch_id')`, `current_setting('neon.endpoint_id')` comparados com os valores
   esperados registrados no procedimento canônico acima. Divergência ⇒ `RAISE EXCEPTION` antes de escrever.
2. **Ponto de recuperação:** snapshot Neon nomeado `pre-saas-006-<AAAAMMDD-HHMM>` com LSN registrado,
   antes da primeira migration. Contagem de linhas de referência (somente leitura):
   ```sql
   SELECT (SELECT count(*) FROM "stores") AS lojas,
          (SELECT count(*) FROM "stores" WHERE "organizationId" IS NOT NULL) AS lojas_vinculadas, -- só depois da #1
          (SELECT count(*) FROM "admin_users") AS usuarios;
   ```
   (Antes da migration #1 a coluna `organizationId` não existe — rode só as duas outras contagens.)
3. **Inventário do ledger:** `SELECT migration_name, finished_at, rolled_back_at FROM "_prisma_migrations" ORDER BY started_at`.
   Comparar com `prisma/migrations/` da `main` no commit publicado. Em 2026-12-11 a única pendente fora
   do SaaS era `20261116090000_identificadores_etiquetas_p03` (fora deste escopo; **não** aplicar junto).
   Qualquer outra divergência ⇒ parar.

---

## 3. Inventário Exato das 5 Migrations Comerciais (conferido nos arquivos)

| Ordem | Pasta | Etapa | Objetos (do `migration.sql`) | Tabela legada tocada | Reversão |
|---|---|---|---|---|---|
| 1 | `20261124120000_saas_fundacao_comercial` | 001A | tabelas `organizations`, `organization_members`, `subscriptions`, `subscription_history`, `trial_grants`, `notification_outbox`, `platform_audit_logs`; função `saas_registro_somente_insercao` + 4 gatilhos (somente inserção / sem TRUNCATE); coluna nullable `stores.organizationId` + índice + FK | **`stores`** (`ALTER TABLE … ADD COLUMN` nullable: `ACCESS EXCLUSIVE` breve; fila de travas bloqueia logins se houver transação longa) | sem `down.sql`: `scripts/saas/rollback-001a.sql` (recusa se houver dado comercial) |
| 2 | `20261213120000_saas_cadastro_self_service` | 001B | `signup_requests`, `password_reset_tokens`, `saas_rate_limits`; `organizations.origemCadastroId` + índice único | nenhuma | `down.sql` (recusa com organização self-service) |
| 3 | `20261214120000_saas_billing_asaas` | 003 | `billing_charges`, `billing_events`, `billing_operations`; colunas em `subscriptions` (`provedorAmbiente`, `geracaoCobranca`…); função + gatilhos sem exclusão/TRUNCATE | nenhuma | `down.sql` (recusa com qualquer cobrança/evento/operação) |
| 4 | `20261216120000_saas_platform_rbac_d12` | 004B | `platform_operator_roles`; colunas de preço/desconto em `subscriptions` + CHECK | nenhuma | `down.sql` (recusa com papel ou preço personalizado) |
| 5 | `20261217120000_saas_comunicacao_regua_005` | 005 | `communication_preferences`, `communication_preference_logs` (somente inserção), `internal_notification_states`; extensões em `notification_outbox` | nenhuma | `down.sql` (recusa com preferências, logs, avisos ou outbox suprimida) |

---

## 4. Aplicação — uma transação por migration (procedimento canônico)

Para cada migration, na ordem 1 → 5, com `PGOPTIONS="-c lock_timeout=3s -c statement_timeout=60s"` e `psql -X -1 -v ON_ERROR_STOP=1`:

1. trava de identidade (§2.1) na mesma transação;
2. pré-condições: ledger com a contagem exata esperada e 0 falhas; esta migration **não** registrada; seus objetos ausentes;
   para a #1, nenhuma transação longa em `stores`:
   ```sql
   SELECT pid, state, now() - xact_start AS duracao FROM pg_stat_activity
   WHERE datname = current_database() AND state <> 'idle' AND now() - xact_start > interval '5 seconds';
   ```
3. corpo lido do blob do Git do commit publicado, com sha256 conferido antes;
4. registro em `_prisma_migrations` no formato do `prisma migrate deploy` (checksum do arquivo, `applied_steps_count=1`);
5. **GRANT ao runtime:** `GRANT SELECT, INSERT, UPDATE, DELETE ON <tabelas novas da migration> TO omni_runtime_v2`
   (os gatilhos continuam barrando UPDATE/DELETE nas tabelas somente-inserção; **nunca** conceder TRUNCATE);
6. pós-condições na mesma transação — qualquer falha = rollback integral:
   - #1: `SELECT count(*) FROM "stores" WHERE "organizationId" IS NOT NULL` = **0**; 7 tabelas novas vazias; 4 gatilhos presentes;
   - #2: 3 tabelas novas vazias;
   - #3: 3 tabelas `billing_*` vazias, gatilhos presentes;
   - #4: `platform_operator_roles` vazia (nenhum papel atribuído automaticamente);
   - #5: 3 tabelas novas vazias;
   - em todas: `has_table_privilege('omni_runtime_v2', '<tabela>', 'SELECT,INSERT')` = true para cada tabela nova.

Ensaio obrigatório antes da janela: PostgreSQL 17 descartável com `pg_dump --schema-only` + ledger reais de
Production — aplicação, reaplicação recusada, contenção de lock abortando sem resíduo, nova tentativa OK e
`prisma migrate diff` contra o `schema.prisma` publicado = só as pendências conhecidas fora do SaaS.

Depois das 5: smoke **somente leitura** nas lojas reais (login, PDV aberto, consulta de estoque/financeiro) —
nenhuma venda, caixa ou cadastro criado em loja real por este procedimento.

---

## 5. Critérios de Interrupção Imediata (Abort)

Interromper imediatamente a janela caso ocorra qualquer um dos eventos abaixo:
- `prisma migrate status` listar qualquer migration inesperada além das 5 inventariadas.
- Erro de `lock_timeout` ou `statement_timeout` em `Store`.
- Qualquer alteração inesperada na contagem de `stores` ou `admin_users`, ou `stores.organizationId` não nulo.
- Qualquer erro 5xx no smoke test das lojas pilotos após o deploy da aplicação.

---

## 6. Sequência Segura de Ativação em Camadas (Somente Após Aprovação)

1. **Fase 0 — Deploy silencioso (tudo OFF):**
   - Deploy com todas as flags comerciais OFF (`SAAS_ENTITLEMENT_ENFORCE=off`, `SAAS_CADASTRO_PUBLICO=off`, `SAAS_COBRANCA=off`, `SAAS_EMAIL_ENVIO=off`, `SAAS_CADASTRO_ROLLOUT_MODO=fechado`).
   - Smoke test imediato nas lojas pilotos: login, PDV, abertura/fechamento de caixa, consulta de estoque e financeiro.
2. **Fase 1 — Modo sombra (≥ 7 dias):**
   - Monitorar `storeEntitlements` em sombra; confirmar 0 recusas virtuais indevidas em lojas legadas.
3. **Fase 2 — Enforcement + Cobrança controlada para organização teste do Founder:**
   - Ligar `SAAS_ENTITLEMENT_ENFORCE=on` (somente organizações com `organizationId != NULL` são afetadas; legadas seguem plenas).
   - **Atenção:** cobrança em Production é impossível por desenho — `COBRANCA_PRODUCAO_LIBERADA` é literal `false` e o Sandbox é recusado com `VERCEL_ENV=production`. Validar o ciclo pago em Production exige antes uma mudança de código revisada (liberação literal + adaptador de produção homologado no 006B). Nesta fase, só enforcement sobre uma organização de teste do Founder, sem cobrança.
4. **Fase 3 — Rollout gradual de cadastro público:**
   - Etapa 3A: `SAAS_CADASTRO_ROLLOUT_MODO=convite` (convites HMAC individuais, revogáveis e auditáveis). **Pré-requisito ainda não implementado:** ferramenta restrita ao Founder para emitir convites (hoje `gerarConviteRollout` só é chamada por testes) e validade curta por padrão — o teto é por dia (3), sem teto total, e o convite é portador (não amarrado a um email).
   - Etapa 3B: `SAAS_CADASTRO_ROLLOUT_MODO=limite_diario` (`SAAS_CADASTRO_LIMITE_DIARIO=10`; padrão do código sem a variável = 20).
   - Etapa 3C: `SAAS_CADASTRO_ROLLOUT_MODO=aberto` (somente após validação de capacidade, cron e observabilidade).

---

## 7. Estratégia de Rollback Sem Perda de Dados Comerciais

- **Rollback de comportamento (imediato, < 1 min):** desligar flags (`SAAS_CADASTRO_PUBLICO=off`, `SAAS_CADASTRO_ROLLOUT_MODO=fechado`, `SAAS_COBRANCA=off`, `SAAS_EMAIL_ENVIO=off`, `SAAS_ENTITLEMENT_ENFORCE=off`).
- **Rollback de código (< 2 min):** promover o deployment estável anterior na Vercel. O código antigo é compatível com o schema expandido (provado em `lib/saas/release-readiness-006a.pg.test.ts`).
- **Regra absoluta de dados:** **NUNCA** executar rollback destrutivo (`DROP TABLE` / `TRUNCATE`) em Production quando houver qualquer registro comercial (`organizations`, `subscriptions`, `billing_charges`, `billing_events`, `platform_audit_logs`, `notification_outbox`). Os scripts de reversão (`rollback-001a.sql` e os `down.sql` 001B/003/004B/005) **recusam sozinhos** nesse caso — provado em PG (`release-readiness-006a.pg.test.ts` teste 5 para 001A/003; suítes PG de 001B/004B/005 para as demais). A restauração do branch de backup Neon só é admitida se nenhum dado comercial ou de loja piloto tiver sido gravado após o snapshot (falha imediata na janela de manutenção).
