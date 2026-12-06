# Ambiente exclusivo para o App Review (GOAL 008)

Status: **preparado e validado localmente**; hospedagem **não provisionada** (exige autorização: criar
banco, variáveis e domínio fora da produção comercial).

## 1. Desenho

| Item | Escolha | Por quê |
| --- | --- | --- |
| Runtime | Projeto Vercel **separado** (ex.: `omni-gestao-meta-review`), mesmo código da `main` | Não toca o projeto `omni-gestao-pro` (Production) nem o ambiente QA do Marketplace; variáveis próprias. |
| Banco | Database **exclusivo** (ex.: `omnigestao_meta_review_demo`) — Neon (database novo, ou projeto novo no plano gratuito) | Isolamento total dos dados reais; o script recusa banco com nome `prod` e qualquer loja fora do prefixo `meta-review-`. |
| Domínio | `https://<projeto>.vercel.app` público, **sem** Vercel Authentication | O analista da Meta precisa abrir sem SSO; acesso internacional sem bloqueio geográfico. |
| Credenciais | Usuário revisor gerado pelo script; senha só no arquivo fora do repositório | Nunca em commit/PR/log; entregue pelo campo de instruções do App Review. |
| WhatsApp | **WABA de teste** `2424357994736049` / "Test Number" (Cloud API, CONNECTED) | Não usa 8812 nem 0730; envio real pela API oficial. |
| Gestor Money / IA | Desligados no ambiente demo (`GESTOR_MONEY_*` ausentes) | As três permissões não dependem deles; evita IA e custos. |

Variáveis do projeto demo (somente estas): `DATABASE_URL`/`DIRECT_URL` (banco demo), `AUTH_SECRET`
(novo), `NEXTAUTH_URL`, `NEXT_PUBLIC_APP_URL`, `WHATSAPP_VERIFY_TOKEN` (novo, exclusivo da demo),
`WHATSAPP_APP_SECRET` (do app 1474…, necessário para validar a assinatura dos webhooks — **é o mesmo segredo da produção**: se o projeto demo vazar, alguém poderia forjar webhooks assinados para a produção; exige autorização explícita do Founder, variável marcada como Sensitive, e qualquer rotação do segredo precisa atualizar os dois projetos),
`WHATSAPP_ACCESS_TOKEN_META_REVIEW` (token de System User com acesso **só** à WABA de teste).
Nenhuma variável de R2, OpenAI, Stripe, `GESTOR_MONEY_*` ou `GASTOS_*`.

## 2. Provisionamento reproduzível

```powershell
$env:META_REVIEW_DEMO_DATABASE_URL = "<url do banco demo>"     # nunca a de produção
$env:META_REVIEW_DEMO_CONFIRM_DB   = "omnigestao_meta_review_demo"
$env:META_REVIEW_REVIEWER_EMAIL    = "<e-mail do revisor>"
$env:META_REVIEW_CREDENTIALS_OUT   = "C:\ProgramData\OmniGestao\meta-review-credenciais.env"   # fora do repo
$env:META_REVIEW_TEST_PHONE_NUMBER_ID = "<id do Test Number>"
$env:META_REVIEW_TEST_WABA_ID         = "2424357994736049"
$env:META_REVIEW_TEST_TOKEN_ENV_KEY   = "WHATSAPP_ACCESS_TOKEN_META_REVIEW"
# ⚠️ Migrations SÓ no banco demo. Nunca rodar com o .env do repositório carregado (ele aponta para
# outro banco); migrate em qualquer banco de produção exige autorização do Founder.
$env:DATABASE_URL = $env:META_REVIEW_DEMO_DATABASE_URL
$env:DIRECT_URL   = $env:META_REVIEW_DEMO_DATABASE_URL     # use a URL direta (sem pooler) do banco demo
# Conferência obrigatória antes do migrate — precisa imprimir exatamente o nome confirmado:
"select current_database();" | npx prisma db execute --stdin --url $env:DIRECT_URL   # ou psql -c "select current_database()"
npx prisma migrate deploy
npx tsx scripts/meta-review/provision-demo-tenant.ts
npx tsx scripts/meta-review/provision-demo-tenant.ts --verify
```

