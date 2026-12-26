# META_APP_REVIEW_FINAL_ANSWERS — OmniGestão Pro (app 1474396773642791)

GOAL `GESTOR-MONEY-META-APP-REVIEW-FULL-READINESS-008` · base `main` c84849a · 2026-12-06.
Legenda de estado: **IMPLEMENTADO** (no código desta PR ou da main) · **VALIDADO** (testado) ·
**PLANEJADO** (documentado, não feito) · **BLOQUEADO** (depende de ação externa).

> Nada foi enviado à Meta. Nenhuma escrita foi feita na Meta. Textos jurídicos aguardam aprovação do Founder.

## 1. Descrição do negócio

**PT —** O OmniGestão Pro é um software de gestão (ERP) em nuvem para pequenas e médias empresas no
Brasil — assistências técnicas, lojas e comércio — com vendas, ordens de serviço, estoque, financeiro
e atendimento pelo WhatsApp. Cada empresa cliente conecta a **própria** conta do WhatsApp Business
Platform pelo Embedded Signup (hoje conduzido pela equipe OmniGestão junto com a empresa) e usa o OmniGestão para conversar com os próprios clientes (avisos de
ordem de serviço, orçamentos, atendimento) e, no módulo Gestor Money, para registrar lançamentos
financeiros da empresa. Somos um provedor de tecnologia: a empresa continua titular da conta, do
número e dos modelos.

Estado: Embedded Signup **IMPLEMENTADO** (PR #428, painel restrito à equipe da plataforma); tela de autoatendimento para o cliente conectar sozinho = **PLANEJADO**; HUB WhatsApp (inbox, resposta, mídia) = **IMPLEMENTADO**; criação de modelos dentro do app = **PLANEJADO** (painel atual é *Preview*).

**EN —** OmniGestão Pro is a cloud management software (ERP) for small and medium businesses in
Brazil — repair shops, stores and retail — covering sales, service orders, inventory, finance and
WhatsApp customer service. Each client business connects its **own** WhatsApp Business Platform
account through Embedded Signup (currently run by our team together with the business) and uses OmniGestão to talk to its own customers (service-order
notices, quotes, support) and, in the Gestor Money module, to record the business's financial entries.
We are a technology provider: the business remains the owner of the account, phone number and templates.

## 2. Auditoria das permissões — KEEP / REMOVE

Fontes: Meta *Permissions reference*, *Facebook Login for Business*, *Embedded Signup overview*,
*App Review for Solution Providers*, *Become a Tech Provider* (lidas em 2026-12-06). A Meta exige
somente `whatsapp_business_messaging` e `whatsapp_business_management` (acesso avançado) para Tech
Providers e alerta que pedir permissão desnecessária é causa comum de reprovação.

| Permissão | Necessidade | Endpoints / fluxo no código | Dados | Persistência | Acesso avançado | Vídeo | Recomendação |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `whatsapp_business_messaging` | Sim | `POST /<PHONE_ID>/messages` (`lib/whatsapp.ts`, `lib/whatsapp/send-message.ts`, `app/api/whatsapp/send`), webhook de mensagens (`app/api/whatsapp/webhook/route.ts`), mídia `GET /<MEDIA_ID>` (`midia-seguranca.ts`) | Conteúdo, mídia, status, número e nome do contato | Neon (conversas), R2 (mídia do Gestor Money) | Sim | A | **KEEP** |
| `whatsapp_business_management` | Sim | Embedded Signup: `GET /debug_token` (escopos), `GET /<WABA>/phone_numbers`, `POST/GET /<WABA>/subscribed_apps` (`lib/gestor-money-assistente/whatsapp/coexistencia/onboarding.ts`, `operacao-meta.ts`); `ESCOPOS_OBRIGATORIOS` exige as duas WhatsApp | IDs da WABA e do número, status, inscrições de webhook | Neon (mapeamento número→loja, sem token) | Sim | B | **KEEP** |
| `business_management` | **Não** | Nenhuma chamada a Business Manager API (`grep` sem ocorrência fora de documentação). Só seria necessária para `/<CLIENT_BUSINESS_ID>/system_user_access_tokens` ou crédito de Solution Partner — não usados | — | — | — | (C) | **REMOVE** |
| `public_profile` | Sim (técnica) | Exigida pelo Facebook Login for Business: "acesso avançado a public_profile" antes de o app entrar em modo live; não lemos perfil (`/me` não é chamado) | Nenhum dado lido | — | Sim (automática) | Não | **KEEP** |
| `email` | **Não** | Nenhuma leitura de e-mail do Facebook; o login do OmniGestão é próprio (e-mail+senha) | — | — | — | Não | **REMOVE** |

Observações:
- Remover permissões é feito pelo Founder no painel (App Review › Permissions and features › remover
  da solicitação). Não foi removida nenhuma permissão nesta tarefa.
- Embedded Signup (Config ID `1323305813272939`): **confirmado no painel (GOAL 010)** — solicita as duas
  permissões do WhatsApp (`whatsapp_business_management` e `whatsapp_business_messaging`).
- O token de System User usado em leituras tem `business_management` no escopo — isso é do token do
  Founder, não do pedido do app, e não muda a recomendação.

## 3. Facebook Login — resposta correta

**Resposta: Sim** (Facebook Login for Business, só para o Embedded Signup).

- PT: "Usamos o Facebook Login for Business exclusivamente no Embedded Signup do WhatsApp (configuração
  1323305813272939, SDK JavaScript), para que a empresa cliente conecte a própria conta do WhatsApp
  Business. Os usuários **não** entram no OmniGestão com Facebook: o login do sistema é próprio
  (e-mail e senha)."
