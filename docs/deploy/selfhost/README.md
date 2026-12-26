# OmniGestão Pro — hospedagem independente (self-host)

Origem: GOAL INFRA-OMNI-SELF-HOSTING-003. Alvo: Linux + Node 24 + Nginx + systemd, sem Docker.
Banco: Neon (inalterado). Produção atual continua na Vercel até o GOAL de corte.

## 1. Modelo de identidade

Fonte única: `lib/deploy/deployment-runtime.mjs`.

| | Vercel (atual) | Self-host |
|---|---|---|
| Plataforma | padrão (sem `OMNI_DEPLOY_PLATFORM`) | `OMNI_DEPLOY_PLATFORM=selfhost` |
| Ambiente | `VERCEL_ENV` | `OMNI_DEPLOY_ENV` |
| Identidade canônica | `VERCEL_PROJECT_ID` = projeto omni-gestao-pro | `OMNI_DEPLOYMENT_ID` = `omni-gestao-pro-selfhost-production` |
| Autoridade de banco de produção | `vercelProduction` (NODE_ENV, VERCEL=1, projeto, `dpl_…`) | `isSelfhostProductionAuthority` (NODE_ENV, sem `VERCEL*`, env=production, ID canônico, SHA de 40 hex) |
| URL pública | `VERCEL_URL` → `NEXT_PUBLIC_APP_URL` | `OMNI_PUBLIC_URL` → `NEXT_PUBLIC_APP_URL` |
| Commit/release | `VERCEL_GIT_COMMIT_SHA`, `VERCEL_DEPLOYMENT_ID` | `OMNI_GIT_COMMIT_SHA`, `OMNI_RELEASE_ID` |

Self-host com qualquer variável `VERCEL*` = **conflito** → nunca produção, banco recusado,
preflight falha. Não existe caminho em que simular a Vercel conceda autoridade.

Gates que passaram a usar a identidade central (decisão idêntica na Vercel; equivalente no self-host):
numeração de vendas v2 (`SALE_SERVER_NUMBERING_ENABLED`), catálogo de vestuário em produção,
identificação P03, Mercado Livre `testSellersOnly`, piloto Founder do Gestor Money, onboarding
Coexistence, recusa do backfill de PIN em produção, política de datasource, CORS, `metadataBase`,
HSTS e carimbo de build do PWA.

Gates que **continuam exclusivos da Vercel canônica** (fail-closed no self-host, por decisão):
- Execução WSDL fiscal externa (`wsdl-canonical-production-surface.ts`: host `omni-gestao-pro.vercel.app`
  + projeto Vercel). Fiscal está dormente; liberar no self-host exige GOAL fiscal próprio.
- `prisma migrate deploy` (guard `scripts/migration-authority-guard.mjs`): só no build da Vercel.

## 2. Build portátil (não executa migration)

Caminho padrão: workflow manual `.github/workflows/selfhost-linux-release.yml` (x64 ou arm64, ver
`AWS_STAGING_PLAN.md`). Equivalente manual em **Linux** (host de build), Node 24, checkout limpo do commit:

```bash
npm ci
OMNI_DEPLOY_PLATFORM=selfhost OMNI_DEPLOY_ENV=production \
OMNI_GIT_COMMIT_SHA=$(git rev-parse HEAD) OMNI_GIT_COMMIT_REF=main \
NEXT_PUBLIC_APP_URL=https://<dominio> \
node scripts/selfhost/build-release.mjs
tar -C dist/selfhost -czf omni-gestao-<sha12>.tar.gz <sha12>
```

O script: recusa `VERCEL*`, `.env*` na raiz e SHA inválido; confirma que o guard de migration
devolve SKIP; roda só `prisma generate` → `next build --webpack` (com `output: "standalone"`) →
verificação do engine Prisma do proxy → gate do bundle público (`verify-client-bundle.mjs`: sem Prisma
Client, política de datasource, IDs de projeto ou hosts Neon em `.next/static`/`public`); remove `DATABASE_URL`/`DIRECT_URL`/`MIGRATION_AUTHORITY_ENABLED`
do ambiente dos subprocessos; monta `dist/selfhost/<sha12>/` (server.js, `.next/static`, `public`,
preflight) sem `.env*`; varre por padrões de segredo; grava `RELEASE.json`.

**Não compilar na EC2 de 2 GB** (o build pede 4–6 GB de heap). O engine Prisma é o da plataforma
do build: build em Windows só serve para smoke local.

## 3. Publicação

**Automatizado (homologado no GOAL INFRA-OMNI-AWS-STAGING-005):**
`scripts/selfhost/publish-staging.sh <run_id>` (na máquina do operador, com `gh` autenticado) faz o
servidor baixar o artefato do GitHub Actions, conferir o SHA-256 e chamar
`/usr/local/sbin/omni-deploy publish` (= `scripts/selfhost/deploy-release.sh`): troca atômica do
symlink, `OMNI_GIT_COMMIT_SHA` reescrito a partir do `RELEASE.json`, health check pelo `buildId` e
rollback automático. `omni-deploy rollback` volta para a release anterior e, se ela não subir
(ex.: preflight recusando o datasource), restaura a atual. Monitor leve em `monitor/`
(timer de 5 min, sem tocar o banco).

