# SAAS-005 — Comunicação Automática, Ciclo de Vida e Retenção

**GOAL:** `OMNI-SAAS-005-COMMUNICATION-LIFECYCLE-RETENTION-FULL-IMPLEMENTATION`
**Estado atual:** Implementado e validado em laboratório (envio real **DESLIGADO**, `REAL_EMAILS=0`, `REAL_WHATSAPP_MESSAGES=0`, `COMMERCIAL_ACTIVATION=OFF`).

---

## 1. Arquitetura e Autoridade Única

O SAAS-005 **não cria uma segunda fila** nem duplica os eventos internos produzidos pelo SAAS-002/003:

- **Fila única:** `notification_outbox` (`lib/saas/outbox.ts`), com `dedupeKey` UNIQUE, reivindicação atômica via `FOR UPDATE SKIP LOCKED`, lease (`lockedBy`/`lockedUntil`), fencing, backoff exponencial (1/2/4/8/16 min até teto de 60 min, 5 tentativas) e proteção da janela de idempotência de 23 h para resultados desconhecidos.
- **Ponte de eventos internos (Fase A em `lib/saas/comunicacao/regua.ts`):** lê eventos `canal = 'interno'` emitidos por `lib/saas/transicoes.ts`, `lib/saas/billing/conciliacao.ts` e `lib/saas/billing/contratacao.ts`, criando a entrega `canal = 'email'` vinculada por `origemNotificacaoId` e `dedupeKey` determinístico.
- **Régua temporal (Fase B em `lib/saas/comunicacao/regua.ts`):** percorre assinaturas por cursor (`ORDER BY s.id LIMIT 40`), usando `resolverEntitlement` e o relógio do banco (`now()`), com janelas anti-explosão para que um cron atrasado enfileire apenas o marco vigente.
- **Revalidação dinâmica no instante do disparo (`lib/saas/comunicacao/elegibilidade.ts`):** antes de entregar qualquer email da régua, `processarOutbox` reconsulta organização, assinatura, cobrança, destinatário, preferências opcionais e ambiente. Itens inelegíveis são gravados como `status = 'suprimido'` + `suprimidoMotivo` (nunca como falha de entrega).

---

## 2. Catálogo dos 14 Modelos (PT-BR, Texto + HTML) — Aprovação do Founder

Todos os textos comerciais abaixo permanecem **sujeitos à aprovação expressa do Founder** antes da remoção da trava literal `REGUA_ENVIO_REAL_AUTORIZADO = false` (`lib/saas/comunicacao/politica.ts`).

| # | Modelo | Grupo | Classificação | Categoria opcional | Origem | Status de texto |
|---|---|---|---|---|---|---|
| 1 | `saas.cadastro.verificacao` | Cadastro e uso | Transacional essencial | — | SAAS-001B | Aguarda aprovação Founder |
| 2 | `saas.regua.boas_vindas` | Cadastro e uso | Transacional essencial | — | Régua D0 (0–24h) | Aguarda aprovação Founder |
| 3 | `saas.regua.primeiros_passos` | Cadastro e uso | **Opcional** | `dicas_onboarding` | Régua D1 (24–48h) | Aguarda aprovação Founder |
| 4 | `saas.regua.dicas_dia_3` | Cadastro e uso | **Opcional** | `dicas_onboarding` | Régua D3 (72–96h) | Aguarda aprovação Founder |
| 5 | `saas.regua.teste_vencendo_48h` | Cadastro e uso | Transacional essencial | — | Régua ≤ 48h do fim | Aguarda aprovação Founder |
| 6 | `saas.regua.teste_vencido` | Cadastro e uso | Transacional essencial | — | Evento `assinatura_teste_vencido` / Régua | Aguarda aprovação Founder |
| 7 | `saas.regua.convite_pos_teste_3d` | Cadastro e uso | **Opcional** | `retencao_conversao` | Régua D+3 após teste | Aguarda aprovação Founder |
| 8 | `saas.regua.pagamento_confirmado` | Assinatura e pagamento | Transacional essencial | — | Eventos `cobranca_pagamento_confirmado` / `cobranca_renovacao` | Aguarda aprovação Founder |
| 9 | `saas.regua.pagamento_pendente` | Assinatura e pagamento | Transacional essencial | — | Evento `cobranca_pagamento_pendente` | Aguarda aprovação Founder |
| 10 | `saas.regua.renovacao_proxima` | Assinatura e pagamento | Transacional essencial | — | Régua temporal 5 dias antes de `currentPeriodEnd` | Aguarda aprovação Founder |
| 11 | `saas.regua.mensalidade_vencida` | Assinatura e pagamento | Transacional essencial | — | Régua `past_due` | Aguarda aprovação Founder |
| 12 | `saas.regua.carencia_encerrando` | Assinatura e pagamento | Transacional essencial | — | Régua carência ≤ 24h | Aguarda aprovação Founder |
| 13 | `saas.regua.cancelamento` | Assinatura e pagamento | Transacional essencial | — | Evento `cobranca_cancelamento` | Aguarda aprovação Founder |
| 14 | `saas.regua.reativacao` | Assinatura e pagamento | Transacional essencial | — | Evento `cobranca_reativacao` | Aguarda aprovação Founder |