- EN: "We use Facebook Login for Business only for WhatsApp Embedded Signup (configuration
  1323305813272939, JavaScript SDK), so the client business can connect its own WhatsApp Business
  account. Users do **not** sign in to OmniGestão with Facebook: the system login is our own (email and password)."

Evidência: `components/gestor-money/coexistencia/CoexistenciaSignupPanel.tsx` (`connect.facebook.net`
SDK, `FB.login` com `config_id`, `response_type: "code"`). A Meta afirma que o Embedded Signup "usa o
produto Facebook Login for Business e o SDK JavaScript". A resposta provisória "Não" precisa ser trocada.

## 4. Justificativas finais por permissão (para colar)

### whatsapp_business_messaging

**EN —** OmniGestão Pro lets each client business send and receive WhatsApp messages with its own
customers from the WhatsApp HUB inside our ERP: replies to customer conversations, service-order and
quote notifications, and media (receipts, photos). Messages are sent through the Cloud API
(`/<PHONE_NUMBER_ID>/messages`) on behalf of the business that connected its account through Embedded
Signup, and inbound messages arrive through webhooks. Data is used only to provide this service to
that business and is never shared with other businesses. The video shows our app sending a message and
the WhatsApp client receiving it.

**PT —** O OmniGestão Pro permite que cada empresa cliente envie e receba mensagens de WhatsApp com os
próprios clientes no HUB WhatsApp do ERP: respostas, avisos de ordem de serviço e de orçamento e
mídias. O envio usa a Cloud API em nome da empresa que conectou a conta pelo Embedded Signup; as
mensagens recebidas chegam por webhook. Os dados servem só para prestar o serviço a essa empresa.

### whatsapp_business_management

**EN —** After a client business completes Embedded Signup, OmniGestão uses this permission to access
only that business's WhatsApp assets: we validate the granted scopes and the target WABA
(`debug_token`), read its phone numbers and status (`/<WABA_ID>/phone_numbers`), and subscribe our app
to the WABA webhooks (`/<WABA_ID>/subscribed_apps`) so messages reach the right business. When the business keeps
using its number in the WhatsApp Business app (coexistence onboarding), we also request the one-time
contacts and chat-history sync the business authorized (`/<PHONE_NUMBER_ID>/smb_app_data`) and receive
the `history`, `smb_app_state_sync` and `smb_message_echoes` webhooks for that business only. Message
templates are created and managed by the business for its use case (service-order notifications); the
video shows a message template being created in WhatsApp Manager for the business test account. We
never access WABAs of businesses that did not onboard with us.

