# Textos legais para aprovação do Founder (GOAL 009)

Gerado diretamente das páginas da PR #433 (renderização estática dos componentes em `app/privacy`,
`app/terms`, `app/data-deletion`) — o texto abaixo é **exatamente** o que será publicado.
Vigência proposta: 6 de dezembro de 2026. Entidade exibida: a que está registrada hoje na Meta
(fonte única: `lib/legal/entidade.ts`).

## Como aprovar

Marque cada item. Qualquer alteração de texto deve ser pedida por seção (ex.: "Privacidade §6, trocar…").

- [ ] Privacidade aprovada (PT + EN)
- [ ] Termos aprovados (PT + EN)
- [ ] Exclusão de dados aprovada (PT + EN)
- [ ] E-mail de contato confirmado: `rafacellassistec49@gmail.com`
- [ ] Revisão jurídica feita ou dispensada conscientemente (recomendada para §1 papéis, §6 transferência internacional e §8 direitos)

## Pontos que dependem de decisão do Founder

1. **Entidade operadora.** Os textos dizem que o serviço é "hoje operado por" RF DE LIMA TAGUAI (RafaCell Assistec).
   Não afirmam que essa empresa é titular do software, não trazem © nem registro de marca. Se o CNPJ for
   encerrado em 2027, é preciso, **antes** do encerramento: (a) trocar a entidade em `lib/legal/entidade.ts`,
   (b) atualizar a vigência e publicar, (c) atualizar a empresa e a verificação no Business Manager da Meta,
   (d) avisar os clientes (Termos §10 e Privacidade "Alterações"). Sem isso a Meta e os titulares ficariam
   sem controlador identificável.
2. **Perfil Pessoal do Gestor Money.** A política declara que, para esses dados, atuamos como controlador.
3. **Análise automática de IA no HUB.** O texto declara que a análise e a sugestão são geradas ao abrir a
   conversa, com o recurso ligado por padrão. Alternativa: tornar a análise sob demanda no código (outro GOAL)
   e, só depois, suavizar o texto.
4. **Transferência internacional.** Redação neutra (art. 33 da LGPD + cláusulas contratuais com cada fornecedor);
   os DPAs de Neon (Databricks, Inc.) e Cloudflare, Inc. ainda precisam ser confirmados no painel de cada conta
   (GOAL 010: entidades e locais confirmados; só a aceitação do DPA continua pendente — não muda o texto publicado).

---

## Política de Privacidade / Privacy Policy — `/privacy`

### 1. Quem somos

O OmniGestão Pro é um sistema de gestão (ERP) para pequenas e médias empresas: vendas, ordens de serviço, estoque, financeiro e atendimento pelo WhatsApp. Hoje ele é operado por **RF DE LIMA TAGUAI** (RafaCell Assistec), no Brasil. Contato para assuntos de privacidade: [rafacellassistec49@gmail.com](mailto:rafacellassistec49@gmail.com).

Papéis: para os dados de conta dos usuários do sistema, atuamos como **controlador**. Para os dados que cada empresa cliente cadastra ou recebe (clientes dela, vendas, ordens de serviço, finanças e conversas de WhatsApp), a **empresa cliente é a controladora** e nós atuamos como **operador**, tratando os dados apenas para prestar o serviço contratado. Os dados do perfil **Pessoal** do Gestor Money (finanças pessoais do próprio usuário) não pertencem à empresa cliente: para eles atuamos como **controlador**, apenas para prestar o serviço ao usuário.

### 2. Dados que tratamos

- **Conta:** nome, e-mail, senha (armazenada só como hash), papel, loja vinculada e registros de sessão.
- **Dados da operação da empresa:** cadastros de clientes e fornecedores, produtos, vendas, ordens de serviço e lançamentos financeiros que a empresa insere.
- **WhatsApp Business Platform:** número e nome de perfil do contato, conteúdo das mensagens, mídias (áudio, imagem, documento), status de entrega e identificadores técnicos da conta WhatsApp da empresa (WABA, número e modelos de mensagem).
- **Dados técnicos:** registros de acesso e de erro mantidos pela hospedagem e métricas agregadas de visitas, sem cookies de publicidade.

