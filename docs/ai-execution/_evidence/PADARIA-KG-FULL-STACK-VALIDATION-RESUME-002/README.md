# PADARIA-KG-FULL-STACK-VALIDATION-RESUME-002 — evidências

Retomada da `PADARIA-KG-FULL-STACK-CURRENT-MAIN-RECONCILIATION-001` (sessão anterior interrompida no meio da
validação). Branch `work/padaria-kg-full-stack-current-main-001`, worktree `padaria-kg-full-stack-001`.
Nenhuma escrita, migration, merge, deploy ou flag em Production/Preview/banco permanente. Todo banco abaixo é
PostgreSQL 17.10 descartável em `127.0.0.1:55479` (cluster próprio no scratchpad da sessão).

## 1. Recuperação

- Trabalho local intacto (18 arquivos alterados + 2 novos) → checkpoint `8b10639` (paths explícitos).
- Sem processo órfão da sessão anterior; `postmaster.pid` velho (PID 14128 inexistente). O cluster sobe só com
  `-p 55479 -c listen_addresses=127.0.0.1` (sem isso tentava 5432, ocupada por outra instância → "Permission denied").
- Para a sonda RLS do verificador o papel descartável `manual_kg` precisa de `CREATEROLE` +
  `createrole_self_grant = 'set, inherit'` (PG 16+); ajuste só no cluster local.

## 2. Main atual

`origin/main` = `4e71a27` (#428 Gestor Money Coexistence). 5 commits desde `73f2ac3`, 29 arquivos, **nenhum** em
comum com o KG, sem schema/migration → merge `03f8354` sem conflito. #401, #406, #407, #428 preservadas (nenhum
arquivo delas alterado além dos pontos KG já descritos na reconciliação 001). Marketplace não incorporado.
(`origin/master` é branch antiga, não a main.)

Escritor novo da #428: worker Windows `workers/gastos` (tarefa agendada, `DATABASE_URL` própria em
`%ProgramData%`) → mesmo caminho `lib/gastos/apply.ts` do gate **GM-KG**; entra no inventário (runbook §0.4):
parar no J0, religar após o J11.

## 3. Resultados (HEAD definitivo)

