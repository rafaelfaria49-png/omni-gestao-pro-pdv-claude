# Runbook · D-ENUM — `Cancelada` na coluna `ordens_servico.status` (PR #440)

GOAL de origem: OPS-V3-PRODUCT-CLOSURE-A3-001 · revisado em OPS-V3-A3-FINAL-RECONCILIATION-002 (2026-12-08).

> **Status: NÃO AUTORIZADO.** Merge da #440, migration em Production, flag em Production, backfill em
> Production, mudança de variáveis de Production e redeploy de ativação dependem de **autorização
> específica do Founder**. Este documento só descreve o procedimento e o que já foi provado em
> PostgreSQL descartável.

## 1. O que muda

| Peça | Efeito | Reversível? |
|---|---|---|
| Migration `20261207120000_ops_v3_os_status_cancelada` | `ALTER TYPE "StatusOrdemServico" ADD VALUE IF NOT EXISTS 'Cancelada'` — aditiva, idempotente, sem reescrita de tabela | O valor do enum **não é removido** no rollback (PostgreSQL não remove valor de enum com segurança). Fica sem uso. |
| Código da #440 | Cliente Prisma passa a conhecer `Cancelada`; leitores (hidratação, rótulo, KPI, relatório) tratam `Cancelada` como cancelada | Sim, **desde que não exista linha `Cancelada`** (§5) |
| Flag `OS_STATUS_CANCELADA_COLUNA=1` | O writer oficial de cancelamento grava `Cancelada` (sem ela: `Aberto`, comportamento histórico) | Sim (desligar + redeploy) |
| Backfill `scripts/ops/backfill-os-status-cancelada.mjs` | Histórico: `Aberto`/`EmAnalise`/`Pronto` + payload cancelado → `Cancelada` | Sim (`--rollback`) |

**Merge = migration.** No projeto canônico (`omni-gestao-pro`), `scripts/vercel-build.mjs` roda
`prisma migrate deploy` em todo deploy de Production (guard: Production + flag explícita + project ID
canônico). Não existe "mergear sem migrar".

## 2. Quem lê a coluna (compatibilidade verificada no código da #440)

| Consumidor | Leitura | Com `Cancelada` |
|---|---|---|
| Prisma Client (todas as rotas/actions que leem `OrdemServico.status`) | enum | **Cliente antigo FALHA** (`Value 'Cancelada' not found in enum`) — provado no drill (§6, passo 7) |
| `prismaStatusToOperacaoStatus` / hidratação | mapa | `cancelada` |
| `labelStatusOS` (`lib/os-status.ts`) | rótulo | "Cancelada"; **não** entra no seletor legado (só leitura) |
| `lib/relatorios/operations.ts` (SQL) | `status::text='Cancelada'` | `cancelada` quando o payload não é confiável |
| KPI de OS abertas (`app/api/dashboard/elite`) | `status IN ('Aberto','EmAnalise')` | Cancelada **deixa** de contar como aberta (antes inflava) — mudança pretendida |
| Cadastros / ficha do cliente / `client-read-api` | `status IN ('Pronto','Entregue')` | sem efeito |
| `lib/operacoes-v3/backfill-entregas.ts` | `status = 'Entregue'` | sem efeito |
| Writers | `operacaoStatusToPrismaStatus` | `Cancelada` **só** com a flag; senão `Aberto` |

Fora do app (mesmo banco): o worker do Gestor Money (checkout estável) **não lê `ordens_servico`**;
o worker fiscal-XSD não acessa o banco de OS. Nenhum outro processo com cliente Prisma antigo lê a
tabela. **Reverificar no dia** se surgiu outro processo.

**Projeto Vercel legado `omni-gestao`** (inspeção só documental; nada alterado): conectado ao mesmo
repositório/branch `main`, **banco distinto**, **sem autoridade de migration** (o guard exige o project
ID canônico). Depois do merge ele publicará o código novo contra um banco sem o valor `Cancelada` — seguro
**enquanto a flag não existir nesse projeto** (o writer gravaria um valor que o banco dele não tem).
Regra: **nunca** definir `OS_STATUS_CANCELADA_COLUNA` no projeto legado.

## 3. Pré-requisitos (dia da janela autorizada)

1. Autorização escrita do Founder para: merge da #440 · flag · backfill · janela.
2. **Ponto de recuperação válido**: criar um branch/restore point Neon do banco de Production
   imediatamente antes do merge e anotar o identificador. O backup citado em `CURRENT_STATUS.md`
   (`br-delicate-sky-acgab3g9`, 2026-11-19) **não serve** — é antigo. Sem ponto novo, não seguir.
   (Não foi possível verificar retenção/PITR do plano Neon neste GOAL: exige credencial de Production.)