**PT —** Depois do Embedded Signup, usamos a permissão só nos ativos da empresa que se conectou:
validar escopos e a WABA, ler números e status e inscrever o app nos webhooks da WABA. Na conexão
de número que continua no app WhatsApp Business (coexistência), pedimos uma única vez a sincronização de
contatos e histórico autorizada pela empresa e recebemos os webhooks de histórico e de mensagens enviadas
pelo celular, só dessa empresa. Modelos de
mensagem são criados pela empresa para o caso de uso dela; o vídeo mostra a criação de um modelo no
WhatsApp Manager da conta de teste.

## 5. IA e política da plataforma (cláusula 4.7 "AI Providers")

- O OmniGestão **não é** provedor de IA cuja funcionalidade principal seja IA: é um ERP. O Gestor Money
  pelo WhatsApp é ferramenta especializada de gestão financeira **empresarial**, restrita ao perfil
  **Empresa** (server-side, PR #432, `PERFIS_CANAL_WHATSAPP=["EMPRESA"]`), com confirmação antes de
  gravar. Não há assistente de propósito geral no canal: texto é interpretado por regras
  determinísticas (`lib/gestor-money-assistente/texto.ts`, sem LLM).
- IA de terceiros é **acessória**: análise de conversa e sugestão de resposta no HUB WhatsApp (gerada
  automaticamente ao abrir uma conversa quando "Sugerir respostas" está ligado — padrão ligado, a empresa pode
  desligar; o atendente aprova antes de enviar) e, no Gestor Money, transcrição de áudio e leitura de
  comprovantes atrás de flags — tudo pela OpenAI. Dados da Plataforma **não** são usados para treinar modelos (OpenAI não treina com dados da API
  por padrão; nenhum ajuste fino é feito).
- Compartilhamento com terceiro só como prestador de serviço da empresa (cláusula 4.1(b)/4.7).
- Classificação: **compatível**, sem bloqueador. Risco residual: a palavra final sobre "funcionalidade
  principal" é da Meta; a descrição pública e a política deixam a IA explícita (não mascarada).

## 6. Tratamento de dados (respostas sugeridas)

| Pergunta | Resposta |
| --- | --- |
| Operadores com acesso a Dados da Plataforma | Sim: Vercel Inc.; Databricks, Inc. (Neon); Cloudflare, Inc. (R2); OpenAI OpCo, LLC — detalhe em `DATA_PROCESSORS.md` |
| Países | **Brasil e Estados Unidos** — confirmado (GOAL 010): Vercel gru1 e Neon sa-east-1 no Brasil; R2 `omni-contador-documentos-prod` em ENAM (leste da América do Norte, EUA); OpenAI e sedes nos EUA |
| Entidade responsável | **RF DE LIMA TAGUAI** (RafaCell Assistec), como registrado no portfólio 844282315437370 — **condicionado à confirmação jurídica do Founder** |
| Solicitações de autoridades | Manter "Nenhuma das opções acima" até adotar `docs/compliance/PROCEDIMENTO_SOLICITACOES_AUTORIDADES.md`; depois marcar as opções efetivamente em prática (instruções no §9 do procedimento) |
| URL da Política de Privacidade | `https://omni-gestao-pro.vercel.app/privacy` (atualizada nesta PR — publicar após aprovação) |
| URL dos Termos de Serviço | `https://omni-gestao-pro.vercel.app/terms` (**nova**; hoje o painel aponta para /privacy — trocar após publicar) |
| URL de instruções de exclusão de dados | `https://omni-gestao-pro.vercel.app/data-deletion` (**nova**; preencher após publicar) |

## 7. Instruções para o analista (colar no App Review) — versão GOAL 013 (demo local, sem host público)

**EN (paste) —**
OmniGestão Pro is a B2B ERP: each business signs in to its own account; there is no consumer-facing login.
The two screencasts show the complete flows with a fictitious business ("Aurora Assistência Técnica
(Demonstração)") and a Meta-provided test number (Test WhatsApp Business Account), never real customer data:

1. Video A (whatsapp_business_messaging): a customer phone sends a WhatsApp message to the business test
   number, which opens the 24-hour customer service window; in OmniGestão Pro the user opens WhatsApp HUB >
   Inbox, opens the conversation, types a reply and sends it through the Cloud API; the reply is shown
   arriving on the customer's phone.
2. Video B (whatsapp_business_management): message template creation for the business test account
   (utility template used for service-order notifications) and submission for review.

Our production onboarding uses Embedded Signup (configuration for WhatsApp Cloud API, coexistence with the
WhatsApp Business app enabled) and only accesses the WABA and phone numbers each business grants during
signup. If you need hands-on access, reply to this submission and we will provide a test business account
with fictitious data.

**PT (conferência) —** O OmniGestão Pro é um ERP B2B; os dois vídeos mostram os fluxos completos com empresa
fictícia e número de teste da Meta, sem dados reais. Acesso prático a uma conta de teste é oferecido se a
Meta pedir (só então se avalia publicar um ambiente demo — decisão do Founder; GOAL 013 proíbe deploy novo
na Vercel sem exigência comprovada).

Credenciais do revisor local: só em `C:\ProgramData\OmniGestao\meta-review-credenciais.env` (ACL do usuário);
não vão no formulário enquanto não houver host acessível pela Meta.

## 8. Campos que o Founder precisa revisar/modificar no painel

1. Configurações básicas › **Termos de Serviço**: `/terms` (hoje = /privacy).
2. Configurações básicas › **URL de instruções de exclusão de dados**: `/data-deletion`.
3. App Review › remover **business_management** e **email** da solicitação.
4. Pergunta **Facebook Login**: trocar "Não" por "Sim" (texto do §3).
5. Tratamento de dados: operadores e países (§6); entidade responsável após confirmação jurídica.
6. Instruções para o analista: texto do §7 + credenciais do arquivo + URL do ambiente demo.
7. Descrições das duas permissões: textos do §4 (substituem os provisórios).
8. Vídeos A e B (roteiros em `VIDEO_SCRIPTS.md`) + confirmação de conformidade de cada permissão.
9. Solicitações de autoridades: manter provisória até adotar o procedimento.

## 9. Checklist final de envio

- [ ] PR desta tarefa revisada e mergeada com autorização (publica /privacy, /terms, /data-deletion).
- [ ] Textos jurídicos aprovados pelo Founder (entidade, contato, retenção).
- [ ] Ambiente demo publicado, `--verify` ok, credenciais no campo do analista.
- [ ] Celular do Founder cadastrado como destinatário do Test Number (sem override de webhook — a demo só envia).
- [ ] Vídeos A e B gravados com dados sintéticos.
- [ ] Permissões: só `whatsapp_business_messaging`, `whatsapp_business_management`, `public_profile`.
- [ ] Facebook Login = Sim; URLs de termos e exclusão preenchidas; operadores/países revisados.
- [ ] Tech Provider: fluxo "Tech Provider onboarding" iniciado no app (Use cases › WhatsApp › Customize).
- [ ] Forma de pagamento nas WABAs (141006): **não** é pré-requisito do App Review nem dos vídeos (resposta na janela de 24 h); só será exigida para conversas iniciadas pela empresa em produção — decisão de custo do Founder, fora deste GOAL.
- [ ] Clicar em **enviar** (rascunho não é analisado).