### 3. Para que usamos

- Autenticar usuários e controlar o acesso por empresa, loja e papel.
- Executar as funções do sistema pedidas pela empresa: vender, emitir ordens de serviço, controlar estoque e finanças, conversar com clientes pelo WhatsApp.
- Segurança, prevenção de fraude e abuso, auditoria e diagnóstico de falhas.
- Cumprir obrigações legais e regulatórias.

Não vendemos dados pessoais e não usamos dados para publicidade.

### 4. Integração com o WhatsApp e uso de inteligência artificial

Quando a empresa conecta a própria conta do WhatsApp Business Platform, enviamos e recebemos mensagens em nome dela pela API oficial da Meta. Os dados recebidos da Meta são usados somente para prestar esse serviço à empresa que os recebeu e nunca são compartilhados com outra empresa cliente.

**Gestor Money pelo WhatsApp** é o assistente de gestão financeira da empresa: registra e consulta lançamentos do perfil financeiro **Empresa**, sempre com confirmação. Ele não é um assistente de uso geral e não responde a assuntos fora da gestão financeira. O perfil financeiro **Pessoal** não fica disponível pelo WhatsApp, só na Web e no aplicativo.

No Gestor Money, mensagens de texto são interpretadas por regras do próprio sistema; quando a empresa usa esses recursos, áudios são enviados à OpenAI para transcrição e imagens/documentos de comprovantes para extração de dados (valor, data, estabelecimento). No HUB WhatsApp, quando o atendente abre uma conversa, o sistema gera automaticamente uma análise da conversa e uma sugestão de resposta: as mensagens recentes da conversa e dados do cliente (nome, telefone, ordens de serviço e vendas em aberto) são enviados à OpenAI. A empresa pode desligar esse recurso na opção “Sugerir respostas” das configurações de IA do HUB, e nenhuma sugestão é enviada ao cliente sem que o atendente a aprove. A OpenAI não usa dados da API para treinar modelos e pode manter registros de monitoramento de abuso por até 30 dias (a transcrição de áudio não é retida). Os dados recebidos pela plataforma da Meta não são usados por nós nem pelos nossos fornecedores para criar, treinar ou melhorar modelos de inteligência artificial.

### 5. Com quem compartilhamos (operadores)

Usamos estes fornecedores para operar o serviço. Cada um recebe apenas o necessário para a sua função:

| Fornecedor | Função | Onde processa |
| --- | --- | --- |
| Vercel Inc. | Hospedagem da aplicação e das funções de servidor; métricas de acesso agregadas (Vercel Web Analytics). | Funções em São Paulo, Brasil (região gru1); rede de entrega global; registros e instalações principais do fornecedor nos EUA. |
| Neon (Databricks, Inc.) — banco de dados PostgreSQL | Banco de dados principal da aplicação. | AWS São Paulo, Brasil (sa-east-1); acesso administrativo do fornecedor a partir de outros países conforme seus termos. |
| Cloudflare, Inc. (R2) | Armazenamento privado de documentos, comprovantes e mídias enviados pelos usuários. | Estados Unidos (bucket privado na região leste da América do Norte — ENAM); empresa sediada nos EUA. |
| OpenAI OpCo, LLC | Recursos de IA: análise de conversa e sugestão de resposta no HUB WhatsApp (geradas ao abrir a conversa, desligáveis pela empresa; o atendente revisa antes de enviar), transcrição de áudio e leitura de comprovantes do Gestor Money e assistentes de cadastro. | Estados Unidos. |
| Meta Platforms (WhatsApp Business Platform) | Envio e recebimento de mensagens do WhatsApp em nome da empresa cliente. A Meta atua conforme os próprios termos. | Conforme os termos da Meta. |

