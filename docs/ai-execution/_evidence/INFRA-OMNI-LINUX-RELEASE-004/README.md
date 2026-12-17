# INFRA-OMNI-LINUX-RELEASE-004: evidências

- **Branch:** `infra/omni-self-hosting-003`, local, **sem push**.
- **Base:** `origin/main` `2f15e48`, mais os commits do GOAL 003 (`18104cb`, `9f4d80a`).
- **Execução:** 2026-12-17, Windows 11, Node 24.24.0 portátil (mesma major do CI e do `engines`).
- **Não feito:** nenhuma alteração em produção, Vercel, DNS, Neon, AWS, GitHub remoto ou banco.
  Nenhum push, merge, deploy, migration ou disparo de workflow. Nenhum segredo produtivo foi usado no build.

## Commits

| SHA | Conteúdo |
|---|---|
| `aba9a73` | Bundle: três cadeias client → Prisma separadas. Gate `verify-client-bundle.mjs`. `homologate-staging.mjs`. `dist/selfhost` fora de tsc/vitest/eslint |
| `44f3b75` | WSDL fiscal: equivalência self-host fechada por padrão. Workflow Linux manual. `MIGRATIONS.md`, `DOMAIN_CHANGE.md`, `AWS_STAGING_PLAN.md` |
| `a928227` | Bundle: chunk assíncrono do Contador HUB (achado pelo gate novo) |
| `6a54542` | Teste estático aponta para o módulo cliente separado |
| este | Evidência e links no runbook |

## A. Segurança: bundle público

### Causa (rastreio de imports a partir dos 1081 arquivos `"use client"`)

| # | Cadeia | Correção |
|---|---|---|
| 1 | `lib/operations-store.tsx` (e o espelho `components/pdv-github-original/lib/operations-store.tsx`) → `lib/automation/automation-engine.ts` → `@/lib/prisma` | `initAutomationEngineClient` (só `fetch` para `/api/automation/handle-event`) movido **literalmente** para `automation-engine-client.ts`. `automation-engine.ts` recebe `import "server-only"` |
| 2 | `lib/cadastros/client-identity/document.ts` → `lib/fiscal/fiscal-validators.ts` → enums de `@/generated/prisma` (stub `index-browser` = todos os modelos e enums) | `lib/fiscal/fiscal-enums.ts`: constantes com `import type` e `satisfies { [K in Enum]: K }`, então o typecheck quebra se o schema divergir |
| 3 | `components/whatsapp/agentic-ui.tsx` → `lib/whatsapp/ai-local-suggestion.ts` → `@/lib/prisma` | Heurísticas puras em `ai-local-suggestion-text.ts`, re-exportadas. O módulo original recebe `server-only` |
| 4 | `components/dashboard/contador/contador-dados-reais.tsx` → `lib/contador/readers/fiscal.ts` → `import("@/lib/prisma")` **dinâmico** (chunk assíncrono) | `mensagemFiscalIndisponivel` vai para `readers/fiscal-mensagens.ts`. Esta cadeia escapou do rastreio estático e foi **barrada pelo gate do build** |

`schema.prisma`, auth, proxy e regras de negócio não mudaram. Os mocks de teste e o stub E2E de
`automation-engine` foram reapontados para o módulo cliente.

### Prova

- **Controle negativo:** o gate, rodado sobre o build antigo (`2f15e48`), acusou `prisma-browser-stub`,
  `datasource-policy`, `vercel-project-id`, `neon-host` e `selfhost-canonical-id`.
- **Primeiro rebuild (`44f3b75`):** o gate **falhou o build** (`exit=1`) no chunk `38719`, que era a
  cadeia 4.
- **Build final (`a928227`):** `CLIENT_BUNDLE_VERIFIED files=629` e `SELFHOST_BUILD_OK files=5392`.
- **Grep independente em `.next/static` + `public`:** 0 ocorrências de `prj_…`, `neon.tech`,
  `ISOLATION_SCOPE_BLOCKED`, `DatasourcePolicyError`, `PrismaClient`, `ConfiguracaoFiscalLoja`,
  `WhatsAppConversation`, ID canônico self-host e `postgres://`. Os 2 hits de `ModelName` são
  `deviceModelName` (campo de aparelho), um falso positivo.
