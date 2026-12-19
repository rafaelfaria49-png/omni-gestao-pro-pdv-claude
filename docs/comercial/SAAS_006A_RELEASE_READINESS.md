# SAAS-006A — Release Readiness, Auditoria Integrada e Matriz de Decisões (D-01 a D-17)

- **GOAL:** `OMNI-SAAS-006A-INTEGRATED-RELEASE-READINESS-SECURITY-AUDIT`
- **Status:** Candidata consolidada em homologação técnica de laboratório (`ATIVACAO_COMERCIAL_LIBERADA=false`, `COBRANCA_PRODUCAO_LIBERADA=false`, `REGUA_ENVIO_REAL_AUTORIZADO=false`, `WHATSAPP_PLATAFORMA_ATIVO=false`, `TEXTOS_JURIDICOS_APROVADOS=false`).
- **Base canônica (`origin/main`):** `2f15e484d95e4f3421f69ce5e29e6a1045e5836e` (ancestral direto da cadeia SaaS sem divergência).
- **Cadeia SaaS consolidada (todos os HEADs anteriores preservados intactos):**
  - PR #398 (`SAAS-001A` — fundação): `317f3b2792e4eca46978eeb65900c7cc8d46f4d5` (reconciliada na ancestralidade de #454)
  - PR #454 (`SAAS-001B` — cadastro self-service): `5ec5147ba67327ea26c281aa380a0455e1915853`
  - PR #458 (`SAAS-002` — entitlement, teste 7d, modo limitado, limite de usuários): `c31a04adfd0cd1a2c9846d199c23e9828d6aca8f`
  - PR #460 (`SAAS-003` — cobrança, assinaturas, webhook e conciliação Asaas): `43a792cfc17ba123a03293e2f72e9c73af6952b9`
  - PR #461 (`SAAS-004A` — UI premium do painel comercial): `58de6f33dd44c9365ed4b5aacf4437e7e42fe36e`
  - PR #463 (`SAAS-004B` — backend real + RBAC D-12 + KPIs + ações auditadas): `5595e90e72f016fd62d638cede5ad3ccef6b58b4`
  - PR #465 (`SAAS-005` — régua de 14 modelos, elegibilidade dinâmica, preferências/descadastro, avisos internos): `bc728310932d8119362a28639b8688f7b1e8e559`

---

## 1. Matriz de Rastreabilidade (SAAS-001A → SAAS-006A)

| Etapa | Requisitos principais | Implementação canônica | Suítes de prova | Riscos cobertos | Decisões pendentes |
|---|---|---|---|---|---|
| **001A** | Entidades `Organization`, `Subscription`, `TrialGrant`, `NotificationOutbox`, `PlatformAuditLog`; `resolverEntitlement`; modo sombra; cron `/api/cron/saas` | `prisma/migrations/20261124120000_saas_fundacao_comercial`, `lib/saas/entitlement.ts`, `lib/saas/outbox.ts`, `lib/saas/cron.ts`, `auth.ts` | `lib/saas/entitlement.test.ts`, `lib/saas/email-cron-audit.test.ts`, `lib/saas/saas.pg.test.ts` | R-P0-06, lojas legadas (`organizationId = NULL`) | D-11, D-14 |
| **001B** | Cadastro público, verificação de email (hash + fragmento), provisionamento transacional, recuperação de senha, anti-enumeração, captcha, rate limit em banco | `prisma/migrations/20261213120000_saas_cadastro_self_service`, `lib/saas/cadastro/*`, `app/api/saas/cadastro/*`, `app/api/auth/senha/*`, `app/cadastro/*` | `lib/saas/cadastro/cadastro.test.ts`, `lib/saas/cadastro/cadastro.pg.test.ts`, `e2e/saas-cadastro/*` | R-P0-02, R-P1-01, R-P1-05, F-01, F-04, F-07 | D-10, D-15, D-16 |
| **002** | Teste de 7 dias, modo limitado sem perda de dados, preservação de regularização de caixa (teto 24h), limite de 2 usuários com advisory lock, inventário 100% de rotas de escrita | `lib/saas/inventario-escritas.ts`, `lib/saas/entitlement-enforcement.ts`, `lib/saas/limite-usuarios.ts`, `lib/auth/*`, rotas PDV/Caixa/Estoque | `lib/saas/inventario-escritas.test.ts`, `lib/saas/entitlement-002.test.ts`, `lib/saas/entitlement-002.pg.test.ts` | R-P0-01, R-P0-03, R-P1-03 | D-04, D-05, D-09 |
| **003** | Contratação, Pix, cartão (restrito), cancelamento preservando período pago, reativação, webhook autenticado + reconsulta, conciliação, isolamento financeiro | `prisma/migrations/20261214120000_saas_billing_asaas`, `lib/saas/billing/*`, `app/api/saas/assinatura/*`, `app/api/webhooks/billing/asaas/route.ts` | `lib/saas/billing/billing.test.ts`, `lib/saas/billing/billing.pg.test.ts` | R-P0-04, R-P0-05, R-P1-04, R-P1-07 | D-01, D-02, D-03, D-06, D-07, D-13 |
| **004A** | UI premium do painel comercial (Visão Geral, Clientes, Detalhe, Ações, Pendências), 3 temas, responsivo, isolamento DEMO | `components/platform/comercial/*`, `app/dashboard/plataforma/page.tsx` | `components/platform/comercial/__tests__/*` | Isolamento visual e dados sintéticos | D-12 |
| **004B** | 15 endpoints `/api/platform/saas/*`, RBAC D-12 server-side, KPIs conferidos em SQL, preço personalizado/desconto, auditoria atômica, CAS, vinculação de pilotos (lab), PWA `NetworkOnly` | `prisma/migrations/20261216120000_saas_platform_rbac_d12`, `lib/saas/plataforma/*`, `app/api/platform/saas/*` | `lib/saas/plataforma/plataforma.test.ts`, `lib/saas/plataforma/plataforma.pg.test.ts`, `e2e/saas-cadastro/saas-004b-real.spec.ts` | R-P1-06, R-P1-08, IDOR, mass assignment, cache PWA | D-05, D-12 |
| **005** | Régua com 14 modelos, elegibilidade dinâmica antes do envio, preferências e descadastro sem login por token HMAC, avisos internos, orçamento global de cron, preparo WhatsApp | `prisma/migrations/20261217120000_saas_comunicacao_regua_005`, `lib/saas/comunicacao/*`, `app/api/saas/comunicacao/*`, `app/descadastrar-comunicacao/*` | `lib/saas/comunicacao/comunicacao.test.ts`, `lib/saas/comunicacao/comunicacao.pg.test.ts`, `e2e/saas-cadastro/saas-005-comunicacao.spec.ts` | R-P1-01, R-P1-02, R-P1-11, cron timeout | D-11, D-14, D-17 |
| **006A** | Fechamento de F-01/F-04/F-07, fail-closed em contradição de ambiente (Pontos A e B), rollout gradual (`convite` / `limite_diario`), CTA futuro atrás de flag, timeout propagado ao Resend, telemetria/alertas, E2E jornada única + legado, playbooks 006B/006C | `lib/saas/cadastro/rollout.ts`, `lib/saas/observabilidade.ts`, `components/gestao-lojas/CtaTesteAutomatico.tsx`, endurecimentos em `lib/saas/comunicacao/*`, `lib/saas/email/*`, `lib/saas/cadastro/*`, `lib/saas/outbox.ts`, `lib/saas/cron.ts` | `lib/saas/release-readiness-006a.test.ts`, `lib/saas/release-readiness-006a.pg.test.ts`, `e2e/saas-cadastro/saas-006a-jornada-completa.spec.ts` | Pontos A/B, F-01/F-04/F-07, capacidade cron, regressão legada | D-01..D-17 |