3. Janela sem cancelamento de OS em curso (o cancelamento é raro; avisar a loja).
4. `main` verde (typecheck, build, suítes PG do manifesto), #440 atualizada com a `main`.
5. **Inventário datado de clientes Prisma** que acessam o banco de Production (apps Vercel, workers,
   crons, scripts agendados): registrar data/hora e, para cada um, se lê `ordens_servico` e com qual
   build. O levantamento de 2026-12-08 (§2) não vale para o dia da janela. Sem esse registro, não seguir.

## 4. Ordem de implantação (nunca pular etapa)

1. **Merge da #440** → deploy canônico aplica a migration + publica código compatível, **flag desligada**.
   Verificar: deploy `success`, log `MIGRATION_SUCCEEDED`, `enum_range` com `Cancelada`, telas de OS abrem.
2. **Observar** (mínimo 1 dia útil) com a flag desligada: nada muda para o usuário.
3. **Ligar a flag** `OS_STATUS_CANCELADA_COLUNA=1` no projeto canônico (Production) + **redeploy**
   (variável só vale após novo deploy). Novos cancelamentos passam a gravar `Cancelada`.
4. **Backfill do histórico** por procedimento autorizado (o CLI recusa Production — §7):
   `dry-run` → conferir candidatas → `--apply` por loja/lotes → exigir `restantes=0`.

## 5. Rollback

### 5.1 Voltar só o comportamento (código fica)
Desligar a flag + redeploy. O código novo lê `Cancelada` normalmente; nenhuma ação no banco é exigida.

### 5.2 Voltar o código para antes da #440 (instant rollback / promote / revert)
**Proibido enquanto existir qualquer linha `Cancelada`**: o cliente Prisma antigo falha ao ler a OS
(listas, detalhe, KPIs). Sequência obrigatória:

1. **Desligar a flag e redeployar o código ATUAL** (compatível). Isto bloqueia novas escritas
   `Cancelada`: com a flag desligada o writer grava `Aberto`.
2. Aguardar a drenagem das instâncias antigas (funções com a flag ainda ligada) — ≥ 15 min.
3. Rodar o rollback do histórico **até `restantes=0`**: em Production pelo **SQL revisado do §8.4/§8.5**
   (o CLI `--rollback` recusa Production; ele vale para PG descartável/homologação). O lote usa
   `FOR UPDATE SKIP LOCKED`: linha travada por escrita concorrente é pulada e aparece na recontagem —
   repetir o lote até zerar (no CLI: código 2 `[INCOMPLETO]`).
4. Verificação final: `SELECT count(*) FROM ordens_servico WHERE status::text = 'Cancelada'` = **0**.
5. Só então voltar o código. O valor `Cancelada` continua no enum, sem uso (inofensivo para o cliente
   antigo, provado no drill, passo 3).
6. **Varredura depois do rollback de código** (§5.3).

### 5.3 Varredura pós-rollback de código
Deployments antigos da #440 com a flag ligada continuam acessíveis por URL imutável da Vercel e podem
gravar `Cancelada` depois do rollback. Rodar a recontagem do §8.5 **logo após** voltar o código, **após
1 h** e **após 24 h**; qualquer valor > 0 → §8.5 de novo e identificar a origem (deployment com a flag).
Remover/proteger esses deployments é decisão do Founder (não feito neste GOAL).
Se o rollback de código foi feito **sem** este procedimento, seguir o §9.

Rollback do histórico devolve `Cancelada → Aberto` (valor que o writer grava com a flag desligada); os
colapsos antigos errados (`EmAnalise`/`Pronto`) não são restaurados — intencional.

## 6. Drill em PostgreSQL descartável (2026-12-08)

Loopback `127.0.0.1:55491`, banco `ops_v3_a3_enum_qa_drill` criado do datamodel da `main` (enum sem
`Cancelada`), massa sintética `qa-drill-*`. "Código antigo" = cliente Prisma gerado da `main`; CLI = o
da #440 com a política de datasource não-produtiva intacta.

