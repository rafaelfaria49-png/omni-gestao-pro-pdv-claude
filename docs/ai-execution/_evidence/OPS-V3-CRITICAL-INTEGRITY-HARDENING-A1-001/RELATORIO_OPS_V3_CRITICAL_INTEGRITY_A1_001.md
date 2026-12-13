# Relatório — OPS-V3-CRITICAL-INTEGRITY-HARDENING-A1-001

Fase A da evolução da Operações V3: **segurança, integridade transacional, permissões,
privacidade e proteção de dados**. Sem redesign, sem mudança de navegação/tema/tokens/layout,
sem schema, sem migration, sem dado produtivo.

| Campo | Valor |
|---|---|
| Base | `origin/main` `c84849a` (mesma base da auditoria) |
| Worktree | `.worktrees/ops-v3-integrity-a1-001` (exclusiva) |
| Branch | `claude/ops-v3-critical-integrity-a1-001` |
| Auditoria de entrada | `docs/ai-execution/_evidence/OPS-V3-PREMIUM-FULL-MATURITY-AUDIT-001/` (4 P0, 14 P1, 16 P2, 8 P3) |
| Outras frentes | Não tocadas (Gestor Money, Marketplace, Padaria, Comercial, Fiscal). `codex/db-migration-reconciliation-001` intocada. |
| Production | 0 leituras, 0 escritas. |

## 1. Resultado da revalidação

Detalhe por achado: `MATRIZ_REVALIDACAO_FINDINGS.md`.

- **4/4 P0 confirmados** por reprodução contra os writers reais em PostgreSQL descartável.
  F04 é **mais amplo** que o auditado (todo estado `*V3`/`*V4`/`estoque*`, não só os campos
  listados); seu impacto real foi **refinado**: a guarda de entrega só aceita "sem cobrança" em
  OS de total zero/sem preço — o forjamento entregava essas OS sem autorização real e com
  auditoria em nome de outra pessoa; OS com saldo positivo continuavam bloqueadas.
- **Achados novos:** N01 (P1) cancelar/entregar pelo patch genérico só exigia `editarOs`;
  N02 (P0, da revisão independente) `faturamento*` pelo patch genérico cancelava título **já
  recebido** ou reescrevia o valor com só `editarOs` — corrigido; N03 (P1) entrega pelo status
  legado pula a guarda financeira V3 — bloqueado (mudança transversal, plano na Fase B).
- **P1 críticos tratados:** F11 (pool global em transação) corrigido; F15 (assinatura em
  branco) corrigido; F18 (OS órfã do Orçamento Rápido) corrigido; F09 reclassificado para P2
  (só exibição; cobrança correta) e a exibição corrigida; F12-SVG não reproduzido (só `<img>`),
  validadores endurecidos; F17 reclassificado para P2.
- **Bloqueados por decisão/autorização:** perfil `caixa` no PDV de Serviço (nova política),
  `baixaEstoqueV3` (decisão de produto), DTO de listagem sem credenciais (mudança transversal,
  Fase B com plano), enum sem `Cancelada` (migration).
- **Falsos positivos:** nenhum entre os P0/P1 revalidados.

## 2. Correções (commits isolados)

| Commit | Achado | Arquivos |
|---|---|---|
| C1 | F04 patch genérico não grava estado do servidor | `lib/operacoes-v3/os-payload-lock.ts` (+ teste) |
| C2 | N01 status pelo patch exige a permissão do status; N02 `faturamento*` pelo patch exige `gerarCobranca` | `app/actions/operacoes.ts` |
| C3 | F02 dinheiro exige `gerarCobranca`; F11 período fechado fora da transação | `lib/operacoes-v3/pdv-servico-actions.ts`, teste FRG-002 alinhado |
| C4 | F01/F03 Atendimento Rápido: autorização antes de gravar, idempotência por operação (chave do pedido), compensação pelo ledger que libera a operação sem dinheiro, coluna `status` | `lib/operacoes-v3/atendimento-rapido-actions.ts`, `lib/operacoes-v3/compensacao-os.ts` (novo), `lib/operacoes-v3/atendimento-rapido-model.ts`, `AtendimentoRapidoV3.tsx`, `AtendimentoRapidoModal.tsx` (V4) |
| C5 | F18 Orçamento Rápido sem OS órfã | `lib/operacoes-v3/orcamento-rapido-actions.ts` (+ teste) |
| C6 | F11 estoque da OS pela transação | `lib/operacoes/adapters/os-estoque.ts` (+ teste) |
| C7 | F12/F15/F09 data URL raster, assinatura no resize, total com desconto | `prova-entrada-model.ts` (+ teste), `SignaturePadV3.tsx`, `ServicosExecutadosV3.tsx` |
| C8 | Regressões PG + manifesto CI | `test/ops-v3-critical-integrity-a1-001/integridade.pg.test.ts`, `scripts/ci/run-root-pg-suites.mjs` |

