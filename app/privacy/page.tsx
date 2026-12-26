import type { Metadata } from "next"
import Link from "next/link"
import { Email, LegalDocument, Secao } from "@/components/legal/LegalDocument"
import { LEGAL } from "@/lib/legal/entidade"

export const metadata: Metadata = {
  title: "Política de Privacidade — OmniGestão Pro",
  description: "Como o OmniGestão Pro trata dados pessoais, inclusive dados recebidos pela integração com o WhatsApp Business Platform.",
  alternates: { canonical: "/privacy" },
}

const OPERADORES_PT = [
  ["Amazon Web Services (Amazon AWS Serviços Brasil Ltda.)", "Hospedagem principal da aplicação (servidor em app.omnigestaopro.tech).", "São Paulo, Brasil (região sa-east-1); acesso administrativo do fornecedor a partir de outros países conforme seus termos."],
  ["Vercel Inc.", "Hospedagem alternativa da aplicação (endereço omni-gestao-pro.vercel.app) e métricas de acesso agregadas desse endereço (Vercel Web Analytics).", "Funções em São Paulo, Brasil (região gru1); rede de entrega global; registros e instalações principais do fornecedor nos EUA."],
  ["Neon (Databricks, Inc.) — banco de dados PostgreSQL", "Banco de dados principal da aplicação.", "AWS São Paulo, Brasil (sa-east-1); acesso administrativo do fornecedor a partir de outros países conforme seus termos."],
  ["Cloudflare, Inc. (R2)", "Armazenamento privado de documentos, comprovantes e mídias enviados pelos usuários.", "Estados Unidos (bucket privado na região leste da América do Norte — ENAM); empresa sediada nos EUA."],
  ["OpenAI OpCo, LLC", "Recursos de IA: análise de conversa e sugestão de resposta no HUB WhatsApp (geradas ao abrir a conversa, desligáveis pela empresa; o atendente revisa antes de enviar), transcrição de áudio, leitura de comprovantes e interpretação de mensagens do Gestor Money, assistente IA Mestre, Marketing IA, consultoria técnica de ordens de serviço e assistentes de cadastro de produtos.", "Estados Unidos."],
  ["Meta Platforms (WhatsApp Business Platform)", "Envio e recebimento de mensagens do WhatsApp em nome da empresa cliente. A Meta atua conforme os próprios termos.", "Conforme os termos da Meta."],
] as const

const OPERADORES_EN = [
  ["Amazon Web Services (Amazon AWS Serviços Brasil Ltda.)", "Primary application hosting (server at app.omnigestaopro.tech).", "São Paulo, Brazil (sa-east-1 region); vendor administrative access from other countries under its terms."],
  ["Vercel Inc.", "Alternate application hosting (omni-gestao-pro.vercel.app address) and aggregated visit metrics for that address (Vercel Web Analytics).", "Functions in São Paulo, Brazil (gru1 region); global delivery network; vendor logs and primary facilities in the US."],
  ["Neon (Databricks, Inc.) — PostgreSQL database", "Main application database.", "AWS São Paulo, Brazil (sa-east-1); vendor administrative access from other countries under its terms."],
  ["Cloudflare, Inc. (R2)", "Private storage of documents, receipts and media uploaded by users.", "United States (private bucket in the Eastern North America region — ENAM); US-headquartered company."],
  ["OpenAI OpCo, LLC", "AI features: conversation analysis and reply suggestions in the WhatsApp HUB (generated when a conversation is opened, can be turned off by the business; the agent reviews before sending), Gestor Money audio transcription, receipt reading and message interpretation, the IA Mestre assistant, Marketing AI, service-order technical consulting and product data-entry assistants.", "United States."],
  ["Meta Platforms (WhatsApp Business Platform)", "Sending and receiving WhatsApp messages on behalf of the client business. Meta acts under its own terms.", "Under Meta's terms."],
] as const

