# SAAS-006B — Roteiro de Homologação Externa (Asaas Sandbox, Resend e Cloudflare Turnstile)

- **Escopo:** Procedimento passo a passo a ser conduzido **exclusivamente pelo Founder** em ambiente isolado de Preview / banco de homologação dedicado, **após** revisão da candidata SAAS-006A.
- **Estado atual nesta etapa (006A):** Nenhuma conta externa foi criada, nenhum DNS foi alterado, nenhuma credencial real foi inserida e nenhuma cobrança ou mensagem real foi disparada (`REAL_CHARGES=0`, `REAL_EMAILS=0`, `REAL_WHATSAPP_MESSAGES=0`).

---

## 0. Pré-requisitos de Isolamento Obrigatórios

1. Criar um **branch/banco Neon dedicado exclusivamente à homologação externa** (jamais usar o banco de Production ou qualquer banco que contenha RafaCell / Rafa Brinquedos).
2. Confirmar que o projeto Preview aponta para esse banco isolado e possui:
   - `VERCEL_ENV=preview`
   - `SAAS_COBRANCA_AMBIENTE=sandbox` (nunca `producao` em Preview; o código bloqueia automaticamente com `bloqueado_contradicao` caso haja contradição)
   - `SAAS_LABORATORIO_ID` **AUSENTE** (não misturar marca de laboratório com homologação Sandbox)
   - `SAAS_CADASTRO_LABORATORIO` **AUSENTE**
3. Conferir que nenhuma loja piloto real existe no banco de homologação.

---

## 1. Homologação Asaas Sandbox

### 1.1 Provisionamento pelo Founder
1. Criar conta no **Asaas Sandbox** (`https://sandbox.asaas.com`) sob titularidade do Founder (D-01).
2. Gerar **API Key Sandbox** com escopo restrito (sem permissões desnecessárias).
3. Gerar token forte aleatório para webhook (`ASAAS_WEBHOOK_TOKEN`, mínimo 32 bytes hex).
4. Configurar nas variáveis do ambiente **Preview** (nunca Production):
   - `SAAS_COBRANCA=on`
   - `SAAS_COBRANCA_AMBIENTE=sandbox`
   - `ASAAS_API_KEY=<chave-sandbox>`
   - `ASAAS_WEBHOOK_TOKEN=<token-aleatorio>`
5. Cadastrar o webhook no painel do Asaas Sandbox apontando para:
   - `https://<preview-url>/api/webhooks/billing/asaas`
   - Cabeçalho `asaas-access-token: <ASAAS_WEBHOOK_TOKEN>`
   - Eventos: `PAYMENT_CREATED`, `PAYMENT_CONFIRMED`, `PAYMENT_RECEIVED`, `PAYMENT_OVERDUE`, `PAYMENT_REFUNDED`, `PAYMENT_CHARGEBACK_REQUESTED`, `PAYMENT_DELETED`, `SUBSCRIPTION_INACTIVATED`.

### 1.2 Roteiro de Validação Obrigatório (Registrar Evidência de Cada Item)

| # | Cenário | Procedimento no Asaas Sandbox | Critério de aceitação |
|---|---|---|---|
| A1 | **Webhook não autenticado** | Enviar POST sem `asaas-access-token` ou com token incorreto | HTTP `401`, zero gravações em `billing_events` e `subscriptions`. |
| A2 | **Pix mensal — criação** | Contratar plano via `/dashboard/assinatura` com modalidade `PIX` | `BillingCharge` gravada com `provedorCobrancaId` real do Sandbox, QR Code/copia-e-cola exibido, `Subscription` permanece `trialing` (ou `pending`) até confirmação. |
| A3 | **Pagamento Pix confirmado** | Confirmar pagamento no painel Asaas Sandbox | Webhook recebido → reconsulta à API Sandbox confirma `RECEIVED`/`CONFIRMED` → assinatura transita para `active` com `currentPeriodEnd` correto; evento duplicado é idempotente; **0 linhas** criadas em `vendas`/`movimentacoes_financeiras`/`sessoes_caixa`. |
| A4 | **Cancelamento preservando período pago** | Solicitar cancelamento pelo titular em `/dashboard/assinatura` | `cancelAtPeriodEnd=true`, acesso permanece `pleno` até `currentPeriodEnd`, assinatura cancelada/inativada no Sandbox sem estorno indevido. |
| A5 | **Reativação** | Solicitar reativação antes ou após fim do período | Nova assinatura/renovação criada com idempotência sem duplicar cobrança já paga. |
| A6 | **Chargeback / Estorno** | Simular estorno ou chargeback no Sandbox | Webhook + reconsulta registra divergência/inadimplência e exige revisão na Central de Pendências; KPI de receita recebida desconta estornos/chargebacks. |
| A7 | **Checkout de cartão sem antecipação de cobrança** | Testar fluxo de cartão durante teste ativo (dia 2 do trial) | **Gate bloqueante para cartão recorrente:** provar com payload real do Sandbox que o Asaas respeita `nextDueDate = trialEndsAt` sem debitar na hora do cadastro. Enquanto não comprovado, cartão recorrente permanece bloqueado em código. |
| A8 | **Atualização de recorrência e desconto temporário** | Alterar `precoContratadoCentavos` / conceder desconto temporário pelo painel `PLATFORM_ADMIN` e observar próxima cobrança Sandbox | Provar contrato exato de atualização de valor/desconto na assinatura Asaas sem alterar faturas já pagas e sem duplicar desconto ao alterar número de lojas. |
| A9 | **Pix Automático** | Verificar disponibilidade oficial e contrato API no Asaas | **Mantido desligado** em código até homologação formal separada. |