Preservado (provado por teste): motor financeiro compartilhado, recebimento misto, a prazo
autorizado, idempotência por `operacaoId`, estornos legítimos (gerente), ledger real de
estoque, guarda financeira da entrega, retirada/garantia/retorno (suítes 006/007/FRG-003),
contratos V4, isolamento por loja. Nenhuma tela, rota, token visual ou layout alterado
(mudanças de UI: a operação do atendimento guardada por loja em 2 telas, o reset do pad de
assinatura e o total exibido de um card).

### Decisão de política (sem regra nova)

Receber, estornar, lançar a prazo, reconhecer confirmação pendente e gravar `faturamento*` pelo
patch genérico passam a exigir `editarOs && gerarCobranca` — **a regra que o recebimento misto já
aplicava** e o que a matriz oficial diz (`tecnico.gerarCobranca = false`). Executar serviço
(editar, entregar OS quitada/a prazo autorizado, autorizar entrega sem cobrança de OS sem
valor/garantia) não mudou. Nenhum papel ganhou permissão. A revisão independente apontou que
exigir `gerarCobranca` também para "entrega sem cobrança" seria regra nova — foi revertido e
fica como decisão do Founder.

## 3. Gates

| Gate | Resultado |
|---|---|
| TypeScript (`npm run typecheck`) | PASS (0 erros) |
| ESLint (arquivos alterados) | PASS (0 erros; 1 warning pré-existente em `operacoes.ts:1484`, linha não tocada) |
| Testes novos (33) | Todos passam na branch; **todos os que provam vulnerabilidade falham na `main`** (`MATRIZ_TESTES_REGRESSAO.md`) |
| PG A1 (`integridade.pg.test.ts`) | 17/17 |
| PG fluxo curto (workspace, 002, 004, 005, entrada-readback) | 41/41 |
| PG 006 retirada / 007 retorno | 18/18 · 13/13 |
| PG FRG-001 + FRG-002 | 77/77 (FRG-002 71/71 após o alinhamento) |
| PG FRG-003 garantias | 7/7 |
| PG F9 estornos (consolidação + hardening-002) | 32/32 |
| PG recebimento misto V3 | 90/109 — **as mesmas 19 falhas na `main` `c84849a`** (`hardening-p1-transitivos.pg.ts`) |
| PG datas retroativas | 0/34 — **idêntico na `main`** (fixture de sessão anterior ao contrato de membership: "Sem permissão para esta unidade") |
| PG paridade V4 misto | 0/1 — **idêntico na `main`** (timeout de trava advisory) |
| Suíte raiz sem PG (V3/V4, financeiro, estoque, todo o repo) | Rodada final (após a revisão): 12 707 passam; 365 falham — **nenhuma falha nova atribuível**: todas falham também na `main` (Fiscal XSD/xmllint, PDV offline etc.), exceto `lib/fonts/local-fonts-contract.test.ts`, que falhou uma vez na rodada concorrente ao `npm run build` e **passa 3/3 isolado** na branch (não toca arquivos desta PR) |
| Build (`npm run build`) | PASS (exit 0, rodado de novo após as correções da revisão; webpack + PWA; avisos `[auth] authentication_failed` só do prerender sem env de auth) |
| `git diff --check` | PASS |
| Revisão independente | Subagente de contexto limpo, só leitura, sobre o diff completo: 2 P1 + 3 P2 + nits. Aplicados: R-P1-1, N02 (P1-2), R-P2-1, R-P2-3 (revertido); N03 (P2-2) bloqueado com plano; nits: `server-only` na compensação, cliente duplicado em duplo envio "novo" (registrado), `orcamentoRevisaoAtual` (registrado). Todas as suítes PG afetadas rodadas de novo após as correções. |

Nenhum teste desabilitado, pulado ou enfraquecido. O único teste existente alterado
(FRG-002) codificava o P0 F02 (técnico recebendo); agora assere a negação ao técnico e faz o
recebimento com gerente, mantendo todas as asserções financeiras.

## 4. Riscos residuais e bloqueios

Ver `HANDOFF_OPS_V3_PREMIUM_PHASE_B.md` §4–§5 e `docs/roadmaps/ROADMAP_OPERACOES_OS.md §7.1`.

- A UI ainda mostra botões de dinheiro ao técnico (o servidor recusa) — Fase B.
- Credenciais do aparelho no payload de listagem para usuários autorizados da mesma loja — Fase B (DTO).
- Atendimento Rápido não cria `entregaV3`/garantia/evento de entrega como a entrega normal — decisão de produto.
- Falhas pré-existentes nas suítes `hardening-p1-transitivos`, datas retroativas e paridade — investigação própria.

## 5. Ambiente de teste

PostgreSQL 17.10 local, clusters descartáveis em `127.0.0.1:55491` e `:55439` (trust, só
loopback), schema do datamodel vigente; bancos `ops_v3_a1_qa_*`, `ops_v4_*_qa_*`,
`ops_v3_misto_qa_*`, `fin_final_qa_*`, `ops_datas_qa_*`. Linha de base: worktree destacada em
`c84849a` com o mesmo PostgreSQL. Custo adicional: R$ 0,00.