- **Rastreio estático** (agora seguindo também `import()` e `require`): **0 cadeias**.

> ⚠️ **Produção atual (Vercel `2f15e48`) continua servindo o chunk com vazamento** até esta correção
> ser mergeada e publicada. O conteúdo exposto: nomes de modelos e enums do schema, 2 IDs de projeto
> Vercel, hosts de endpoints Neon **de preview/dev** (sem senha) e o nome da classe de política.
> Nenhuma credencial foi exposta.

## B. Fiscal fora da Vercel

- **Único acoplamento à Vercel no fiscal:** a barreira `isWsdlCanonicalProductionSurface` da rota
  `POST /api/fiscal/wsdl/ephemeral-execution`, que exige o host `omni-gestao-pro.vercel.app` e
  `VERCEL_ENV`/`VERCEL_PROJECT_ID` canônicos.
- **As demais rotas** (`/api/fiscal/certificado*`, `config`, `contingencia`, `inutilizacao`,
  `notas/[id]/cancelar`, `onboarding/*`, `/api/internal/fiscal/*`, `vendas/[id]/solicitar-emissao`) não
  leem nenhuma variável Vercel. `FISCAL_SECRET_PROVIDER`/EnvVault, `FISCAL_QUEUE_GLOBAL_PAUSED` e
  `FISCAL_A1_OFFLINE_SELFTEST_ENABLED` se comportam igual. O trust store `icp-brasil-v10.pem` está
  no pacote standalone (via `outputFileTracingIncludes`).
- **O que funciona em produção hoje:** nada emite. O fiscal é dormente, sem caller produtivo
  (GOAL 020: H9/H10 abertos por falha de cadeia TLS). A janela WSDL é
  `WSDL_EPHEMERAL_EXECUTION_WINDOW = {null,…}`, então a rota responde 404 **antes** da barreira de
  plataforma, inclusive na Vercel.
- **Equivalência implementada:** no self-host, as mesmas duas provas.
  - **Host:** `WSDL_CANONICAL_SELFHOST_HOST`, constante versionada em código e **`null`**.
  - **Runtime:** `isSelfhostProductionAuthority` (NODE_ENV, plataforma selfhost sem nenhum
    `VERCEL*`, env production, ID canônico, SHA de 40 caracteres).
  - **Recusas:** host Vercel usado como host self-host, http e porta fora de 443. Qualquer `VERCEL*`
    junto também recusa.
  - **Sem nova flag nem leitura de header:** o teste estático do contrato continua verde.
  - **Testes:** `lib/deploy/selfhost-runtime-gates.test.ts` (3 casos novos) e as suítes WSDL
    existentes passam.

## C. Workflow Linux (preparado, **não disparado**)

- **Arquivo:** `.github/workflows/selfhost-linux-release.yml`.
  - **Disparo:** só `workflow_dispatch` (`arch` x64/arm64, `deploy_env` preview/production).
  - **Execução:** `permissions: contents: read`, sem `secrets.*`, runners padrão `ubuntu-24.04` e
    `ubuntu-24.04-arm`, timeout de 45 min.
  - **Conteúdo:** testes de contrato, `build-release.mjs` (com o gate de bundle e a varredura de
    segredos), checagem da engine `libquery_engine-*.so.node` (recusa `.dll`/`.dylib`), ausência de
    `.env*` e `RELEASE.json` coerente.
  - **Smoke:** sobe o `server.js` com `env -i`, banco inexistente e `AUTH_SECRET` aleatório, e confere
    o log sem segredo.
  - **Saída:** `tar.gz` + `sha256sum`, artefato com `retention-days: 3`.
  - **YAML:** válido no parser.
- **Engine Prisma:** `binaryTargets` é `native` (schema intocado). O runner Linux da arquitetura
  escolhida gera a engine `openssl-3.0.x` correta para Ubuntu 24.04 e Amazon Linux 2023.
- **Custo:** o repositório é **público**, então runners padrão e armazenamento de artefatos não têm
  custo.
  - A cota e o billing da conta **não puderam ser lidos**: o token `gh` não tem o escopo `user`
    (HTTP 404 nos endpoints de billing).
  - Configuração atual: Actions habilitado, retenção padrão de 90 dias, 2937 artefatos e 4,46 GB de
    cache. Este workflow usa 3 dias.
  - **Conclusão:** o workflow ficou só local, aguardando autorização para push e disparo.

