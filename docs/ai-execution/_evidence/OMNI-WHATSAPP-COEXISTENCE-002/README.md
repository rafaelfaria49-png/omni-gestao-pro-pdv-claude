# OMNI-WHATSAPP-COEXISTENCE-002 — WhatsApp oficial RafaCell (8812) no OmniGestão

Base: `main` 7aa49b3 (PR #473 publicada). Branch `claude/whatsapp-coexistence-002`.

## Estado lido na Meta (2026-12-20, somente GET)

| Item | Valor |
|---|---|
| Número | +55 14 99856-8812 · PNID `1310649018794810` |
| WABA | `2212214769353398` "RafaCell Assistec" · dona 844282315437370 · verificada |
| No app Business | `is_on_biz_app: true`, `platform_type: ON_PREMISE`, `code_verification_status: NOT_VERIFIED` |
| Nome de exibição | "RafaCell Assistec" — `AVAILABLE_WITHOUT_REVIEW` (limite sobe após aprovação) |
| Bloqueios da WABA | **141006** forma de pagamento com erro · **141007** fuso horário não definido (`timezone_id: 0`) |
| Apps inscritos na WABA | nenhum |
| Modelos | nenhum (criar `documentos_venda` exige MANAGE_TEMPLATES — o token atual só lê: erro 100) |

## Requisitos da Meta para Coexistence (docs oficiais, lidas em 2026-12-20)

- Só Solution Partner ou **Tech Provider** (o app já tem a etapa 1 de Tech Provider aprovada).
- **Hosted Embedded Signup não serve**: ele só conecta números novos à Cloud API. Coexistence exige
  Embedded Signup com o JS SDK (`featureType: whatsapp_business_app_onboarding`).
- Não chamar `/register` (o número já está registrado).
- Sincronização ÚNICA de contatos e histórico (`POST /<PNID>/smb_app_data`), em até **24 h** após a
  conexão; depois disso, só desconectando e refazendo.
- WhatsApp Business do celular ≥ 2.24.17, aberto durante a sincronização.
- Depois da conexão: WhatsApp para **Windows** deixa de ser aparelho conectado (Web continua);
  listas de transmissão viram somente leitura; mensagens temporárias, visualização única e
  localização em tempo real desligam nas conversas individuais; vazão fixa de 20 mps.
- Custo: mensagens enviadas pelo app do celular continuam grátis; pela Cloud API seguem a tabela
  da Meta (utilidade dentro da janela de atendimento de 24 h = grátis).

## Feito nesta entrega

1. **Webhook da Meta → AWS** (escrita autorizada pelo GOAL, item 7): callback do app 1474396773642791
   trocado de `omni-gestao-pro.vercel.app` para `https://app.omnigestaopro.tech/api/webhooks/whatsapp`
   (handshake validado pela própria Meta contra a AWS) e campos `history`, `smb_app_state_sync`,
   `smb_message_echoes` acrescentados. Executado NO servidor (segredos não saíram dele).
2. **"Enviada" sem entrega no HUB — causa e correção**
   - Causa 1: o balão desenhava ✓✓ em TODA mensagem de saída, inclusive registros internos de
     automação (`sendWhatsAppMessage`, sem `wamid`, nunca vão à Meta).
   - Causa 2: o webhook ignorava `statuses[]` — `failed` (ex.: 131042 pagamento, 131047 fora da
     janela) nunca chegava ao HUB, então uma mensagem aceita pela Meta e depois recusada parecia entregue.
   - Correção: `lib/whatsapp/delivery-status.ts` (status só avança; `failed` vence exceto `read`),
     gravado em `payload.cloud.delivery` (sem migration) e ícones no HUB: ⓘ registro interno ·
     relógio aceita pela Meta · ✓ enviada · ✓✓ entregue/lida · ⚠ não entregue (código no título).
     Falha também vai para `logs_auditoria` (`whatsapp_meta_outbound_failed`).
3. **Coexistence no webhook** (`lib/whatsapp/coexistence-webhook.ts`): eco do celular
   (`smb_message_echoes`) entra como saída no HUB; `history` grava com a data original, sem não
   lidas; `smb_app_state_sync` preenche nome do contato sem sobrescrever nome existente. Nada
   dispara automação/IA/envio; idempotente por wamid; `history` não vai inteiro para o log bruto.
4. **Tela `/dashboard/whatsapp/conectar` + `POST /api/whatsapp/coexistence`** (só ADMIN):
   Embedded Signup → troca o `code` (token só em memória) → confere `is_on_biz_app` e WABA
   (**recusa o número de teste da Meta**) → `whatsapp_phone_numbers` (PNID → loja ativa, token por
   nome de env `WHATSAPP_ACCESS_TOKEN_LOJA_1`) → `subscribed_apps` → sync de contatos e histórico
   uma única vez (marcado em `logs_auditoria`).

## Pendências (ordem)

| # | Quem | Ação |
|---|---|---|
| P1 | Founder (pagamento) | Cobrança da WABA: corrigir/adicionar cartão no Business Manager (141006). Custo só de mensagens Cloud API iniciadas pela loja fora da janela. |
| P2 | Agente no painel | Fuso horário da WABA = America/Sao_Paulo (141007). |
| P3 | Agente no painel | Configuração do Facebook Login for Business (variação WhatsApp Embedded Signup) → `config_id`; domínio `app.omnigestaopro.tech` permitido no JS SDK. |
| P4 | Founder (login/passkey) | Usuário do sistema com **controle total** da WABA 2212… → token permanente em `WHATSAPP_ACCESS_TOKEN_LOJA_1` no `runtime.env` da AWS. |
| P5 | Agente | `META_APP_ID`, `WHATSAPP_ES_CONFIG_ID`, `WHATSAPP_TEMPLATE_DOCUMENTOS_VENDA` no `runtime.env`; merge + publicação AWS. |
| P6 | Founder (celular) | Abrir `/dashboard/whatsapp/conectar` na loja-1, "Conectar número existente", confirmar no celular. |
| P7 | Agente | Modelo `documentos_venda` (ver `docs/deploy/whatsapp/TEMPLATE_DOCUMENTOS_VENDA.md`). |
| P8 | Founder + agente | Homologação: mensagem do celular do Founder → HUB; resposta do HUB → status entregue/lido; PDFs (comprovante, garantia, entrega) só para o número do Founder. |
