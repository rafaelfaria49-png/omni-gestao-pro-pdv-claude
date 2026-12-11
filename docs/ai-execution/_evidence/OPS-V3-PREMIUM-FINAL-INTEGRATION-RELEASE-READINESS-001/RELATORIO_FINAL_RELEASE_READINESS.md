# OPS-V3-PREMIUM-FINAL-INTEGRATION-RELEASE-READINESS-001 — Relatório final

Data: 2026-12-11 · Base `origin/main` `bfeb49d` · Lab: branch local `lab/ops-v3-premium-release-readiness-001`
(worktree `.worktrees/ops-v3-release-lab-001`, **não publicada**). Nenhum merge, migration, backfill, flag ou deploy
em Production. Heads re-auditados no fim: #443 `bb73583`, #438 `a031993`, #444 `42e5151`, #440 `1623b2a`,
#445 `14db0ac`, #446 `c463e80`, #448 `d0eafce` — inalterados.

## 1. Integração
Merges `--no-ff` em ordem: #443 `b97e857` → #438 `2b0594a` → #444 `a755143` → #440 `7454ddd` → #445 `e4bc213` →
#446 `0c50f74` → #448 `4176323`. Conflitos textuais só em `edicao-completa-actions.ts` e `entrega-actions.ts`
(resolvidos combinando contrato canônico + SEC-02/BE-06). `pdv-servico-actions`, `enterprise-permissions`
(`pdv.receberOs/entregarOs` + `operacoes.verCustos`), `app/actions/ordens.ts` (enum `Cancelada` + redação SEC-02) e
`run-root-pg-suites.mjs` mesclaram limpos e coerentes; `lib/caixa/sessao-caixa-autorizada.ts` repassa `pin.ref` (B-2 × 004).

**Lacunas semânticas encontradas e corrigidas no lab:**
1. `fc220ee` — a Central de Correção (#448) usava o contrato ANTIGO (token global, `SUPERVISOR_ROLE_FILTER`, sem
   escopo de loja) e lançava na "sessão aberta mais recente da loja". Agora: `verifyScopedSupervisorAuthorization`
   (`exigirLojaListada`) + `revalidarSupervisor(strict, travarVinculo)` na transação; caixa só PRÓPRIO.
2. `a0b8c52` — ordem de travas da Central alinhada (OS → supervisor) — P2-1 da revisão independente.
3. `b0bff67` — `createClient` idempotente: corrida real (ver §4).
4. E2E: a C1 renomeou a aba "Receber" → "PDV de Serviços"; 4 specs da `main` usavam o nome antigo (atualizados).
5. `e95a601` — Edição completa (arquivo com conflito) não tinha suíte PG: homologada.

## 2. Validação na árvore integrada
| Gate | Resultado |
|---|---|
| Typecheck (`npm run typecheck`) | 0 erros (2×, inclusive no head final de produto `a0b8c52`) |
| ESLint (arquivos do diff) | 0 erros, 6 warnings |
| Vitest raiz (lib/app/components) | 367 falhas × **371 na `main` limpa**; nenhuma falha nova (conjunto da lab ⊂ main). Causas pré-existentes: Node 26 local (`localStorage` global do Node sombreia o do jsdom), CRLF (calculadora), suítes que exigem PG/env |
| Manifesto PG integrado | `COBERTURA_PG_OK` 30 suítes · `SUITES_PG_OK` · 497 testes; C6 depois 39/39 |
| Build (`npm run build`) | PASS (2×; final no head `a0b8c52`) |
| E2E Playwright (`next start` + NextAuth real + PG descartável) | **8/8**: misto P1 E2E-C/E2E-D, misto 001, R1 caixa próprio, R2 caixa legado bloqueado, R3 Central em leitura (+2 setups) |
| Revisão independente (subagente, contexto limpo) | 0 P0 · 0 P1 · 3 P2 (P2-1 corrigido; P2-2/P2-3 documentados) |

`ops-v4-financeiro-retirada-garantia-002.spec.ts`: só o seletor foi atualizado; não executado (exige fixture/banco `ops_v4_frg_qa*` próprios).

