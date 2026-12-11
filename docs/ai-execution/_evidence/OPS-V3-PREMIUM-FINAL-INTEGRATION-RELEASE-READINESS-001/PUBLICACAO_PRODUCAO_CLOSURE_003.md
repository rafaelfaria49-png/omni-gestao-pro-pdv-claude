# Publicação em Production — OPS-V3-PREMIUM-PRODUCTION-FINAL-CLOSURE-003 (2026-12-11)

Registro factual. Sem URL de banco, senha ou valor de secret.

## 1. Por que o deploy da #440 deu `MIGRATION_SKIPPED`

Não é falha. `scripts/vercel-build.mjs` só roda `prisma migrate deploy` quando
`scripts/migration-authority-guard.mjs` vê `VERCEL_ENV=production`, o `VERCEL_PROJECT_ID` canônico **e**
`MIGRATION_AUTHORITY_ENABLED === "true"`. A autoridade segue desligada em Production (todos os builds
recentes emitem `MIGRATION_SKIPPED`), por desenho: além de a `main` conter a P03
(`20261116090000_identificadores_etiquetas_p03`, fora do escopo e não aplicada), o runtime de Production
conecta como `omni_runtime_v2` (não dono, `NOBYPASSRLS`) e **não há privilégio padrão** para tabelas novas
de `neondb_owner` — um `migrate deploy` cru criaria tabelas inacessíveis ao runtime.
O guard **não** foi alterado nem contornado.

## 2. Procedimento aplicado (o canônico do rollout `20261107120000_catalogo_aparelhos_loja`)

Uma transação por migration, papel `neondb_owner`, conexão direta, `lock_timeout 3s` / `statement_timeout 60s`:
1. trava de identidade no servidor: `current_database()`, `current_user`, `neon.project_id`
   (`dry-mouse-36002471`), `neon.branch_id` (`br-muddy-meadow-ac7ah2wl`), `neon.endpoint_id`
   (`ep-summer-tooth-acltc6wi`) — divergência aborta antes de qualquer escrita;
2. pré-condições: ledger com a contagem exata esperada e 0 falhas, migration não registrada, objetos
   ausentes, **zero caixa não FECHADO**;
3. corpo lido do blob do Git com sha256 conferido antes (o `BEGIN/COMMIT` próprio da 446 é absorvido pela
   transação controlada; nada mais muda);
4. registro em `_prisma_migrations` no formato do `prisma migrate deploy` (checksum do arquivo, `applied_steps_count=1`);
5. (446) `GRANT SELECT, INSERT, UPDATE, DELETE` nas 3 tabelas a `omni_runtime_v2`;
6. pós-condições na mesma transação; qualquer falha = rollback integral.

Ensaio antes, em PostgreSQL 17 descartável com `pg_dump --schema-only` + ledger reais de Production:
aplicação, reaplicação recusada, contenção de lock abortando sem resíduo e nova tentativa OK; `migrate diff`
contra o `schema.prisma` integrado = só a P03 pendente + o rename de índice da `0019` (pré-existente).

## 3. Resultado

| Passo | Valor |
|---|---|
| Backup pré-#440 | snapshot Neon `snap-billowing-cloud-acdwzyn7` (`pre-ops-v3-premium-pr440-20261211`, 18:24Z) |
| `20261207120000_ops_v3_os_status_cancelada` | aplicada 19:27:54Z · sha `0d98bcbb…d47d26` · enum `{Aberto,EmAnalise,Pronto,Entregue,Cancelada}` · 0 OS `Cancelada` |
| #445 | merge `43b948d` · deploy READY · `MIGRATION_SKIPPED` (esperado) |
| Backup pré-#446 | snapshot Neon `snap-long-scene-ac34y1mb` (`pre-ops-v3-premium-pr446-20261211`, LSN 0/22D14060) |
| `20261208120000_supervisor_pin_individual` | aplicada antes do merge · sha `897a3310…5e94cd` · 3 tabelas vazias · DML de `omni_runtime_v2` (sem TRUNCATE) |
| #446 | merge `683c832` |
| Ledger | 44/44 concluídas, checksums iguais à `main`; única ausente: P03 (fora do escopo) |

## 4. Transição do PIN global por loja

Sem `SUPERVISOR_PIN_STORE_IDS`, a lista vazia significa "todas as lojas" para as ações antigas e "nenhuma"
para as estritas — com o follow-up, a Edição completa passaria a recusar o PIN global em **todas** as lojas
(nenhum supervisor individual provisionado ainda). Definido em Production:
`SUPERVISOR_PIN_STORE_IDS=loja-1,loja-2` — exatamente as lojas com operação real (vendas e caixas nos
últimos 45 dias; demais lojas são de teste ou nunca venderam). Efeito: nessas duas o PIN global segue
valendo como antes (inclusive Edição completa); nas demais ele deixa de valer (nunca foi usado lá). Não há
política por loja gravada (`supervisor_store_policies` vazia ⇒ padrão permite). Reversão: remover a env e
redeployar. Próximo passo do Founder: provisionar supervisores individuais e então retirar a loja da lista.

## 5. Mantido

Central de Correção desligada; `OS_STATUS_CANCELADA_COLUNA` desligada; 19 textos de garantia bloqueados;
nenhum backfill; nenhuma alteração de dado financeiro; `MIGRATION_AUTHORITY_ENABLED` intocada.
