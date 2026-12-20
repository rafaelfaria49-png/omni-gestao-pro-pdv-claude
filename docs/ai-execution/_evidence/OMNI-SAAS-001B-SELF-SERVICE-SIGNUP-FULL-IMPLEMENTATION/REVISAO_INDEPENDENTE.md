# Revisão de segurança e concorrência — SAAS-001B

Escopo: `lib/saas/cadastro/*`, `lib/saas/tokens.ts`, `lib/saas/rate-limit.ts`, `lib/saas/turnstile.ts`,
rotas `app/api/saas/cadastro/*` e `app/api/auth/senha/*`, `lib/auth/provision-core.ts`,
`lib/auth/proxy-session-gate.ts`, migration 20261213120000.

Revisão feita na própria sessão, separada da implementação (releitura completa do serviço e das rotas
contra o modelo de ameaça). Não houve revisor externo.

## Achados

| # | Sev. | Achado | Estado |
|---|---|---|---|
| R-01 | **P1** | **Pré-sequestro de conta.** Com um cadastro pendente, quem conhece só o email da vítima podia reenviar o cadastro com a **própria senha** (o envio mais novo substitui senha e dados). O link novo chega à vítima; se ela confirmasse, a conta nascia com a senha do atacante. | **Corrigido**: `confirmarVerificacao` exige a senha escolhida no cadastro (bcrypt fora da transação; o compare-and-set exige o mesmo `senhaHash`). Senha errada → `senha_incorreta`, token intacto. Teste PG "pré-sequestro" + passo no E2E. |
| R-02 | P2 | IP de origem pelo 1º valor de `x-forwarded-for` (mesma convenção de `extractClientIp`). Na Vercel o cabeçalho é reescrito pela borda; fora dela é forjável. Os tetos **global** e **por email** não dependem do IP. | Aceito; documentado. |
| R-03 | P2 | O teto global de cadastro (30/10 min) pode ser esgotado por um robô e travar cadastros legítimos por 10 min. | Aceito (é o freio de custo/abuso pedido); Turnstile real reduz. Revisar no SAAS-006 com tráfego real. |
| R-04 | P2 | A outbox mantém o token **cifrado** (`dados.linkCifrado`) depois do envio. Exige banco **e** `AUTH_SECRET` para abrir; o token expira em 24 h (senha: 60 min) e é de uso único. | Aceito; candidato a limpeza no cron (SAAS-004). |
| R-05 | — | Confirmações concorrentes (duas abas, 10 chamadas em 2 pools): CAS no `signup_requests` + `organizations.origemCadastroId` UNIQUE → 1 organização, todas as respostas `concluido`. | OK (PG + E2E). |
| R-06 | — | Falha intermediária em cada etapa do provisionamento → rollback total, token continua valendo. | OK (PG). |
| R-07 | — | Abuso de teste (Gmail com pontos/+sufixo, WhatsApp, documento) e corrida no UNIQUE de `trial_grants` → conta sem teste, nunca 2 testes. | OK (PG). |
| R-08 | — | Token nunca em claro em banco, outbox, auditoria ou URL (fragmento `#t=`, página com `Referrer-Policy: no-referrer`). | OK (PG + E2E). |
| R-09 | — | Redefinição: uso único, `sessionVersion++`, `admin_sessions` revogadas, tokens irmãos invalidados; legado/plataforma sem recuperação self-service (mesma resposta). | OK (PG + E2E: sessão antiga cai). |
| R-10 | — | Disponibilidade: flag pública sem enforcement efetivo não abre; laboratório só com banco loopback e fora de Production; Turnstile recusa fora do laboratório sem chave. | OK (unitário + E2E fase B). |
| R-11 | — | Gate: só 5 caminhos públicos exatos; `proxy.ts` inalterado. | OK (unitário). |
| R-12 | P1 (funcional) | O layout raiz (`app/layout.tsx`) tem lista pública própria e redirecionava `/cadastro` para `/login` — achado pelo E2E real (o unitário do gate passava). | **Corrigido**: o layout usa `isSaasPaginaPublica` (mesma lista exata do gate) + testes de não-herança. |
| R-13 | P2 (funcional) | `/login?email=` não preenchia o email nem mostrava "Esqueci minha senha" (props não repassadas). Achado pelo E2E. | **Corrigido** + asserção no E2E. |
| R-14 | Obs. | `saas_entitlement_shadow_failed` apareceu uma vez no E2E local: tempo-limite de 1,5 s da consulta em sombra (001A) numa máquina de 8 GB sob build/PG. Sem efeito no acesso (modo sombra). | Observar na CI/Preview; não bloqueia. |

P0 abertos: **0**. P1 abertos: **0**.

E2E real (`scripts/saas/run-cadastro-e2e.mjs`, Playwright + `next start` + NextAuth + PG descartável): **6/6 PASS**.
