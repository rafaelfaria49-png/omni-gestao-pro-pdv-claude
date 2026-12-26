# App Review Meta — guia final de envio (GOAL 015, 2026-12-21)

Consolida a #433 (GOAL 008–014) e a GOAL 015. **Nada aqui declara aprovação:** o status só muda no painel da Meta.

## 1. Estado conferido no painel (2026-12-21, app 1474396773642791)
| Item | Estado |
|---|---|
| App | **Publicado**, 0 ações necessárias |
| Empresa RafaCell Assistec (844282315437370) | **Verificada** |
| App Review | **Não enviado**; rascunho com `whatsapp_business_messaging`, `whatsapp_business_management`, `public_profile` |
| Configurações › Básico (alterado nesta GOAL) | Privacidade `https://app.omnigestaopro.tech/privacy` · Termos `…/terms` (antes apontava para `/privacy`) · Exclusão de dados `…/data-deletion` (antes vazio) · Site `https://app.omnigestaopro.tech/` · domínio `app.omnigestaopro.tech` acrescentado (o `omni-gestao-pro.vercel.app` foi mantido: loja-2) |
| Páginas legais em produção (AWS `4a7b80a21599`) | `/privacy`, `/terms`, `/data-deletion` 200 sem login; subcaminhos e `/dashboard` continuam exigindo login |

## 2. Permissões — decisão final
| Permissão | Pedir? | Por quê |
|---|---|---|
| `whatsapp_business_messaging` | **Sim** | Enviar/receber mensagens em nome da empresa conectada (Cloud API + webhooks) |
| `whatsapp_business_management` | **Sim** | Embedded Signup/Coexistence: validar a WABA, ler números, inscrever o app nos webhooks, sincronização autorizada (`smb_app_data`) — é o que destrava o #3441107 |
| `public_profile` | Sim (padrão) | Login do Facebook para Empresas do Embedded Signup |
| `business_management`, `email`, `catalog_management`, `pages_*`, `ads_*` | **Não** | Nenhum fluxo do OmniGestão usa; pedir sem uso é motivo de recusa |