| Prova | Resultado | Arquivo |
| --- | --- | --- |
| Typecheck integral (`tsc --noEmit`, heap 6 GB) | **PASS** — 0 erros, exit 0 (6m11s) | `logs/typecheck.txt` |
| Lint dos arquivos alterados (`--max-warnings=0`) | PASS (44 arquivos) | `logs/lint.txt` |
| Runner PG KG (`run-manual-kg-tests.mjs`, banco novo) | **96/96** + migração/Prisma315/RLS **35/35** | `logs/pg-kg-runner.txt`, `logs/pg-kg-integration.json` |
| Histórico UN preservado pelas 4 migrations | PASS (antes = depois, inclusive 2147483647) | `logs/migration.json` |
| Cliente antigo (#315) × banco novo | PASS (35 checagens) | `logs/migration-compatibility.json` |
| Motor #401 (`troca-service.pg.test.ts`) — datamodel (paridade CI) | **32/32** | `logs/trocas-401-pdv_trocas_qa_ci.txt` |
| Motor #401 — banco por migrations reais com os 8 gatilhos KG | **32/32**; drift vs `schema.prisma` = 0 | `logs/trocas-401-pdv_trocas_kg_mig.txt`, `logs/trocas-mig-drift.txt` |
| Suíte raiz sem PG (regressão estoque/caixa/Financeiro/Estação) | 12850 ok; 382 falhas = ambiente local, todas iguais na main (§5) | `logs/root-suite-sem-pg.summary.json` |
| Build (`npm run build`, sem DB, `MIGRATION_AUTHORITY_ENABLED=false`) | PASS (`MIGRATION_SKIPPED`, `PROXY_PRISMA_ARTIFACT_VERIFIED`) | `logs/build-summary.txt` |
| E2E autenticado KG (`run-manual-kg-e2e.mjs`, build real, porta 31479) | **13/13** | `logs/e2e-authenticated.txt` |
| Rota `/api/ops/trocas` (novo `route.test.ts`) | 3/3 | — |

Os 18 `KG_BROWSER_ERROR … reading 'waiting'` do E2E são o `pwa-update-prompt` sem service worker —
pré-existentes desde a #335 (mesma contagem registrada em `PADARIA-KG-STACK-PUSH-SEGURO-002`).

## 4. Revisão independente (subagente, só leitura) e correções

| Sev. | Achado | Correção | Prova |
| --- | --- | --- | --- |
| **P1** | Correção de peso KG concorrente com devolução: a correção trava `vendas` FOR UPDATE e conta devoluções sem o advisory `pdv-devolucao:`; o `registrarTroca` só pegava o advisory → devolução lia o peso antigo e devolvia acima do vendido | `registrarTroca` trava a linha da venda (`FOR UPDATE`) logo após o advisory (ordem advisory → venda, igual ao cancelamento; sem ciclo) | teste PG determinístico novo (15/15 no F8 KG); **mutante sem o FOR UPDATE reprova exatamente esse teste** (`logs/mutant-no-for-update.summary.txt`) |
| P2 | UI F8 bloqueava "somente estoque" para linha KG (exigia `destino === "retorna_estoque"`) | aceita linha KG verificada marcada "apto" (mesmo critério do servidor) | E2E/UI |
| P3 | Recusa dos gatilhos KG na rota de trocas virava 500 `TROCA_FALHOU` | mapeada para 409 com o código do banco | `app/api/ops/trocas/route.test.ts` |

Achados da própria validação (corrigidos): regex `quantidadeKg` da rota sem escapes (rejeitaria toda linha KG);
2 mocks de Financeiro da main sem o `set_config` do escritor KG (`receber-liquidar-saldo`, `canonical-list` — 18/18);
testes PG/E2E portados com campo/identificador errados (`valeEmitido`, `pedidoId`). P0/P1/P2 abertos no escopo: **0**.

## 5. Suíte raiz — falhas de ambiente (não do KG)

Máquina local em **Node 26.12** (projeto e CI fixam Node 24): jsdom sem `localStorage` (347 falhas), `xmllint`/Java
ausentes (fiscal), CRLF do checkout Windows em testes estáticos, `test/gastos/*.postgres` sem banco (rodam no runner
próprio do Gestor Money). Os **50 arquivos** que falham aqui e existem na main foram rodados num worktree temporário
da main `4e71a27` (removido depois): **50/50 falham igual**. Os 2 arquivos só do KG que falham
(`weight-sale-guard-surfaces`, `produto-ficha-link`) falham só por `localStorage`/junction de `node_modules`; o
CI (Node 24) é a prova deles — o passo "Trocas por peso no F8" do `platform-pilot` inclui a Estação.

## 6. Gates de rollout (inalterados — nenhum executado)

W1 (sequência única: J4 = merge desta PR com PDV em manutenção até o 9b, fail-closed provado), W2/W3 (absorvidos
pelo W1), F1 (flags KG por loja, posterior), MIG-X (provado: caminho de Production × lexicográfico, drift 0,
`migrate deploy` aplica só as 4 KG), A4–A8, N1, L1, papéis `omni_runtime_v2`/`omni_migrator`/`omni_owner`, inventário
de escritores (inclui worker Windows #428), **GM-KG** (Gestor Money declarar o escritor KG antes de ligar os dois na
mesma loja). Balança física/Toledo Prix 3 Fit: captura física pendente. Detalhe: runbook
`docs/padaria/pesagem/ESTOQUE_MANUAL_KG_RUNBOOK.md` §0.4.

Lacuna de CI registrada (P3): o runner PG KG e o E2E KG exigem o PG descartável `:55479`/papel `manual_kg` e não
rodam no CI remoto — a prova deles é local (este diretório). O CI cobre typecheck, unidades KG, Estação, build e
as suítes PG da raiz (inclusive #401 por datamodel).