Também podemos compartilhar dados quando exigido por lei ou ordem de autoridade competente, sempre após análise da legitimidade do pedido e limitado ao mínimo necessário (ver item 9).

### 6. Transferência internacional

Alguns operadores ficam ou acessam dados fora do Brasil (principalmente nos Estados Unidos). Essas transferências seguem as hipóteses do art. 33 da Lei 13.709/2018 (LGPD), e os termos de proteção de dados de cada fornecedor, que fazem parte dos respectivos contratos de serviço.

### 7. Por quanto tempo guardamos

Mantemos os dados enquanto a conta da empresa estiver ativa e for necessária para o serviço. Hoje não há exclusão automática por prazo: após o encerramento da conta, ou mediante solicitação, os dados são excluídos ou anonimizados, exceto os que precisamos manter por obrigação legal (por exemplo, registros fiscais e contábeis) ou para o exercício regular de direitos. Cópias de segurança são substituídas no ciclo normal do fornecedor. Documentos recebidos sem vínculo com um lançamento ficam retidos e marcados para revisão em 30 dias.

### 8. Seus direitos

Você pode pedir confirmação do tratamento, acesso, correção, anonimização, bloqueio ou eliminação de dados desnecessários, portabilidade, informação sobre compartilhamento, informação sobre a possibilidade de não consentir e as consequências da negativa, revogação do consentimento, oposição a tratamento irregular e revisão de decisões automatizadas (art. 18 e art. 20 da LGPD). Se você é cliente de uma empresa que usa o OmniGestão Pro, a empresa é a controladora: fale primeiro com ela; nós a apoiaremos no atendimento. Para pedir exclusão, veja [Exclusão de dados](/data-deletion). Você também pode reclamar à ANPD.

### 9. Pedidos de autoridades

Pedidos de autoridades públicas são analisados quanto à legitimidade e à base legal antes de qualquer resposta, podem ser contestados quando indevidos, são atendidos com o mínimo de dados necessário e ficam registrados com fundamento, resposta e responsáveis.

### 10. Segurança

Conexões com HTTPS, senhas com hash, controle de acesso por empresa, loja e papel, separação lógica dos dados por empresa (toda consulta é limitada à loja autorizada), armazenamento privado de arquivos e credenciais da Meta mantidas fora do banco de dados. Nenhuma medida é infalível; se houver incidente relevante, comunicaremos os afetados e a ANPD conforme a lei.

### 11. Alterações e contato

Podemos atualizar esta política; a data de vigência no topo indica a versão atual. Dúvidas e solicitações: [rafacellassistec49@gmail.com](mailto:rafacellassistec49@gmail.com). Veja também os [Termos de Serviço](/terms).

### Privacy Policy (English version)

This English version is provided for convenience and for Meta platform review. If there is any conflict, the Portuguese version prevails.

#### 1. Who we are

OmniGestão Pro is a management system (ERP) for small and medium businesses: sales, service orders, inventory, finance and WhatsApp customer service. It is currently operated by **RF DE LIMA TAGUAI** (RafaCell Assistec), in Brazil. Privacy contact: [rafacellassistec49@gmail.com](mailto:rafacellassistec49@gmail.com).

Roles: for system users' account data we act as **controller**. For data each client business registers or receives (its customers, sales, service orders, finances and WhatsApp conversations), the **client business is the controller** and we act as **processor**, handling the data only to provide the contracted service. Data in the Gestor Money **Personal** profile (the user's own personal finances) does not belong to the client business: for it we act as **controller**, only to provide the service to that user.

#### 2. Data we process

- **Account:** name, email, password (stored only as a hash), role, linked store and session records.
- **Business operation data:** customers, suppliers, products, sales, service orders and financial entries entered by the business.
- **WhatsApp Business Platform:** contact phone number and profile name, message content, media (audio, image, document), delivery status and technical identifiers of the business WhatsApp account (WABA, phone number and message templates).
- **Technical data:** access and error logs kept by the hosting provider and aggregated visit metrics, with no advertising cookies.