Regras comerciais preservadas em todos os modelos:
- 7 dias gratuitos sem cartão e sem cobrança automática;
- Valor contratado em centavos inteiros (`precoContratadoCentavos`);
- Nenhuma promessa de módulos fora do plano ou de Pix Automático antes da homologação oficial;
- Todos os links usam exclusivamente a origem oficial configurada (`urlBaseAplicacao`).

---

## 3. Segurança, Preferências e Descadastro (LGPD)

- **Trava dupla contra envio acidental:** mesmo que `SAAS_EMAIL_ENVIO=on` e `RESEND_API_KEY` sejam preenchidos por engano, `REGUA_ENVIO_REAL_AUTORIZADO = false` redireciona todo modelo `saas.regua.*` para o adaptador de `registro`.
- **Separação rigorosa:** somente `dicas_onboarding`, `retencao_conversao` e `novidades_comerciais` podem ser desativadas em `communication_preferences`. Recuperação de senha, verificação de email e comunicações contratuais/financeiras essenciais nunca são suprimidas por descadastro comercial.
- **Descadastro sem login (`POST /api/saas/comunicacao/descadastrar` + `/suporte#descadastrar=<token>`):**
  - Token HMAC-SHA256 com chave derivada via HKDF (`omni-saas-005-descadastro-v1`), escopo mínimo (`organizationId`, `categoria`, `exp`);
  - Transportado no fragmento `#descadastrar=` (nunca em query string), removido do histórico via `history.replaceState`;
  - Rate limit persistente em `saas_rate_limits` por HMAC de IP;
  - Resposta genérica fixa (impede enumeração de contas ou organizações);
  - Toda alteração gera registro imutável (append-only com gatilho SQL) em `communication_preference_logs`.
- **Cache e PWA:** todas as rotas comerciais aplicam `Cache-Control: no-store, no-cache, must-revalidate, private`, `Vary: Cookie` e permanecem `NetworkOnly` no Service Worker.

---

## 4. Notificações Internas e Painel Administrativo

- **Dashboard do lojista (`components/saas/saas-trial-notice.tsx` + `/api/saas/notificacoes`):** reutiliza o slot `topNotice` no fluxo (sem pop-ups que interrompam o PDV), exibe avisos derivados do entitlement/cobrança/outbox com estados `nao_lida`, `lida`, `dispensada` e `obsoleta` persistidos em `internal_notification_states`. Marcar como lida ou dispensada nunca altera direito de uso nem mensalidade.
- **Painel administrativo (`components/platform/comercial/detalhe-cliente.tsx`):** exibe modelo, canal, destino mascarado, datas de criação/agendamento/atualização, tentativas, status (incluindo `suprimido` e `registrado`), motivo sanitizado de falha, indicador explícito de resultado conhecido vs. desconhecido, histórico de reenvio e motivo de supressão.
- **Reenvio auditado (`lib/saas/plataforma/acoes.ts`):** recusa reenvio cego quando existe notificação com `ultimoErroTipo = 'desconhecido'` (`RESULTADO_DESCONHECIDO_REQUER_REVISAO`, HTTP 409) e preserva estritamente o RBAC D-12.

