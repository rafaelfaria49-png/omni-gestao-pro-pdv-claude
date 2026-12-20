# Manifesto de variáveis — OmniGestão Pro self-host

Somente **nomes**. Valores vivem em `/etc/omni-gestao/runtime.env` (0640, fora do repo), migrados
da Vercel por cofre/cópia manual do Founder — nunca por arquivo versionado nem log.

Legenda: **B** = lida no build (inlined ou decide config) · **R** = lida em runtime ·
**Obr.** = o preflight falha sem ela · **S** = segredo.

## 1. Plataforma e identidade (novas — `lib/deploy/deployment-runtime.mjs`)

| Variável | Uso | Obr. | Valor esperado |
|---|---|---|---|
| `OMNI_DEPLOY_PLATFORM` | B,R | sim | `selfhost` (fixo na unit) |
| `OMNI_DEPLOY_ENV` | B,R | sim | `production` \| `preview` \| `development` |
| `OMNI_DEPLOYMENT_ID` | R | sim | produção: `omni-gestao-pro-selfhost-production` (exato). Staging/QA: outro valor (o preflight recusa o canônico fora de produção) |
| `OMNI_GIT_COMMIT_SHA` | B,R | sim | SHA de 40 hex da release; deve bater com `RELEASE.json` |
| `OMNI_GIT_COMMIT_REF` | B,R | não | branch de origem (diagnóstico) |
| `OMNI_RELEASE_ID` | R | não | id livre da publicação (diagnóstico em `/api/debug/build-version`) |
| `OMNI_PUBLIC_URL` | R | sim | origem https sem caminho (ex.: `https://app.dominio.com.br`) |
| `OMNI_BUILD_STANDALONE` | B | — | ligada só pelo `build-release.mjs`; nunca configurar à mão |
| `NODE_ENV` | B,R | sim | `production` |
| `HOSTNAME` / `PORT` | R | sim | `127.0.0.1` / `3000` (Nginx na frente) |
| `TZ` | R | sim | `UTC` (paridade com a Vercel) |
| `OMNI_MIGRATIONS_ALLOWED_PENDING` | deploy | não | migrations toleradas como pendentes pela trava de schema (separadas por vírgula). Produção (2026-12): `20261116090000_identificadores_etiquetas_p03`. O preflight recusa se a flag da feature estiver ligada (`VESTUARIO_P03_ENABLED=1`) |
| `SALE_SERVER_NUMBERING_ENABLED` | R | **produção** | `true`: o preflight de produção recusa outro valor (writer v2, numeração no servidor, sem colisão entre terminais) |

Transferência de segredos: `scripts/selfhost/transfer-runtime-env.sh` (`PRODUCTION_RUNBOOK.md` §7.1).

**Proibido no self-host:** qualquer `VERCEL*` / `NEXT_PUBLIC_VERCEL_*` (inclusive `VERCEL=0`). Com
`OMNI_DEPLOY_PLATFORM=selfhost`, a presença de uma delas torna a identidade `conflict`: nenhum gate
vira produção, a política de datasource recusa o banco e o preflight impede o start.

## 2. Autenticação, sessão, URL

| Variável | Uso | Obr. | S | Nota |
|---|---|---|---|---|
| `AUTH_SECRET` | R | sim | S | mesmo valor da Vercel, senão todas as sessões caem |
| `NEXTAUTH_URL` | R | sim | | = `OMNI_PUBLIC_URL` (preflight compara) |
| `AUTH_TRUST_HOST` | R | sim | | `true` — na Vercel é implícito via `VERCEL`; atrás do Nginx precisa ser explícito |
| `NEXT_PUBLIC_APP_URL` | **B**,R | não | | inlined no bundle: definir no **build** igual a `OMNI_PUBLIC_URL` |
| `AUTH_SESSION_REVOCATION` | R | não | | flag existente |
| `ADMIN_DEFAULT_PASSWORD` | R/seed | não | S | só seed |
| `ASSISTEC_API_CORS_ORIGINS` | R | não | | origens extras de CORS |
| `ASSISTEC_MASTER_PASSWORD`, `ASSISTEC_SUBSCRIPTION_SECRET`, `PIN_AUTHORIZATION_SECRET`, `PIN_HASH_PEPPER`, `SUPERVISOR_PIN_STORE_IDS` | R | conforme Vercel | S | copiar da Vercel |

## 3. Banco (Neon) — runtime apenas

| Variável | Uso | Obr. | S | Nota |
|---|---|---|---|---|
| `DATABASE_URL` | R | sim | S | pooler Neon. **Não** é passada ao build (removida pelo `build-release.mjs`) |
| `DIRECT_URL` | R | não | S | só necessário para migrations — que **não** rodam no self-host neste GOAL |
| `MIGRATION_AUTHORITY_ENABLED` | — | **não definir** | | é autoridade de build da Vercel; no self-host o preflight avisa e o build a remove |
| `PRISMA_CONNECT_WAIT_MS` | R | não | | |

## 4. Integrações (copiar nomes ativos da Vercel)