Desde o GOAL 006 há duas mudanças:
- toda publicação e todo rollback passam pela **trava código × schema**: leitura READ ONLY de
  `_prisma_migrations`, que recusa código à frente do schema e rollback através de migration CONTRACT;
- produção usa `scripts/selfhost/publish-production.sh`, que exige artefato *production*, commit na `main` e
  confirmação do sha12.

Ver `PRODUCTION_RUNBOOK.md`. Procedimento manual equivalente (sem a trava):

```bash
# no servidor (usuário com sudo), release já copiada para /tmp
sudo -u omni mkdir -p /srv/omni-gestao/releases/<sha12>
sudo -u omni tar -C /srv/omni-gestao/releases -xzf /tmp/omni-gestao-<sha12>.tar.gz
# runtime.env: OMNI_GIT_COMMIT_SHA=<sha40 da release>
sudo -u omni ln -sfn /srv/omni-gestao/releases/<sha12> /srv/omni-gestao/current.new
sudo mv -T /srv/omni-gestao/current.new /srv/omni-gestao/current
sudo systemctl restart omni-gestao
```

A unit (`omni-gestao.service`) roda `scripts/selfhost/preflight.mjs` antes do servidor. O preflight
só valida variáveis e a política de datasource (sem conexão, sem escrita); qualquer falha impede o start.

## 4. Health check

```bash
curl -fsS http://127.0.0.1:3000/api/version          # {"buildId":"<sha12>",...} — deve bater com RELEASE.json
curl -fsS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/login   # 200
curl -fsS https://<dominio>/api/version              # idem, via Nginx/TLS
journalctl -u omni-gestao -n 50 --no-pager            # SELFHOST_PREFLIGHT_OK datasource=selfhost-production
```

`/api/version` e `/login` não consultam o banco. Prova de banco = login real de uma loja na janela
de validação (fora do escopo deste GOAL).

## 5. Rollback

```bash
ls /srv/omni-gestao/releases                          # manter as 5 últimas
sudo -u omni ln -sfn /srv/omni-gestao/releases/<sha12-anterior> /srv/omni-gestao/current.new
sudo mv -T /srv/omni-gestao/current.new /srv/omni-gestao/current
# runtime.env: OMNI_GIT_COMMIT_SHA=<sha40 anterior>  (o preflight exige igualdade com RELEASE.json)
sudo systemctl restart omni-gestao
```

Rollback de plataforma durante a transição: DNS volta para a Vercel (deploy de produção intocado).
Rollback nunca desfaz migration — migrations continuam aditivas e só na Vercel.

## 6. Migrations

Separadas da compilação. No self-host **não há** autoridade de migration neste GOAL: `build-release.mjs`
não tem o passo, o guard devolve SKIP sem `VERCEL_ENV` e o preflight ignora `MIGRATION_AUTHORITY_ENABLED`.
Enquanto a Vercel existir, migrations seguem o fluxo atual. Procedimento self-host separado (manual,
estação de operação, snapshot Neon antes): `MIGRATIONS.md`. Troca de domínio: `DOMAIN_CHANGE.md`.

## 7. Dependências que mudam na migração

| Item | Onde | Ação no corte |
|---|---|---|
| Domínio canônico `omni-gestao-pro.vercel.app` | `apps/desktop/src/shared/build-config.ts` (`PRODUCTION_ORIGIN`), `scripts/smoke-production.mjs`, `lib/gestor-money-assistente/whatsapp/coexistencia/operacao-meta.ts` (`HOST_CALLBACK_FINANCEIRO_PADRAO`), WSDL fiscal | novo domínio próprio; app Desktop precisa de release nova |
| PWA | `app/manifest.ts` (`id`/`scope` = "/") | trocar de origem = nova instalação PWA e storage local (IndexedDB/localStorage) **vazio**; vendas offline pendentes precisam ser sincronizadas antes do corte; SW antigo pode servir cache (`/api/*` NetworkFirst) |
| Cookies de sessão | NextAuth por origem | todos os usuários fazem login de novo; `AUTH_SECRET` igual evita erro de JWT |
| Webhook WhatsApp (Meta) | `/api/webhooks/whatsapp`, `/api/meta-whatsapp-verify` | trocar Callback URL no painel Meta na janela |
| Webhook Stripe | `/api/webhooks/stripe` | novo endpoint + novo `STRIPE_WEBHOOK_SECRET` |
| OAuth Mercado Livre | `/api/marketplace/mercado-livre/callback` | nova redirect URI no DevCenter + `MELI_OAUTH_REDIRECT_URI` |
| Downloads Desktop | `lib/desktop-distribution/release-manifest.ts` recusa `*.vercel.app` | sem mudança (CDN própria) |
| `maxDuration` (12 rotas, até 300 s) | limite só existe na Vercel | Nginx `proxy_read_timeout 310s` |
| `@vercel/analytics` | `app/layout.tsx` | desligado no self-host (sem coleta) |
| Cron | `vercel.json` `crons: []` | nenhum agendamento a migrar; serviço do Gestor Money no WhatsApp: `GESTOR_MONEY_WHATSAPP.md` (desligado) |
| HSTS | `next.config.mjs` | emitido no build self-host de produção; Nginx não duplica |
| Fuso | Vercel = UTC | `TZ=UTC` obrigatório (preflight) |
| Região | Vercel gru1 + Neon sa-east-1 | host em sa-east-1 para não somar ~120 ms por query |
