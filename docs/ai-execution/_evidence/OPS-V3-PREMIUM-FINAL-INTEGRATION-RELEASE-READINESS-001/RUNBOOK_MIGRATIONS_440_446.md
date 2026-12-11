# Runbook consolidado — migrations #440 (D-ENUM) e #446 (supervisor PIN individual)

GOAL: OPS-V3-PREMIUM-FINAL-INTEGRATION-RELEASE-READINESS-001 · 2026-12-11.
**Nada aqui foi executado em Production.** Toda etapa 🔒 precisa de autorização escrita do Founder.
Detalhe de cada migration (não repetido aqui): `docs/deploy/RUNBOOK_OS_STATUS_CANCELADA_D_ENUM.md` (#440) e
`docs/security/RUNBOOK_SUPERVISOR_PIN_INDIVIDUAL_004.md` (#446). Este documento fixa **a ordem conjunta**, os
pré/pós-checks e o rollback de cada passo dentro da publicação da Premium.

## 1. As duas migrations (SQL real, conferido na árvore integrada)

| | #440 `20261207120000_ops_v3_os_status_cancelada` | #446 `20261208120000_supervisor_pin_individual` |
|---|---|---|
| Natureza | `ALTER TYPE "StatusOrdemServico" ADD VALUE IF NOT EXISTS 'Cancelada'` | 3 tabelas novas (`supervisor_credentials`, `supervisor_store_grants`, `supervisor_store_policies`) + índices + FKs |
| Altera linhas | Não | Não |
| Trava | `ALTER TYPE` (curta; não reescreve tabela) | `BEGIN; SET LOCAL lock_timeout='500ms'` — FKs para `admin_users`/`stores` (SHARE ROW EXCLUSIVE breve) |
| Código antes do schema | Compatível (flag `OS_STATUS_CANCELADA_COLUNA` OFF ⇒ nenhum writer grava o valor) | Compatível (`supervisorIndividualInstalado()` checa `to_regclass`; sem tabelas ⇒ só o caminho legado) |
| Rollback de schema | Não há (PG não remove valor de enum; inofensivo sem linhas) | `down.sql` (DROP das 3 tabelas, `lock_timeout 500ms`) |
| Rollback de comportamento | flag OFF + redeploy; backfill `--rollback` se já houve backfill | revogar vínculos/credenciais; `SUPERVISOR_PIN_STORE_IDS` volta a valer para PIN global |

Prova em descartável (esta árvore): `datamodel.sql` gerado do schema integrado aplicado em PG 17 vazio; manifesto
PG integrado (ver relatório) roda sobre as duas.

## 2. Pré-requisitos (dia da janela) 🔒
1. Autorização escrita: merge da sequência (ver `ORDEM_DE_MERGE_E_GATES.md`), janela, flags.
2. **Ponto de recuperação Neon novo** (branch/restore point) criado imediatamente antes do 1º merge que leva
   migration (#440). Anotar o id. Backups antigos não servem.
3. Janela **sem caixa aberto** (ver `CHECKLIST_CAIXAS_LEGADOS.md` — as novas regras de posse tornam toda sessão
   aberta antes do deploy "legada").
4. Inventário datado dos clientes Prisma que acessam Production (apps Vercel, workers, crons) — exigência do runbook D-ENUM §3.5.
5. `main` verde a cada passo (CI da própria PR + manifesto PG).

## 3. Pré-check SQL (somente leitura, executor autorizado)
```sql
-- P1: migrations já aplicadas?
SELECT migration_name, finished_at, rolled_back_at FROM "_prisma_migrations"
 WHERE migration_name IN ('20261207120000_ops_v3_os_status_cancelada','20261208120000_supervisor_pin_individual');
-- P2: estado do enum
SELECT enum_range(NULL::"StatusOrdemServico");
-- P3: tabelas do supervisor individual (esperado: tudo NULL antes da #446)
SELECT to_regclass('supervisor_credentials'), to_regclass('supervisor_store_grants'), to_regclass('supervisor_store_policies');
-- P4: migrations pendentes/falhas anteriores (esperado: 0 linhas)
SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NULL OR rolled_back_at IS NOT NULL;
-- P5: caixas abertos (esperado: 0 na janela — ver checklist)
SELECT "storeId", count(*) FROM "sessoes_caixa" WHERE status = 'ABERTA' GROUP BY 1;
```
Qualquer divergência em P4/P5 ⇒ **parar**.

## 4. Aplicação (ordem dentro da sequência de merge)
A migration é aplicada pelo deploy canônico (`prisma migrate deploy` no build) ao mergear a PR que a contém.
1. **#440** (4º merge da sequência) → deploy → pós-check A. Flag `OS_STATUS_CANCELADA_COLUNA` **continua OFF**.
2. **#446** (6º merge) → deploy → pós-check B. Nenhum vínculo é criado automaticamente; o PIN global segue
   valendo só nas lojas de `SUPERVISOR_PIN_STORE_IDS`.
Entre 1 e 2 há um merge sem migration (#445); o gate de cada um é CI verde + smoke.

## 5. Pós-check
**A (#440)**: `enum_range` contém `Cancelada`; `SELECT count(*) FROM ordens_servico WHERE status='Cancelada'` = 0
(flag OFF); telas de OS (V3/V4) abrem; log do deploy `MIGRATION_SUCCEEDED`.
**B (#446)**: P3 retorna as 3 tabelas; `SELECT count(*) FROM supervisor_credentials` = 0; login e abertura de caixa
funcionam; ação com PIN em loja listada continua aceita; em loja não listada é recusada com mensagem clara.

## 6. Rollback
| Situação | Ação |
|---|---|
| Deploy da #440 falha antes de terminar | Prisma marca falha (P3009 se lock); corrigir causa; `migrate resolve` só com autorização; restore Neon se houver dano |
| Comportamento da #440 indesejado | Flag OFF + redeploy (nada grava `Cancelada`); valor do enum fica, inofensivo |
| Código da #440 revertido depois do backfill | Runbook D-ENUM §5.2/§9 (backfill `--rollback` antes do revert) |
| #446 com problema funcional | Revert/instant-rollback do código; tabelas podem ficar (código antigo as ignora) |
| Remover as tabelas da #446 | `down.sql` (somente após o código sem 004 estar no ar) + `DELETE FROM "_prisma_migrations" WHERE migration_name='20261208120000_supervisor_pin_individual'` 🔒 |
| Dano de dados | Restore do ponto Neon do §2.2 |

## 7. O que este runbook NÃO autoriza
Merge, deploy, flag, backfill, `down.sql` ou qualquer SQL de escrita em Production.
