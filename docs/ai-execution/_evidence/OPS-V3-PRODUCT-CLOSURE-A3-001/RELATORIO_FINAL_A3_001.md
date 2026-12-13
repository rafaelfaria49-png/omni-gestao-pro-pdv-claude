# OPS-V3-PRODUCT-CLOSURE-A3-001 — Relatório final

Data: 2026-12-07 · Base: `origin/main` = `41d9ed4` (A1 #434 `a2eace0` + A2 #435 `41d9ed4`, MERGED).
Custo adicional: R$ 0,00. Nenhum merge feito pela IA; nenhuma migration, backfill ou flag em Production.

## 1. PRs publicadas (todas DRAFT, base `main`, independentes entre si)

| PR | Fatia | Decisão / pendência | Toca |
|---|---|---|---|
| #436 | Corrida recusa do orçamento × recebimento em lote + registro A1/A2 + este relatório | P-1 | testes, docs |
| #437 | `movimentaEstoqueV3` explícito (sim/não/ausente) | D-ESTOQUE | adapter de estoque, Nova OS, custos, prévia V4 |
| #438 | Caixa recebe e entrega OS pelos writers oficiais | D-CAIXA-1, D-CAIXA-2 | RBAC (`pdv.receberOs`/`pdv.entregarOs`), actions do caixa |
| #439 | Cliente idempotente + Atendimento Rápido pela entrega oficial | D-AR-CLIENTE, P-3 | Cadastros (criação com chave), AR |
| #440 | `Cancelada` na coluna `status` (migration aditiva + flag + backfill) | D-ENUM | `prisma/schema.prisma`, migration ⚠️ |
| #441 | GET das rotas REST legadas sem dados sensíveis | P-2 | 2 rotas + projeção de listagem |
| #442 | Leitura da OS sem escrita de garantia | P-4 (parcial) | `getOrdem`, hidratação, 2 writers |

Todas mergeiam limpas entre si (integração local das 7). Única área protegida tocada: `schema.prisma`
na #440, autorizada pela D-ENUM. **#440: o merge aplica a migration em Production** (`vercel-build.mjs`
→ `prisma migrate deploy`); exige autorização específica do Founder — ordem e rollback no corpo da PR.

## 2. Decisões aprovadas — estado

- **D-ESTOQUE (#437): implementada.** Ausente = legado; `nao` nunca movimenta; custo comercial separado
  da movimentação (fonte `sem_movimento_os`); ledger oficial; sem reprocessar histórico. Edição completa
  valida o valor. *Sem UI* da escolha nos painéis de orçamento (só Nova OS) → Fase B.
- **D-CAIXA-1/2 (#438): implementadas no servidor.** Recebe integral/parcial só na própria loja com sessão
  de caixa ABERTA; busca, resumo e comprovante sem dados sensíveis; sem desconto/estorno/a prazo; entrega só
  Pronta/Recebida pela guarda financeira oficial. *Sem UI* → Fase B. **Para o Founder confirmar:** "sessão
  autorizada" = qualquer sessão aberta da loja (igual ao lote do PDV), e OS com dispensa de cobrança já
  autorizada pelo gerente pode ser entregue pelo Caixa.
- **D-AR-CLIENTE (#439): implementada.** Chave por loja + `operacaoId`; nunca funde clientes (divergência =
  `IDENTITY_CONFLICT`); sem chave, cadastro idêntico ao atual.
- **D-ENUM (#440): PR pronta, NÃO aplicada.** Flag `OS_STATUS_CANCELADA_COLUNA` desligada por padrão.

## 3. Pendências técnicas — estado

| # | Estado |
|---|---|
| P-1 corrida recusa × recebimento | **Coberta** (#436): as duas ordens de lock, writers reais |
| P-2 rotas REST legadas | **Coberta** (#441), incluindo o legado `aparelho.senha`; `anexos` com `data:` seguem (exceção deliberada da A2) |
| P-3 AR fora da entrega oficial | **Coberta** (#439): libera + `registrarEntregaV3` |
| P-4 garantia | **Parcial** (#442): leitura pura + status efetivo; writers persistem a expiração. **Fonte única (tabela × `termosGarantiaV3`) e backfill NÃO feitos** |
| P-5 vencimentos antigos (fuso) | Registrada, não tratada |
| P-6 19 falhas preexistentes `ops-v3-recebimento-misto` | Registrada, **não triada** nesta GOAL |
| P-7 falhas locais preexistentes | Registrada; novas observações abaixo |
| P-8 nits (`faturarOS` órfã, `OSDetalhe`) | Registrada (backlog §7.1) |

Preexistentes observados (não corrigidos, fora do escopo):
- `test/ops-datas-retroativas-001/datas.pg.ts` falha 34/34 na `main` (drift do mock de sessão; não está no CI).
- `scripts/contador/setup-storage.test.ts` e `lib/auth/pwa-cache-privacy.test.ts` falham igual na `main`.

## 4. Gates

- PG descartável (loopback, massa `qa-*`), cada suíte nova com **mutação** que a derruba:
  A3 corrida · estoque 4/4 · caixa 7/7 · AR 8/8 · enum 5/5 · REST 3/3 · garantia 2/2; A1 17/17.
- Unitários das fatias verdes (DTO 6/6, edição 18/18, garantia 16/16).
- ESLint limpo nos arquivos alterados das 7 fatias.
- `npm run typecheck` na integração das 7 fatias: **exit 0**.
- `npm run build` na integração: **exit 0** (`MIGRATION_SKIPPED`, `PROXY_PRISMA_ARTIFACT_VERIFIED`).
- Revisão independente (subagente, leitura): nenhum P0/P1; P2 aplicados (garantia nos writers, `aparelho.senha`,
  chave com `.`, validação do `movimentaEstoqueV3`, asserção do teste do caixa, backfill de colapsos antigos e
  aviso de rollback); itens de produto e nits registrados nas PRs.
- CI: ver o estado de cada PR no GitHub (registrado no relatório entregue ao Founder).

## 5. Preservação e limpeza

- `PUBLICACAO_E_FECHAMENTO_003.md` atualizado (§3/§4 com estado, §5 handoff Fase B); a cópia original da A2
  ficou ao lado como `PUBLICACAO_E_FECHAMENTO_003_ORIGINAL_A2.md`.
- Auditoria original intocada: `docs/ai-execution/_evidence/OPS-V3-PREMIUM-FULL-MATURITY-AUDIT-001/`
  (7 documentos versionados + 36 screenshots só no checkout principal, não versionados).
- Worktrees A1 e A2 removidas (branches já em `main`; junção de `node_modules` da A2 removida como link
  antes); `git worktree prune`. As worktrees das fatias ficam até o destino das PRs.
