# Revisão de segurança — SAAS-001B (fechamento CI + segurança, PR #454)

GOAL `OMNI-SAAS-001B-FINAL-CI-SECURITY-CLOSURE-002` · 2026-12-13.

## Como foi feita

1. **Revisão própria** (implementador) dos 10 eixos pedidos, antes das correções desta rodada.
2. **Revisão independente por subagente separado**, somente leitura (sem editar, sem banco, sem rede,
   sem build), sobre o diff da árvore de trabalho contra `origin/main`, já com o endurecimento desta
   rodada. Veredito do revisor: **0 P0, 0 P1, 9 P2.** Nenhum P2 foi aceito automaticamente: cada
   um foi corrigido ou tem justificativa e gate registrados abaixo.

## Correções desta rodada (antes da revisão independente)

| ID | Eixo | Problema real | Correção | Prova |
|---|---|---|---|---|
| R-02 | x-forwarded-for | Fora da Vercel, `next start` só preenche `x-forwarded-for` se o cliente não mandou (`??=`): o IP é forjável. | IP só é lido em ambiente hospedado Vercel (a borda reescreve `x-real-ip`/`x-forwarded-for`); fora dela, balde único (mais restritivo). Valor não-IP = "desconhecido". | `route.test.ts` (IP de origem) |
| R-03 | teto global | `consumirLimites` consumia o teto GLOBAL mesmo quando o limite por IP já tinha recusado, e ANTES do captcha: 30 pedidos de um único IP sem captcha travavam o cadastro de todos por 10 min. | Ordem IP → captcha → global, parando na 1ª recusa. Redefinição (sem captcha): IP → token vivo → global → bcrypt. | `cadastro.pg.test.ts` "R-03" (4 testes) |
| R-04 | token na outbox | Link cifrado ficava na outbox para sempre. | Some na MESMA UPDATE do desfecho `enviado`/`falhou` e no encerramento de resultado desconhecido; `pendente`/`enviando` mantêm (retentativa idempotente com a mesma chave na janela de 23 h); `registrado` (nada saiu) é limpo pelo cron após 25 h. | `cadastro.pg.test.ts` "R-04" (5 testes) |
| LAB | atestação | "loopback + não-Production" aceitava túnel SSH para banco real. | Exige `SAAS_LABORATORIO_ID`; recusa qualquer sinal de Vercel; `DATABASE_URL` e `DIRECT_URL` loopback, porta explícita, banco `saas_*`, sem parâmetros que redirecionem, mesmo alvo; marca `omni-saas-laboratorio:<ID>` lida DENTRO da conexão (banco, usuário, marca). O preparador recusa banco populado ou fora de `saas_*`. | unitário + `cadastro.pg.test.ts` (marca real) + E2E fase C |
| CAPTCHA | provedor | Falha do Turnstile respondia "você é um robô" (400). | Rede/timeout/HTTP≠2xx/`internal-error` → 503 INDISPONIVEL, nada gravado; sem segredo fora do laboratório → 503. | unitário + PG |

## Achados da revisão independente e destino

| ID | Achado | Destino |
|---|---|---|
| F-01 | Griefing do cadastro da vítima: quem sabe o email e resolve captchas pode substituir o pendente (o link anterior morre) e esgotar o teto de reenvios/cota por email (até 24 h). **Não há sequestro**: a conta só nasce com o token (caixa da vítima) + senha gravada. | **Risco residual aceito com justificativa e gate.** Cada substituição custa um captcha resolvido e passa pelo limite por IP; o efeito é atraso, nunca acesso. A alternativa (vários pendentes por email ou senha escolhida na verificação) muda o contrato e a migration — registrado como requisito do **SAAS-006 (abertura pública)**. Cadastro público continua fechado. |
| F-02 | 3 pedidos/h por email suprimiam a recuperação da vítima. | **Corrigido**: cota silenciosa por email+origem (3/h) e só um teto maior por email puro (10/h). |
| F-03 | Tempo de resposta de `esqueci` revelava conta elegível (envio dentro do pedido). | **Corrigido**: envio com `after()` (fora do tempo de resposta) + duração mínima fixa de 700 ms. |
| F-04 | WhatsApp não é UNIQUE em `trial_grants`: duas confirmações simultâneas com o mesmo número ganhavam teste. | **Corrigido**: trava consultiva por chave (email-chave, WhatsApp, documento; ordem fixa) antes da contagem, na transação. Aliases fora do Gmail/domínio catch-all continuam como risco comercial registrado para o **SAAS-002** (enforcement ainda em sombra). |
| F-05 | IPv6: o cliente controla um /64 inteiro. | **Corrigido**: balde por /64; IPv4 mapeado vira IPv4. |
| F-06 | Siteverify sem checagem de hostname; segredos de teste da Cloudflare aceitos fora do laboratório. | **Corrigido**: hostname do token tem de ser o de `SAAS_APP_URL`; segredo de teste fora do laboratório = indisponível. |
| F-07 | Sem sinal de Vercel, tudo cai num balde único (5/h derrubariam o cadastro público). | **Aceito como falha restritiva** (nunca permissiva). Público não abre no 001B (`entitlementEnforceEfetivo` literal `false`). Gate do **SAAS-002/006**: exigir proxy confiável explícito antes de abrir. |
| F-08 | `nome`/`nomeLoja` livres no email de verificação (vetor de phishing a qualquer endereço). | **Corrigido**: recusa URL, `www.` e domínios. |
| F-09 | `redefinirSenha` não reconferia a elegibilidade no uso. | **Corrigido**: `accessScope STORE` + vínculo de organização no `where` da troca. |

## Eixos (veredito final)

| Eixo | Veredito |
|---|---|
| Pré-sequestro de conta | Sem sequestro possível (senha + token). Griefing = F-01 (residual, gate SAAS-006). |
| Substituição concorrente de pendente | CAS por `status`+`envios`+`tokenHash`; UNIQUE `emailAberto` + retentativa P2002. OK. |
| Reenvio e invalidação de tokens | 256 bits, só sha256 no banco; reenvio troca o hash (link antigo morre). OK. |
| Recuperação e revogação de sessões | Uso único, irmãos invalidados, `sessionVersion++`, `admin_sessions` revogadas, elegibilidade reconferida (F-09). OK. |
| Isolamento entre organizações | Loja/organização/vínculo próprios numa transação; email existente → `falhou`. OK. |
| TrialGrant | Unicidade email-chave/documento + trava consultiva (F-04). Aliases fora do Gmail: risco comercial do SAAS-002. |
| Rate limiting distribuído | Atômico no Postgres; ordem IP → captcha → global (R-03); IPv6 /64 (F-05). OK. |
| Captcha e falha do provedor | Fecha em falha; 503 para provedor, 400 para usuário; hostname; segredo de teste só no laboratório. OK. |
| Token cifrado na outbox | Ciclo de vida R-04. OK. |
| Cache PWA | Regra 1 NetworkOnly para todo GET não-estático (inclui `/api/*` e páginas); POST nunca vai ao cache; APIs `no-store`; token no fragmento + `replaceState`. OK. |
| Atestação do laboratório | Ver LAB. OK. |

**Abertos: P0 = 0 · P1 = 0.** P2 residuais com gate registrado: F-01 (SAAS-006), F-07 (SAAS-002/006),
parte comercial de F-04 (SAAS-002). Nenhum deles se manifesta com o cadastro público fechado.