#### 3. Why we use it

- Authenticate users and control access by business, store and role.
- Run the features requested by the business: sales, service orders, inventory, finance and WhatsApp conversations with its customers.
- Security, fraud and abuse prevention, auditing and troubleshooting.
- Comply with legal and regulatory obligations.

We do not sell personal data and do not use data for advertising.

#### 4. WhatsApp integration and use of artificial intelligence

When a business connects its own WhatsApp Business Platform account, we send and receive messages on its behalf through Meta's official API. Data received from Meta is used only to provide this service to the business that received it and is never shared with another client business.

**Gestor Money on WhatsApp** is the business financial-management assistant: it records and queries entries of the **Business** financial profile, always with confirmation. It is not a general-purpose assistant and does not answer topics outside financial management. The **Personal** financial profile is not available on WhatsApp, only on the web and mobile app.

In Gestor Money, text messages are interpreted by the system's own rules; when the business uses these features, audio is sent to OpenAI for transcription and receipt images/documents to extract data (amount, date, merchant). In the WhatsApp HUB, when an agent opens a conversation, the system automatically generates a conversation analysis and a reply suggestion: the conversation's recent messages and customer data (name, phone, open service orders and sales) are sent to OpenAI. The business can turn this off with the “Suggest replies” option in the HUB's AI settings, and no suggestion is sent to the customer unless the agent approves it. OpenAI does not use API data to train models and may keep abuse-monitoring logs for up to 30 days (audio transcription is not retained). Data received through Meta's platform is not used by us or our vendors to create, train or improve artificial intelligence models.

#### 5. Who we share data with (processors)

We use these vendors to run the service. Each receives only what its function requires:

| Vendor | Function | Where it processes |
| --- | --- | --- |
| Vercel Inc. | Application hosting and server functions; aggregated visit metrics (Vercel Web Analytics). | Functions in São Paulo, Brazil (gru1 region); global delivery network; vendor logs and primary facilities in the US. |
| Neon (Databricks, Inc.) — PostgreSQL database | Main application database. | AWS São Paulo, Brazil (sa-east-1); vendor administrative access from other countries under its terms. |
| Cloudflare, Inc. (R2) | Private storage of documents, receipts and media uploaded by users. | United States (private bucket in the Eastern North America region — ENAM); US-headquartered company. |
| OpenAI OpCo, LLC | AI features: conversation analysis and reply suggestions in the WhatsApp HUB (generated when a conversation is opened, can be turned off by the business; the agent reviews before sending), Gestor Money audio transcription and receipt reading, and data-entry assistants. | United States. |
| Meta Platforms (WhatsApp Business Platform) | Sending and receiving WhatsApp messages on behalf of the client business. Meta acts under its own terms. | Under Meta's terms. |

We may also disclose data when required by law or by a competent authority, always after reviewing the legitimacy of the request and limited to the minimum necessary (see section 9).

#### 6. International transfers

Some processors are located in, or access data from, outside Brazil (mainly the United States). These transfers follow the cases set out in article 33 of Brazilian Law 13,709/2018 (LGPD), and each vendor's data protection terms, which are part of the respective service agreements.

#### 7. How long we keep data

We keep data while the business account is active and needed for the service. There is currently no automatic time-based deletion: after the account is closed, or upon request, data is deleted or anonymized, except what we must keep by law (for example, tax and accounting records) or to exercise legal rights. Backups are replaced in the vendor's normal cycle. Documents received without a link to an entry are retained and flagged for review after 30 days.

#### 8. Your rights

You may request confirmation of processing, access, correction, anonymization, blocking or deletion of unnecessary data, portability, information about sharing, information about the possibility of not consenting and its consequences, withdrawal of consent, objection to irregular processing and review of automated decisions (LGPD articles 18 and 20). If you are a customer of a business that uses OmniGestão Pro, that business is the controller: contact it first; we will support it. To request deletion, see [Data deletion](/data-deletion). You may also file a complaint with Brazil's data protection authority (ANPD).