---

## 2. Auditoria Integrada de Segurança e Fechamento de Riscos Residuais

### 2.1 Retomada Explícita dos Riscos Residuais do Cadastro (F-01, F-04, F-07)

| Risco | Estado anterior | Correção implementada no SAAS-006A | Prova automatizada | Estado atual |
|---|---|---|---|---|
| **F-01** — Griefing de `SignupRequest` pendente por terceiro (mesmo email) | Quem sabe o email e resolve captchas substitui o pendente (o link anterior morre) e pode esgotar o teto de reenvios por até 24 h. **Sem sequestro:** a conta só nasce com o token (caixa do titular) **e** a senha gravada. | A primeira versão do 006A (Antigravity) passou a **ignorar** envios de outra origem (`ipHash` diferente). A revisão desta etapa provou que isso **piorava** o risco: quem chegasse primeiro travaria o titular por 24 h com **um único** captcha (o titular não confirma com a senha do terceiro e o reenvio dele era descartado; IP móvel muda a todo momento). **Revertido** para "o mais novo vale" (comportamento aprovado no 001B). | `lib/saas/release-readiness-006a.pg.test.ts` teste 1 (titular de outra origem retoma o pendente aberto por terceiro: token e senha trocados, link do terceiro morto) | **Residual P2 aceito, não resolvido.** Contenção: Turnstile + limite por IP/global + rollout `convite`/`limite_diario`. Solução definitiva proposta (exige contrato novo, fora do 006A): o dono da caixa postal, ao abrir o link, poder "descartar este cadastro e recomeçar". |
| **F-04** — Abuso de múltiplos testes gratuitos (variações de email e WhatsApp) | `+suffix`, pontos em Gmail/`googlemail.com` e lock em `TrialGrant` existiam, mas WhatsApp com zero à esquerda no DDD (`011999990000`) gerava hash diferente de `119999990000`. | Em `lib/saas/cadastro/contrato.ts` (`normalizarWhatsapp`), zeros iniciais são removidos antes de normalizar o DDI `55`, unificando `(011) 99999-0000`, `11999990000` e `+55 11 99999-0000` no mesmo hash canônico de `TrialGrant`, preservando advisory lock transacional na criação. | `lib/saas/release-readiness-006a.test.ts` (normalização) — a trava consultiva do `TrialGrant` já era provada em `cadastro.pg.test.ts` (001B) | **Mitigado em código** (abuso com identidades sintéticas totalmente distintas permanece risco operacional residual monitorado via alertas de cadastro e rollout `convite` / `limite_diario`) |
| **F-07** — Spoofing de cabeçalho de IP (`x-forwarded-for`) em rate limiting | Sem proxy confiável configurado, `x-forwarded-for` poderia ser forjado fora da Vercel. | `lib/saas/flags.ts` (`pendenciasAberturaPublica`) bloqueia ativação pública caso `VERCEL !== "1"` ou `SAAS_PROXY_CONFIAVEL !== "vercel"`. Fora de proxy confiável, a chave de IP cai para bucket conservador compartilhado (`origem-sem-proxy-confiavel`, `lib/saas/cadastro/http.ts`). | `lib/saas/release-readiness-006a.test.ts` (`pendenciasAberturaPublica`) | **Contido por gate fail-closed** (falha restritiva, nunca permissiva). Abrir ao público exige `VERCEL=1` + `SAAS_PROXY_CONFIAVEL=vercel` + liberação literal. |

### 2.2 Isolamento Absoluto de Ambientes (Pontos A e B do Orquestrador)

