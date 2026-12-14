# Evidência — OMNI-SAAS-002-ENTITLEMENT-TRIAL-USER-LIMIT-FULL-IMPLEMENTATION

- Branch: `feat/omni-saas-002-entitlement-trial-user-limit` · PR #458 (DRAFT, base = 001B #454).
- Base preservada: #454 HEAD `5ec5147` · #398 HEAD `317f3b2` · main `2f15e48`.
- Ambiente: Windows, Node 24.24, PostgreSQL 17 descartável em loopback (porta 55497, bancos `saas_*`
  criados vazios e apagados), nenhum `.env`, nenhuma credencial real, nenhum email real.
- Production: **0 mutações**. Enforcement, cadastro público e provisionamento comercial **OFF**.

## Validações locais

| Validação | Resultado |
| --- | --- |
| Typecheck integral (`npm run typecheck`) | `TYPECHECK_INTEGRAL_OK` 6728/6728 arquivos, 0 diagnósticos (refeito após as correções da revisão) |
| ESLint (arquivos alterados) | 0 erros (1 aviso preexistente em `app/actions/operacoes.ts:1657`) |
| Build (`VERCEL=1`, heap 3584) | PASS antes e depois das correções da revisão |
| Vitest sem PG (`test:root:sem-pg`) | 13 470 passaram; 12 falhas, nenhuma do SAAS-002 após correção: 1 corrigida (identificação esperava a classe); 2 só sob carga (passam isoladas); 4 estáticas do caixa por CRLF da cópia local (CI é LF); fiscal `xmllint`, contador e fiscal-dry-run dependem do ambiente |
| Unitários SaaS (`lib/saas`, `lib/auth`, pending-sync) | verdes; `enforcement.test.ts` 24/24; guarda do inventário 14/14; após as correções: 1087 unitários dos arquivos afetados verdes |
| Preparador PG (`scripts/saas/prepare-pg.mjs`, base `origin/main`) | BASELINE_OK · MIGRATION_OK ×2 · ROLLBACK/REAPLICAÇÃO 001B OK · LEGADO_PRESERVADO · INTEGRIDADE_OK · **DRIFT_ZERO** (nenhuma migration nova) |
| Runner PG da raiz (manifesto do CI) | **SUITES_PG_OK — 26/26 grupos, 593 testes, 0 falhas** (PDV, Caixa, Trocas, Financeiro, OS V3/V4, Aparelhos, SaaS) |
| `lib/saas/entitlement-002.pg.test.ts` (nova) | 20/20 em banco limpo (18 + P2-01 + P2-03) |
| Playwright real (`run-cadastro-e2e.mjs`, fases A–D) | 12/12 (A 5 · B 1 · C 1 · D 5), antes e depois das correções |

## Matriz exigida pelo GOAL → prova

