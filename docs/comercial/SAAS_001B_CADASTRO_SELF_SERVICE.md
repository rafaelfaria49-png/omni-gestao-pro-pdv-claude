# SAAS-001B — Cadastro self-service, verificação de email e provisionamento automático

GOAL `OMNI-SAAS-001B-SELF-SERVICE-SIGNUP-FULL-IMPLEMENTATION` · 2026-12-13 · continuação da PR #398
(SAAS-001A, HEAD `317f3b2`) reconciliada com `origin/main` `2f15e48`. Roadmap:
[`SAAS_AUTOMATICO_ROADMAP_MASTER.md`](SAAS_AUTOMATICO_ROADMAP_MASTER.md) · arquitetura:
[`SAAS_AUTOMATICO_ARQUITETURA.md`](SAAS_AUTOMATICO_ARQUITETURA.md).

**Efeito sobre clientes atuais: nenhum.** O cadastro público está **fechado** (`SAAS_CADASTRO_PUBLICO`
não abre nada enquanto o enforcement de entitlement não for efetivo — SAAS-002). Só abre em
**laboratório** (banco em loopback, fora de Production). Nenhum email real a clientes, nenhuma
cobrança, nenhuma migration em Production.

---

## 1. Jornada

`/cadastro` → email com link (`/cadastro/verificar#t=<token>`) → a pessoa vê o que será criado e
confirma com a senha que criou → **provisionamento atômico** → `/login?email=` com a **própria senha** (sem login
automático) → primeiro acesso na loja própria.

Oferta exibida (lida do catálogo do 001A, sem alteração): **Vendas e Estoque · R$ 69,90/mês · 7 dias
grátis · 2 usuários por loja · sem cartão · nenhuma cobrança automática** + aviso fiscal (não emite
NF-e/NFC-e).

## 2. Peças

| Peça | Arquivo |
|---|---|
| Schema aditivo | `prisma/schema.prisma`: `SignupRequest`, `PasswordResetToken`, `SaasRateLimit`, `Organization.origemCadastroId` |
| Migration + rollback | `prisma/migrations/20261213120000_saas_cadastro_self_service/{migration,down}.sql` |
| Disponibilidade (flag × enforcement × laboratório) | `lib/saas/cadastro/disponibilidade.ts` |
| Contrato do formulário, versões dos textos, normalização | `lib/saas/cadastro/contrato.ts` |
| Tokens (geração, hash, cifra da outbox, link por fragmento) | `lib/saas/tokens.ts` |
| Rate limit persistente (janela fixa, relógio do banco) | `lib/saas/rate-limit.ts` |
| Turnstile | `lib/saas/turnstile.ts`, `components/saas/cadastro/TurnstileCampo.tsx` |
| Serviço (cadastro, reenvio, verificação, recuperação, redefinição, manutenção) | `lib/saas/cadastro/servico.ts` |
| Provisionamento self-service | `lib/saas/cadastro/provisionar.ts` (`provisionarOrganizacao`) |
| Núcleo compartilhado com o assistido | `lib/auth/provision-core.ts` (`criarLojaEAdministrador`) ← `lib/auth/provision-client.ts` |
| Modelos de email | `lib/saas/email/modelos.ts` |
| APIs | `app/api/saas/cadastro/{,reenviar,verificar}/route.ts`, `app/api/auth/senha/{esqueci,redefinir}/route.ts` |
| Páginas | `app/cadastro`, `app/cadastro/verificar`, `app/cadastro/termos`, `app/recuperar-senha`, `app/redefinir-senha` |
| Rotas públicas no gate | `lib/auth/proxy-session-gate.ts` (lista exata; `proxy.ts` inalterado) |
| Manutenção no cron | `lib/saas/cron.ts` (expira pendentes, apaga hash de senha, limpa limites) |
| PG descartável / CI | `scripts/saas/prepare-pg.mjs`, `lib/saas/cadastro/cadastro.pg.test.ts`, grupo `saas_cadastro_pg_ci` |
| E2E real | `scripts/saas/run-cadastro-e2e.mjs`, `e2e/saas-cadastro*` |

## 3. Decisões