- **Ponto A (`modeloAutorizadoParaEnvioReal` em `lib/saas/comunicacao/politica.ts`):**
  - Mantém os 14 novos modelos da régua bloqueados enquanto `REGUA_ENVIO_REAL_AUTORIZADO === false`.
  - Modelos legados de segurança/conta (`cadastro_verificacao`, `senha_redefinicao`, `boas_vindas` quando explicitamente fora da régua bloqueada) **não** ganham envio irrestrito: o adaptador real em `lib/saas/email/config.ts` (`resolverConfiguracaoEmail`) exige `SAAS_EMAIL_ENVIO=on` + `RESEND_API_KEY` + `SAAS_EMAIL_REMETENTE` + `SAAS_EMAIL_DESTINOS_TESTE` (allowlist obrigatória em `real_restrito`) e agora **falha fechado para `registro`** diante de qualquer sinal de laboratório ou contradição de ambiente.
- **Ponto B (`resolverAmbienteComunicacao` em `lib/saas/comunicacao/elegibilidade.ts`):**
  - `VERCEL_ENV` agora é autoridade primária quando o runtime roda hospedado na Vercel:
    - `VERCEL_ENV=production` + `SAAS_COBRANCA_AMBIENTE=sandbox|laboratorio` (ou `SAAS_LABORATORIO_ID` / `SAAS_CADASTRO_LABORATORIO=on`) ⇒ retorna `"bloqueado_contradicao"`.
    - `VERCEL_ENV=preview|development` + `SAAS_COBRANCA_AMBIENTE=producao` ⇒ retorna `"bloqueado_contradicao"`.
    - Runtime não hospedado (local/CI) + `SAAS_COBRANCA_AMBIENTE=producao` ⇒ retorna `"bloqueado_contradicao"`.
  - Em `"bloqueado_contradicao"`:
    - `lib/saas/comunicacao/regua.ts` **não enfileira nenhuma notificação** (fail-closed).
    - `lib/saas/comunicacao/elegibilidade.ts` suprime envios com motivo `ambiente_incompativel`.
    - `lib/saas/email/config.ts` força modo `registro` com motivo `ambiente_contraditorio`, garantindo zero chamadas à API do Resend.
    - Sinais explícitos de laboratório (`SAAS_COBRANCA_AMBIENTE=laboratorio`, `SAAS_LABORATORIO_ID`, `SAAS_CADASTRO_LABORATORIO=on`) também bloqueiam modo real de email (`motivo: "laboratorio_bloqueia_envio_real"`).

### 2.3 Superfícies Auditadas Ponta a Ponta (§3)

- **Autenticação, sessão e revogação:** `PasswordResetToken` de uso único (hash SHA-256, 30 min) invalida `sessionVersion` no banco; `jwt` lê `storeEntitlements` sem alterar lojas `organizationId = NULL`.
- **Pre-account takeover:** conta só nasce com o token enviado à caixa do titular **e** a senha gravada no pedido (senha errada não consome o token). Griefing (atraso) = F-01 residual.
- **Isolamento multi-tenant e RBAC D-12:** todo endpoint `/api/platform/saas/*` exige sessão de plataforma resolvida server-side (nunca por header/body/query); lojista e `ADMIN` de loja recebem `403`; `PLATFORM_SUPORTE` é impedido de escalar privilégio tanto nas rotas novas quanto nas rotas administrativas antigas; conciliação manual restrita a `PLATFORM_ADMIN`.
- **Limite concorrente de usuários:** `assertVagaUsuario` serializa via `pg_advisory_xact_lock` por loja.
- **Inventário de escritas e modo limitado:** 100% das rotas de escrita classificadas em `lib/saas/inventario-escritas.ts` (validado em `inventario-escritas.test.ts`); venda/fechamento em caixa aberto antes de `limitedSince` preservada até o teto de 24h; abertura de novo caixa bloqueada em modo limitado.
- **Cobranças, webhooks e isolamento financeiro:** webhook exige token (`401` sem token) e nunca confia apenas no payload recebido (reconsulta provedor antes de alterar assinatura); operações de billing não gravam em tabelas transacionais do lojista (`vendas`, `sessoes_caixa`, `estoque_produtos`, `movimentacoes_financeiras`).
- **Descadastro e privacidade:** descadastro de comunicações opcionais usa token HMAC-SHA256 com escopo mínimo, sem exigir login e sem expor dados da conta ou existência de email; mensagens transacionais/segurança continuam protegidas.
- **PWA e cache:** rotas comerciais/plataforma/cadastro em `NetworkOnly` com `Cache-Control: no-store, private` e `Vary: Cookie`.

---

## 3. Compatibilidade com Frentes Paralelas (`git merge-tree` Real)

Executado `git merge-tree --write-tree --name-only HEAD <ref>` (somente leitura, sem modificar nenhuma branch paralela) a partir da candidata SaaS. **Reconferido nesta revisão em 2026-12-17** contra `origin/<head>` de cada PR aberta; linhas acrescentadas abaixo da tabela original:

| Frente / PR | Resultado `merge-tree` | Arquivos em conflito | Estratégia de reconciliação futura |
|---|---|---|---|
| **#456** (Loyalty C0-C3) | **LIMPO (0 conflitos)** | — | Merge direto após aprovação da cadeia. |
| **#418** (Gestor Money UI) | **LIMPO (0 conflitos)** | — | Merge direto. |
| **#392** (Desktop MSIX) | **LIMPO (0 conflitos)** | — | Merge direto. |
| **#385** (Desktop `/baixar`) | **LIMPO (0 conflitos)** | — | Merge direto. |
| **#349** (Supervisor PIN msgs) | **LIMPO (0 conflitos)** | — | Merge direto. |
| **#457** (Loyalty C6-C9) | Conflito pontual (1 arq.) | `next.config.mjs` | Mesclar manualmente listas de rotas `NetworkOnly` no bloco PWA. |
| **#453** (Stock Position 001) | Conflito pontual (2 arq.) | `next.config.mjs`, `scripts/ci/typecheck-serial.mjs` (add/add) | Unificar `next.config.mjs` e manter a versão canônica mais completa de `typecheck-serial.mjs`. |
| **#452** (Meli M08-M09) | Conflito pontual (3 arq.) | `next.config.mjs`, `prisma/schema.prisma`, `scripts/ci/typecheck-serial.mjs` | Mesclar blocos aditivos no `schema.prisma` (tabelas disjuntas) + gerar nova migration cronológica sobre `main`. |
| **#455** (Stock PDV Atomic Holds) | Conflito pontual (3 arq.) | `app/api/ops/devolucao/route.ts`, `next.config.mjs`, `scripts/ci/typecheck-serial.mjs` | Preservar `assertEscritaPermitida` / `requireModuleApi` no fluxo de devolução e classificar novas rotas de escrita em `lib/saas/inventario-escritas.ts`. |
| **#459** (Meli Stock Shadow) | Conflito pontual (4 arq.) | `app/api/ops/devolucao/route.ts`, `next.config.mjs`, `prisma/schema.prisma`, `scripts/ci/typecheck-serial.mjs` | Mesclar blocos aditivos em `schema.prisma`, preservar guardas SaaS em `devolucao/route.ts` e classificar novas rotas em `lib/saas/inventario-escritas.ts`. |
| **#466** (Loyalty GOAL004 RC) | Conflito pontual (5 arq.) | `app/api/ops/devolucao/route.ts`, `app/api/ops/venda-persist/v2/route.ts`, `app/layout.tsx`, `lib/ops-upsert-venda.ts`, `next.config.mjs` | **Atenção:** preservar guarda `assertEscritaPermitida` + `limitedSince` em `venda-persist/v2` e `devolucao`, e registrar todas as rotas de escrita de fidelidade em `lib/saas/inventario-escritas.ts`. |
| **#431** (Padaria KG / Trocas) | Conflito de domínio PDV (8 arq.) | `app/api/ops/devolucao/route.ts`, `app/api/ops/venda-persist/route.ts`, `app/api/ops/venda-persist/v2/route.ts`, `app/api/vendas/[id]/cancelar/route.ts`, `app/api/vendas/[id]/corrigir-itens/route.ts`, `lib/auth/enterprise-permissions.ts`, `lib/cadastros/business-sales.integration.test.ts`, `lib/pdv/trocas/troca-service.ts` | Reconciliar mantendo o enforcement de entitlement (`requireModuleApi` + `assertEscritaPermitida`) em todas as rotas de venda/cancelamento/correção/troca e classificar novas rotas em `lib/saas/inventario-escritas.ts`. |