## D. Validação

| Verificação | Resultado |
|---|---|
| `npm run typecheck` (HEAD, Node 24) | exit 0, 0 erros. Antes de excluir `dist/selfhost` do tsconfig, havia 10 erros só na cópia gerada |
| ESLint nos arquivos alterados | limpo |
| node:test (runtime, datasource self-host, selfhost: 10 casos, incluindo gate de bundle e recusa de homologação) | 22/22 |
| Vitest: componentes do PDV/operations-store com mocks reapontados, whatsapp, automation | 219 passed (21 arquivos) |
| Vitest: deploy, WSDL, rota WSDL, validadores fiscais | 262 passed |
| Vitest: Contador | 1190 passed (73 arquivos) |
| Vitest: os 22 arquivos que importam os módulos tocados | 263 passed, 1 falha corrigida em `6a54542` (teste estático lia o caminho antigo) |
| Vitest: os 17 arquivos que leem código-fonte desses módulos | 310/310 |
| Build self-host `a928227` | `PROXY_PRISMA_ARTIFACT_VERIFIED`, `CLIENT_BUNDLE_VERIFIED`, 0 `.env*`, `migrations: not-executed` |
| Preflight (env limpo, `env -i`) | `SELFHOST_PREFLIGHT_OK datasource=selfhost-production`. Com `VERCEL=1` → exit 1 |
| `server.js` sem variáveis Vercel (127.0.0.1:3100) | `/api/version` buildId `a928227072cc`. `/login`, `/`, `/gestao-lojas`, `/sw.js` e manifest respondem 200. `/dashboard` → 307 `…/login` + HSTS. Log sem URL com senha. Processo encerrado e porta fechada |

> Os testes de componente falham em **Node 26** (`localStorage` indefinido; já documentado como
> baseline do GOAL 003). Por isso a validação desta entrega rodou em Node 24.

## E. Classificação

| Critério | Estado | Evidência / o que falta |
|---|---|---|
| **CLIENT_BUNDLE_SECURE** | ✅ **SIM** (código) | Gate e grep em 0. ⚠️ Produção só fica segura depois de merge e deploy |
| **FISCAL_SELFHOST_COMPATIBLE** | ✅ **SIM, fail-closed** | Equivalência implementada e testada. Abre só com commit do host canônico self-host. Emissão segue dormente, como na Vercel |
| **LINUX_RELEASE_READY** | 🟡 **PARCIAL** | Workflow pronto e validado localmente. **Nenhum pacote Linux foi produzido ainda**: exige 🔒 push e 🔒 disparo. O pacote local é `win32-x64` |
| **STAGING_READY** | ❌ **NÃO** | Faltam 🔒 host AWS, domínio/TLS de staging e o artefato Linux. Roteiro e script (`homologate-staging.mjs`) prontos |
| **PRODUCTION_MIGRATION_READY** | ❌ **NÃO** | Ver bloqueios |

## F. Bloqueios restantes

1. 🔒 **Push da branch e disparo do workflow:** autorização do Founder (escopo `user` do `gh` para
   ler o billing, se ele quiser conferir antes).
2. 🔒 **AWS:** criar a EC2 de staging (t4g.small sa-east-1, com custo) e o Security Group.
3. **Domínio canônico** de staging e de produção (Founder). Em seguida, `WSDL_CANONICAL_SELFHOST_HOST`,
   `PRODUCTION_ORIGIN` do Desktop e `HOST_CALLBACK_FINANCEIRO_PADRAO` por commit.
4. **Banco de staging:** usar um perfil preview já atestado na política. Um endpoint Neon novo exige
   um perfil novo em código.
5. **Reconciliação do histórico de migrations** (`DB-MIGRATION-RECONCILIATION-001`, bloqueada na
   main) antes de qualquer migration fora da Vercel.
6. **Merge da correção do bundle** na main e deploy na Vercel. Até lá, a produção expõe os
   metadados listados em A.
7. **PWA/offline:** vendas pendentes presas na origem antiga na troca de domínio (`DOMAIN_CHANGE.md` D2).

## G. Plano de staging AWS

`docs/deploy/selfhost/AWS_STAGING_PLAN.md`: decisões, comandos exatos, env, homologação, critério de
saída e rollback.