| # | Decisão | Motivo |
|---|---|---|
| D1 | CPF/CNPJ **opcional** no cadastro; validado (DV) quando informado; `Organization.documento` fica **nulo** | contrato aprovado não exige documento; evitar bloquear o cadastro por dado que o plano não usa (sem nota fiscal) |
| D2 | Token: 32 bytes base64url; banco guarda **sha256**; outbox guarda o token **cifrado** (AES-256-GCM, chave HKDF do `AUTH_SECRET`, rótulo próprio); link montado só no envio; token no **fragmento** (`#t=`) | token nunca em log, auditoria, outbox ou `Referer` |
| D3 | Verificação em 2 passos (consultar → confirmar) e a confirmação **exige a senha escolhida no cadastro** (senha errada não consome o token) | scanners de link não criam conta; impede pré-sequestro (terceiro que conhece só o email reenvia o cadastro com a senha dele) — achado P1 da revisão independente |
| D4 | Validade 24 h; uso único; reenvio invalida o token anterior; máx. 4 envios; 60 s entre reenvios | GOAL |
| D5 | Anti-enumeração: cadastro de email existente, recuperação de email inexistente e de conta legada devolvem a **mesma** resposta pública; o dono real recebe "conta existente" | GOAL |
| D6 | Rate limit em tabela (`INSERT … ON CONFLICT DO UPDATE … RETURNING`) com relógio do banco | vale entre instâncias serverless |
| D7 | Provisionamento numa transação: Organization → Store isolada + settings → AdminUser (senha do cadastro, `mustChangePassword=false`) → AdminUserStore → OrganizationMember OWNER → Subscription → SubscriptionHistory → TrialGrant → auditoria → outbox de boas-vindas | atômico; falha intermediária desfaz tudo |
| D8 | Idempotência: `organizations.origemCadastroId` UNIQUE + compare-and-set no `signup_requests`; clique duplo, confirmações concorrentes e resposta perdida devolvem o mesmo resultado | GOAL |
| D9 | Teste grátis começa no `clock_timestamp()` do banco ao concluir; elegibilidade por email normalizado (Gmail sem pontos/+sufixo), WhatsApp e documento; se já usado, a conta nasce `trial_expired` **sem** TrialGrant; corrida no UNIQUE de `trial_grants` refaz sem teste | abuso de trial |
| D10 | Recuperação de senha só para usuário STORE ativo **com OrganizationMember** (contas self-service). Legado e plataforma: resposta idêntica, nada enviado | não alterar o fluxo das contas atuais |
| D11 | Redefinir senha: uso único (CAS), incrementa `sessionVersion` (derruba JWTs), revoga `AdminSession` (`password_reset`), invalida outros tokens, avisa por email | compatível com a revogação publicada |
| D12 | Turnstile: com `TURNSTILE_SECRET_KEY` verifica de verdade; em laboratório sem chave aceita **só** o token de teste da Cloudflare; fora disso **recusa** | nunca finge verificação |
| D13 | Textos jurídicos marcados como **rascunho** (`TEXTOS_JURIDICOS_APROVADOS=false`); versões gravadas no aceite | GOAL proíbe inventar texto definitivo |
| D14 | Disponibilidade: `SAAS_CADASTRO_PUBLICO=on` **não** abre sem enforcement efetivo (sempre falso no 001B); `SAAS_CADASTRO_LABORATORIO=on` só com banco loopback e `VERCEL_ENV≠production` | GOAL ("não basta variável de ambiente") |

## 4. Validações

- PG descartável (`prepare-pg.mjs`): baseline da main + legado sintético → migration 001A → 001B →
  **rollback real** do 001B (`down.sql`) com legado idêntico → reaplicação → 25 CHECKs, 4 gatilhos, drift zero.
- `cadastro.pg.test.ts` (32): cadastro válido, email existente, pendente, reenvio, expirado, reutilizado,
  confirmação concorrente, falha intermediária com rollback por etapa, resposta perdida pós-commit,
  isolamento de organização, TrialGrant duplicado/abuso, recuperação/redefinição, revogação de
  sessão, rate limit concorrente, provisionamento assistido.
- E2E Playwright (`run-cadastro-e2e.mjs`): jornada real com `next start` + NextAuth; loja alheia → 403;
  login legado; recuperação com sessão antiga derrubada; flag pública sem enforcement → indisponível.

Como rodar localmente (PG descartável em loopback, banco vazio; build feito):

```
SAAS_TEST_DATABASE_URL=postgresql://USER@localhost:PORTA/saas_e2e node scripts/saas/run-cadastro-e2e.mjs
```

## 5. Migration em Production (não executada)

Mesma disciplina do 001A ([`SAAS_001A_PROCEDIMENTO_MIGRATION_PRODUCTION.md`](SAAS_001A_PROCEDIMENTO_MIGRATION_PRODUCTION.md)):
snapshot Neon → aplicar 001A → aplicar 001B (`migration.sql`) → GRANT ao papel de runtime nas 3
tabelas novas → conferir CHECKs/drift. Rollback: `down.sql` (recusa se já houver organização
self-service — `ROLLBACK_RECUSADO`). **Requer autorização do Founder.**

## 6. Handoffs (não antecipados)

| Próximo | O que fica pronto aqui | O que falta |
|---|---|---|
| SAAS-002 (enforcement) | `resolverDisponibilidadeCadastro` já exige enforcement efetivo | ligar o enforcement real e só então liberar a flag pública |
| SAAS-003 (cobrança) | Subscription `trialing`/`trial_expired` com preço copiado | gateway, cobrança, página de assinatura |
| SAAS-004 (painel) | auditoria `organizacao.criar` com origem self-service | painel administrativo |
| SAAS-005 (contador de teste, `/baixar`) | `trialEndsAt` gravado | UI do contador; integração com o trabalho do Desktop Windows (não tocado) |
| SAAS-006 (landing) | rota `/cadastro` pronta | CTA da landing (não alterado) |

Pendências do Founder: textos jurídicos definitivos, chaves reais do Turnstile, domínio de envio
verificado no Resend, autorização da migration em Production.
