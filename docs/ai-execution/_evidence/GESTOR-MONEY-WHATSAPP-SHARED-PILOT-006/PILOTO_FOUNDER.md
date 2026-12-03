# Gestor Money no WhatsApp do proprietário

O Founder confirmou que controla com exclusividade o WhatsApp Business do número terminado em 0730. O piloto atende um único usuário autenticado do OmniGestão, a partir de um segundo WhatsApp que o Founder já controla. O 0730 é o destino comercial e financeiro. O remetente e o destino são contas distintas, sem compra de linha. O acesso web da PR #425 continua disponível para atendimento e para o titular.

## Elegibilidade e isolamento do número

A consulta Graph registrada na PR #425 encontrou só o número de teste na conta acessível. Em 2 de dezembro de 2026, o WhatsApp Manager exigiu autenticação. Isso deixa em aberto a inscrição do 0730, sua WABA, a elegibilidade do portfólio e o papel do app Meta. A Meta documenta que a confirmação de Coexistence é `is_on_biz_app=true` junto com `platform_type=CLOUD_API`. A presença de um telefone em uma WABA prova apenas cadastro. Se estiver apenas no app, verifique a opção Coexistence no Embedded Signup de um Tech Provider ou Solution Partner já disponível. A prova prévia termina antes da confirmação no celular. [Onboarding de números existentes](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/).