| # | Passo | Resultado |
|---|---|---|
| 0 | Código antigo lê antes da migration | OK |
| 1 | CLI antes da migration | `ENUM_SEM_CANCELADA`, exit 1 |
| 2 | Migration 2× | OK; 2ª = no-op (`already exists, skipping`) |
| 3 | Código antigo lê depois da migration, sem linhas `Cancelada` | **OK** (migração antes do código é segura) |
| 4 | Dry-run | `candidatas=2` (só as canceladas não-finais; `Entregue` contraditória fica para revisão) |
| 5 | `--apply` sem flag | `ABORT`, exit 1 |
| 6 | `--apply` com flag, lote 1 | `alteradas=2 lotes=2 restantes=0` |
| 7 | Código antigo com linhas `Cancelada` | **FALHA**: `Value 'Cancelada' not found in enum` (prova do risco de §5.2) |
| 8 | `--rollback` com flag ligada | `ABORT`, exit 1 |
| 9 | `--rollback` sem flag | `alteradas=2 restantes=0` |
| 10 | `count(*) WHERE status='Cancelada'` | 0 |
| 11 | Código antigo depois do rollback | **OK** |
| 12 | CLI com `VERCEL_ENV=production` | `ISOLATION_SCOPE_BLOCKED: RUNTIME_CONTEXT`, exit 1 |

Suíte automatizada `test/ops-v3-a3-enum/cancelada.pg.test.ts` (no manifesto de CI): 6/6, incluindo
**rollback sob escrita concorrente** (linha travada por outra transação é pulada e acusada em
`restantes`; escrita tardia `Cancelada` também; reexecução zera). Mutação que remove a recontagem
derruba o teste.

### 6.1 SQL revisado do §8 no mesmo banco (2026-12-08)

Blocos SQL extraídos **deste arquivo** (sem redigitar) e executados com `psql`; 4 linhas de borda acrescentadas.

| # | Passo | Resultado |
|---|---|---|
| S1 | §8.1 | `1` |
| S2 | §8.2 sem filtro / núcleo (CLI dry-run) | loja 4 + loja2 1 = **5** / núcleo `candidatas=5` (loja: 4) — iguais; 1 contraditória (`Entregue`) |
| S3 | §8.3 com filtro de loja, repetido | `UPDATE 4` → `UPDATE 0`; recontagem: só loja2 resta |
| S4 | §8.3 sem filtro | `UPDATE 1` → `UPDATE 0`; recontagem: 0 candidatas |
| S5 | Linhas finais | as 5 candidatas `Cancelada`; V3 `aberta` com `operacaoStatus` cancelada e `Entregue` contraditória **intocadas** (mesma regra do núcleo) |
| S6 | §8.5 com uma linha travada por outra transação | `UPDATE 4` → `UPDATE 0`, **recontagem = 1** (o `UPDATE 0` sozinho não prova nada) |
| S7 | §8.5 depois de liberar a trava | `UPDATE 1` → `UPDATE 0`; recontagem **0** |
| S8 | Núcleo (CLI dry-run) depois do rollback SQL | `candidatas=5` — estado idêntico ao de antes do apply |

## 7. Backfill em Production — procedimento futuro (precisa de autorização)

O CLI **recusa** Production por desenho (`scriptDatasource` → `nonproductionDatasource`). Não contornar
essa proteção (não falsificar `VERCEL_ENV`, não editar a política). Caminho previsto, a ser aprovado:

- executor único e auditável com credencial de Production fornecida pelo Founder **no momento**,
  reutilizando **o mesmo núcleo** `os-status-cancelada-core.mjs` (dry-run → apply → `restantes=0`), com
  saída registrada como evidência; ou
- SQL revisado equivalente ao núcleo, executado pelo Founder no console Neon, na mesma sequência.

Em ambos: `dry-run` primeiro, conferência das candidatas por loja, apply por loja/lotes, verificação
`restantes=0`, e o mesmo procedimento invertido pronto para o rollback (§5.2). O SQL revisado está no §8.

## 8. SQL revisado (executor de Production) — equivalente ao núcleo

Para o caminho "SQL revisado no console Neon" do §7 e, **obrigatoriamente**, para o rollback do §5.2
(o CLI recusa Production). É o SQL do núcleo `os-status-cancelada-core.mjs` com os parâmetros
expandidos; a equivalência foi provada no drill (§8.6). Quem executa: o Founder, no console SQL do
Neon do banco de Production, com a saída de cada passo copiada para a evidência da janela.

Regras: cada comando roda sozinho (autocommit — cada lote é uma transação curta); **não** envolver em
`BEGIN … COMMIT` manual; **não** editar a condição. Para restringir a uma loja, acrescente
`AND "storeId" = '<storeId>'` **no mesmo ponto** indicado em todos os comandos do passo.

### 8.1 Pré-checagem (migration aplicada?)
```sql
SELECT count(*) AS tem_cancelada FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
 WHERE t.typname = 'StatusOrdemServico' AND e.enumlabel = 'Cancelada';
-- esperado: 1. Se 0 → parar (a migration não foi aplicada).
```