## 3. Usos do WhatsApp no OmniGestão Pro (todos pela Cloud API oficial da empresa conectada)
| Módulo | O que envia/recebe | Estado em produção | Permissão |
|---|---|---|---|
| HUB de atendimento | Conversa com clientes (texto e mídia), status de entrega | **Ativo** | messaging |
| Conexão do número (Embedded Signup + Coexistence) | Onboarding da WABA, número continua no app Business | Pronto, aguarda acesso avançado (#3441107) | management |
| Vendas | Comprovante da venda em PDF | **Ativo** (#473) | messaging |
| Garantias / aparelhos | Termo de garantia em PDF | **Ativo** (#473) | messaging |
| Ordens de serviço | Aviso de OS pronta / orçamento (modelo utilitário) | Automação por evento (por loja) | messaging + modelos (management) |
| Fidelização / Clube RafaCell | Mensagens só para membros com **opt-in** registrado | Consentimento ativo; envio promocional não ligado | messaging |
| Gestor Money (assistente financeiro do dono) | Consultas e lançamentos pelo WhatsApp do próprio dono | Desligado por flag | messaging |
| Automações / notificações | Fechamento diário ao dono e avisos por evento | Por loja, autorizadas pelo dono | messaging |

Regras que valem para todos: mensagem iniciada pela empresa fora da janela de 24 h **só por modelo aprovado**;
marketing só com opt-in; nenhum dado de uma empresa vai para outra.

## 4. Justificativa de `whatsapp_business_messaging` — versão final (colar; substitui FINAL_ANSWERS §4)
**EN —** OmniGestão Pro is an ERP for small retail and repair businesses. Each client business connects its own
WhatsApp Business number and uses it, through the Cloud API, to talk to its own customers: replying to customer
conversations in our WhatsApp HUB, sending the sale receipt and the warranty term (PDF) the customer asked for,
notifying that a service order or quote is ready (utility templates), loyalty-program messages only to members who
opted in, and owner notifications such as the daily cash close. Business-initiated messages outside the 24-hour
window use only approved templates. Inbound messages arrive through webhooks. Data is used only to provide the service
to that business and is never shared with other businesses. The video shows our app sending a reply and the customer's
WhatsApp receiving it.

**PT —** ERP para pequenos varejos e assistências. Cada empresa conecta o próprio número e conversa com os próprios
clientes: respostas no HUB, comprovante e termo de garantia em PDF, aviso de OS/orçamento pronto (modelos utilitários),
mensagens do clube só para quem aceitou e avisos ao dono (fechamento diário). Fora da janela de 24 h, só modelos
aprovados. Dados usados só para prestar o serviço àquela empresa.

`whatsapp_business_management`: manter o texto de FINAL_ANSWERS §4 (já cobre Embedded Signup e Coexistence).

## 5. Gravação — orientação passo a passo (o Founder grava; eu acompanho ao vivo se quiser)
**Antes (uma vez):** demo local de EXECUCAO_013 no ar (`http://localhost:3013`, PG 55491); navegador em janela
anônima, zoom 100%, 1080p; `Win+Alt+R` testado com 5 s; celular do 8812 ao lado da câmera ou espelhado.
O 8812 aqui é só **destinatário** do número de teste da Meta: nada é conectado, migrado ou cadastrado.

**Vídeo A — `whatsapp_business_messaging` (60–90 s)**
1. `Win+Alt+R`. Tela de login da demo → e-mail do revisor → senha (mascarada) → Entrar.
2. Menu **WhatsApp HUB › Caixa de Entrada** (pausa de 2 s).
3. No celular: enviar para **+1 555-646-3865** "Olá, minha ordem de serviço está pronta?".
4. No HUB: abrir a conversa **Destinatário de teste (demonstração)** → digitar "Olá! Sua OS-DEMO-0001 está pronta
   para retirada." → enviar.
5. Mostrar a mensagem no HUB e **no celular** chegando (2–3 s com a tela do celular visível). `Win+Alt+R` para parar.
- Se der erro `131047`: repita o passo 3 e envie de novo. `131030`: o celular não está na lista de destinatários.
  `141006`/`131042`: pare e me chame (não cadastrar pagamento).

**Vídeo B — `whatsapp_business_management` (45–75 s)**
1. `Win+Alt+R`. business.facebook.com › WhatsApp Manager › **Test WhatsApp Business Account**.
2. Gerenciar modelos › **Criar modelo** › Utilidade › nome `os_pronta_demo` › Português (BR).
3. Corpo: "Olá {{1}}, sua ordem de serviço {{2}} está pronta para retirada." · exemplos "Ana" e "OS-DEMO-0001".
4. **Enviar** → mostrar o status (Em análise/Ativo).
5. (Opcional, 5 s) abrir `https://app.omnigestaopro.tech/dashboard/whatsapp/conectar` e mostrar a tela de conexão
   **sem clicar em Conectar**. `Win+Alt+R` para parar.

**Depois:** renomear para `A-whatsapp_business_messaging.mp4` e `B-whatsapp_business_management.mp4`; conferir que
nenhum token, senha ou dado real aparece. Legendas em inglês (VIDEO_SCRIPTS) ajudam mas não são obrigatórias.

## 6. O que fica com o Founder (indispensável) — em ordem
1. Gravar A e B (§5).
2. Análise do app › Avançar → em cada permissão: colar a descrição (§4), anexar o vídeo, marcar os termos.
3. **Tratamento de dados:** acrescentar **Amazon Web Services (EUA/Brasil)** como operador (hospedagem desde dez/2026),
   mantendo Neon (Databricks), Cloudflare e OpenAI. Remover Vercel só se ela não atender mais nenhuma loja (hoje a loja-2
   ainda usa).
4. Instruções ao analista: FINAL_ANSWERS §7 + credenciais do revisor (só nesse campo).
5. **Enviar** (decisão exclusiva do Founder).

## 7. Depois da aprovação oficial (não antes)
Retomar o 8812 pelo **Coexistence** (fluxo "conectar número existente do app WhatsApp Business"): QR no app Business
do celular, **nunca** a opção "SMS/Ligação" (essa cadastraria o número como novo e o tiraria do app). Loja ativa = loja-1.
Pré-requisitos já em produção: `META_APP_ID`, `WHATSAPP_ES_CONFIG_ID=1511143930943846`, webhooks `history`,
`smb_app_state_sync`, `smb_message_echoes`. Pendente na WABA 2212…: cartão (141006) para modelos.
