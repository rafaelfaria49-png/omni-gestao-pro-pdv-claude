# Roteiros dos vídeos do App Review (GOAL 008)

Regras da Meta (página App Review de Solution Providers, lida em 2026-12-06): **um vídeo por
permissão**, sem misturar permissões; vídeo de tela (screenshot não vale); mostrar a interface da
empresa. Todos os vídeos usam a **WABA de teste** `2424357994736049` ("Test Number", Cloud API) e
o ambiente demo — nunca o 8812, o 0730 ou dados reais.

Gravação: tela do computador em 1080p (Xbox Game Bar `Win+Alt+R` ou OBS) + celular espelhado ou
filmado ao lado. Antes de gravar: fechar abas com dados reais, esconder favoritos, conferir que nenhum
token/senha aparece (o login do revisor é digitado com o campo de senha mascarado).

## Vídeo A — `whatsapp_business_messaging`

**Pré-requisitos (Founder):** ambiente demo publicado; override do webhook da WABA de teste apontando
para a demo; celular de gravação cadastrado como destinatário de teste; número de teste mapeado
(`provision-demo-tenant.ts` com `META_REVIEW_TEST_PHONE_NUMBER_ID`).

| # | Tela | Ação | Legenda PT | Caption EN |
| --- | --- | --- | --- | --- |
| 1 | Navegador | Abrir `https://<demo>/login`, entrar com o revisor | Login no OmniGestão Pro (empresa fictícia) | Signing in to OmniGestão Pro (fictitious business) |
| 2 | Painel | Abrir **WhatsApp HUB** | HUB de atendimento WhatsApp da empresa | The business WhatsApp customer-service hub |
| 3 | Celular | Enviar "Olá, minha OS está pronta?" ao número de teste | Cliente fictício escreve para a empresa | A test customer messages the business |
| 4 | Navegador | A conversa aparece na Caixa de Entrada; abrir | Mensagem recebida pela API oficial (webhook) | Message received through the official API (webhook) |
| 5 | Navegador | Responder "Olá! A OS-DEMO-0001 está pronta para retirada." e enviar | Resposta enviada pelo OmniGestão via WhatsApp Cloud API | Reply sent by OmniGestão via WhatsApp Cloud API |
| 6 | Celular | Mostrar a resposta chegando no WhatsApp | A mesma mensagem recebida no WhatsApp do cliente | The same message received in the customer's WhatsApp |

Passos que exigem o Founder: 3 e 6 (celular). Duração alvo: 60–90 s.

## Vídeo B — `whatsapp_business_management`

A Meta aceita gravar **o app ou o WhatsApp Manager** criando um modelo de mensagem. O OmniGestão
**ainda não tem** criação real de modelos (o painel "Templates" do HUB é marcado como *Preview* e não
deve aparecer no vídeo como se fosse real). Por isso o vídeo usa o **WhatsApp Manager**, que é a via
oficial aceita, e a descrição escrita explica como o app usa a permissão nos ativos dos clientes
(Embedded Signup: `debug_token`, `GET /<WABA>/phone_numbers`, `POST /<WABA>/subscribed_apps`).

| # | Tela | Ação | Legenda PT | Caption EN |
| --- | --- | --- | --- | --- |
| 1 | business.facebook.com › WhatsApp Manager | Selecionar a conta **Test WhatsApp Business Account** | Conta WhatsApp de teste da empresa | The business test WhatsApp account |
| 2 | Gerenciar modelos | **Criar modelo** › Categoria **Utilidade** › nome `os_pronta_demo` › idioma Português (BR) | Criando modelo de aviso de ordem de serviço | Creating a service-order notification template |
| 3 | Editor | Corpo: "Olá {{1}}, sua ordem de serviço {{2}} está pronta para retirada." com exemplos "Ana", "OS-DEMO-0001" | Modelo utilitário usado pelo OmniGestão | Utility template used by OmniGestão |
| 4 | Editor | **Enviar** › mostrar status "Em análise"/"Ativo" | Modelo enviado para aprovação | Template submitted for approval |

Escrita na Meta (criar modelo na WABA de teste): feita pelo Founder durante a gravação.
Alternativa futura (planejada, não implementada): tela real de modelos no HUB com `POST /<WABA>/message_templates`.

## Vídeo C — `business_management`

**Não gravar.** A auditoria recomenda **REMOVER** a permissão: o código não chama nenhum endpoint de
Business Manager e o Embedded Signup não depende dela (ver META_APP_REVIEW_FINAL_ANSWERS §2). Se o
Founder decidir mantê-la, não há fluxo legítimo para demonstrar hoje — seria preciso implementar um
recurso real antes, nunca uma tela feita só para a revisão.

## Checklist de gravação

- [ ] Ambiente demo no ar e `--verify` = `ok:true` no dia.
- [ ] Nenhum dado real, token, senha, ID completo de produção na tela.
- [ ] Um vídeo por permissão, nomes `A-whatsapp_business_messaging.mp4`, `B-whatsapp_business_management.mp4`.
- [ ] Legendas em inglês na tela (ou narração em inglês); roteiro PT para conferência.
- [ ] Vídeo sem cortes que escondam etapas; sem edição que simule recurso inexistente.