---

## 2. Homologação Resend (Email Transacional e Régua)

### 2.1 Configuração de Domínio e DNS pelo Founder
1. Criar conta no **Resend** (D-11) e registrar subdomínio dedicado da plataforma (ex.: `mail.<dominio-oficial>`), sem misturar com email pessoal.
2. Publicar os registros **SPF**, **DKIM** e **DMARC** exatamente conforme os valores reais fornecidos pelo painel do Resend no provedor de DNS do Founder (não copiar registros genéricos).
3. Aguardar status `Verified` no painel do Resend.
4. Definir remetente oficial (`SAAS_EMAIL_REMETENTE`) e endereço `Reply-To` oficial da plataforma (`SAAS_EMAIL_REPLY_TO`).
5. Aprovar formalmente os textos em português brasileiro dos **14 modelos da régua** + emails de segurança (verificação e recuperação de senha).

### 2.2 Validação Controlada com Allowlist
1. Configurar no Preview isolado:
   - `SAAS_EMAIL_ENVIO=on`
   - `RESEND_API_KEY=<chave-resend>`
   - `SAAS_EMAIL_REMETENTE=<remetente-verificado>`
   - `SAAS_EMAIL_REPLY_TO=<reply-to-oficial>`
   - `SAAS_EMAIL_DESTINOS_TESTE=<email1-founder>,<email2-teste>` (allowlist estrita obrigatória)
2. Validar entrega real **apenas para caixas do Founder** na allowlist:
   - Email de verificação de cadastro (conferir link apontando exclusivamente para a origem oficial, token no fragmento `#token=`, zero vazamento de segredos/CPF).
   - Email de recuperação de senha (conferir expiração 30 min e revogação de sessão).
   - Destinatário **fora** da allowlist ⇒ deve permanecer bloqueado/suprimido, zero chamadas reais ao Resend.
3. Após aprovação explícita dos textos pelo Founder (alteração controlada de `REGUA_ENVIO_REAL_AUTORIZADO` em PR dedicada do SAAS-006B/C):
   - Testar os **14 modelos da régua** (`cadastro_verificacao`, `boas_vindas`, `primeiros_passos`, `dicas_dia_3`, `teste_vence_48h`, `teste_vencido`, `convite_contratar_d10`, `pagamento_confirmado`, `pagamento_pendente`, `renovacao_proxima`, `mensalidade_vencida`, `carencia_encerrando`, `assinatura_cancelada`, `assinatura_reativada`) em desktop e mobile (HTML + texto plano).
   - Validar cabeçalho/link de descadastro em modelos opcionais e confirmar que descadastro **não** bloqueia `senha_redefinicao` ou `pagamento_pendente`.
   - Conferir headers SPF/DKIM/DMARC `PASS` no email recebido.

---

## 3. Homologação Cloudflare Turnstile (Captcha)

### 3.1 Provisionamento pelo Founder
1. Criar widget Turnstile no painel Cloudflare (D-10).
2. Cadastrar **apenas** os hostnames autorizados (domínio oficial de Production e domínio exato de homologação Preview).
3. Configurar no ambiente Preview:
   - `NEXT_PUBLIC_TURNSTILE_SITE_KEY=<site-key>`
   - `TURNSTILE_SECRET_KEY=<secret-key>`

### 3.2 Roteiro de Validação Obrigatório

| # | Cenário | Critério de aceitação |
|---|---|---|
| T1 | **Submissão válida** | Token gerado no widget é validado server-side contra `challenges.cloudflare.com/turnstile/v0/siteverify` e permite prosseguir o cadastro. |
| T2 | **Token ausente ou adulterado** | Rejeitado server-side (`400`/`403`), zero gravações em `SignupRequest`. |
| T3 | **Replay do mesmo token** | Segunda requisição com token já consumido é recusada pelo Turnstile. |
| T4 | **Falha / timeout do provedor Turnstile** | Fail-closed (`503`), nunca libera cadastro sem validação. |
| T5 | **Convite de rollout (`SAAS_CADASTRO_ROLLOUT_MODO=convite`)** | Mesmo com convite HMAC válido, cadastro sem Turnstile válido é recusado (zero bypass). |

---

## 4. Critério de Saída do SAAS-006B

A homologação externa só será considerada **APROVADA** quando todas as evidências (A1–A8, Resend SPF/DKIM/DMARC + 14 modelos + allowlist, T1–T5) estiverem registradas em `docs/ai-execution/_evidence/OMNI-SAAS-006B-HOMOLOGACAO-EXTERNA/` e revisadas pelo Founder.
