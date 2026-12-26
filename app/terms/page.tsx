import type { Metadata } from "next"
import Link from "next/link"
import { Email, LegalDocument, Secao } from "@/components/legal/LegalDocument"
import { LEGAL } from "@/lib/legal/entidade"

export const metadata: Metadata = {
  title: "Termos de Serviço — OmniGestão Pro",
  description: "Condições de uso do OmniGestão Pro, inclusive da integração com o WhatsApp Business Platform.",
  alternates: { canonical: "/terms" },
}

export default function TermsPage() {
  return (
    <LegalDocument
      atual="/terms"
      tituloPt="Termos de Serviço"
      tituloEn="Terms of Service"
      pt={
        <>
          <Secao titulo="1. Aceitação">
            <p>
              Estes termos regem o uso do {LEGAL.produto}, operado por {LEGAL.entidade} ({LEGAL.nomeComercial}). Ao criar
              uma conta ou usar o sistema, a empresa cliente e seus usuários concordam com estes termos e com a{" "}
              <Link href="/privacy">Política de Privacidade</Link>. Condições comerciais específicas (plano, preço,
              prazo) podem constar de proposta ou contrato próprio, que prevalece no que for diferente.
            </p>
          </Secao>
          <Secao titulo="2. O serviço">
            <p>
              Software de gestão empresarial acessado pela internet: vendas, ordens de serviço, estoque, financeiro,
              relatórios e atendimento pelo WhatsApp. Os módulos disponíveis dependem do que foi liberado para cada empresa.
            </p>
          </Secao>
          <Secao titulo="3. Contas e acesso">
            <ul>
              <li>Cada usuário deve usar credenciais próprias e mantê-las em sigilo.</li>
              <li>A empresa cliente define quem acessa cada loja e com qual papel, e responde pelo uso feito pelos seus usuários.</li>
              <li>Podemos suspender acessos em caso de risco à segurança, uso indevido ou ordem legal.</li>
            </ul>
          </Secao>
          <Secao titulo="4. Integração com o WhatsApp">
            <ul>
              <li>A empresa conecta a própria conta do WhatsApp Business Platform e continua titular dela, do número e dos modelos de mensagem.</li>
              <li>A empresa deve cumprir os termos e as políticas do WhatsApp Business e da Meta, inclusive obter o consentimento (opt-in) dos contatos e respeitar pedidos de descadastro.</li>
              <li>Cobranças da Meta pelo uso da plataforma são feitas diretamente pela Meta à empresa, na forma de pagamento cadastrada por ela.</li>
              <li>A empresa pode desconectar a integração a qualquer momento nas configurações de integrações da Meta ou pedindo a nós.</li>
            </ul>
          </Secao>
          <Secao titulo="5. Recursos com inteligência artificial">
            <p>
              Alguns recursos usam serviços de IA de terceiros (por exemplo, transcrição de áudio e leitura de
              comprovantes no Gestor Money). Os resultados podem conter erros: lançamentos financeiros só são gravados
              após confirmação do usuário, e a empresa deve revisá-los. O Gestor Money pelo WhatsApp é restrito à gestão
              financeira do perfil Empresa e não é um assistente de uso geral.
            </p>
          </Secao>
          <Secao titulo="6. Uso aceitável">
            <ul>
              <li>Não usar o sistema para atividades ilegais, spam, fraude ou envio de conteúdo proibido pelas políticas do WhatsApp.</li>
              <li>Não tentar acessar dados de outras empresas, contornar controles de acesso ou sobrecarregar o serviço.</li>
              <li>Inserir apenas dados que a empresa tem direito de tratar.</li>
            </ul>
          </Secao>
          <Secao titulo="7. Dados">
            <p>
              Os dados da operação pertencem à empresa cliente. Nós os tratamos como operador, conforme a{" "}
              <Link href="/privacy">Política de Privacidade</Link>. A exclusão segue a página{" "}
              <Link href="/data-deletion">Exclusão de dados</Link>.
            </p>
          </Secao>
          <Secao titulo="8. Disponibilidade e responsabilidade">
            <p>
              Trabalhamos para manter o serviço disponível e correto, mas ele é fornecido no estado em que se encontra, sem
              garantia de funcionamento ininterrupto. Na extensão permitida pela lei, não respondemos por lucros cessantes
              ou danos indiretos. Nada nestes termos limita direitos que a lei não permita limitar.
            </p>
          </Secao>
          <Secao titulo="9. Encerramento">
            <p>
              A empresa pode encerrar o uso a qualquer momento. Podemos encerrar contas que violem estes termos. Após o
              encerramento, os dados seguem o procedimento de exclusão e as retenções legais descritas na Política de Privacidade.
            </p>
          </Secao>
          <Secao titulo="10. Alterações, lei aplicável e contato">
            <p>
              Podemos atualizar estes termos; mudanças relevantes serão comunicadas. Aplica-se a legislação brasileira.
              Contato: <Email />.
            </p>
          </Secao>
        </>
      }
      en={
        <>
          <Secao nivel={3} titulo="1. Acceptance">
            <p>
              These terms govern the use of {LEGAL.produto}, operated by {LEGAL.entidade} ({LEGAL.nomeComercial}). By
              creating an account or using the system, the client business and its users agree to these terms and to the{" "}
              <Link href="/privacy">Privacy Policy</Link>. Specific commercial conditions (plan, price, term) may be set in a
              separate proposal or contract, which prevails where different.
            </p>
          </Secao>
          <Secao nivel={3} titulo="2. The service">
            <p>
              Web-based business management software: sales, service orders, inventory, finance, reports and WhatsApp
              customer service. Available modules depend on what is enabled for each business.
            </p>
          </Secao>
          <Secao nivel={3} titulo="3. Accounts and access">
            <ul>
              <li>Each user must use their own credentials and keep them confidential.</li>
              <li>The client business decides who accesses each store and with which role, and is responsible for its users&apos; activity.</li>
              <li>We may suspend access in case of security risk, misuse or legal order.</li>
            </ul>
          </Secao>
          <Secao nivel={3} titulo="4. WhatsApp integration">
            <ul>
              <li>The business connects its own WhatsApp Business Platform account and remains the owner of it, of the phone number and of its message templates.</li>
              <li>The business must comply with WhatsApp Business and Meta terms and policies, including obtaining contacts&apos; opt-in and honoring opt-out requests.</li>
              <li>Meta charges for platform usage are billed by Meta directly to the business, using the payment method it registered.</li>
              <li>The business may disconnect the integration at any time in Meta&apos;s business integrations settings or by asking us.</li>
            </ul>
          </Secao>
          <Secao nivel={3} titulo="5. Artificial intelligence features">
            <p>
              Some features use third-party AI services (for example, audio transcription and receipt reading in Gestor
              Money). Results may contain errors: financial entries are only saved after user confirmation, and the
              business must review them. Gestor Money on WhatsApp is restricted to the Business profile&apos;s financial
              management and is not a general-purpose assistant.
            </p>
          </Secao>
          <Secao nivel={3} titulo="6. Acceptable use">
            <ul>
              <li>Do not use the system for illegal activities, spam, fraud or content prohibited by WhatsApp policies.</li>
              <li>Do not attempt to access other businesses&apos; data, bypass access controls or overload the service.</li>
              <li>Only enter data the business is entitled to process.</li>
            </ul>
          </Secao>
          <Secao nivel={3} titulo="7. Data">
            <p>
              Operational data belongs to the client business. We process it as a processor, as described in the{" "}
              <Link href="/privacy">Privacy Policy</Link>. Deletion follows the <Link href="/data-deletion">Data deletion</Link> page.
            </p>
          </Secao>
          <Secao nivel={3} titulo="8. Availability and liability">
            <p>
              We work to keep the service available and accurate, but it is provided as is, without a guarantee of
              uninterrupted operation. To the extent permitted by law, we are not liable for lost profits or indirect
              damages. Nothing in these terms limits rights that the law does not allow to be limited.
            </p>
          </Secao>
          <Secao nivel={3} titulo="9. Termination">
            <p>
              The business may stop using the service at any time. We may close accounts that violate these terms. After
              termination, data follows the deletion procedure and the legal retention described in the Privacy Policy.
            </p>
          </Secao>
          <Secao nivel={3} titulo="10. Changes, governing law and contact">
            <p>
              We may update these terms; relevant changes will be communicated. Brazilian law applies. Contact: <Email />.
            </p>
          </Secao>
        </>
      }
    />
  )
}
