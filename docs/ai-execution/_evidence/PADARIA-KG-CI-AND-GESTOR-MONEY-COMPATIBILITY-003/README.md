# PADARIA-KG-CI-AND-GESTOR-MONEY-COMPATIBILITY-003 — evidências

PR #431 (DRAFT), branch `work/padaria-kg-full-stack-current-main-001`, base `8918421`, main `4e71a27` (behind 0).
Nenhuma escrita, migration, merge, deploy ou flag em Production/Preview/banco hospedado. Todo banco abaixo é
PostgreSQL 17.10 **descartável e local** (clusters próprios no scratchpad da sessão). Node: **24.11.1** (binário
já instalado na máquina; o Node padrão local é 26 e não serve para o worker G006, que exige 24).

## 1. Causas raiz das 3 falhas do CI (run 47456960250 / 47456959987 / 47456960160)

| Falha | Causa | Correção |
| --- | --- | --- |
| **Gestor Money PG** — `GM_PG_FALHOU g006,g007`, `MensageriaError: CONFIG_INVALIDA` | As funções KG são `SECURITY DEFINER` e herdavam o `EXECUTE` padrão de **PUBLIC**. A atestação `validarPapelWorker` (lib/gastos/worker.ts) recusa, com razão, qualquer função SECURITY DEFINER não-gatilho executável pelo worker fora da allowlist → 7 helpers KG (`manual_kg_*_protected`, `manual_kg_require_writer`, `f8_kg_return_*`). Também era vazamento real: qualquer papel lia, como dono e por fora do RLS, se uma venda/título é KG e o saldo a devolver. As demais falhas (M/N "expected 2 to be 1", F/T exit 1, 41 do g007) eram cascata do worker que não sobe. | Migration **subtrativa** `20261205120000_manual_kg_funcoes_menor_privilegio`: `REVOKE ALL … FROM PUBLIC` nas 15 funções KG, **sem GRANT novo**, e falha fechada (`MANUAL_KG_FUNCTIONS_STILL_PUBLIC`) se aplicada por papel sem efeito no REVOKE. Atestação, allowlist e grants do worker **intocados**. |
| **Cadastros** — `produto-ficha-link.component.test.ts`: `Cannot find module next/server imported from next-auth/lib/env.js` | A main (Vestuário P03, `2de250e`) passou a importar a Server Action real `@/app/actions/identificacao-etiquetas` (NextAuth) no `CadastrosHub`. Os testes da main já a mockam; o teste KG (escrito antes) não. **Correção da evidência 002**: lá a falha foi atribuída a `localStorage`/junction — errado; reproduz igual no Windows. | Mock idêntico ao de `business-catalog.component.test.ts:49`, só no teste. Auth real intocada. |

## 2. Gate GM-KG — matriz de escritores e contrato

Matriz completa no runbook `docs/padaria/pesagem/ESTOQUE_MANUAL_KG_RUNBOOK.md` (§0.4, "gate GM-KG"). Resumo:
worker G006/Windows (`omni_gastos_worker`), ingresso e operador **não alcançam** nenhuma tabela guardada por KG
(sem grant) → nenhuma autoridade KG. O único escritor Gestor Money que alcança é `aplicarOperacaoGasto` →
`RECEBER_TITULO` (web, assistente G007 na conexão de app, worker com assistente): passa a chamar
`enterManualKgTransaction(tx)` **só nesse ramo**, dentro da transação, antes do lock do título — mesma barreira de
versão que o Financeiro já declara em `naTransacaoDoTituloContaReceber`. Demais tipos não declaram.

## 3. Resultados (HEAD final, Node 24)

