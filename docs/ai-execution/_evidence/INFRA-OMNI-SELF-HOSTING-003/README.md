# INFRA-OMNI-SELF-HOSTING-003 — evidências

Data: 2026-12-17 · Worktree `.worktrees/infra-self-hosting-003` · branch `infra/omni-self-hosting-003`
· base `origin/main` = `2f15e48` (mesmo commit da produção Vercel).
Sem push, merge, deploy, migration, alteração em Vercel/AWS/DNS/Neon/Cloudflare, nem conexão a banco.

## 1. Auditoria de dependências da Vercel (runtime)

| Arquivo | Dependência | Tratamento |
|---|---|---|
| `lib/db/datasource-policy.mjs` | exceção de banco de produção só com `VERCEL*` | + ramo self-host com autoridade própria, mais estrita; Vercel inalterada |
| `lib/vendas/sale-numbering-runtime-gate.ts` | writer v2 só com `VERCEL_ENV`+projeto canônico | identidade central; self-host canônico ativa v2 com a mesma flag |
| `lib/vestuario/feature-flags.server.ts` | produção por `VERCEL_ENV` (sem ela = QA → **liberaria catálogo**) | identidade central |
| `lib/identificacao/feature-flags.server.ts` | idem (sem ela = desligado) | identidade central |
| `lib/marketplace/mercado-livre/config.ts` | `testSellersOnly` por `VERCEL_ENV` | identidade central |
| `lib/gestor-money-assistente/whatsapp/piloto-founder.ts` | destino fixo em produção (sem ela = **qualquer destino**) | identidade central |
| `lib/gestor-money-assistente/whatsapp/coexistencia/onboarding.ts` | produção por `VERCEL_ENV`/`NODE_ENV` | identidade central |
| `scripts/backfill-supervisor-pin-hash.ts` | recusa produção por `VERCEL_ENV` | + recusa produção self-host |
| `app/layout.tsx` | `metadataBase` por `VERCEL_URL`; `@vercel/analytics` | `resolvePublicUrl`; Analytics desligado no self-host |
| `lib/api-cors.ts` | origem por `VERCEL_URL` | + `OMNI_PUBLIC_URL`; `VERCEL_URL` ignorado no self-host |
| `app/api/debug/build-version/route.ts` | `VERCEL_GIT_*` | `resolveBuildIdentity` (campos antigos mantidos) |
| `next.config.mjs` | HSTS só com `VERCEL=1`; `BUILD_ID` por `VERCEL_GIT_COMMIT_SHA` | HSTS também no build self-host de produção; fallback `OMNI_GIT_COMMIT_SHA`; `output: "standalone"` só com `OMNI_BUILD_STANDALONE=1` |
| `lib/fiscal/.../wsdl-canonical-production-surface.ts` + rota WSDL | host `omni-gestao-pro.vercel.app` + projeto Vercel | **sem mudança**: fail-closed no self-host (fiscal dormente) |
| `scripts/migration-authority-guard.mjs`, `scripts/vercel-build.mjs` | autoridade de migration no build Vercel | **sem mudança**; self-host não migra |
| `lib/whatsapp/webhook-hmac-policy.ts` | `NODE_ENV` **ou** `VERCEL_ENV` | sem mudança (NODE_ENV=production cobre) |
| `lib/gastos/worker.ts` | monta env explícito `VERCEL=1/preview` para o worker de homologação | sem mudança (caminho legado explícito) |

Fonte única nova: `lib/deploy/deployment-runtime.mjs` (`resolveDeploymentIdentity`, `deploymentEnvironment`,
`isSelfhostProductionAuthority`, `resolvePublicUrl`, `resolveBuildIdentity`, `normalizePublicOrigin`).
Regra: sem `OMNI_DEPLOY_PLATFORM=selfhost` a semântica é **exatamente** a anterior (lê `VERCEL_*`);
com `selfhost`, só `OMNI_*`; `selfhost` + qualquer `VERCEL*` = `conflict` (nunca produção/canônico).

## 2. Validação

| Verificação | Resultado |
|---|---|
| `npm run typecheck` | exit 0 |
| ESLint nos 17 arquivos alterados/novos | 0 problemas |
| `node --test` (runtime, datasource Vercel + self-host, guard, vercel-build, selfhost) | 97 + 8 pass, 0 fail |
| vitest dos módulos afetados (deploy, vendas, vestuário, identificação, ML, Gestor Money, fiscal WSDL, whatsapp) | 890 pass; 1 timeout por carga (`whatsapp-legacy-quarantine`) que passa isolado (4/4) |
| vitest completo | ver seção 6 |
| Build portátil `scripts/selfhost/build-release.mjs` (Windows, Node 26) | `Compiled successfully`, `PROXY_PRISMA_ARTIFACT_VERIFIED`, `SELFHOST_BUILD_OK files=5396`, 155 MB, 0 `.env*`, `migrations: not-executed` |
| 1ª tentativa de build | recusada pela varredura de segredos (falso positivo em `node_modules/next/dist/compiled/*edge-runtime*`); varredura restrita ao código do app + regex endurecida + teste |
| Config Next resolvida vs `origin/main` | **IDENTICAL** em Vercel production, Vercel preview e local; self-host difere só em `headers` (HSTS) e `output` |

### Smoke local da release (ambiente limpo `env -i`, sem nenhuma `VERCEL*`, `DATABASE_URL` apontando para `db.invalid`)

