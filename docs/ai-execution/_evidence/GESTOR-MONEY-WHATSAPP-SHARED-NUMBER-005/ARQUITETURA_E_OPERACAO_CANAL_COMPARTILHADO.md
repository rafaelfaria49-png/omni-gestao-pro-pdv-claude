# Entrada do Gestor Money pelo WhatsApp comercial

O piloto restrito ao proprietário e as condições para reutilizar o número estão no [runbook do piloto](../GESTOR-MONEY-WHATSAPP-SHARED-PILOT-006/PILOTO_FOUNDER.md). Este documento descreve a alternativa web de continuidade.

Data de referência 2 de dezembro de 2026. Base `18b9921` com as entregas #423 e #424 integradas.

## Inventário e elegibilidade

| Item | Evidência e alcance |
| --- | --- |
| Número divulgado | `+55 (14) 99861-0730`, confirmado no link de WhatsApp da página pública de suporte. O código de `/gestao-lojas` e `/suporte` usa a mesma configuração de contato. [Suporte do OmniGestão Pro](https://omni-gestao-pro.vercel.app/suporte) |
| WhatsApp Business App | A auditoria recebida relata atendimento no app com o mesmo número. A confirmação direta do registro, dos operadores e dos dispositivos é feita no próprio app. |
| Cloud API | A consulta Graph de leitura registrada no repasse encontrou apenas o número de teste `+1 555-646-3865` na conta de teste acessível ao app OmniGestão Pro. A consulta cobre as contas visíveis a esse acesso. O WhatsApp Manager exigiu login nesta sessão. O cadastro do número brasileiro em outra WABA continua sem confirmação. |
| Coexistência | A Meta oferece Embedded Signup para contas elegíveis. O processo requer Solution Partner ou Tech Provider, app móvel compatível e confirmação no celular. A elegibilidade deste número depende dos ativos e do fluxo da Meta. |

Coexistência espelha as novas mensagens 1:1, enviadas e recebidas, no WhatsApp Business App. A filtragem no webhook restringe o que entra no ERP. O app e os dispositivos comerciais continuam vendo a conversa espelhada. Com consentimento, a sincronização da Meta pode copiar até seis meses de histórico 1:1. A ativação desvincula dispositivos companheiros, permite religar os compatíveis e afeta recursos como listas de transmissão. A decisão sobre o número exige verificar esses impactos com os operadores. [Requisitos e limitações da Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/)

## Fluxo adotado

1. O atendimento mantém o número e seu histórico no app atual. Quando o usuário pedir acesso ao Gestor Money, o atendente oferece o endereço oficial fixo, sem consultar a conta pelo telefone. Para pedidos ambíguos, pergunta se a pessoa quer atendimento ou o link.
2. O endereço abre `/dashboard/gestor-money`. O ERP exige sessão, aplica o acesso ao hub financeiro e conserva o destino exato durante o login. A URL oferece navegação e não contém credencial, telefone, identificador de conta ou perfil.
3. A pessoa seleciona o perfil pessoal ou empresarial dentro do Gestor Money. A autorização do produto valida usuário, loja e perfil no servidor. A conversa web aplica o contrato existente de confirmação e idempotência para gravações. A revogação segue a autorização web do ERP e do perfil. O número comercial nunca concede acesso.
4. Para atendimento, a pessoa volta ao chat. O chat comercial precisa ser tratado como visível à equipe. Se alguém enviar comprovante ou informação financeira espontaneamente, use o aviso de privacidade, oriente a continuidade pela web e siga o procedimento interno de tratamento da mensagem. A Coexistência não tem filtro que impeça essa exposição no app.

### Resposta rápida nativa para preparar

Atalho `/gestor` no WhatsApp Business App, selecionado manualmente por um atendente após o pedido explícito de acesso, sujeito à aprovação do responsável pelo canal. [Como configurar respostas rápidas no app](https://faq.whatsapp.com/1791149784551042/?locale=pt_BR)

> Abra o Gestor Money e entre com sua conta OmniGestão Pro: https://omni-gestao-pro.vercel.app/dashboard/gestor-money
>
> Para sua privacidade, envie comprovantes e informações financeiras somente dentro do Gestor Money. Por aqui, podemos ajudar com o atendimento.

O fluxo dispensa pareamento WhatsApp, ingestão de mídia, template Cloud API, disparo ativo, worker e outbox. O consentimento para o encaminhamento é o pedido explícito do link. O login e os controles financeiros pertencem ao ERP.

## Contrato G006 e infraestrutura

O `g006_canal_guard` de #423/#424 continua sendo a barreira de exclusão entre o canal financeiro dedicado e o cadastro comercial. O repasse propunha um papel `COMPARTILHADO`. A revisão independente encontrou risco de vazamento pelo espelhamento e, na proposta local, por revínculo, reentrega em mudança de modo, contexto ainda indefinido e ausência de contraparte comercial ativa. A proposta está preservada na worktree herdada para rastreabilidade. Esta entrega usa o contrato G006 vigente e dispensa migration.

O webhook e a fila de #424 permanecem reservados ao canal dedicado, com a ativação independente. Se um fluxo futuro de notificações neutras via Cloud API for aprovado, a integração deverá verificar HMAC da Meta, WABA e `phone_number_id`, deduplicar por `wamid` nos dois lados, limitar o payload de auditoria a uma única loja e usar outbox durável. Segredos ficam no ambiente correspondente. O atendimento comercial continua no callback atual até autorização específica. O histórico do app pode permanecer no app. A importação para o CRM exige decisão e homologação próprias. Templates, quando necessários, devem ter texto fixo de navegação, consentimento de envio e categoria e tarifa confirmadas na WABA. [Regras de cobrança e janela da Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/)

| Hospedagem se houver um worker autorizado | Capacidade e custo |
| --- | --- |
| Vercel Pro já contratado | A equipe do projeto está no plano Pro. Cron a cada minuto pode acionar um endpoint protegido e a fila permanente continua no PostgreSQL. A execução da função consome a franquia existente. Validar medição e teto antes de habilitar. [Limites do cron](https://vercel.com/i/event-driven-architecture) |
| Cloudflare Workers Free | Pode acionar um endpoint existente em horário programado. Validar a cota compartilhada e o consumo na Vercel e no banco. [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/) · [Limites dos Workers](https://developers.cloudflare.com/workers/platform/limits/) |
| Equipamento já ligado na loja | Pode executar o worker contínuo de #424 com papel `NOBYPASSRLS`, monitoramento e reinício local. Verificar disponibilidade e custo do polling antes de comprometer operação. |

## Homologação antes da adoção

- Abrir o link em sessão nova e em sessão válida. Com credenciais de homologação, verificar destino, escopo pessoal/empresa, bloqueio sem acesso, confirmação e reenvio idempotente.
- Conferir o número de atendimento e os ativos que o responsável vê no WhatsApp Business App e no WhatsApp Manager. Registrar somente estado do app, WABA e Phone Number ID, se existir. Evitar exportar conversas, tokens ou chaves.
- Após merge e validação no domínio oficial, aprovar a resposta rápida e o teste manual com destinatário autorizado. O envio de comprovantes, credenciais, saldos e resultados de operações fica restrito à área autenticada.
