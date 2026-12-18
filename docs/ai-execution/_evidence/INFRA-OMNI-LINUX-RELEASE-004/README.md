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

---

## H. Fase 2 (autorização de 2026-12-18): push, pacote Linux x64, AWS e domínio

Autorizado: push da branch, sem force, sem merge e sem deploy na Vercel. **Não feito:** recurso
AWS, DNS, migration, contratação, Docker/Coolify, alteração na produção, no Neon ou no Marketplace QA.

### H.1 Antes do push

- **Workflows existentes com `push`:** só `main` (`desktop-windows`, `gestor-money-pg`,
  `root-pg-suites`) e duas branches fiscais. Nenhum dispara em `infra/omni-self-hosting-003`. Os
  demais workflows são `pull_request`/`workflow_dispatch`, e nenhuma PR foi aberta.
- **Vercel `omni-gestao-pro`:** o Ignored Build Step continua ativo. Simulado para esta branch: exit 0,
  então o build é ignorado. Depois do push, `dpl_8EWxenRJ3UZfWQbtVvG8QsVhz7N2` ficou **CANCELED**
  (`source=git`), sem build nem custo.
- **Limitação do GitHub:** `workflow_dispatch` só vale para workflow presente na branch padrão
  (confirmado: o arquivo dá 404 na `main`). Solução no commit `524481e`: gatilho `push` restrito a
  `branches: [infra/omni-self-hosting-003]`, com padrão `x64`/`preview`. Não roda em PR nem na main.
- **Cobrança:** repositório público e runner padrão `ubuntu-24.04`. Timing do run: `billable.UBUNTU.total_ms = 0`.
- **Observação (fora do escopo, não corrigida):** dois previews **READY** às 19:45 UTC de 17/12, de
  `feat/omni-saas-006a-release-readiness-candidate` e `integ/saas-006a-plus-469-candidate`
  (`source=git`), apesar do Ignored Build Step. Investigar se o bloqueio foi desligado ou se os
  deploys foram redisparados à mão.

### H.2 Pacote Linux x64 (run `50196770263`, push, 0 ms faturáveis)

| Verificação | Resultado |
|---|---|
| Runner | `x86_64`, Node v24.22.3 |
| Testes de contrato no CI | ✓ |
| `build-release.mjs` | `PROXY_PRISMA_ARTIFACT_VERIFIED`, `CLIENT_BUNDLE_VERIFIED files=627`, `SELFHOST_BUILD_OK files=5391` |
| Engine Prisma | `libquery_engine-debian-openssl-3.0.x.so.node`: ELF 64-bit x86-64. Nenhum `.dll`/`.dylib` |
| Smoke no runner (`env -i`, sem Vercel) | `/api/version` buildId `524481e9e8d7`. `/login`, `/sw.js` e manifest respondem 200. `/dashboard` responde 307. Log sem URL com senha |
| Artefato | `omni-selfhost-524481e9e8d7-linux-x64-preview`, 42,9 MB, expira em 2026-12-21 (3 dias) |
| SHA-256 do tar.gz | `232179b0fa4b0c856a41b6a1577299a878d4010f515b207bce5389b8711ae8a3` |

**Revalidação local independente** (download numa pasta isolada; nada do pacote foi executado):
- **Checksum:** `sha256sum -c` OK.
- **`RELEASE.json`:** commit `524481e9…`, `platform linux-x64`, `deployEnvAtBuild preview`,
  `migrations not-executed`, 5391 arquivos.
- **Conteúdo:** `scanForSecrets` deu 0, `verifyClientBundle` deu 627 arquivos e 0 achados, e o grep
  (`prj_`, `neon.tech`, `PrismaClient`, `ISOLATION_SCOPE_BLOCKED`) também deu 0.
- **Ausências:** 0 `.env*`, e `prisma/` contém só `schema.prisma` (nenhuma migration).
- **Tamanho:** 147 MB extraído.

> Este pacote é `preview`, para **staging**. A produção exige build `deploy_env=production` do mesmo
> SHA homologado, porque o HSTS é decidido no build.

**ARM64 não foi gerado.** Não é necessário: o Lightsail é só x86, e o pacote x64 serve t3, t3a e
Lightsail. Pela documentação do GitHub, o runner `ubuntu-24.04-arm` é gratuito em repositório
público, mas isso não foi comprovado nesta conta. Gerar só se a escolha final for Graviton (t4g).

### H.3 AWS São Paulo (sa-east-1): preços públicos on-demand Linux de 2026-12-18

Fonte: tabelas públicas `b0.p.awsstatic.com/pricing/2.0` (EC2, EBS, VPC, Lightsail). O mês foi
calculado com 730 h.

**EC2:** a instância vem sem disco e sem IPv4. Nesta tabela, foram somados gp3 30 GB a US$ 0,152/GB
(US$ 4,56) e IPv4 público a US$ 0,005/h (US$ 3,65).

| Opção | Arq. | vCPU / RAM | Instância/mês | **Total/mês** |
|---|---|---|---|---|
| t4g.small | ARM64 | 2 / 2 GiB | 19,56 | **27,77** |
| t3a.small | x86-64 | 2 / 2 GiB | 22,05 | **30,26** |
| t3.small | x86-64 | 2 / 2 GiB | 24,53 | **32,74** |
| t4g.medium | ARM64 | 2 / 4 GiB | 39,13 | **47,34** |
| t3a.medium | x86-64 | 2 / 4 GiB | 44,16 | **52,37** |
| t3.medium | x86-64 | 2 / 4 GiB | 49,06 | **57,27** |