| Passo | Resultado |
|---|---|
| preflight produção com URL http | `FAIL PRODUCTION_PUBLIC_URL_NOT_HTTPS` (esperado) |
| preflight com `VERCEL=1` | `FAIL VERCEL_VARIABLES_PRESENT` (esperado) |
| preflight staging com ID canônico | `FAIL NONPRODUCTION_USES_CANONICAL_DEPLOYMENT_ID` (esperado) |
| preflight produção completa | `OK datasource=selfhost-production` (sem conexão) |
| `node server.js` (127.0.0.1:3100) | Ready |
| `/api/version` | 200 `{"buildId":"2f15e484d95e"}` |
| `/login`, `/`, `/gestao-lojas`, `/manifest.webmanifest`, `/sw.js`, CSS `/_next/static` | 200 |
| `/api/debug/build-version` | `platform: selfhost`, `deployEnv: production`, commit completo, `vercelEnv: null` |
| `/dashboard` sem sessão | 307 → `https://<OMNI_PUBLIC_URL>/login?callbackUrl=%2Fdashboard` (proxy/NextAuth com `AUTH_TRUST_HOST`) |
| Cabeçalhos | HSTS, X-Frame-Options, nosniff, `Cache-Control: private, no-store` no dashboard |
| Banco | nenhuma conexão tentada (host `.invalid`, log limpo) |
| Encerramento | processo do smoke finalizado por PID; porta 3100 livre |

## 3. Garantias: build/start sem migration nem escrita
- `STEPS` do build é fechado (generate → next build → verificação do engine), testado contra `migrate|baseline|db push`.
- Subprocessos do build não recebem `DATABASE_URL`, `DIRECT_URL`, `MIGRATION_AUTHORITY_ENABLED`, `OMNI_AUDIT_DATABASE_URL`, `SHADOW_DATABASE_URL`.
- O build recusa se o guard de migration não devolver SKIP.
- O preflight só avalia variáveis e `runtimeDatasource` (função pura).

## 4. Riscos e limitações
1. **Build de Linux não provado aqui**: o engine Prisma da release é o da plataforma do build (`query_engine-windows.dll.node` neste smoke). A release real precisa ser gerada em Linux x64 (CI). Sem Docker local, por restrição.
2. **Sem prova com banco real**: o smoke não conectou ao Neon (de propósito). Falta login real numa base de QA (`preview`) no host Linux.
3. **Pré-existente, fora do escopo — Prisma Client e `lib/prisma` no bundle do cliente**: um chunk compartilhado do cliente (`/clientes`, `/contador`, `/dashboard/*`) contém o Prisma Client, a política de datasource, o ID do projeto Vercel e nomes de endpoints Neon (sem senhas). O mesmo ocorre em builds de outras branches sem esta mudança (ex.: `omni-saas-001a`, `omni-loyalty-goal004-rc`). Recomenda-se GOAL próprio para achar o import cliente → servidor.
4. Autoridade de migration no self-host não existe (decisão): enquanto houver Vercel, migrations seguem lá.
5. WSDL fiscal externo continua restrito ao host Vercel canônico.
6. `@vercel/analytics` deixa de coletar no self-host.
7. Troca de origem (PWA, cookies, IndexedDB/localStorage offline, webhooks Meta/Stripe, OAuth ML, app Desktop com origem fixa) — ver `docs/deploy/selfhost/README.md` §7.

## 5. Classificação
| Critério | Status | Base |
|---|---|---|
| SELF_HOSTING_COMPATIBLE | **SIM (código)** | todos os gates com identidade self-host explícita; smoke sem `VERCEL*` passou; conflito fail-closed testado |
| VERCEL_COMPATIBLE | **SIM** | config Next idêntica à main nos cenários Vercel; suítes existentes (datasource, guard, vercel-build, gates) verdes sem alteração; `vercel.json`/`vercel-build.mjs`/guard intocados |
| PORTABLE_BUILD_READY | **PARCIAL** | script e pacote standalone provados em Windows; falta a execução em Linux x64 (engine Prisma Linux) |
| PRODUCTION_MIGRATION_READY | **NÃO** | sem host Linux, sem release Linux, sem teste com Neon de QA, sem procedimento de migration self-host, sem janela de corte (domínio, webhooks, PWA, Desktop) |

## 6. Suíte completa (vitest, sem DATABASE_URL/DIRECT_URL, Windows, Node 26)

| Execução | Arquivos com falha | Testes falhos | Testes aprovados |
|---|---|---|---|
| Baseline `origin/main` 2f15e48 (worktree temporária, removida) | 80 | 366 | 12875 |
| Esta branch | 82 | 368 | 12880 |

- Mesmo conjunto de 80 arquivos falha nas duas execuções (componentes do PDV com `localStorage` indefinido no Node 26, PG ausente, `xmllint` ausente) — pré-existente e ambiental.
- Os 2 arquivos a mais (`lib/multi-loja-no-hardcoded-fallback.test.ts`, `lib/ops-inventory-sync-safety.test.ts`) falharam por timeout de 5 s sob carga e passam isolados (9/9).
- **Regressões atribuíveis a esta mudança: 0.** +5 testes aprovados = os novos `selfhost-runtime-gates`.

## 7. Observação sobre a release do smoke
O pacote `dist/selfhost/2f15e484d95e` foi gerado antes do commit, com o mesmo código do commit
desta branch, mas `RELEASE.json.commit` registra a base (`2f15e48`) porque o SHA veio de `git rev-parse HEAD`
naquele momento. A release real deve ser gerada no CI a partir do commit final (o preflight exige
`OMNI_GIT_COMMIT_SHA` = `RELEASE.json.commit`). O pacote local não é artefato de publicação.
