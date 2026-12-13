# Backlog — 219 falhas do `vitest run` cru (fora do escopo do harness)

Registro do GOAL OPS-V3-A3-SECURITY-CLOSURE-003 (2026-12-08). Estas falhas **não** foram corrigidas aqui, e nenhuma delas vem das PRs A3 ou de segurança.
- A mesma contagem (219) aparece na `main` pura (5071e68) e na integração main + #437 + #438.
- Nenhum teste foi desligado.

Comando: `npx vitest run` na raiz, sem banco. O gate de CI é outro (`npm run test:root:sem-pg` / `test:root:pg`).

| Arquivo | Falhas | Causa observada (primeira mensagem) | Classe |
|---|---|---|---|
| `lib/pdv/parity-pin-keymap.component.test.ts` | 104 | asserções do PIN vigente do Supermercado (`remove`/`clear` com erro) | componente/jsdom |
| `lib/pdv/current-main-correction.component.test.ts` | 34 | `Cannot read properties of undefined (reading 'clear')` | componente: ambiente sem `localStorage`/IndexedDB |
| `lib/pdv/classic-weight-sale-guard.component.test.ts` | 16 | idem | componente |
| `lib/pdv/parity-{venda-completa,supermercado,classic}-finalize-audit.component.test.ts` | 13+13+13 | `reading 'clear'` / `reading 'releaseWrite'` | componente |
| `lib/pdv-scale-visor.component.test.ts` | 11 | `reading 'clear'` | componente |
| `lib/pdv/parity-assistencia-finalize-audit.component.test.ts` | 10 | idem | componente |
| `lib/operacoes-v3/workspace-actions.pg.test.ts` | 3 | `BLOQUEIO_EXPLICITO_PG` (exige banco descartável) | PG fora do runner PG |
| `lib/pdv/classic-offline-sequence.component.test.ts` | 1 | `reading 'clear'` | componente |
| `lib/operacoes-v4/entrada-readback.integration.test.ts` | 1 | `BLOQUEIO_EXPLICITO_PG` | PG fora do runner PG |
| `lib/auth/pwa-cache-privacy.test.ts` | 1 | `reading 'setItem'` (sem `localStorage`) | ambiente |

Próximo passo sugerido, em PR própria:
1. Decidir se os `*.component.test.ts` rodam com `environment: jsdom` + polyfill de storage, ou se saem do `vitest run` cru.
2. Fazer o `vitest run` cru excluir `*.pg.test.ts` e `*.integration.test.ts`, que já têm runner próprio.