#### 9. Requests from public authorities

Requests from public authorities are reviewed for legitimacy and legal basis before any response, may be challenged when improper, are answered with the minimum data necessary and are recorded with their basis, response and the people responsible.

#### 10. Security

HTTPS connections, hashed passwords, access control by business, store and role, logical separation of data by business (every query is limited to the authorized store), private file storage and Meta credentials kept outside the database. No measure is infallible; in case of a relevant incident we will notify affected people and the ANPD as required by law.

#### 11. Changes and contact

We may update this policy; the effective date at the top shows the current version. Questions and requests: [rafacellassistec49@gmail.com](mailto:rafacellassistec49@gmail.com). See also the [Terms of Service](/terms).

---

## Termos de Serviço / Terms of Service — `/terms`

### 1. Aceitação

Estes termos regem o uso do OmniGestão Pro, operado por RF DE LIMA TAGUAI (RafaCell Assistec). Ao criar uma conta ou usar o sistema, a empresa cliente e seus usuários concordam com estes termos e com a [Política de Privacidade](/privacy). Condições comerciais específicas (plano, preço, prazo) podem constar de proposta ou contrato próprio, que prevalece no que for diferente.

### 2. O serviço

Software de gestão empresarial acessado pela internet: vendas, ordens de serviço, estoque, financeiro, relatórios e atendimento pelo WhatsApp. Os módulos disponíveis dependem do que foi liberado para cada empresa.

### 3. Contas e acesso

- Cada usuário deve usar credenciais próprias e mantê-las em sigilo.
- A empresa cliente define quem acessa cada loja e com qual papel, e responde pelo uso feito pelos seus usuários.
- Podemos suspender acessos em caso de risco à segurança, uso indevido ou ordem legal.

### 4. Integração com o WhatsApp

- A empresa conecta a própria conta do WhatsApp Business Platform e continua titular dela, do número e dos modelos de mensagem.
- A empresa deve cumprir os termos e as políticas do WhatsApp Business e da Meta, inclusive obter o consentimento (opt-in) dos contatos e respeitar pedidos de descadastro.
- Cobranças da Meta pelo uso da plataforma são feitas diretamente pela Meta à empresa, na forma de pagamento cadastrada por ela.
- A empresa pode desconectar a integração a qualquer momento nas configurações de integrações da Meta ou pedindo a nós.

### 5. Recursos com inteligência artificial

Alguns recursos usam serviços de IA de terceiros (por exemplo, transcrição de áudio e leitura de comprovantes no Gestor Money). Os resultados podem conter erros: lançamentos financeiros só são gravados após confirmação do usuário, e a empresa deve revisá-los. O Gestor Money pelo WhatsApp é restrito à gestão financeira do perfil Empresa e não é um assistente de uso geral.

### 6. Uso aceitável

- Não usar o sistema para atividades ilegais, spam, fraude ou envio de conteúdo proibido pelas políticas do WhatsApp.
- Não tentar acessar dados de outras empresas, contornar controles de acesso ou sobrecarregar o serviço.
- Inserir apenas dados que a empresa tem direito de tratar.

### 7. Dados

Os dados da operação pertencem à empresa cliente. Nós os tratamos como operador, conforme a [Política de Privacidade](/privacy). A exclusão segue a página [Exclusão de dados](/data-deletion).

### 8. Disponibilidade e responsabilidade

Trabalhamos para manter o serviço disponível e correto, mas ele é fornecido no estado em que se encontra, sem garantia de funcionamento ininterrupto. Na extensão permitida pela lei, não respondemos por lucros cessantes ou danos indiretos. Nada nestes termos limita direitos que a lei não permita limitar.

### 9. Encerramento

A empresa pode encerrar o uso a qualquer momento. Podemos encerrar contas que violem estes termos. Após o encerramento, os dados seguem o procedimento de exclusão e as retenções legais descritas na Política de Privacidade.