function Tabela({ linhas, cab }: { linhas: ReadonlyArray<readonly [string, string, string]>; cab: [string, string, string] }) {
  return (
    <div className="min-w-0 overflow-x-auto rounded-md border border-border">
      <table className="w-full min-w-[36rem] text-left text-sm">
        <thead className="bg-muted text-muted-foreground">
          <tr>{cab.map((c) => <th key={c} className="px-3 py-2 font-medium">{c}</th>)}</tr>
        </thead>
        <tbody>
          {linhas.map(([a, b, c]) => (
            <tr key={a} className="border-t border-border align-top">
              <td className="px-3 py-2 font-medium">{a}</td><td className="px-3 py-2">{b}</td><td className="px-3 py-2">{c}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export default function PrivacyPage() {
  return (
    <LegalDocument
      atual="/privacy"
      tituloPt="Política de Privacidade"
      tituloEn="Privacy Policy"
      pt={
        <>
          <Secao titulo="1. Quem somos">
            <p>
              O {LEGAL.produto} é um sistema de gestão (ERP) para pequenas e médias empresas: vendas, ordens de serviço,
              estoque, financeiro e atendimento pelo WhatsApp. Hoje ele é operado por <strong>{LEGAL.entidade}</strong>{" "}
              ({LEGAL.nomeComercial}), no {LEGAL.pais}. Contato para assuntos de privacidade: <Email />.
            </p>
            <p>
              Papéis: para os dados de conta dos usuários do sistema, atuamos como <strong>controlador</strong>. Para os
              dados que cada empresa cliente cadastra ou recebe (clientes dela, vendas, ordens de serviço, finanças e
              conversas de WhatsApp), a <strong>empresa cliente é a controladora</strong> e nós atuamos como{" "}
              <strong>operador</strong>, tratando os dados apenas para prestar o serviço contratado. Os dados do
              perfil <strong>Pessoal</strong> do Gestor Money (finanças pessoais do próprio usuário) não pertencem à empresa
              cliente: para eles atuamos como <strong>controlador</strong>, apenas para prestar o serviço ao usuário.
            </p>
          </Secao>

          <Secao titulo="2. Dados que tratamos">
            <ul>
              <li><strong>Conta:</strong> nome, e-mail, senha (armazenada só como hash), papel, loja vinculada e registros de sessão.</li>
              <li><strong>Dados da operação da empresa:</strong> cadastros de clientes e fornecedores, produtos, vendas, ordens de serviço e lançamentos financeiros que a empresa insere.</li>
              <li><strong>WhatsApp Business Platform:</strong> número e nome de perfil do contato, conteúdo das mensagens, mídias (áudio, imagem, documento), status de entrega e identificadores técnicos da conta WhatsApp da empresa (WABA, número e modelos de mensagem).</li>
              <li>
                <strong>App Gestor Money para Android (opcional):</strong> ao conectar o celular, guardamos nome e modelo do
                aparelho, versão do app, datas de acesso e um código irreversível (hash) da instalação, usado só para
                desconectar o registro antigo quando o app é reinstalado. A <strong>captura de notificações</strong> começa
                desligada, só funciona se você ligar e só nos apps que você escolher; a leitura acontece no próprio celular,
                notificações com códigos, senhas ou mensagens pessoais são descartadas no aparelho e, de cada movimentação
                reconhecida, recebemos apenas instituição, tipo, valor, data/hora e uma descrição curta sem números de conta,
                cartão ou documentos. Nada é lançado sozinho: cada movimentação espera a sua confirmação. O app não abre apps
                de banco, não pede senhas bancárias e não faz pagamentos. Você pode desligar a captura ou desconectar o celular
                a qualquer momento, no app ou no painel (base legal: execução do serviço e consentimento, revogável).
              </li>
              <li><strong>Dados técnicos:</strong> registros de acesso e de erro mantidos pela hospedagem e métricas agregadas de visitas, sem cookies de publicidade.</li>
            </ul>
          </Secao>

          <Secao titulo="3. Para que usamos">
            <ul>
              <li>Autenticar usuários e controlar o acesso por empresa, loja e papel.</li>
              <li>Executar as funções do sistema pedidas pela empresa: vender, emitir ordens de serviço, controlar estoque e finanças, conversar com clientes pelo WhatsApp.</li>
              <li>Segurança, prevenção de fraude e abuso, auditoria e diagnóstico de falhas.</li>
              <li>Cumprir obrigações legais e regulatórias.</li>
            </ul>
            <p>Não vendemos dados pessoais e não usamos dados para publicidade.</p>
          </Secao>

          <Secao id="whatsapp" titulo="4. Integração com o WhatsApp e uso de inteligência artificial">
            <p>
              Quando a empresa conecta a própria conta do WhatsApp Business Platform, enviamos e recebemos mensagens em
              nome dela pela API oficial da Meta. Os dados recebidos da Meta são usados somente para prestar esse serviço
              à empresa que os recebeu e nunca são compartilhados com outra empresa cliente.
            </p>
            <p>
              Se a empresa conectar um número que continua em uso no aplicativo WhatsApp Business do celular
              (coexistência), a Meta também nos envia, uma única vez e por iniciativa da empresa, os contatos do
              aplicativo e o histórico de conversas dos últimos até 6 meses, além de cópias das mensagens que a empresa
              passar a enviar pelo celular. Esses dados recebem o mesmo tratamento das demais conversas da empresa.
            </p>
            <p>
              <strong>Gestor Money pelo WhatsApp</strong> é o assistente de gestão financeira da empresa: registra e
              consulta lançamentos do perfil financeiro <strong>Empresa</strong>, sempre com confirmação. Ele não é um
              assistente de uso geral e não responde a assuntos fora da gestão financeira. O perfil financeiro{" "}
              <strong>Pessoal</strong> não fica disponível pelo WhatsApp, só na Web e no aplicativo.
            </p>
            <p>
              No Gestor Money, as mensagens de texto são interpretadas primeiro por regras do próprio sistema. Só quando
              elas não entendem uma frase, o texto dessa mensagem é enviado à OpenAI para interpretação, sem os números
              longos (documentos, telefones, cartões), que são removidos antes. Quando a empresa usa esses recursos,
              áudios são enviados à OpenAI para transcrição e imagens/documentos de comprovantes para extração de dados
              (valor, data, estabelecimento). Nada é registrado sem a confirmação da pessoa. No HUB WhatsApp, quando o atendente abre uma conversa, o
              sistema gera automaticamente uma análise da conversa e uma sugestão de resposta: as mensagens recentes da
              conversa e dados do cliente (nome, telefone, ordens de serviço e vendas em aberto) são enviados à OpenAI. A
              empresa pode desligar esse recurso na opção “Sugerir respostas” das configurações de IA do HUB, e nenhuma
              sugestão é enviada ao cliente sem que o atendente a aprove. A OpenAI não usa dados da API para treinar
              modelos e pode manter registros de monitoramento de abuso por até 30 dias (a transcrição de áudio não é
              retida). Os dados recebidos pela plataforma da Meta não são usados por nós nem pelos nossos fornecedores
              para criar, treinar ou melhorar modelos de inteligência artificial.
            </p>
            <p>
              Outros recursos de IA, usados só quando o usuário os aciona, também enviam à OpenAI apenas o conteúdo
              necessário: o assistente <strong>IA Mestre</strong> (as perguntas digitadas e o histórico da conversa com
              ele); o <strong>Marketing IA</strong> (textos e imagens de referência para gerar sugestões e imagens); a{" "}
              <strong>consultoria técnica</strong> da ordem de serviço (áudio ou resumo do atendimento informado pelo
              técnico, para sugerir diagnóstico, peças e mensagem de status); e os assistentes de{" "}
              <strong>cadastro de produtos</strong> (texto, áudio ou foto do produto e sugestão de classificação fiscal).
              Hoje a OpenAI é o único provedor de IA ativo; se outro for ativado, esta política será atualizada antes.
            </p>
          </Secao>

          <Secao titulo="5. Com quem compartilhamos (operadores)">
            <p>Usamos estes fornecedores para operar o serviço. Cada um recebe apenas o necessário para a sua função:</p>
            <Tabela cab={["Fornecedor", "Função", "Onde processa"]} linhas={OPERADORES_PT} />
            <p>
              Também podemos compartilhar dados quando exigido por lei ou ordem de autoridade competente, sempre após
              análise da legitimidade do pedido e limitado ao mínimo necessário (ver item 9).
            </p>
          </Secao>

          <Secao titulo="6. Transferência internacional">
            <p>
              Alguns operadores ficam ou acessam dados fora do Brasil (principalmente nos Estados Unidos). Essas
              transferências seguem as hipóteses do art. 33 da Lei 13.709/2018 (LGPD) e os termos de proteção de
              dados de cada fornecedor, que fazem parte dos respectivos contratos de serviço.
            </p>
          </Secao>

          <Secao titulo="7. Por quanto tempo guardamos">
            <p>
              Mantemos os dados enquanto a conta da empresa estiver ativa e for necessária para o serviço. Hoje não há
              exclusão automática por prazo: após o encerramento da conta, ou mediante solicitação, os dados são excluídos
              ou anonimizados, exceto os que precisamos manter por obrigação legal (por exemplo, registros fiscais e
              contábeis) ou para o exercício regular de direitos. Cópias de segurança são substituídas no ciclo normal do
              fornecedor. Documentos recebidos sem vínculo com um lançamento ficam retidos e marcados para revisão em 30 dias.
            </p>
          </Secao>

          <Secao titulo="8. Seus direitos">
            <p>
              Você pode pedir confirmação do tratamento, acesso, correção, anonimização, bloqueio ou eliminação de dados
              desnecessários, portabilidade, informação sobre compartilhamento, informação sobre a possibilidade de não consentir e as
              consequências da negativa, revogação do consentimento, oposição a tratamento irregular e revisão de decisões
              automatizadas (art. 18 e art. 20 da LGPD). Se você é cliente de uma empresa que usa o {LEGAL.produto}, a empresa é a controladora:
              fale primeiro com ela; nós a apoiaremos no atendimento. Para pedir exclusão, veja{" "}
              <Link href="/data-deletion">Exclusão de dados</Link>. Você também pode reclamar à ANPD.
            </p>
          </Secao>

          <Secao titulo="9. Pedidos de autoridades">
            <p>
              Pedidos de autoridades públicas são analisados quanto à legitimidade e à base legal antes de qualquer
              resposta, podem ser contestados quando indevidos, são atendidos com o mínimo de dados necessário e ficam
              registrados com fundamento, resposta e responsáveis.
            </p>
          </Secao>

          <Secao titulo="10. Segurança">
            <p>
              Conexões com HTTPS, senhas com hash, controle de acesso por empresa, loja e papel, separação lógica dos dados
              por empresa (toda consulta é limitada à loja autorizada), armazenamento privado de arquivos e credenciais da Meta mantidas fora do banco de dados.
              Nenhuma medida é infalível; se houver incidente relevante, comunicaremos os afetados e a ANPD conforme a lei.
            </p>
          </Secao>

          <Secao titulo="11. Alterações e contato">
            <p>
              Podemos atualizar esta política; a data de vigência no topo indica a versão atual. Dúvidas e solicitações:{" "}
              <Email />. Veja também os <Link href="/terms">Termos de Serviço</Link>.
            </p>
          </Secao>
        </>
      }
      en={
        <>
          <Secao nivel={3} titulo="1. Who we are">
            <p>
              {LEGAL.produto} is a management system (ERP) for small and medium businesses: sales, service orders,
              inventory, finance and WhatsApp customer service. It is currently operated by <strong>{LEGAL.entidade}</strong>{" "}
              ({LEGAL.nomeComercial}), in Brazil. Privacy contact: <Email />.
            </p>
            <p>
              Roles: for system users&apos; account data we act as <strong>controller</strong>. For data each client business
              registers or receives (its customers, sales, service orders, finances and WhatsApp conversations), the{" "}
              <strong>client business is the controller</strong> and we act as <strong>processor</strong>, handling the data
              only to provide the contracted service. Data in the Gestor Money{" "}
              <strong>Personal</strong> profile (the user&apos;s own personal finances) does not belong to the client
              business: for it we act as <strong>controller</strong>, only to provide the service to that user.
            </p>
          </Secao>
          <Secao nivel={3} titulo="2. Data we process">
            <ul>
              <li><strong>Account:</strong> name, email, password (stored only as a hash), role, linked store and session records.</li>
              <li><strong>Business operation data:</strong> customers, suppliers, products, sales, service orders and financial entries entered by the business.</li>
              <li><strong>WhatsApp Business Platform:</strong> contact phone number and profile name, message content, media (audio, image, document), delivery status and technical identifiers of the business WhatsApp account (WABA, phone number and message templates).</li>
              <li>
                <strong>Gestor Money Android app (optional):</strong> when you connect a phone we store the device name and
                model, app version, access dates and an irreversible code (hash) of the installation, used only to disconnect
                the old record when the app is reinstalled. <strong>Notification capture</strong> starts off, works only if
                you turn it on and only for the apps you choose; reading happens on the phone itself, notifications with codes,
                passwords or personal messages are discarded on the device, and for each recognized transaction we receive
                only the institution, type, amount, date/time and a short description without account, card or document
                numbers. Nothing is booked automatically: every transaction waits for your confirmation. The app does not open
                banking apps, does not ask for banking passwords and does not make payments. You can turn capture off or
                disconnect the phone at any time, in the app or in the dashboard (legal basis: performance of the service and
                consent, revocable).
              </li>
              <li><strong>Technical data:</strong> access and error logs kept by the hosting provider and aggregated visit metrics, with no advertising cookies.</li>
            </ul>
          </Secao>
          <Secao nivel={3} titulo="3. Why we use it">
            <ul>
              <li>Authenticate users and control access by business, store and role.</li>
              <li>Run the features requested by the business: sales, service orders, inventory, finance and WhatsApp conversations with its customers.</li>
              <li>Security, fraud and abuse prevention, auditing and troubleshooting.</li>
              <li>Comply with legal and regulatory obligations.</li>
            </ul>
            <p>We do not sell personal data and do not use data for advertising.</p>
          </Secao>
          <Secao nivel={3} titulo="4. WhatsApp integration and use of artificial intelligence">
            <p>
              When a business connects its own WhatsApp Business Platform account, we send and receive messages on its
              behalf through Meta&apos;s official API. Data received from Meta is used only to provide this service to the
              business that received it and is never shared with another client business.
            </p>
            <p>
              If the business connects a number that it keeps using in the WhatsApp Business app on its phone
              (coexistence), Meta also sends us, once and at the business&apos;s request, the app contacts and up to the
              last 6 months of chat history, plus copies of messages the business later sends from the phone. This data
              is handled like the business&apos;s other conversations.
            </p>
            <p>
              <strong>Gestor Money on WhatsApp</strong> is the business financial-management assistant: it records and
              queries entries of the <strong>Business</strong> financial profile, always with confirmation. It is not a
              general-purpose assistant and does not answer topics outside financial management. The{" "}
              <strong>Personal</strong> financial profile is not available on WhatsApp, only on the web and mobile app.
            </p>
            <p>
              In Gestor Money, text messages are interpreted first by the system&apos;s own rules. Only when they do not
              understand a sentence is the text of that message sent to OpenAI for interpretation, without long numbers
              (documents, phone numbers, cards), which are removed first. When the business uses these features, audio is
              sent to OpenAI for transcription and receipt images/documents to extract data (amount, date, merchant).
              Nothing is recorded without the person&apos;s confirmation. In the WhatsApp HUB, when an agent opens a conversation, the system automatically generates a
              conversation analysis and a reply suggestion: the conversation&apos;s recent messages and customer data (name,
              phone, open service orders and sales) are sent to OpenAI. The business can turn this off with the
              “Suggest replies” option in the HUB&apos;s AI settings, and no suggestion is sent to the customer unless the agent
              approves it. OpenAI does not use API data to train models and may keep abuse-monitoring logs for up
              to 30 days (audio transcription is not retained). Data received through Meta&apos;s platform is not used by us
              or our vendors to create, train or improve artificial intelligence models.
            </p>
            <p>
              Other AI features, used only when a user triggers them, also send OpenAI only the content they need: the{" "}
              <strong>IA Mestre</strong> assistant (the questions typed and the chat history with it);{" "}
              <strong>Marketing AI</strong> (texts and reference images to generate suggestions and images); the
              service-order <strong>technical consulting</strong> (audio or summary of the service provided by the
              technician, to suggest diagnosis, parts and a status message); and the <strong>product data-entry</strong>{" "}
              assistants (product text, audio or photo and a tax-classification suggestion). OpenAI is currently the only
              active AI provider; if another is enabled, this policy will be updated first.
            </p>
          </Secao>
          <Secao nivel={3} titulo="5. Who we share data with (processors)">
            <p>We use these vendors to run the service. Each receives only what its function requires:</p>
            <Tabela cab={["Vendor", "Function", "Where it processes"]} linhas={OPERADORES_EN} />
            <p>
              We may also disclose data when required by law or by a competent authority, always after reviewing the
              legitimacy of the request and limited to the minimum necessary (see section 9).
            </p>
          </Secao>
          <Secao nivel={3} titulo="6. International transfers">
            <p>
              Some processors are located in, or access data from, outside Brazil (mainly the United States). These
              transfers follow the cases set out in article 33 of Brazilian Law 13,709/2018 (LGPD) and each vendor's
              data protection terms, which are part of the respective service agreements.
            </p>
          </Secao>
          <Secao nivel={3} titulo="7. How long we keep data">
            <p>
              We keep data while the business account is active and needed for the service. There is currently no
              automatic time-based deletion: after the account is closed, or upon request, data is deleted or anonymized,
              except what we must keep by law (for example, tax and accounting records) or to exercise legal rights.
              Backups are replaced in the vendor&apos;s normal cycle. Documents received without a link to an entry are retained and flagged for review after 30 days.
            </p>
          </Secao>
          <Secao nivel={3} titulo="8. Your rights">
            <p>
              You may request confirmation of processing, access, correction, anonymization, blocking or deletion of
              unnecessary data, portability, information about sharing, information about the possibility of not consenting and its
              consequences, withdrawal of consent, objection to irregular processing and review of automated decisions (LGPD
              articles 18 and 20).
              If you are a customer of a business that uses {LEGAL.produto}, that business is the controller: contact it
              first; we will support it. To request deletion, see <Link href="/data-deletion">Data deletion</Link>. You may
              also file a complaint with Brazil&apos;s data protection authority (ANPD).
            </p>
          </Secao>
          <Secao nivel={3} titulo="9. Requests from public authorities">
            <p>
              Requests from public authorities are reviewed for legitimacy and legal basis before any response, may be
              challenged when improper, are answered with the minimum data necessary and are recorded with their basis,
              response and the people responsible.
            </p>
          </Secao>
          <Secao nivel={3} titulo="10. Security">
            <p>
              HTTPS connections, hashed passwords, access control by business, store and role, logical separation of data
              by business (every query is limited to the authorized store), private file storage and Meta credentials kept outside the database. No measure is infallible; in
              case of a relevant incident we will notify affected people and the ANPD as required by law.
            </p>
          </Secao>
          <Secao nivel={3} titulo="11. Changes and contact">
            <p>
              We may update this policy; the effective date at the top shows the current version. Questions and requests:{" "}
              <Email />. See also the <Link href="/terms">Terms of Service</Link>.
            </p>
          </Secao>
        </>
      }
    />
  )
}