### 8.2 Dry-run do apply (candidatas por loja)
```sql
SELECT "storeId", count(*) AS candidatas FROM ordens_servico
 WHERE status::text IN ('Aberto','EmAnalise','Pronto')
   AND (CASE WHEN payload->>'operacaoStatusV3' IN ('aberta','diagnostico','aguardando_aprovacao','aprovado','em_execucao','aguardando_peca','pronta','recebida','entregue','cancelada')
        THEN payload->>'operacaoStatusV3' = 'cancelada'
        ELSE btrim(COALESCE(payload->>'operacaoStatus', payload->>'status')) = 'cancelada' END)
   -- [filtro de loja opcional aqui]
 GROUP BY "storeId" ORDER BY "storeId";
-- Contraditórias (Entregue + cancelada): só para revisão humana, NÃO entram no apply.
SELECT "storeId", count(*) AS contraditorias FROM ordens_servico
 WHERE status::text = 'Entregue'
   AND (CASE WHEN payload->>'operacaoStatusV3' IN ('aberta','diagnostico','aguardando_aprovacao','aprovado','em_execucao','aguardando_peca','pronta','recebida','entregue','cancelada')
        THEN payload->>'operacaoStatusV3' = 'cancelada'
        ELSE btrim(COALESCE(payload->>'operacaoStatus', payload->>'status')) = 'cancelada' END)
 GROUP BY "storeId" ORDER BY "storeId";
```

### 8.3 Apply (um lote; repetir até `UPDATE 0`) — só com a flag LIGADA e redeployada (§4.3)
```sql
WITH alvo AS (
  SELECT id FROM ordens_servico
   WHERE status::text IN ('Aberto','EmAnalise','Pronto')
     AND (CASE WHEN payload->>'operacaoStatusV3' IN ('aberta','diagnostico','aguardando_aprovacao','aprovado','em_execucao','aguardando_peca','pronta','recebida','entregue','cancelada')
          THEN payload->>'operacaoStatusV3' = 'cancelada'
          ELSE btrim(COALESCE(payload->>'operacaoStatus', payload->>'status')) = 'cancelada' END)
     -- [filtro de loja opcional aqui]
   ORDER BY id LIMIT 500 FOR UPDATE SKIP LOCKED
)
UPDATE ordens_servico o SET status = 'Cancelada'::"StatusOrdemServico"
  FROM alvo WHERE o.id = alvo.id AND o.status::text IN ('Aberto','EmAnalise','Pronto');
```
Depois do último `UPDATE 0`, rodar de novo o 1º comando do §8.2 (recontagem = `restantes`):
**exigir zero linhas**. Linha travada por escrita concorrente é pulada pelo `SKIP LOCKED` e aparece
aqui — repetir o lote até zerar.

### 8.4 Dry-run do rollback
```sql
SELECT "storeId", count(*) AS canceladas FROM ordens_servico
 WHERE status::text = 'Cancelada'
   -- [filtro de loja opcional aqui]
 GROUP BY "storeId" ORDER BY "storeId";
```

### 8.5 Rollback (um lote; repetir até `UPDATE 0`) — só com a flag DESLIGADA e redeployada (§5.2.1)
```sql
WITH alvo AS (
  SELECT id FROM ordens_servico
   WHERE status::text = 'Cancelada'
     -- [filtro de loja opcional aqui]
   ORDER BY id LIMIT 500 FOR UPDATE SKIP LOCKED
)
UPDATE ordens_servico o SET status = 'Aberto'::"StatusOrdemServico"
  FROM alvo WHERE o.id = alvo.id AND o.status::text = 'Cancelada';
```
Recontagem final (sem filtro de loja, sempre): `SELECT count(*) FROM ordens_servico WHERE status::text = 'Cancelada';`
→ **0**. Sem zero, o código antigo não pode voltar.

### 8.6 Prova de equivalência (PG descartável, 2026-12-08)
Banco `ops_v3_a3_enum_qa_drill` + 4 linhas de borda (`EmAnalise` legado com `operacaoStatus`,
`operacaoStatusV3` inválido com `status` `" cancelada "` em `Pronto`, V3 `aberta` vencendo
`operacaoStatus` cancelada, 2ª loja). Resultado na tabela do §6.1.

## 9. Rollback de código feito por engano (Cancelada já existe)

Sintoma: listas/detalhe/KPIs de OS falham com `Value 'Cancelada' not found in enum` logo depois de um
instant rollback/promote para build anterior à #440.

1. **Imediato**: rodar §8.5 até `UPDATE 0` e a recontagem dar 0 — o código antigo volta a ler as OS
   (as canceladas ficam como `Aberto`, exatamente o que o código antigo grava para cancelada).
2. Conferir se a flag ainda existe em algum deployment servindo tráfego; se existir, o passo 1 tem de ser
   repetido depois da varredura do §5.3.
3. Registrar o incidente (horário do rollback, linhas convertidas por loja) na evidência.