Os burstable t3/t3a nascem em modo *unlimited* e podem cobrar CPU excedente. Para evitar isso,
configurar *standard*. Tráfego de saída: 100 GB/mês grátis, depois cerca de US$ 0,09/GB+.

**Lightsail São Paulo** (x86-64; IPv4, SSD e cota de tráfego incluídos):

| Plano | vCPU / RAM / SSD | US$/h | **Total/mês** | Tráfego incluído |
|---|---|---|---|---|
| 2 GB | 2 / 2 GB / 60 GB | 0,01612 | **≈ 11,77 (teto US$ 12)** | 1,5–3 TB (a tabela lista as duas cotas) |
| 4 GB | 2 / 4 GB / 80 GB | 0,03225 | **≈ 23,54 (teto US$ 24)** | 2–4 TB |
| (IPv6-only 2/4 GB) | idem | 0,01344 / 0,02688 | 9,81 / 19,62 | não recomendado: clientes e integrações IPv4 |

- **Créditos: elegibilidade NÃO verificada.** Não há AWS CLI nem acesso de leitura ao Billing nesta
  máquina, e o saldo já era desconhecido no `INFRA-AWS-VERCEL-MIGRATION-AUDIT-001`. Créditos
  promocionais costumam cobrir EC2, EBS, IPv4 e Lightsail, mas cada tipo de crédito tem a sua lista
  de "produtos aplicáveis". O Founder precisa conferir em Billing → Credits → *Applicable products*
  e na data de expiração.
- **Free Tier do Lightsail:** clientes novos de Lightsail costumam ter planos pequenos grátis por 3
  meses, mas é preciso confirmar na conta.

### H.4 Servidor atual (Marketplace QA): reconferido por SSH, só leitura, em 2026-12-18

| Item | Valor |
|---|---|
| Instância | t3.small, **us-east-2 (Ohio)**, x86_64, Ubuntu 24.04.5, uptime 13 dias, load 0,00 |
| RAM | 1905 MB, 1158 disponíveis; swap 2 GB (57 MB usados) |
| Disco | 19 GB, **80% usado** (3,9 GB livres) |
| Em execução | `omni-meli-qa.service` (127.0.0.1:3120), `postgresql@16-main` (127.0.0.1:5432), proxy em 443. Node v24.23.0 |

**Veredito: não usar para o OmniGestão.**
1. **Região:** Ohio fica a cerca de 120 ms de RTT do Neon sa-east-1, o que soma latência em toda
   consulta. Isso invalida a homologação de desempenho.
2. **RAM:** o runtime pede 300–600 MB e chega a 1,5 GB de heap. Junto do app QA e do PG, a máquina
   ficaria sem folga e o OOM killer poderia derrubar o QA.
3. **Disco:** a 80%, cada release (cerca de 150 MB extraída) mais os logs aperta o espaço do QA.
4. **Aumentar a instância** exige parar o Marketplace QA (downtime) e não resolve a região.

Uso aceitável, se o Founder quiser: **só um smoke funcional pontual** em outra porta, sem systemd
permanente, apagando tudo em seguida. Mesmo assim, não recomendo.

### H.5 Domínio `omnigestaopro.tech`: só leitura (DNS público e RDAP)

| Item | Valor |
|---|---|
| Registrador | **Hostinger** (status `client transfer prohibited`) |
| Registro / expiração | 2026-08-07 / **2027-08-07** |
| DNS autoritativo | **Cloudflare** (`fiona`/`lamar.ns.cloudflare.com`) |
| `omnigestaopro.tech` e `www` | A `2.57.91.91` = página "Parked Domain" da Hostinger (`Server: hcdn`), sem uso real |
| `app.` / `staging.` | **não existem** (NXDOMAIN), então estão livres |
| MX / TXT / CAA | nenhum: sem e-mail no domínio e **sem CAA**, então Let's Encrypt pode emitir |
| Na Vercel | não está (a única entrada é `rafacellassistec.com.br`) |

**Viável:** `staging.omnigestaopro.tech` para homologação e `app.omnigestaopro.tech` para produção.
O próximo GOAL precisa de:
- 🔒 1 registro A por host na **Cloudflare**, que é quem controla o DNS, não a Hostinger;
- modo **DNS only** (nuvem cinza) até o certbot HTTP-01 emitir. Depois, opcionalmente, proxy laranja
  com SSL *Full (strict)*;
- confirmar quem tem acesso à conta Cloudflare;
- domínio vence em 2027-08-07: ativar a renovação automática na Hostinger antes de usá-lo em produção.

### H.6 Classificação atualizada

| Critério | Estado |
|---|---|
| CLIENT_BUNDLE_SECURE | ✅ SIM no código e no pacote Linux. ⚠️ A produção Vercel segue com o vazamento até o merge |
| FISCAL_SELFHOST_COMPATIBLE | ✅ SIM (fail-closed) |
| **LINUX_RELEASE_READY** | ✅ **SIM para x64/staging.** Pacote gerado no CI, checksum, engine ELF, sem segredos, sem migration, bundle limpo e smoke sem Vercel. ARM64 e build `production` ficam para quando necessários |
| STAGING_READY | ❌ NÃO: falta 🔒 o host (decisão de custo), 🔒 o DNS `staging.` e o par Neon preview atestado |
| PRODUCTION_MIGRATION_READY | ❌ NÃO (bloqueios da seção F) |
