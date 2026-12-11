# Manifesto · migration `20261203100000_marketplace_meli_m02_importacao_vinculos`

`GOAL=MARKETPLACE-MELI-M01-M02-INTEGRATED-READINESS-003` · Frente B · aplicada no PostgreSQL local do QA AWS. Produção depende do [runbook de publicação](MARKETPLACE_MELI_M01_M02_PUBLICACAO.md).

## O que muda

| Item | Detalhe |
|---|---|
| Tabelas novas | `marketplace_imports`, `marketplace_external_listings`, `marketplace_listing_links` |
| Tabelas existentes | Nenhuma coluna, índice, gatilho ou dado alterado. Só recebem FKs **de entrada**. |
| Locks em tabelas existentes | `SHARE ROW EXCLUSIVE` breve em `stores`, `estoque_produtos` e `vestuario_variantes` ao criar as FKs (tabelas novas vazias: validação instantânea). |
| Proteção | `SET LOCAL lock_timeout = '5s'` na primeira linha: vale só para esta migration. |
| Reversão | `down.sql` na mesma pasta (manual, em transação). |

## Provas em PostgreSQL 17 descartável sob o executor oficial

O executor de produção é `prisma migrate deploy`, chamado por `scripts/vercel-build.mjs` atrás do guard de autoridade.
O banco de prova reproduz o alvo: schema da `main` (`ea8c1cc`) e `_prisma_migrations` com as 43 migrations anteriores
registradas por `migrate resolve --applied`; a M02 é a única pendente.

| Cenário | Resultado |
|---|---|
| Aplicação normal | Aplicada em ~1,2 s; `migrate diff` contra o schema da branch = **vazio**. |
| Compatibilidade com o app anterior | Diferença entre o banco migrado e o schema da `main` = só as 3 tabelas novas e suas FKs. O app atual não lê nem escreve nelas. |
| Contenção (transação com `ROW EXCLUSIVE` em `estoque_produtos`) | Falha em ~6,3 s com `lock timeout`; **0 tabelas criadas** (sem aplicação parcial). O executor roda a migration em bloco de transação, o que também comprova que `SET LOCAL` vale nele. |
| Escritor do PDV chegando durante a espera | Fica na fila atrás da migration até o timeout: **3,6 s medidos** (teto de 5 s), uma única vez. |
| Depois da falha | `migrate deploy` seguinte é **bloqueado (P3009)** até `prisma migrate resolve --rolled-back 20261203100000_marketplace_meli_m02_importacao_vinculos`; depois disso aplica normalmente. |
| `down.sql` com dados na M02 | Remove só as 3 tabelas e o registro em `_prisma_migrations`; `stores` preservada; banco idêntico ao schema da `main`; reaplicação posterior funciona. |

Roteiros usados ficaram fora do repositório (scratchpad da sessão); os números acima são da execução de 03/12/2026.

## Rollout

1. **Pré-condições**: autorização explícita do proprietário; janela de baixo movimento (fora do horário de caixa);
   backup/branch Neon de restauração criado imediatamente antes.
2. **Pré-checagem** (somente leitura, no alvo): `SELECT count(*) FROM pg_tables WHERE tablename LIKE 'marketplace_%'`
   não deve listar as 3 tabelas; `prisma migrate status` deve mostrar só a M02 pendente.
3. **Aplicar pelo executor oficial** (deploy com o guard de autoridade liberado), sem `db push`.
4. **Se falhar por lock**: nada foi criado. Executar `prisma migrate resolve --rolled-back …` e repetir na janela.
   Enquanto não resolver, **todo deploy de Production fica bloqueado pelo P3009**.
5. **Verificação**: `migrate diff --from-url <alvo> --to-schema-datamodel prisma/schema.prisma --exit-code` = 0.
6. Só então publicar o código da M02. A M02 continua sem efeito enquanto `MELI_OAUTH_ENABLED` estiver desligado ou a
   loja fora de `MELI_OAUTH_STORE_ALLOWLIST`.

Ordem segura: **migration antes do código**. Código da M02 sem a migration falha só nas rotas `importacoes`/`vinculos`
(painel de importação); o resto do app não toca as tabelas novas.

## Rollback

1. Desligar a M02 (flag ou allowlist) e voltar o app para uma versão sem a M02.
2. Exportar `marketplace_listing_links` e `marketplace_external_listings` se houver dado real.
3. Executar `down.sql` (transação, `lock_timeout` de 5 s). A auditoria em `logs_auditoria` permanece.

## Privilégios do runtime de produção

- Hoje o runtime web usa `neondb_owner` (dono das tabelas, `BYPASSRLS`; registrado em
  `docs/ai-execution/_evidence/OMNI-COMMERCIAL-GESTOR-MONEY-RELEASE-READINESS-001/RUNTIME_NOBYPASSRLS_SECURITY_PLAN.md`).
  Ele acessa as tabelas novas sem GRANT, mas **não é mínimo**; a troca para `omni_runtime_v2` é decisão anterior e
  fora desta frente.
- Quando o runtime passar a `omni_runtime_v2`, conceder **somente**:

  ```sql
  GRANT SELECT, INSERT, UPDATE ON marketplace_imports, marketplace_external_listings TO omni_runtime_v2;
  GRANT SELECT, INSERT, DELETE ON marketplace_listing_links TO omni_runtime_v2;
  -- leituras usadas pela M02 já cobertas pelos grants existentes: stores, estoque_produtos, vestuario_*, logs_auditoria (INSERT)
  ```

  Sem `DELETE` em importações e anúncios importados, sem `UPDATE` em vínculos. É a mesma matriz atestada no QA
  (`scripts/marketplace/qa-datasource.mjs`).