| Cenário | Prova |
| --- | --- |
| Relógio controlado no dia 6 | PG "dia 6: pleno"; unit "dia 6 do teste" |
| Instante exato do vencimento | PG "instante EXATO" (fronteira semiaberta, `date_trunc` ms) |
| Cron atrasado | PG "vencido há 3 dias sem cron … limitedSince = trialEndsAt, uma vez" (2 pools concorrentes) |
| JWT antigo | PG "claim recalculado do banco"; unit `auth-jwt-sombra` (recorte de módulos) |
| Suspensão / cortesia | PG "suspensão prevalece sobre cortesia"; "revogar cortesia"; E2E fase D |
| Modo limitado / bloqueado | unit `decidirPorModo`; E2E "vencido SEM cron" e "suspensão" |
| Caixa aberto antes / caixa novo depois / operação após 24 h / fechamento após 24 h | PG "sessão aberta antes …" (inclui zero efeito após recusa) |
| Venda offline pendente / replay / data forjada | PG "venda offline pendente …", "replay depois do teto", "data forjada"; unit pending-sync |
| Escrita × mudança de assinatura concorrentes | PG "a suspensão espera a venda em curso" (`FOR SHARE`, 2 pools) |
| Limite de usuários concorrente / multiloja / reativação / desativado / plataforma / acima do limite | PG bloco "limite de 2 usuários"; E2E "2º entra, 3º recusado, reativação recusada" |
| Isolamento entre organizações | PG "suspender A não afeta B"; status route com `canAccessStore` |
| Lojas legadas inalteradas | PG "lojas legadas"; E2E "loja legada com a flag ligada"; runner PG 26/26 com flag OFF |
| Provisionamento assistido | PG "cria Organization + … alias não ganha 2º teste" |
| Cadastro self-service / recuperação de senha | `cadastro.pg.test.ts` 44/44; E2E fase A (cadastro, verificação concorrente, recuperação) |
| Regressão PDV/Caixa/Financeiro | runner PG 26/26 |
| Compatibilidade estoque canônico (#455) | `git merge-tree` (abaixo) |
| Inventário sem lacunas | guarda 12/12 + 3 provas de mutação |
| Drift de migration | DRIFT_ZERO |

## Defeitos reais encontrados pelos testes e corrigidos

1. `assertVagaUsuario`: `SELECT pg_advisory_xact_lock(...)` devolve `void` e o Prisma `$queryRaw` não
   desserializa — toda checagem de vaga quebraria. Corrigido com `::text`.
2. Provisionamento de loja que já nasce limitada (teste já usado) recusava o próprio titular e
   revertia tudo — o cliente nunca teria conta para contratar. Corrigido (`titularDaLoja`).
3. Ações de OS V3/V4 autorizavam só por papel+loja (`requireEnterpriseWith`), sem módulo: loja
   comercial sem `service` criaria OS chamando a Server Action. Corrigido (`guard-os-comercial`) e a
   guarda do inventário agora exige gate de módulo em toda entrada `fora_do_plano`.

## Compatibilidade com #455 (`git merge-tree --write-tree HEAD pr/455`)

- `lib/ops-upsert-venda.ts`, `lib/pdv/trocas/troca-service.ts`, `app/actions/estoque.ts`: mesclam
  sozinhos. Ordem resultante no escritor: replay durável da #455 → `exigirAssinaturaParaVenda` →
  `v2.allocate` (holds). Correta.
- Conflito textual: `app/api/ops/devolucao/route.ts` (a checagem do SAAS-002 é a 1ª instrução da
  transação; manter antes das travas da #455). `next.config.mjs` e `scripts/ci/typecheck-serial.mjs`
  conflitam pelo empilhamento 001A/001B, não pelo SAAS-002.
- Nenhum código da #455 importado; motor de estoque não alterado.

## Revisão independente nº 1 (somente leitura) → correções

Veredito da revisão: REQUEST_CHANGES (único bloqueio P1-01). Itens 1–12 do GOAL OK exceto o 6;
resíduos F-02…F-09 do 001B OK. Tratamento de cada achado: `docs/comercial/SAAS_002_ENTITLEMENT_TESTE_LIMITE.md` §13.1.

Provas de mutação (teste novo × código anterior restaurado de `HEAD`, depois devolvido):

| Achado | Teste | Código anterior | Código corrigido |
| --- | --- | --- | --- |
| P1-01 | `lib/saas/admin-users-vagas.test.ts` | 2 falhas | 3/3 |
| P2-01 | PG "P2-01: suspender e reativar…" | falha | passa |
| P2-06/P2-08 | `lib/saas/module-access-alvo.test.ts` | 2 falhas | 4/4 |
| P2-03 | unit `enforcement.test.ts` + PG "P2-03" | — | passam |
| P2-04/P2-05 | guarda do inventário (2 regras novas) | — | 14/14 |
| P2-02 | `auth-jwt-sombra.test.ts` (falha fechada + P2022) | — | passa |

Observado no PG descartável: o INSERT de `sessoes_caixa` leva `abertaEm` como parâmetro (`$7`),
ou seja, relógio da aplicação — base do P2-07.

## Revisão independente nº 2 (HEAD `a749542`) → correções

Veredito: REQUEST_CHANGES (único bloqueio R-01, P1: o "depois" do PATCH ainda vinha da leitura velha).
Itens 2–10 OK. Tratamento de R-01…R-08: documento do SAAS-002 §13.1, "Revisão independente nº 2".

| Prova | Código anterior (`a749542`) | Corrigido |
| --- | --- | --- |
| `admin-users-vagas.test.ts` R-01 (a) reativado no meio + loja nova; (b) loja nova no meio + reativação | 2 falhas | 5/5 |
| Suíte PG nova com preparo na base do CI (`origin/feat/omni-saas-001b-…`) | 0/20 (`42883`) | 20/20 (e 20/20 com `origin/main`) |

Revalidação completa após as correções (sequencial):

| Validação | Resultado |
| --- | --- |
| Typecheck integral | `TYPECHECK_INTEGRAL_OK` 6728/6728, 0 diagnósticos |
| Build (`VERCEL=1`) | PASS |
| Playwright fases A–D | 12/12 |
| Runner PG da raiz **com a base do CI** (`SAAS_BASE_REF`/`APARELHOS_BASE_REF` = branch da 001B) | `SUITES_PG_OK` 26/26 grupos, 595 testes, 0 falhas |
| Unitários dos arquivos afetados + `lib/saas` | 1444 passaram (única falha: integração que exige PG, coberta pelo runner) |
| ESLint (alterados) | 0 problemas |

## Revisão independente nº 3 (HEAD `074e41e`) — FINAL

Veredito: **APPROVE_WITH_NITS** (R-01 fechado; nenhum P0/P1/P2; `git diff 5ec5147..074e41e -- prisma/` vazio;
deadlock PATCH × POST × provisionamento analisado: sem ciclo). Nits N-01/N-02/N-03/N-05 corrigidos no
commit seguinte (unitários afetados 366/366, ESLint 0, typecheck integral refeito); N-04 documentado.