## 3. Calculadora do Caixa (item 6)
As 4 falhas de `fechamento-calculadora-modal.static.test.ts` ocorrem **idênticas na `main` limpa** (`bfeb49d`).
Causa: o teste procura `"\n  }\n"` no fonte; neste checkout Windows (`core.autocrlf=true`) os 3 `.tsx` lidos estão
100% CRLF. Com os fontes normalizados para LF: **14/14**. Defeito do teste (sensível a EOL), não do produto nem da
integração. No CI Linux passa. Correção sugerida (fora do escopo): normalizar `\r\n` no `ler()` do teste.

## 4. Intermitência `ar-cliente-entrega.pg` (item 7)
Corrida real em `createClient` com `idempotencyKey`: T2 fazia o replay antes do commit de T1 e a classificação de
identidade depois — via o próprio cliente idempotente como duplicata (`IDENTITY_REVIEW_REQUIRED`, sem exceção ⇒ o
retry de P2002 não disparava). 20 execuções do teste original: 20/20 (janela estreita). Sonda determinística
(pausa após o replay): **falhava**; com o replay tardio: **passa** — virou teste permanente (A3 AR 9/9).

## 5. Integridade
- **Financeira**: título/caixa/movimentação coerentes em todos os fluxos (manifesto + E2E pelo banco); Edição completa
  recusa mudar cobrança com recebimento (vai ao ajuste); Central fail-closed.
- **Estoque**: `ops_v3_a3_estoque` 4/4, C6 BE-04 (delta oficial, replay, cancelamento restaura).
- **Supervisor**: Central e Edição completa aceitam supervisor INDIVIDUAL só na loja vinculada (loja B recusa);
  PIN global recusado em loja não listada na Central; 004 19/19.
- **Sessão de caixa**: própria passa; alheia/legada recusa (V3, B-2 9/9, C6, E2E R2); snapshot sugere o caixa próprio.

## 6. Pendências classificadas
- P0: 0 · P1: 0.
- P2-2 (pré-existente #438/#446): Edição completa no contrato não estrito — **corrigido na CLOSURE-002** (`07808c6`):
  contrato estrito; transição pela lista `SUPERVISOR_PIN_STORE_IDS` ou supervisor individual (gate G8).
- P2-3: devolução pelo caixa na Central só no caixa do próprio recebimento ainda aberto (fail-closed; documentado).
- Teste da calculadora sensível a CRLF; Vitest de componentes quebra em Node ≥25 (ambiente local).
- UI de co-assinatura de supervisor nas telas legadas (B-2 §3) — pendente; mitigação: cada operador com caixa próprio.

## 7. Entregáveis
`ORDEM_DE_MERGE_E_GATES.md` · `RUNBOOK_MIGRATIONS_440_446.md` · `CHECKLIST_CAIXAS_LEGADOS.md` ·
screenshots `central-leitura-1440.png`, `caixa-legado-recusado-1440.png`.

## 8. OPS-V3-PREMIUM-PRE-RELEASE-CLOSURE-002 (2026-12-11)
- `b0bff67` aplicado na **#438** como `7d65615` (corretivo + teste determinístico). No tree da #438: suíte AR PG 9/9,
  `lib/cadastros` 1116/1116, typecheck 0. Push `a031993..7d65615` (fast-forward). #445/#446 MERGEABLE/CLEAN.
- Edição completa no contrato estrito (`07808c6`): +3 casos PG (loja não listada e lista vazia recusam sem escrita;
  loja listada segue aceitando = transição; política 004 desligada recusa). Suíte C6 42/42; `lib/operacoes-v3` +
  `lib/auth` sem falha nova (2 arquivos = baseline da main); typecheck 0; build do head final.
- Branches remotas (sem PR, sem merge): `claude/ops-v3-premium-integration-lab-001` (preservação do lab) e
  `claude/ops-v3-premium-448-followup-001` (follow-up da #448 ensaiado sobre main+#443…#446 com a #438 nova:
  5 cherry-picks limpos; árvore idêntica ao lab).
- Checklist do Founder: `CHECKLIST_PUBLICACAO_FOUNDER.md`.