O atendimento do 0730 continua no WhatsApp Business App, com o Founder. A integração só é aplicável com WABA exclusiva para o 0730 e inscrição exclusiva do app financeiro. Verifique os números e `subscribed_apps` no WhatsApp Manager ou por Graph somente leitura. O log comercial armazena apenas o evento roteado à loja correspondente, inclusive em lotes mistos. A condição sobre inscrições continua necessária para impedir que a Meta entregue uma conversa financeira a outros sistemas. O 0730 deve ficar fora de `whatsapp_phone_numbers` do ERP comercial. Se a topologia real exigir compartilhar WABA, callback ou cadastro comercial, o piloto segue desligado. [Contas e apps inscritos da Meta](https://developers.facebook.com/docs/graph-api/reference/whats-app-business-account/).

O 0730 usa o papel G006 `GESTAO` exclusivamente na API, marcado com a referência `WHATSAPP_CANAL_TOKEN_FOUNDER_SHARED`. O `g006_canal_guard` continua impedindo colisões por número e por ID técnico. A Cloud API envia ao callback financeiro de #424. Esse callback valida HMAC e os IDs do canal, aceita apenas `messages` do remetente permitido e descarta ecos, histórico, outros contatos e mensagens sem contexto financeiro. Os eventos descartados seguem visíveis onde a Meta os entregar. Nenhuma mensagem é encaminhada do callback financeiro ao CRM comercial.

## Sessão, dados e respostas

1. O Founder entra no Gestor Money web, aceita o consentimento específico sobre espelhamento e pede um código G007 para o remetente autorizado. Envia `/gestor vincular 123456` usando seu código real de uso único. O inbox guarda o hash vinculado ao desafio pendente. A sessão expira 30 minutos depois do vínculo confirmado e pode ser revogada na web. Cada renovação passa por autenticação e consentimento, cria outro vínculo e inicia outra conversa.
2. Para conversar, o Founder toca em **Responder** na abertura da sessão ou em uma resposta do assistente pertencente àquela sessão. Começa os textos com `/gestor`. Consultas identificam explicitamente o perfil pessoal ou a empresa, ou o motor pede a escolha do perfil autorizado. Áudio, imagem e PDF usam a mesma função **Responder**, com download e extração pelos componentes G009 e G010.
3. O motor G008 apresenta a proposta. O Founder responde à própria proposta com `/gestor sim`. O worker verifica o vínculo, a autorização G001 e a origem G006, e o G004 registra a operação de forma idempotente. Respostas e resultados de gravação usam as filas existentes. O piloto usa texto de sessão e dispensa templates de retomada.
4. Revogar encerra o vínculo e cancela o desafio de renovação pendente. A gravação G004 e o início do envio usam uma trava compartilhada no vínculo, que a revogação precisa aguardar se a operação já começou. O G004 revalida o prazo antes do commit. A fila descarta respostas pendentes após revogação. Mensagens já entregues permanecem no histórico do WhatsApp.
5. A recuperação de uma operação incerta usa a chave G004 original, com origem G006, versão do canal e vínculo vigentes. Para retomar manualmente, responda à proposta original. Depois do vencimento, consulte o resultado eventual no ERP autenticado.

O espelhamento 1:1 entre Cloud API e WhatsApp Business App permanece. O acesso exclusivo ao celular reduz a exposição, mas a avaliação também abrange dispositivos vinculados, notificações, backups, Meta Business Suite, apps inscritos, permissões da WABA e a política dos serviços de transcrição e extração. A opção de compartilhar histórico no onboarding deve permanecer desmarcada. Verifique o espelhamento e o funcionamento dos áudios em dispositivo compatível com dados fictícios. Se houver outro operador, dispositivo compartilhado ou nova integração, suspenda o piloto e registre nova avaliação antes de reativar. O código permite uma identidade e um remetente por ambiente. [Espelhamento, histórico e dispositivos na Meta](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/).

## Homologação e hospedagem

Use banco isolado com as migrations existentes, papéis G006 e cliente restrito da aplicação apontando para o mesmo banco. O piloto não muda schema. A chave de privacidade operacional `GESTOR_MONEY_WHATSAPP_PILOTO_PRIVACIDADE=founder-app-exclusivo-v1` atesta a topologia e a revisão descritas acima. Para testes locais, use contas e IDs fictícios, mídia sintética e transporte simulado.

| Configuração do piloto | Valor esperado |
| --- | --- |
| `GESTOR_MONEY_WHATSAPP_PILOTO_FOUNDER` | `ligado` após aprovação no ambiente correspondente |
| `GESTOR_MONEY_WHATSAPP_PILOTO_USER_ID` e `GESTOR_MONEY_WHATSAPP_PILOTO_REMETENTE` | ID do Founder no ERP e E.164 da conta remetente |
| `GESTOR_MONEY_WHATSAPP_PILOTO_DESTINO`, `_PHONE_ID`, `_WABA_ID` e `_APP_ID` | E.164 do destino e IDs correspondentes, com prefixo completo `GESTOR_MONEY_WHATSAPP_PILOTO` para cada nome |
| Credenciais | Segredo do app, token de verificação e `WHATSAPP_CANAL_TOKEN_FOUNDER_SHARED` no gerenciador de segredos do ambiente |

Para a primeira homologação com transporte real, use o worker Node de #424 em equipamento já ligado e gerenciado pelo Founder. O entrypoint aceita ciclos limitados com `--once`. A fila PostgreSQL mantém leases e permite parar o worker fora da sessão para evitar polling contínuo. Valide o consumo de banco, mídia e armazenamento nas contas existentes antes de autorizar uso real. O Vercel Pro existente aceita cron a cada minuto e cobra a execução conforme o plano. A adoção de cron exigiria um endpoint de execução próprio e aferição de franquia. [Limites e cobrança do cron na Vercel](https://vercel.com/i/event-driven-architecture).

A Meta oferece até mil mensagens mensais de serviço por número nas condições gerais. Confirme o enquadramento do produto e o saldo da franquia na WABA. A regra específica para provedores de IA no Brasil pode cobrar por mensagem. Transcrição e extração também consomem o saldo do provedor já integrado. Homologue os controles de uso antes de autorizar envio, para cumprir o limite de custo. [Franquia geral de mensagens](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/#free-tier-of-monthly-service-messages) · [Preços para provedores de IA](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/ai-providers/).

Se a Meta recusar Coexistence, a WABA existente não puder ser isolada, ou o uso real exceder o custo aceito, mantenha o 0730 no app nativo e o Gestor Money autenticado na web. Para validar a conversa completa antes dessa decisão, use o número de teste da Meta já disponível e um banco isolado, sob autorização específica para a primeira conexão e o primeiro envio.

## Revisão independente do commit `9179140`

| Prioridade | Achado | Corretivo |
| --- | --- | --- |
| P1 | Revogação ou expiração podia ocorrer entre a checagem G007 e a gravação ou o início de envio. | O G004 trava o vínculo, revalida antes do commit e desfaz a gravação quando o prazo vence. Os dois caminhos de envio iniciam o transporte sob a trava do vínculo. |
| P1 | Um código de renovação já enfileirado podia reabrir o acesso revogado. | Revogação cancela a renovação sob o mesmo lock do pareamento. |
| P1 | A reconciliação podia reutilizar uma origem de canal cuja versão mudou. A confirmação de retry aceitava resposta a outra mensagem. | A origem passa por verificação de sessão, autor, escopo e versão do canal. A confirmação manual exige a proposta original. |
| P1 | O log comercial copiava todo o lote Meta para cada loja roteada. | A auditoria persiste somente o evento da loja, com regressivo de lote misto. |
| P2 | Vínculos expirados podiam ocupar o lote de reconciliação. Uma reentrega de OTP anterior podia confundir o resultado da tentativa. Um worker atrasado podia enviar depois de perder a posse da resposta. | O filtro de sessão precede o limite da busca. A reentrega compara o hash consumido. A fila confere a posse imediatamente antes de iniciar o transporte. |
| P2 | O webhook verificava HMAC após decodificar o corpo. Configuração parcial ou papel SQL incorreto ficavam com barreiras diferentes entre ingresso e worker. | O HMAC cobre os bytes recebidos. O ingresso valida o papel, a forma dos IDs e a configuração. O worker aplica o mesmo gate de ativação e restringe o destino de produção. |