| **#464** (Loyalty GOAL003 core) | Conflito (5 arq.) | mesmos de #466 | Mesma estratégia de #466 (a #466 contém a #464). |
| **#462** (Loyalty integração funcional) | Conflito (2 arq.) | `app/layout.tsx`, `next.config.mjs` | Unir providers do layout e listas PWA. |
| **#450** (Meli M03–M07) | Conflito (3 arq.) | `next.config.mjs`, `prisma/schema.prisma`, `scripts/ci/typecheck-serial.mjs` | Como #452. |
| **#345** (logout verificado) | Conflito (1 arq.) | `components/configuracoes-v3/features/settings/sections/SegurancaSection.tsx` | Manual, UI apenas. |
| Financial Integrity 005 (`codex/financial-integrity-005-*`, sem PR) | **LIMPO** | — | Merge direto. |
| Supervisor PIN (#443/#446) | já na `main` | — | Nada a reconciliar. |

**Ordem de migrations entre frentes (risco real de reconciliação):** os timestamps se intercalam —
`20261213103000_omni_stock_position_foundation` < `20261213113000_omni_stock_atomic_holds` <
**`20261213120000_saas_cadastro_self_service`** < `20261213123000_omni_meli_stock_shadow_parity`;
`20261214090000_omni_loyalty_foundation` < **`20261214120000_saas_billing_asaas`**;
`20261216090000_omni_loyalty_portal_and_offers` < **`20261216120000_saas_platform_rbac_d12`**.
`prisma migrate deploy` aplica pendentes mesmo fora de ordem, mas a frente que entrar depois na
`main` terá migration "no passado" em relação às já aplicadas em Production. Regra: quem chegar
depois **não renomeia** a pasta (o checksum já pode estar registrado em outro banco); aplica pelo
procedimento manual do 006C e prova drift zero no banco descartável com **a união** das cadeias.
As tabelas são disjuntas (nenhum conflito de DDL detectado no `schema.prisma` além de blocos aditivos).

> **Regra de ouro pós-merge:** sempre que qualquer frente paralela for reconciliada com a cadeia SaaS, rodar `npx vitest run lib/saas/inventario-escritas.test.ts` — o teste falha automaticamente se alguma nova rota de escrita (`POST`/`PUT`/`PATCH`/`DELETE`) não estiver classificada.

---

## 4. Rollout Gradual e Landing CTA (§9)

- **Estado atual:** `ATIVACAO_COMERCIAL_LIBERADA = false` em `lib/saas/flags.ts`. Enquanto `false`, `lerSaasFlags().cadastroPublico` é sempre `false` e a landing `/gestao-lojas` exibe 100% a comunicação atual ("Acesso acompanhado pela equipe"), sem alteração visível.
- **CTA preparado para ativação (`components/gestao-lojas/CtaTesteAutomatico.tsx`):** renderizado em `app/gestao-lojas/page.tsx` exclusivamente quando `cadastroPublico === true`:
  - Botão principal: **Começar teste grátis de 7 dias** → `/cadastro`.
  - Declara explicitamente: sem cartão obrigatório, sem cobrança automática no cadastro, oferta **Vendas e Estoque** a **R$ 69,90 por loja/mês** (sujeito à ratificação comercial), até 2 usuários por loja, escopo restrito aos módulos incluídos (sem módulos não incluídos, sem emissão fiscal NF-e/NFC-e) e transição para modo limitado ao fim dos 7 dias preservando dados e regularização do caixa.
- **Mecanismo de rollout gradual (`lib/saas/cadastro/rollout.ts`):**
  - Variável `SAAS_CADASTRO_ROLLOUT_MODO`:
    1. `fechado` (padrão seguro): recusa cadastro público (`403`) mesmo que `SAAS_CADASTRO_PUBLICO=on`.
    2. `convite`: exige `codigoConvite` (link `/cadastro?convite=…`) assinado com HMAC-SHA256 (chave derivada via HKDF do `AUTH_SECRET`), com `id` e `lote`, expiração (`exp`), revogação imediata via `SAAS_CADASTRO_CONVITES_REVOGADOS` e teto de usos por convite por dia (`SAAS_CADASTRO_CONVITE_USOS_DIA`, padrão 3). Cada uso aceito/recusado gera log estruturado `saas.cadastro.rollout_convite` (id + lote, sem PII). **Nunca** ignora Turnstile, rate limit nem verificação de email.
    3. `limite_diario`: limita cadastros públicos numa janela diária **fixa** (00:00 UTC, relógio do banco) em `saas_rate_limits` (escopo `cadastro_rollout_diario`) até `SAAS_CADASTRO_LIMITE_DIARIO` (padrão 20/dia, aceita 1–5000).
    - **Ordem (corrigida nesta revisão):** o gate roda **dentro** de `registrarCadastro`, **depois** do captcha e do limite por origem. Na versão anterior ele consumia a cota diária antes do captcha — robôs esgotariam as vagas do dia. Prova: teste 1b de `release-readiness-006a.pg.test.ts`.
    4. `aberto`: somente após aprovação explícita do Founder ao fim das fases 1 e 2.

---

## 5. Revisão Jurídica e Privacidade — Checklist para Aprovação Humana (§10)

> **IMPORTANTE:** Nenhum CNPJ, razão social, endereço, prazo legal definitivo ou texto contratual foi inventado ou publicado como definitivo. `TEXTOS_JURIDICOS_APROVADOS` permanece `false`.

| Superfície atual | Estado verificado no código | Pendências bloqueantes para aprovação do Founder / Jurídico |
|---|---|---|
| `/privacy` (`app/privacy/page.tsx`) | Contém aviso explícito de que o texto operacional não atesta conformidade LGPD plena. **Achado crítico para pré-lançamento:** linha 75 expõe `rafacellassistec49@gmail.com` como email de contato. | Substituir `rafacellassistec49@gmail.com` por email oficial da plataforma/DPO; preencher controlador (razão social + CNPJ), bases legais, suboperadores (Vercel, Neon, Asaas, Resend, Cloudflare) e prazos oficiais de retenção (D-08). |
| `/cadastro/termos` (`app/cadastro/termos/page.tsx`) | Rascunho versionado (`TERMOS_VERSAO = "2026-12-13-rascunho"`), com `robots: noindex/nofollow` e banner explícito de revisão jurídica. | Validar cláusulas de prestação SaaS, foro, SLA, inadimplência, suspensão/modo limitado, cancelamento, política de reembolso/estorno e atualizar `TERMOS_VERSAO` ao aprovar. |
| Aviso fiscal no cadastro (`app/cadastro/page.tsx` + `lib/saas/cadastro/contrato.ts`) | Aceite explícito registrado no `SignupRequest` (`aceiteTermosVersao`, `aceiteAvisoFiscal`, timestamp e hash de IP) informando que a oferta não emite NF-e/NFC-e. | Ratificar texto final do aviso fiscal e público-alvo (D-16). |
| Consentimentos e descadastro (`app/descadastrar-comunicacao/page.tsx`) | Separação estrita entre comunicações essenciais/transacionais e opcionais (dicas/retenção); descadastro sem login via token HMAC escopado e trilha auditável em `CommunicationPreference`. | Validar enquadramento de cada um dos 14 modelos da régua (essencial vs. opcional) junto ao jurídico antes de ligar envio real. |
| Retenção e exclusão de dados | Política técnica documentada em `SAAS_AUTOMATICO_REGRAS_COMERCIAIS.md` §6; expurgo automático ainda no backlog pós-006. | Aprovação de prazos legais/contábeis de retenção de dados comerciais, auditoria e exclusão de contas inativas (D-08). |

---

## 6. Observabilidade, Capacidade do Cron e Alertas (§12)

### 6.1 Endurecimento de Tempo Limite e Capacidade
- `executarCronSaas` (`lib/saas/cron.ts`) opera sob orçamento global conservador (`ORCAMENTO_GLOBAL_CRON_MS = 45_000 ms`, abaixo do limite serverless) dividido entre `outbox` (45%), `manutencao` (15%), `regua` (15%) e `cobranca` (25%), com política de lote limitado e sem carregar toda a base em memória.
- **Correção SAAS-006A:** `processarOutbox` (`lib/saas/outbox.ts`) agora propaga o tempo restante real (`timeoutMs = Math.max(500, prazo - relogio())`) para `MensagemEmail` e `criarAdaptadorResend` (`lib/saas/email/resend.ts`) limita o `AbortSignal.timeout` da chamada HTTP ao menor valor entre o timeout padrão (10s) e o orçamento restante do cron — evitando estouro da função serverless por chamadas lentas ao provedor externo.
- **Limite honesto (residual P2):** o orçamento é conferido **entre** etapas e o Resend recebe o tempo restante; consultas ao banco **não** têm `statement_timeout` — uma consulta lenta só é cortada pelo `maxDuration = 60` da função (acima dos 45 s do orçamento). Recuperável: itens da outbox são reivindicados com `lockedUntil` (lease), webhooks e cobranças são idempotentes. Recomendação para o 006C (decisão de infra, não aplicada aqui): `statement_timeout` no papel de runtime ou `SET LOCAL` nas transações do cron.
- **Independência da frequência do cron:** vencimento do teste, modo limitado e carência são sempre calculados em tempo real por `resolverEntitlement` com o relógio do banco; o cron apenas materializa estados, concilia cobranças e drena filas.

### 6.2 Catálogo de Métricas e Alertas (`lib/saas/observabilidade.ts`)

| Código de alerta (`lib/saas/observabilidade.ts`) | Condição (limiar por execução do cron) | Severidade | Alimentado hoje? | Ação operacional esperada |
|---|---|---|---|---|
| `CRON_INTERROMPIDO_POR_PRAZO` | etapa pulada ou outbox/régua interrompidos pelo orçamento | aviso | **Sim** (cron) | Ver etapa interrompida e volume da fila; considerar D-14. |
| `CRON_LATENCIA_ALTA` | duração ≥ 35 s | aviso | **Sim** | Avaliar consultas lentas ou latência do provedor. |
| `OUTBOX_FALHAS_ELEVADAS` | ≥ 3 falhas de envio | crítico | **Sim** | Revisar Central de Pendências. |
| `OUTBOX_RESULTADOS_DESCONHECIDOS` | ≥ 1 resultado desconhecido encerrado | crítico | **Sim** | Não reenviar às cegas; conferir logs do provedor. |
| `COBRANCA_DIVERGENCIAS_OU_REVISOES` | ≥ 1 erro/revisão/operação sem prova | crítico | **Sim** | Auditar `billing_*` com `PLATFORM_ADMIN`. |
| `WEBHOOK_FALHAS_REAGENDADAS` | ≥ 3 eventos reagendados | aviso | **Sim** | Checar reconsulta ao Asaas. |
| `CADASTRO_ERROS_ELEVADOS` | ≥ 10/h | aviso | **Não** — métrica não alimentada pelo cron | Ligar contador antes da abertura pública. |
| `PROVISIONAMENTO_FALHAS` | ≥ 1/h | crítico | **Não** | Idem. |
| `AUTORIZACAO_RECUSAS_ELEVADAS` | ≥ 20/h | aviso | **Não** | Idem. |

> **Limite honesto:** os alertas saem como log estruturado (`console`) na execução do cron — não há destino externo (pager/email/Slack) configurado. Fila de outbox crescente ainda não tem alerta próprio. Ligar coletor de logs e as 3 métricas "Não" é pré-requisito da abertura pública (SAAS-006C), não do piloto por convite.

---

## 7. Matriz Consolidada de Decisões do Founder (D-01 a D-17)

| ID | Decisão | Proposta recomendada | Comportamento implementado hoje | Consequência comercial | Risco se não ratificada | Aprovação pendente | Bloqueia lançamento? |
|---|---|---|---|---|---|---|---|
| **D-01** | Provedor de pagamento e criação de conta | Asaas (conta criada pelo Founder) | Adaptador Asaas pronto + provedor sintético em laboratório; `COBRANCA_PRODUCAO_LIBERADA=false` | Define taxas, SLA de Pix/cartão e titularidade jurídica da arrecadação | Impossibilidade de receber cobranças reais | Sim (conta Sandbox + Produção) | **SIM** |
| **D-02** | Oferecer boleto bancário | Não oferecer no início (Pix + cartão) | Boleto não exposto no checkout comercial | Reduz complexidade de compensação D+2 e inadimplência inicial | Expectativa de clientes que só pagam via boleto | Sim | Não (pode ser adicionado pós-lançamento) |
| **D-03** | Cobrança por loja (`N × R$ 69,90`) | Sim, por loja ativa na organização | `valor = lojasAtivas × precoContratadoCentavos` (respeitando preço personalizado/desconto) | Escala receita linearmente por unidade | Contestação comercial de redes multi-loja | Sim | **SIM** |
| **D-04** | `ADMIN` conta no limite de 2 usuários | Sim (1 ADMIN + 1 operador = 2 usuários) | Implementado em `assertVagaUsuario` (conta todos usuários ativos da loja) | Define necessidade de upgrade/adicional futuro | Atrito com lojas que esperam 2 operadores além do dono | Sim | **SIM** |
| **D-05** | Teto total de extensão de teste | 30 dias totais por organização | Enforced no servidor (`TETO_TOTAL_TESTE_DIAS = 30`) | Evita teste gratuito perpétuo por extensões sucessivas | Abuso operacional ou insatisfação em casos excepcionais | Sim | Não (30d é conservador e revisável) |
| **D-06** | Antecedência de cobrança Pix avulsa | 5 dias antes do vencimento | Implementado em `lib/saas/billing` + aviso de renovação na régua | Melhora adimplência antes do vencimento | Cobrança gerada cedo ou tarde demais | Sim | Não (ajustável por parâmetro) |
| **D-07** | Carência pós-vencimento (`past_due`) e política de não cancelar automaticamente | 3 dias de carência; depois entra em modo limitado sem cancelar/apagar dados | Implementado em `resolverEntitlement` (3 dias de carência, transição para `limitado`, nunca apaga dados) | Preserva retenção e evita perda acidental de dados do lojista | Tempo de uso sem pagamento por até 3 dias | Sim | **SIM** |
| **D-08** | Prazos de retenção e exclusão de dados | Definir com advogado/contador | Dados preservados em modo limitado; expurgo automático adiado para pós-006 | Impacta conformidade LGPD e custo de armazenamento | Risco regulatório de retenção indefinida ou exclusão prematura | Sim | Não bloqueia piloto restrito; **SIM** para escala pública |
| **D-09** | Teto do caixa aberto após vencimento | 24 horas após `limitedSince` | Implementado em `assertEscritaPermitida`: caixa aberto antes do vencimento conclui vendas e fecha em até 24h | Evita perda de venda/caixa no meio do expediente | Loja operando até 24h após expiração se mantiver caixa aberto | Sim | Não (conservador e seguro) |
| **D-10** | Captcha no cadastro público | Cloudflare Turnstile (gratuito) | Adaptador Turnstile server-side implementado; fail-closed (`503`) em indisponibilidade | Protege cadastro e cota de email contra bots | Abuso automatizado de cadastro/email | Sim (criar chaves e hostnames) | **SIM** |
| **D-11** | Provedor de email e domínio remetente | Resend + subdomínio próprio com SPF/DKIM/DMARC | Adaptador Resend pronto + modo `registro` padrão + `REGUA_ENVIO_REAL_AUTORIZADO=false` | Garante entregabilidade de verificação de email, reset e régua | Emails caindo em spam ou bloqueio total do self-service | Sim (domínio + DNS + aprovação de textos) | **SIM** |
| **D-12** | Papéis administrativos da plataforma (`PLATFORM_ADMIN` vs `PLATFORM_SUPORTE`) | `PLATFORM_ADMIN` (gestão completa, inclusive conciliação) e `PLATFORM_SUPORTE` (consultas, reenvio, extensão de teste). **Atenção:** hoje o código permite a `PLATFORM_SUPORTE` estender **até 7 dias por operação** (respeitando teto total de 30 dias). **Alternativa recomendada para decisão humana:** limitar `PLATFORM_SUPORTE` a **7 dias cumulativos por organização** (evitando múltiplas extensões de 7 dias em sequência sem aprovação de `PLATFORM_ADMIN`). *Alteração NÃO assumida sem aprovação do Founder.* | Implementado server-side com tabela `PlatformOperatorRole`, sem atribuição automática a usuários reais; conciliação restrita a `PLATFORM_ADMIN` | Controla delegação segura para suporte sem risco financeiro | Suporte encadear extensões de 7d até 30d caso permaneça "por operação" | Sim (ratificar regra de 7d/operação vs 7d cumulativo + nomear operadores) | **SIM** (antes de delegar suporte) |
| **D-13** | Contratar durante o teste preserva dias restantes | Sim (`1º vencimento = trialEndsAt`) | Implementado em `lib/saas/billing` | Incentiva conversão antecipada sem penalizar o cliente | Percepção de injustiça se cobrar imediatamente | Sim | **SIM** |
| **D-14** | Plano Vercel (Hobby vs Pro) e frequência do cron | Vercel Pro antes da ativação (cron frequente) | `vercel.json` preservado para compatibilidade com Hobby (diário) sem aumentar custos; código suporta cron diário ou frequente | Define velocidade de conciliação e disparo de lembretes | Atraso de até 24h em notificações de régua no plano Hobby (não afeta entitlement) | Sim | Não para piloto fechado; recomendado **SIM** para público |
| **D-15** | Termos de uso, `/privacy` e identidade jurídica (CNPJ/razão social/DPO) | Texto jurídico revisado + substituição do email `rafacellassistec49@gmail.com` em `/privacy` | Rascunho versionado em `/cadastro/termos` e aviso provisório em `/privacy`; `TEXTOS_JURIDICOS_APROVADOS=false` | Base legal para contratação pública e LGPD | Exposição jurídica e contato pessoal em página pública | Sim | **SIM** |
| **D-16** | Aviso fiscal explícito (sem emissão de NF-e/NFC-e) | Aceite obrigatório no cadastro | Implementado no schema e formulário de cadastro (`aceiteAvisoFiscal: true`) | Alinha expectativa do cliente desde o 1º minuto | Cancelamentos/reclamações por expectativa de emissão fiscal | Sim | **SIM** |
| **D-17** | WhatsApp oficial da plataforma (WABA, número próprio, templates Meta) | Adiar para pós-ativação por email | Apenas contratos/documentação; `WHATSAPP_PLATAFORMA_ATIVO=false`; zero chamadas à Meta; zero reuso de credenciais de clientes | Canal adicional de retenção no futuro | Bloqueio de número ou vazamento se misturado com lojas pilotos | Sim | **NÃO** (fora do escopo de lançamento inicial) |

---

## 8. Checklist de Rollback de Aplicação (Zero Perda de Dados)

1. **Desligar aquisição imediatamente:** setar `SAAS_CADASTRO_PUBLICO=off` (ou `SAAS_CADASTRO_ROLLOUT_MODO=fechado`). Contas já criadas continuam operando normalmente.
2. **Desligar cobrança nova:** setar `SAAS_COBRANCA=off`. Assinaturas já ativas no provedor permanecem intactas e reconciliáveis.
3. **Desligar envios reais da régua:** setar `SAAS_EMAIL_ENVIO=off`. Fila `NotificationOutbox` continua registrando sem disparar emails externos.
4. **Voltar entitlement para modo sombra:** setar `SAAS_ENTITLEMENT_ENFORCE=off`. Todas as lojas voltam a operar sem bloqueio de escrita enquanto o incidente é investigado.
5. **Reverter deploy na Vercel:** promover o deployment estável anterior. **PROIBIDO** executar `DROP TABLE` ou `DELETE` nas tabelas comerciais em Production (as 5 migrations são 100% aditivas e compatíveis com o código anterior, conforme provado em `lib/saas/release-readiness-006a.pg.test.ts`).

> Nota de precisão: "compatível com o código anterior" está provado no nível de **schema** (teste 2 da
> suíte PG: escrita só com colunas pré-SaaS e lojas com `organizationId NULL` em modo legado/pleno) e
> pela suíte PG integral da `main` rodando sobre o schema expandido. O binário antigo **não** foi
> executado contra o banco migrado.

---

## 9. Revisão e validação executadas (retomada por Claude Code em 2026-12-17)

A primeira metade do 006A foi produzida pelo Antigravity e interrompida por cota, **sem commit e sem
nenhuma validação registrada**. Esta retomada revisou o diff inteiro antes de aceitar qualquer alegação.

### 9.1 Achados corrigidos nesta retomada

| # | Sev. | Achado | Correção | Prova |
|---|---|---|---|---|
| R-1 | **P1** | "Mitigação" de F-01 ignorava envio de outra origem → quem chegasse primeiro travava o titular por 24 h com um captcha | Revertido para "o mais novo vale"; F-01 segue residual P2 documentado | PG 006A teste 1 |
| R-2 | **P1** | Gate `limite_diario` consumia a cota do dia **antes** do captcha (robôs esgotariam as vagas) | Gate injetado em `registrarCadastro` depois de captcha + limite por origem; nova resposta `ROLLOUT` (403) | PG 006A teste 1b |
| R-3 | P2 | Convite sem teto de uso nem trilha; formulário não enviava o código | Teto por convite/dia em `saas_rate_limits`, log `saas.cadastro.rollout_convite`, `?convite=` lido pelo formulário | unit + revisão |
| R-4 | P2 | `auth-jwt-sombra.test.ts` quebrado desde a 004B (mock sem `$queryRaw`) | Mock completado | Vitest SaaS 275/275 |
| R-5 | P2 | Recusa de rollback de 001A e 003 sem prova | Teste executa o bloco-guarda real dos scripts | PG 006A teste 5 |
| R-6 | P2 | E2E 006A nunca executado (rótulos, rotas e modelos inexistentes) | Alinhado aos contratos reais e ligado ao runner (fase F) | Playwright 6/6 |
| R-7 | P2 | Docs com tabelas/envs inexistentes, alertas com códigos que não existem, 006C sem GRANT ao `omni_runtime_v2` | Docs corrigidos contra o código e o procedimento canônico de Production | revisão |
| R-8 | nit | CTA usava cor fixa (`text-slate-300`) | Classe do design system da landing (`gl-hero__note`) | lint |

### 9.2 Validações (HEAD desta PR; Node 24, como o CI)

| Gate | Resultado |
|---|---|
| Vitest SaaS (sem PG) | 15 arquivos, **275/275** |
| Vitest raiz sem PG | 13.553 passaram · 9 falharam em 5 arquivos **fora do 006A e não tocados**: fiscal sem `xmllint`/Java 17 na máquina local (3 arq.) e 2 testes estáticos que quebram com checkout CRLF (`core.autocrlf=true`); o CI Linux é a autoridade |
| Suítes PostgreSQL (manifesto integral, PG 17 descartável) | **37 suítes / 30 grupos, todos PASS** — inclui `saas_006a_pg_ci` 6/6 |
| Playwright SaaS (`scripts/saas/run-cadastro-e2e.mjs`, fases A–F, servidor `next start` real) | **22/22** — 001B 7, 002 5, 003 4, **006A 6** (a mesma organização percorre o ciclo inteiro); `isolation.json` = PASS, 0 email real, 0 cobrança real, 0 escrita em Production |
| Build (`npm run build`, `VERCEL=1`, heap 3,5 GB) | PASS (`MIGRATION_SKIPPED`, como esperado) |
| ESLint (arquivos alterados) | limpo |
| TypeScript integral (`npm run typecheck`) | **6805/6805 arquivos, 0 diagnósticos** |

As specs `saas-004a-visual`, `saas-004b-real` e `saas-005-comunicacao` **não** fazem parte do runner
(estavam assim desde as PRs de origem) e não foram reexecutadas aqui; a consulta à organização pelo
painel (004B) e o aviso interno de pagamento (005) foram cobertos dentro da jornada 006A.

### 9.3 Riscos residuais abertos (não bloqueiam a candidata técnica; bloqueiam abertura pública)

- F-01 griefing (P2) · F-07 balde único fora da Vercel (contido por gate) · abuso de teste com
  identidades totalmente distintas (operacional).
- Cron sem `statement_timeout` no banco (P2, §6.1).
- Cota do rollout consumida por **tentativa** (depois do captcha), não por cadastro novo: com IPs e
  captchas resolvidos dá para esgotar as vagas do dia; reenvios legítimos também gastam usos do convite
  (P2, revisão independente). Mantido de propósito: cobrar só ao criar o pedido faria a recusa depender
  de o email já existir (oráculo de enumeração). Mitigação na operação: teto diário baixo + convite.
- Convites: sem ferramenta de emissão e sem teto total (P2) — pré-requisito da Etapa 3A do 006C.
- Ambiente contraditório em Production derruba também os emails transacionais (marcados `registrado`,
  terminal). Agora emite `saas_email_ambiente_contraditorio` em ambiente hospedado; não há alerta externo.
- Comportamento local deliberado: `SAAS_LABORATORIO_ID` + `SAAS_COBRANCA_AMBIENTE=sandbox` passou a
  resolver `bloqueado_contradicao` (antes `sandbox`).
- 3 alertas sem métrica alimentada e nenhum destino externo de alerta (§6.2).
- CTA preparado só visível com a liberação; layout dele dentro da linha de botões do hero ainda não foi
  conferido visualmente (só aparece com `ATIVACAO_COMERCIAL_LIBERADA=true`).
- Textos jurídicos, identidade do operador e email de contato de `/privacy` dependem do Founder (D-15).

### 9.4 Auditoria independente adversarial (HEAD `30b8b35`)

Revisor independente (agente separado, somente leitura, sem o contexto desta sessão) sobre
`bc72831..30b8b35`: **APPROVE_WITH_NITS · P0 = 0 · P1 = 0**. Confirmou: Production nunca vira
sandbox/laboratório; transacionais preservados em configuração correta; gate de rollout sem bypass e
sem oráculo de email; raciocínio do F-01 correto (bcrypt + compare-and-set na confirmação); timeouts
com estouro máximo de ~500 ms por chamada; telemetria sem PII; lojas legadas intocadas.
Tratados no commit seguinte: `limite_diario` passa a responder **429** (`ROLLOUT_LIMITE`) em vez de 403;
evento `saas_email_ambiente_contraditorio` em ambiente hospedado; correções de documentação. Demais P2
registrados em §9.3.