---

## 5. Orçamento Global do Cron e Operação (Hobby vs. Pro)

Em `lib/saas/cron.ts` (`/api/cron/saas`, `maxDuration = 60`):

| Etapa | Sub-orçamento | Proteção anti-starvation |
|---|---|---|
| 1. Manutenção de cadastros/tokens/rate-limits | até 5 s | Limpeza limitada em SQL |
| 2. Materialização de transições | até 6 s | Lote de 50 + `FOR UPDATE SKIP LOCKED` |
| 3. Conciliação de cobrança | até 12 s | Lotes limitados + deadline `{ ate }` |
| 4. Ponte de eventos + régua temporal | até 8 s | Cursor paginado (40 orgs/lote, máx. 5 lotes) + `prazoAteMs` |
| 5. Despacho da outbox | restante do teto global | Teto global absoluto de **45 s** (15 s de folga abaixo de 60 s) |

- **Operação com cron diário (Vercel Hobby — atual, sem alterar plano):** totalmente suportada. O direito de uso nunca depende do cron (`resolverEntitlement` decide na leitura com `now()` do banco), emails críticos de verificação/senha já tentam envio imediato após o commit, e as janelas da régua (24 h / 48 h) foram calibradas para operar sem perda nem rajada em frequência diária.
- **Operação com cron a cada 15 minutos (Vercel Pro — opcional em SAAS-006 / D-14):** reduz latência de confirmação de pagamento, aviso de 48 h e retentativas de falha transitória. Duas execuções concorrentes dividem o trabalho sem duplicidade via `FOR UPDATE SKIP LOCKED` e `dedupeKey` UNIQUE.

---

## 6. Roteiro de Homologação Oficial do Resend (Pós-Aprovação Founder)

Nenhuma etapa externa abaixo foi executada nesta rodada:

1. **Domínio próprio (D-11):** escolher subdomínio dedicado (ex.: `avisos.omnigestao.com.br`) para isolar reputação do domínio principal.
2. **DNS (SPF, DKIM, DMARC):** publicar os registros fornecidos pelo Resend e validar no painel do provedor antes do primeiro envio real:
   - **SPF:** `v=spf1 include:amazonses.com ~all` (conforme painel Resend);
   - **DKIM:** chaves CNAME/TXT geradas pelo Resend;
   - **DMARC:** iniciar em `v=DMARC1; p=none; rua=mailto:dmarc@...` e evoluir para `p=quarantine`/`p=reject` após aquecimento.
3. **Variáveis de ambiente (somente servidor, nunca `NEXT_PUBLIC_*`):**
   - `RESEND_API_KEY` (chave restrita de envio);
   - `SAAS_EMAIL_REMETENTE` (ex.: `OmniGestão Pro <avisos@avisos.omnigestao.com.br>`);
   - `SAAS_EMAIL_REPLY_TO` (ex.: `suporte@omnigestao.com.br`);
   - `SAAS_EMAIL_DESTINOS_TESTE` (caixas controladas do Founder/QA durante homologação);
   - `SAAS_EMAIL_ENVIO=on` (somente após validação de DNS).
4. **Checklist de validação controlada (SAAS-006):** testar os 14 modelos apenas para `SAAS_EMAIL_DESTINOS_TESTE`, conferir cabeçalhos `SPF=pass`, `DKIM=pass`, `DMARC=pass`, `Reply-To`, `List-Unsubscribe`, renderização mobile/desktop em Gmail e Outlook, e somente então aprovar a liberação de `REGUA_ENVIO_REAL_AUTORIZADO` em PR dedicada.