### 10. Alterações, lei aplicável e contato

Podemos atualizar estes termos; mudanças relevantes serão comunicadas. Aplica-se a legislação brasileira. Contato: [rafacellassistec49@gmail.com](mailto:rafacellassistec49@gmail.com).

### Terms of Service (English version)

This English version is provided for convenience and for Meta platform review. If there is any conflict, the Portuguese version prevails.

#### 1. Acceptance

These terms govern the use of OmniGestão Pro, operated by RF DE LIMA TAGUAI (RafaCell Assistec). By creating an account or using the system, the client business and its users agree to these terms and to the [Privacy Policy](/privacy). Specific commercial conditions (plan, price, term) may be set in a separate proposal or contract, which prevails where different.

#### 2. The service

Web-based business management software: sales, service orders, inventory, finance, reports and WhatsApp customer service. Available modules depend on what is enabled for each business.

#### 3. Accounts and access

- Each user must use their own credentials and keep them confidential.
- The client business decides who accesses each store and with which role, and is responsible for its users' activity.
- We may suspend access in case of security risk, misuse or legal order.

#### 4. WhatsApp integration

- The business connects its own WhatsApp Business Platform account and remains the owner of it, of the phone number and of its message templates.
- The business must comply with WhatsApp Business and Meta terms and policies, including obtaining contacts' opt-in and honoring opt-out requests.
- Meta charges for platform usage are billed by Meta directly to the business, using the payment method it registered.
- The business may disconnect the integration at any time in Meta's business integrations settings or by asking us.

#### 5. Artificial intelligence features

Some features use third-party AI services (for example, audio transcription and receipt reading in Gestor Money). Results may contain errors: financial entries are only saved after user confirmation, and the business must review them. Gestor Money on WhatsApp is restricted to the Business profile's financial management and is not a general-purpose assistant.

#### 6. Acceptable use

- Do not use the system for illegal activities, spam, fraud or content prohibited by WhatsApp policies.
- Do not attempt to access other businesses' data, bypass access controls or overload the service.
- Only enter data the business is entitled to process.

#### 7. Data

Operational data belongs to the client business. We process it as a processor, as described in the [Privacy Policy](/privacy). Deletion follows the [Data deletion](/data-deletion) page.

#### 8. Availability and liability

We work to keep the service available and accurate, but it is provided as is, without a guarantee of uninterrupted operation. To the extent permitted by law, we are not liable for lost profits or indirect damages. Nothing in these terms limits rights that the law does not allow to be limited.

#### 9. Termination

The business may stop using the service at any time. We may close accounts that violate these terms. After termination, data follows the deletion procedure and the legal retention described in the Privacy Policy.

#### 10. Changes, governing law and contact

We may update these terms; relevant changes will be communicated. Brazilian law applies. Contact: [rafacellassistec49@gmail.com](mailto:rafacellassistec49@gmail.com).

---

## Exclusão de dados / Data deletion — `/data-deletion`

### 1. Como solicitar

- Envie um e-mail para [rafacellassistec49@gmail.com](mailto:rafacellassistec49@gmail.com?subject=Solicita%C3%A7%C3%A3o%20de%20exclus%C3%A3o%20de%20dados%20%E2%80%94%20OmniGest%C3%A3o%20Pro) com o assunto “Solicitação de exclusão de dados”.
- Informe: seu nome, o e-mail da conta no OmniGestão Pro (ou o número de WhatsApp, se você é contato de uma empresa cliente), o nome da empresa/loja e o que deseja excluir (conta inteira, conexão com o WhatsApp ou dados específicos).
- Para proteger seus dados, confirmaremos a identidade antes de executar o pedido (por exemplo, respondendo a partir do e-mail cadastrado ou com confirmação pelo administrador da empresa).

### 2. Desconectar a integração com a Meta (WhatsApp)