- **Armazenamento R2:** `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`(S), `R2_SECRET_ACCESS_KEY`(S), `R2_BUCKET`, `CONTADOR_STORAGE_PROVIDER`, `CLOUDFLARE_R2_AUDIT_API_TOKEN`(S).
- **WhatsApp/Meta:** `WHATSAPP_ACCESS_TOKEN`(S), `WHATSAPP_APP_SECRET`(S), `WHATSAPP_VERIFY_TOKEN`(S), `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_WEBHOOK_STORE_ID` (legado), `WHATSAPP_API_VERSION`, e tokens por loja referenciados em `whatsapp_phone_numbers.tokenEnvKey`.
- **Gestor Money:** `GESTOR_MONEY_*` (lista em `docs/ai-execution/_evidence/INFRA-OMNI-SELF-HOSTING-003/README.md`).
- **Marketplace ML:** `MELI_OAUTH_*` (S para secret/encryption key). `MELI_OAUTH_REDIRECT_URI` deve ser `${OMNI_PUBLIC_URL}/api/marketplace/mercado-livre/callback` e cadastrada no DevCenter.
- **Stripe:** `STRIPE_SECRET_KEY`(S), `STRIPE_WEBHOOK_SECRET`(S), `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` (**B**), `STRIPE_PRICE_*`.
- **IA:** `OPENAI_API_KEY`(S), `OPENROUTER_API_KEY`(S), `GEMINI_API_KEY`/`GOOGLE_*`(S), modelos `*_MODEL`.
- **Fiscal (dormente):** `FISCAL_A1_PFX_B64_LOJA_1`(S), `FISCAL_A1_SENHA_LOJA_1`(S), demais `FISCAL_*`. A execução WSDL externa continua **recusada** fora da Vercel canônica (ver README).
- **Contador:** `CONTADOR_*`(S para secrets/PIN).
- **SaaS comercial (OMNI-SAAS-006A, candidata #468 — nenhuma definida em produção hoje):** todos os gates leem a identidade de `lib/deploy/deployment-runtime.mjs` via `lib/saas/ambiente-deploy.ts` (self-host = hospedado; `OMNI_DEPLOY_ENV` ≠ `preview`/`development` = produção). Na produção AWS: sandbox Asaas, laboratório, modo demo e vínculo de piloto são recusados; cobrança real, cadastro público e envio real seguem travados por literais no código. `SAAS_PROXY_CONFIAVEL=nginx` só com Cloudflare em DNS only (ou `real_ip_header CF-Connecting-IP` + faixas da Cloudflare no Nginx); sem ele o limite por IP é um balde único. `CRON_SECRET`(S) só com o timer `cron/omni-saas-cron.*` instalado (vercel.json não roda fora da Vercel). Demais: `SAAS_*`, `ASAAS_*`(S), `RESEND_API_KEY`(S), `TURNSTILE_*`(S).
- **Flags de produto (copiar exatamente):** `SALE_SERVER_NUMBERING_ENABLED`, `VESTUARIO_*`, `GESTAO_LOJAS_CONTATO_*`, `BARCODE_LOOKUP_PROVIDERS`, `COSMOS_API_KEY`(S), `DESKTOP_*`.

Nomes de produção na Vercel em 2026-12-17 (41): ADMIN_DEFAULT_PASSWORD, ASSISTEC_SUBSCRIPTION_SECRET,
AUTH_SECRET, AUTH_SESSION_REVOCATION, BARCODE_LOOKUP_PROVIDERS, CLOUDFLARE_R2_AUDIT_API_TOKEN,
CONTADOR_EXTERNO_SESSION_SECRET, CONTADOR_LEGACY_PORTAL, CONTADOR_PIN, CONTADOR_PORTAL_V2,
CONTADOR_SESSION_SECRET, CONTADOR_STORAGE_PROVIDER, COSMOS_API_KEY, DATABASE_URL, DIRECT_URL,
FISCAL_A1_PFX_B64_LOJA_1, FISCAL_A1_SENHA_LOJA_1, GESTAO_LOJAS_CONTATO_WHATSAPP,
GESTOR_MONEY_AUDIO_STT_HOMOLOGADO, GESTOR_MONEY_ENABLED, GESTOR_MONEY_IMAGEM_OCR_HOMOLOGADO,
GESTOR_MONEY_PILOT_STORE_IDS, GESTOR_MONEY_STORAGE_G003_ENABLED, MIGRATION_AUTHORITY_ENABLED,
NEXTAUTH_URL, OPENAI_API_KEY, R2_ACCESS_KEY_ID, R2_ACCOUNT_ID, R2_BUCKET, R2_SECRET_ACCESS_KEY,
SALE_SERVER_NUMBERING_ENABLED, SUPERVISOR_PIN_STORE_IDS, VESTUARIO_CATALOG_ENABLED,
VESTUARIO_CATALOG_PRODUCTION_ENABLED, VESTUARIO_STORE_ALLOWLIST, WHATSAPP_ACCESS_TOKEN,
WHATSAPP_APP_SECRET, WHATSAPP_BUSINESS_ACCOUNT_ID, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_VERIFY_TOKEN,
WHATSAPP_WEBHOOK_STORE_ID.

Na migração: copiar todas, **exceto** `MIGRATION_AUTHORITY_ENABLED` e `DIRECT_URL` (só se o
procedimento de migration self-host for aprovado), e trocar `NEXTAUTH_URL` pelo novo domínio.

## 5. Variáveis de build (ambiente do CI que roda `build-release.mjs`)

`OMNI_DEPLOY_PLATFORM=selfhost`, `OMNI_DEPLOY_ENV`, `OMNI_GIT_COMMIT_SHA`, `OMNI_GIT_COMMIT_REF`,
`NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` e demais `NEXT_PUBLIC_*` usados.
**Nunca** no build: `DATABASE_URL`, `DIRECT_URL`, `MIGRATION_AUTHORITY_ENABLED`, segredos de servidor.
