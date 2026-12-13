# Migration `20261129120000_comercial_custos_preparacao` — nunca aplicada em banco persistente

Data: 2026-11-28 · Branch: `work/commercial-enterprise-evolution-001` (PR #419, draft) · head `f1d2b36`

Escopo da prova: o que é verificável **sem acessar bancos hospedados** (proibido nesta tarefa).
Nenhum banco Neon/Supabase, Production ou Preview foi consultado. A consulta direta a
`_prisma_migrations` de Production fica como verificação humana antes do rollout.

## 1. A migration só existe nesta branch (nunca chegou à `main`)

```text
$ git log origin/main --oneline -- prisma/migrations/20261129120000_comercial_custos_preparacao
(vazio)

$ git log --format="%h %ad %s" --date=short -- prisma/migrations/20261129120000_comercial_custos_preparacao
376b2db 2026-11-28 feat(comercial): origem única de custos (P2-2), ajuste retroativo auditado de caixa (P2-4) e cenários C/D
cf3da86 2026-11-28 feat(comercial): recursos multissegmento e migration aditiva de custos comerciais

$ git branch -r --contains cf3da86      # commit que criou migration.sql
origin/work/commercial-enterprise-evolution-001
origin/work/commercial-enterprise-gestor-money-002   # PR #420, empilhada sobre #419
```

- Introduzida em `cf3da86` e editada no lugar em `376b2db` — ambos só nesta branch (e na #420, que
  depende dela). `origin/main` (`ec0fa1d`, 2026-11-27) não contém a pasta. A `origin/master`
  (`origin/HEAD`, ref antiga) também não.
- Produção é publicada a partir da `main` (projeto Vercel canônico); nada desta branch foi mergeado.

## 2. Nenhum pipeline desta branch executa `migrate deploy` num banco persistente

| Onde | O que roda | Banco |
|---|---|---|
| `vercel.json` → `buildCommand: node scripts/vercel-build.mjs` (= `npm run build`) | `buildSteps()` só inclui `prisma migrate deploy` quando `evaluateMigrationAuthority` devolve `RUN` | — |
| `scripts/migration-authority-guard.mjs` | `RUN` exige **todas**: `VERCEL_ENV === "production"`, `VERCEL_PROJECT_ID === CANONICAL_VERCEL_PROJECT_ID` e `MIGRATION_AUTHORITY_ENABLED === "true"`. `preview`/`development`/local ⇒ `SKIP` (`non-production`); flag ausente ⇒ `SKIP`; valor inválido ⇒ `BLOCK` | Preview desta branch: **SKIP** (sem baseline, sem migrate) |
| `.github/workflows/root-pg-suites.yml` | `scripts/ci/run-root-pg-suites.mjs` → `scripts/aparelhos/prepare-pg.mjs` (`prisma db execute` dos `migration.sql`) | serviço `postgres:17` efêmero do runner, `PG_ADMIN_URL=postgresql://root_pg:isolated_ci_only@127.0.0.1:5432/postgres` |
| `.github/workflows/aparelhos.yml` | mesmo preparo | `postgresql://aparelhos:isolated_ci_only@127.0.0.1:5432/...` (loopback do runner) |
| `scripts/aparelhos/prepare-pg.mjs` | recusa qualquer host que não seja loopback (`BLOQUEIO_EXPLICITO_PG`) | só descartável |
| `package.json` | não há script `migrate deploy`; `db:push`/`db:migrate` são manuais (`scripts/run-prisma-db-push.mjs`) e não são chamados por workflow | — |

Busca usada: `grep -rn "migrate deploy|prisma migrate|db push|db:push|db:migrate" .github/workflows package.json vercel.json scripts/` —
as únicas ocorrências de `migrate deploy` são o passo guardado do `vercel-build.mjs` e comentários; os
demais usos de `db push`/`db execute` são em bancos de CI descartáveis ou scripts manuais.

## 3. Conclusão e limite da prova

- **Provado:** a migration foi criada e editada só nesta branch; nenhum build de Preview desta branch
  roda migration (guard ⇒ `SKIP`); CI só a aplica em PostgreSQL efêmero de loopback.
- **Não provado aqui (sem acesso permitido):** ausência da linha em `_prisma_migrations` de Production
  e inexistência de aplicação manual fora do pipeline. Verificação humana sugerida antes do rollout:
  `SELECT migration_name FROM _prisma_migrations WHERE migration_name LIKE '20261129120000%'` e
  `SELECT to_regclass('public.comercial_custos_lancamentos')` — ambos devem vir vazios/NULL.
- Por isso a edição no lugar (`376b2db`) é segura: nenhum banco persistente registrou o checksum antigo.