A empresa pode remover o acesso do OmniGestão Pro à sua conta do WhatsApp Business a qualquer momento: no Facebook/Meta Business Suite, acesse Configurações → Integrações empresariais (ou Configurações do negócio → Integrações), selecione o OmniGestão Pro e remova. Depois disso não recebemos novas mensagens nem enviamos em nome da empresa. Para apagar também o histórico já recebido, faça o pedido do item 1.

### 3. O que acontece com os dados

- **Excluídos:** conta e credenciais de acesso, mapeamento da conta/número do WhatsApp, conversas e mídias recebidas pelo WhatsApp, arquivos e comprovantes armazenados e cadastros sem obrigação de guarda.
- **Anonimizados:** registros que precisam continuar íntegros para a contabilidade da empresa (por exemplo, totais de vendas), quando o vínculo com a pessoa não for necessário.
- **Mantidos pelo prazo legal:** documentos fiscais, registros contábeis e financeiros exigidos por lei e registros necessários para defesa em processos. São mantidos pelo prazo legal e, após o seu término, excluídos ou anonimizados mediante revisão.
- **Cópias de segurança:** são substituídas no ciclo normal do fornecedor e não são usadas para restaurar dados excluídos, salvo determinação legal.

### 4. Prazo e confirmação

Respondemos em até 15 dias informando o que será excluído, anonimizado ou mantido (e por qual motivo) e confirmamos por e-mail quando a exclusão for concluída. Se você é cliente de uma empresa que usa o OmniGestão Pro, a empresa é a controladora dos seus dados: encaminharemos o pedido a ela e apoiaremos o atendimento.

### 5. Mais informações

Veja a [Política de Privacidade](/privacy) e os [Termos de Serviço](/terms). Contato: [rafacellassistec49@gmail.com](mailto:rafacellassistec49@gmail.com).

### Data Deletion Instructions (English version)

This English version is provided for convenience and for Meta platform review. If there is any conflict, the Portuguese version prevails.

#### 1. How to request

- Send an email to [rafacellassistec49@gmail.com](mailto:rafacellassistec49@gmail.com?subject=Solicita%C3%A7%C3%A3o%20de%20exclus%C3%A3o%20de%20dados%20%E2%80%94%20OmniGest%C3%A3o%20Pro) with the subject “Data deletion request”.
- Include: your name, your OmniGestão Pro account email (or your WhatsApp number, if you are a contact of a client business), the business/store name and what you want deleted (entire account, WhatsApp connection or specific data).
- To protect your data, we verify your identity before acting (for example, by replying from the registered email or with confirmation from the business administrator).

#### 2. Disconnect the Meta (WhatsApp) integration

A business can remove OmniGestão Pro's access to its WhatsApp Business account at any time: in Facebook/Meta Business Suite, open Settings → Business integrations (or Business settings → Integrations), select OmniGestão Pro and remove it. After that we no longer receive new messages or send on the business's behalf. To also erase the history already received, make the request in section 1.

#### 3. What happens to the data

- **Deleted:** account and access credentials, WhatsApp account/number mapping, conversations and media received through WhatsApp, stored files and receipts, and records with no retention obligation.
- **Anonymized:** records that must stay intact for the business's accounting (for example, sales totals), when the link to the person is not needed.
- **Kept for the legal period:** tax documents, accounting and financial records required by law and records needed to defend legal claims. They are kept for the legal period and, once it ends, deleted or anonymized after review.
- **Backups:** replaced in the vendor's normal cycle and not used to restore deleted data unless legally required.

#### 4. Timeline and confirmation

We reply within 15 days stating what will be deleted, anonymized or kept (and why), and we confirm by email when the deletion is completed. If you are a customer of a business that uses OmniGestão Pro, that business is the controller of your data: we will forward the request to it and support the response.

#### 5. More information

See the [Privacy Policy](/privacy) and the [Terms of Service](/terms). Contact: [rafacellassistec49@gmail.com](mailto:rafacellassistec49@gmail.com).