| Prova | Resultado | Arquivo |
| --- | --- | --- |
| Gestor Money PG g005 / g006 / g007 (mesmos grupos, papéis, grants e critério do `run-gestor-money-pg-suites.mjs`, cluster nativo) | **44/44 · 54/54 · 43/43** (`GM_PG_OK`) | `logs/gm-pg.txt` |
| Teste novo GM-KG (G005): `RECEBER_TITULO` quita título de venda KG; `UPDATE` fora do contrato recusado antes e depois; barreira não vaza (transação nova, conexão fixa); movimento `entrada/receber` único | PASS | `logs/gm-pg.txt` |
| **Mutante** sem `enterManualKgTransaction` | reprova **exatamente** o teste GM-KG (`MANUAL_KG_COMPATIBLE_WRITER_REQUIRED`) | `logs/mutant-gm-kg.txt` |
| **Mutante** sem a migration REVOKE | g006 reprova com as **mesmas 5 falhas do CI** (`CONFIG_INVALIDA`, M/N 2≠1, F/T exit 1) | `logs/mutant-no-revoke.txt` |
| Runner PG KG (banco novo, 5 migrations) | **96/96**; migração/Prisma315/RLS **39/39** (35 + 4 de menor privilégio: 0 funções KG executáveis por PUBLIC/runtime; chamada direta negada com 42501; gatilho dispara e aceita escritor declarado sem EXECUTE) | `logs/pg-kg-runner.txt`, `logs/integration.json`, `logs/migration-compatibility.json` |
| Histórico UN preservado | PASS (antes = depois) | `logs/migration.json` |
| Correção de peso × devolução concorrente (F8 KG, dentro do runner) | PASS | `logs/integration.json` |
| E2E autenticado KG (build real, porta 31479) | **13/13** | `logs/e2e.txt` |
| Build (`npm run build`, sem DB, `MIGRATION_AUTHORITY_ENABLED=false`) | PASS (`MIGRATION_SKIPPED`, `PROXY_PRISMA_ARTIFACT_VERIFIED`) | `logs/build-summary.txt` |
| Typecheck integral (`tsc --noEmit`, heap 6 GB) | **0 erros** | `logs/typecheck.txt` |
| ESLint dos arquivos alterados (`--max-warnings=0`) | PASS | `logs/lint.txt` |
| Unidades `lib/gastos`, `lib/gestor-money*`, `lib/cadastros`, rota `/api/ops/trocas` (Node 24) | 1598 ok, 0 falhas | `logs/unit-gm-cadastros-node24.txt` |

Motor #401 (`troca-service.pg.test.ts`) não foi tocado nesta rodada; prova no CI (`root-pg-suites`) e na 002.

## 4. CI novo

`.github/workflows/padaria-kg-pg.yml`: postgres:17 descartável do próprio job na identidade que os scripts
exigem (127.0.0.1:55479, papel `manual_kg` não superusuário com CREATEROLE, `createrole_self_grant`) → runner PG
KG → build → E2E KG. Fecha a lacuna P3 registrada na 002. Torná-lo **obrigatório** é proteção de branch
(configuração do repositório) — decisão do dono, não feita aqui.

## 5. Revisão independente (subagente, só leitura)

Sem P0/P1. P2: REVOKE por papel não-dono só emite WARNING (migration registrada sem efeito) → **corrigido**
(bloco `DO` de falha fechada). P3 corrigidos: negações do verificador exigem o motivo (42501 / código KG);
teste GM-KG com conexão fixa e asserção do movimento; build do workflow com URL fictícia; runbook "7 helpers".
P3 registrado, **fora do escopo** (pré-existente): `manual_kg_finance_reference_protected` casa título só por
`t.id`; movimento de recebimento com `referenciaId = localKey` não é guardado pelo gatilho de movimento (o
título continua guardado).

## 6. Gates de rollout (inalterados — nenhum executado)

W1 (J4 = merge desta PR; o 9b agora aplica 4 KG + `20261205`), F1, MIG-X, A4–A8, N1, L1, papéis de Production.
GM-KG: **resolvido em código**; ligar Gestor Money e KG na mesma loja continua dependendo de F1/flags.
