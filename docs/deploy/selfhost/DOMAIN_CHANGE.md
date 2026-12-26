# Troca de domínio: dependências e ordem de corte

> INFRA-OMNI-LINUX-RELEASE-004. Documento de planejamento: **nada foi alterado** em DNS, Meta,
> Stripe, Mercado Livre, Vercel ou Desktop. Este documento complementa o runbook §7 com a ordem de execução.

## 1. Inventário: onde o domínio atual está fixo

| # | Superfície | Arquivo / painel | Efeito da troca |
|---|---|---|---|
| D1 | **Desktop (Electron)** | `apps/desktop/src/shared/build-config.ts` → `PRODUCTION_ORIGIN = https://omni-gestao-pro.vercel.app`. `navigation.ts` só permite navegar nessa origem | Os apps instalados continuam abrindo a origem antiga. É preciso uma **release nova do Desktop**, e a origem antiga deve continuar respondendo (redirect) até todos atualizarem. Os testes `tests/packaged/*.mjs` também fixam a origem |
| D2 | **PWA** | `app/manifest.ts` (`id`/`scope` = `/`) | O PWA é ligado à origem: no domínio novo nasce uma instalação nova, com IndexedDB/localStorage vazios. **Vendas offline pendentes ficam presas na origem antiga** e precisam sincronizar antes do corte. O SW antigo continua servindo cache (`/api/*` NetworkFirst 24 h) |
| D3 | **Cookies / sessão** | NextAuth v5 (JWT em cookie de host) e cookies `assistec_*` | Cookies não atravessam origens: todos fazem login de novo. Manter o mesmo `AUTH_SECRET` evita invalidar sessões abertas na origem antiga durante a convivência |
| D4 | **Webhook WhatsApp (Meta)** | Painel Meta → Callback URL `/api/webhooks/whatsapp`. `app/api/meta-whatsapp-verify` e as rotas de debug citam o host | É um único callback por App, então a troca é atômica. Exige o mesmo `WHATSAPP_VERIFY_TOKEN` e `WHATSAPP_APP_SECRET` no runtime novo |
| D5 | **Coexistence / Gestor Money** | `lib/gestor-money-assistente/whatsapp/coexistencia/operacao-meta.ts` (`HOST_CALLBACK_FINANCEIRO_PADRAO`) | Constante em código: precisa de commit para o host novo |
| D6 | **Stripe** | Dashboard → Webhooks `/api/webhooks/stripe` | É preciso um **endpoint novo**, com `STRIPE_WEBHOOK_SECRET` novo. Os dois coexistem durante a transição |
| D7 | **Mercado Livre OAuth** | DevCenter → redirect URI `/api/marketplace/mercado-livre/callback` e `MELI_OAUTH_REDIRECT_URI` | Adicionar a URI nova antes do corte. Os tokens existentes continuam valendo |
| D8 | **Fiscal WSDL** | `WSDL_CANONICAL_PRODUCTION_HOST` (Vercel) e `WSDL_CANONICAL_SELFHOST_HOST` (`null`) | A superfície fica fechada no self-host até gravar o host novo por commit revisado. É dormente hoje |
| D9 | **Smoke de produção** | `scripts/smoke-production.mjs` | Apontar para o host novo |
| D10 | **CORS** | `lib/api-cors.ts` aceita `OMNI_PUBLIC_URL` | Automático pelo env |
| D11 | **Links já enviados** | Comprovantes, cobranças e QR já impressos com o host antigo | A origem antiga precisa redirecionar (301) por tempo indeterminado |
| D12 | **Google OAuth** | Desligado | Sem ação |

## 2. Ordem de corte proposta

1. **Domínio próprio na própria Vercel primeiro** (opcional, mas recomendado). Ele desacopla a troca de
   domínio da troca de hospedagem: D1–D7 migram uma vez só, para um domínio que depois só muda de A/CNAME.
2. Release do Desktop com `PRODUCTION_ORIGIN` novo, e a origem antiga redirecionando.
3. Adicionar redirect URIs/endpoints novos (D6, D7) **sem remover** os antigos.
4. Janela: sincronizar vendas offline (D2), trocar o callback Meta (D4) e o DNS do domínio próprio.
5. Monitorar e, só depois de estável, remover os endpoints antigos.

> **Atualização GOAL 006:** o Desktop instalado bloqueia o *redirect* para outra origem (`will-redirect`
> passa por `classifyNavigation`). A origem antiga **não pode redirecionar** enquanto houver Desktop antigo
> em uso; ela continua servindo o app até a release nova do Desktop chegar a todos os caixas.
> Ordem detalhada em `PRODUCTION_RUNBOOK.md` §4.

## 3. Pré-requisitos que não são código

- Decidir o domínio canônico (Founder).
- Certificado TLS no host self-host (Let's Encrypt via certbot + Nginx; `certonly` não roda deploy hooks).
- Acesso aos painéis Meta, Stripe e ML DevCenter na janela.