Depois de gerado, restrinja o arquivo de credenciais (no Windows o `mode 0o600` não vale):
`icacls "C:\ProgramData\OmniGestao\meta-review-credenciais.env" /inheritance:r /grant:r "$env:USERNAME:(R,W)"`.

O que cria (idempotente): loja `meta-review-demo-loja` "Aurora Assistência Técnica (Demonstração)",
módulos `home, service, catalog, stock, reports, whatsapp, finance`; revisor `GERENTE`, escopo `STORE`,
uma única loja; 4 clientes, 4 produtos, 3 OS, perfil financeiro Empresa, carteira, 2 contas a pagar e
2 a receber — todos fictícios (telefones `+55 11 90000-01xx`). Mapeia o número de teste para a loja demo
apontando para o **nome** da variável do token (o token nunca vai ao banco).

## 3. Validação local (2026-12-06, PostgreSQL 17 descartável, migrations reais `DRIFT_ZERO`)

| Caso | Resultado |
| --- | --- |
| Provisionamento + `--verify` | `ok:true`: 1 loja, 1 usuário, GERENTE/STORE, só a loja demo, 4/4/3/2/2 registros |
| Reexecução sem senha | idempotente, senha mantida (`senhaTrocada:false`) |
| `CONFIRM_DB` diferente | recusado (2) |
| Database com "prod" no nome | recusado (2) |
| Loja alheia no banco (`loja-1`) | recusado (2) |
| Arquivo de credencial dentro do repositório | recusado (2), nada gravado |
| Número de teste com o token comercial (`WHATSAPP_ACCESS_TOKEN`) | recusado (2) |
| Login real do revisor no app (Next dev contra o banco demo, sem nenhuma env real) | entra; vê "Aurora Assistência Técnica (Demonstração)" e só os HUBs liberados |
| `/dashboard/plataforma`, `/dashboard/landing-preview`, `/dashboard/configuracoes` | redirecionados (negado) |
| `/dashboard/gestor-money/whatsapp-coexistencia` | 404 para o revisor |
| `/gestor-money` | `access=denied` (flags do Gestor Money ausentes no demo) |
| HUB WhatsApp | abre com a loja demo, inbox vazia |

## 4. Validade de 12 meses

- O usuário revisor não expira por si (sem campo de validade); manter o projeto demo e o banco ativos até
  **dezembro/2027**. Revisar trimestralmente: login, `--verify`, saúde do Test Number.
- Senha: trocar só com `META_REVIEW_ROTATE_PASSWORD=1` e atualizar as instruções do App Review no mesmo dia.
- Token do número de teste: System User **permanente** dedicado (não o token temporário de 24 h do painel).

## 5. Proteção contra abuso

- Revisor sem papel de plataforma; sem módulos de marketplace, contador, fiscal, IA.
- Banco exclusivo: mesmo com credenciais vazadas não há dado real nem outra loja.
- O Test Number só envia para até 5 destinatários cadastrados na Meta.
- Se o acesso for abusado: desativar o usuário (`active=false`) e rodar `--verify`.

## 6. Autorizações necessárias (Founder)

1. Criar o projeto Vercel demo e o banco demo (custo zero esperado no plano atual — confirmar).
2. Gerar o token de System User só para a WABA de teste (geração de token = ação do Founder).
3. Escrita na Meta: `POST /2424357994736049/subscribed_apps` com `override_callback_uri=https://<demo>/api/webhooks/whatsapp`
   e o `verify_token` da demo — direciona **só** a WABA de teste para a demo; não altera o webhook do app
   nem a 8812 (`subscribed_apps` da 2212… segue vazio).
4. Cadastrar o celular do analista/Founder como destinatário de teste do Test Number.
