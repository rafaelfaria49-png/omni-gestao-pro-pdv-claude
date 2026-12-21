# Roteiros dos vídeos do App Review — versão operacional definitiva (GOAL 009)

Regras da Meta (página de App Review para Solution Providers, lida em 2026-12-06): **um vídeo por
permissão**, sem misturar permissões; gravação de tela (print não vale); mostrar a interface real.
Os dois vídeos usam a **WABA de teste** `2424357994736049` ("Test Number", Cloud API), nunca o 8812, o
0730 ou dados reais. Nada é simulado: toda mensagem mostrada é enviada de verdade pela API.

Permissões com vídeo: `whatsapp_business_messaging` (A) e `whatsapp_business_management` (B).
`business_management` e `email` serão removidas — sem vídeo C.

## Preparação (uma vez, antes de gravar)

| # | Quem | O quê | Pronto quando |
| --- | --- | --- | --- |
| P1 | Founder | Demo publicada (DEMO_ENVIRONMENT §9) **ou** decisão de gravar no ambiente local | URL abre `/login` |
| P2 | Founder | Celular de gravação cadastrado como destinatário do Test Number (WhatsApp Manager › API Setup › "To") | Aparece na lista de destinatários |
| P3 | Founder | Token de System User só da WABA de teste salvo como `WHATSAPP_ACCESS_TOKEN_META_REVIEW` no projeto demo | `vercel env ls` mostra o nome |
| P4 | Founder/Claude | Rodar o script com `META_REVIEW_TEST_PHONE_NUMBER_ID` (id do Test Number), `META_REVIEW_TEST_WABA_ID`, `META_REVIEW_TEST_TOKEN_ENV_KEY` e `META_REVIEW_TEST_RECIPIENT_DIGITS` (celular, só dígitos com 55) e depois `--verify` | `ok:true`, `numerosWhatsApp:1` |
| P5 | Founder | Navegador limpo (janela anônima), sem abas com dados reais, zoom 100%, 1080p | — |
| P6 | Founder | Gravador: Xbox Game Bar (`Win+Alt+R`) ou OBS; celular espelhado (ex.: Phone Link) ou filmado ao lado | Teste de 5 s gravado |

## Vídeo A — `whatsapp_business_messaging` (60–90 s)

**Ordem importa:** o passo A3 abre a janela de atendimento de 24 h na Meta; sem ele o envio em texto
livre é recusado (`131047`). A mensagem do celular **não aparece** na inbox da demo (a demo não recebe
webhook — DEMO_ENVIRONMENT §7); isso é esperado e não deve ser escondido nem simulado.

| # | Tela | Ação | Legenda na tela (EN) | Conferência PT |
| --- | --- | --- | --- | --- |
| A1 | Navegador | Abrir `https://<demo>/login`; entrar com o revisor (senha mascarada) | Signing in to OmniGestão Pro (fictitious demo business) | Login na empresa fictícia |
| A2 | Navegador | Menu **WhatsApp HUB** › **Caixa de Entrada** | The business's WhatsApp inbox inside OmniGestão Pro | Caixa de entrada do HUB |
| A3 | Celular | No WhatsApp, enviar ao número de teste: "Olá, minha ordem de serviço está pronta?" | The customer messages the business's WhatsApp number (opens the 24h service window) | Cliente escreve (abre a janela de 24 h) |
| A4 | Navegador | Abrir a conversa **Destinatário de teste (demonstração)** | Opening the customer's conversation | Abre a conversa |
| A5 | Navegador | Digitar "Olá! Sua OS-DEMO-0001 está pronta para retirada." e clicar em enviar | OmniGestão sends a reply through the WhatsApp Cloud API (whatsapp_business_messaging) | Envio pela Cloud API |
| A6 | Navegador | Mostrar a mensagem enviada na conversa | Message sent from the app | Mensagem registrada como enviada |
| A7 | Celular | Mostrar a mensagem chegando no WhatsApp | The same message delivered to the customer's WhatsApp | Recebida no celular |

Se A5 falhar: `131047` → repetir A3 e enviar em até 24 h; `131030` → o celular não está cadastrado (P2);
`131042`/141006 → **parar** e reportar (não cadastrar pagamento sem decisão do Founder).

## Vídeo B — `whatsapp_business_management` (45–75 s)

O OmniGestão **não tem** criação real de modelos (a aba "Templates" do HUB é *Preview* e não aparece no
vídeo). A Meta aceita gravar o **WhatsApp Manager** criando um modelo; a descrição escrita explica como o
app usa a permissão nos ativos dos clientes (cadastro integrado: leitura da WABA e dos números, inscrição
do app na WABA).

| # | Tela | Ação | Legenda na tela (EN) | Conferência PT |
| --- | --- | --- | --- | --- |
| B1 | business.facebook.com › WhatsApp Manager | Selecionar **Test WhatsApp Business Account** (`2424…`) | The business's test WhatsApp Business Account | Conta de teste |
| B2 | Gerenciar modelos | **Criar modelo** › Categoria **Utilidade** › nome `os_pronta_demo` › Português (BR) | Creating a service-order notification template | Criando o modelo |
| B3 | Editor | Corpo: "Olá {{1}}, sua ordem de serviço {{2}} está pronta para retirada." Exemplos: "Ana", "OS-DEMO-0001" | Utility template used by OmniGestão to notify customers | Modelo utilitário |
| B4 | Editor | **Enviar** › mostrar o status ("Em análise" ou "Ativo") | Template submitted for review | Enviado para aprovação |

Escrita na Meta (criar o modelo na WABA de teste): feita pelo Founder durante a gravação — é a única
escrita na Meta deste roteiro e precisa da autorização dele.

## Depois de gravar

- [ ] Nomes: `A-whatsapp_business_messaging.mp4`, `B-whatsapp_business_management.mp4`.
- [ ] Nenhum dado real, token, senha ou ID completo de produção visível; legendas em inglês.
- [ ] Sem cortes que escondam etapas e sem edição que simule recurso inexistente.
- [ ] Anexar cada vídeo à sua permissão no formulário; descrições de META_APP_REVIEW_FINAL_ANSWERS §4.
