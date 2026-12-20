# SAAS-005 — Preparação para WhatsApp Oficial da Plataforma (D-17)

**Estado:** SOMENTE PREPARAÇÃO DOCUMENTAL E CONTRATUAL (`lib/saas/comunicacao/whatsapp-contrato.ts`, `WHATSAPP_PLATAFORMA_ATIVO = false`).
**Proibições cumpridas nesta etapa:** zero chamadas à Meta Cloud API, zero disparador ativo, zero alteração no HUB WhatsApp existente, zero uso de credenciais ou números da RafaCell, Gestor Money ou de lojas clientes.

---

## 1. Isolamento de Identidade e Credenciais

| Item | Regra obrigatória |
|---|---|
| **Identidade própria** | Conta Business / WABA exclusiva da plataforma **OmniGestão Pro**, separada de qualquer lojista e do Gestor Money. |
| **Número comercial** | Número comercial próprio em formato E.164 dedicado a avisos SaaS (`papel = 'PLATAFORMA_SAAS_COMERCIAL'`). Jamais reutilizar números da RafaCell ou do Gestor Money. |
| **Credenciais** | Token da Meta e App Secret armazenados exclusivamente em variáveis de ambiente dedicadas (`SAAS_WHATSAPP_META_ACCESS_TOKEN`, `SAAS_WHATSAPP_META_APP_SECRET`), referenciados por nome lógico (`credencialRef`) — nunca gravados em banco nem compartilhados com `lib/whatsapp` das lojas. |
| **HUB WhatsApp existente** | Permanece intacto e isolado; o canal comercial SaaS não lê conversas, contatos ou sessões das lojas clientes. |

---

## 2. Templates Aprovados pela Meta

Todo envio proativo fora da janela de 24 h exigirá template previamente aprovado pela Meta no idioma `pt_BR`:

| Modelo interno | Nome sugerido na Meta | Categoria Meta | Exige opt-in comercial? |
|---|---|---|---|
| `saas.regua.teste_vencendo_48h` | `omni_saas_teste_vencendo_48h_v1` | `UTILITY` | Não (aviso contratual do teste) |
| `saas.regua.pagamento_confirmado` | `omni_saas_pagamento_confirmado_v1` | `UTILITY` | Não (comprovante transacional) |
| `saas.regua.mensalidade_vencida` | `omni_saas_mensalidade_vencida_v1` | `UTILITY` | Não (regularização contratual) |
| `saas.regua.convite_pos_teste_3d` | `omni_saas_convite_contratacao_v1` | `MARKETING` | **Sim** (opt-in explícito e desmarcado por padrão) |

---

## 3. Consentimento, Preferências e Descadastro

- **Opt-in explícito:** `communication_preferences(canal='whatsapp')` nasce **desligado por padrão** (`habilitado = false` quando ausente). Mensagens opcionais exigem aceite explícito em caixa desmarcada no cadastro ou nas configurações da organização, com versão registrada em `consentimentoVersao` e trilha imutável em `communication_preference_logs`.
- **Opt-out imediato:** resposta do titular com palavras-chave (`PARAR`, `SAIR`, `CANCELAR`) ou ação no painel desativa imediatamente as categorias opcionais de WhatsApp e grava log append-only.
- **Revalidação dinâmica:** reutiliza exatamente a mesma `avaliarElegibilidadeOutbox` (nunca enviar cobrança já paga, teste já contratado ou organização suspensa).

---

## 4. Confiabilidade, Idempotência e Rate Limiting

- **Fila única:** reutilizar `notification_outbox` (`canal = 'whatsapp'`) com `dedupeKey` UNIQUE, lease e fencing — zero fila paralela.
- **Histórico de entrega:** registrar `provedor = 'meta_whatsapp_saas'`, `provedorMensagemId = wamid` e atualizar status de entrega/leitura apenas por webhook autenticado por HMAC (`X-Hub-Signature-256`).
- **Rate limiting (proposta padrão em `POLITICA_PADRAO_WHATSAPP_SAAS`):**
  - Máximo de 2 mensagens por organização a cada 24 horas;
  - Máximo de 5 mensagens por destino a cada 7 dias;
  - Janela de silêncio comercial entre 21h e 08h (`America/Sao_Paulo`) para mensagens não emergenciais;
  - Contagem persistente em `saas_rate_limits` (nunca em memória).

---

## 5. Gate de Ativação (Decisão Humana D-17)

A ativação futura dependerá de:
1. Decisão expressa do Founder (D-17) após a estabilização do canal de email;
2. Aquisição e verificação do número comercial dedicado + WABA própria na Meta;
3. Aprovação formal dos templates pela Meta;
4. PR dedicada com testes de contrato em ambiente isolado (nunca neste GOAL).
