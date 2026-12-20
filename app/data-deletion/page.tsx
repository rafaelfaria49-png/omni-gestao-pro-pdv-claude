import type { Metadata } from "next"
import Link from "next/link"
import { Email, LegalDocument, Secao } from "@/components/legal/LegalDocument"
import { LEGAL } from "@/lib/legal/entidade"

export const metadata: Metadata = {
  title: "Exclusão de dados — OmniGestão Pro",
  description: "Como solicitar a exclusão de dados no OmniGestão Pro, inclusive dados recebidos pelo WhatsApp e pela Meta.",
  alternates: { canonical: "/data-deletion" },
}

const assunto = encodeURIComponent("Solicitação de exclusão de dados — OmniGestão Pro")

export default function DataDeletionPage() {
  return (
    <LegalDocument
      atual="/data-deletion"
      tituloPt="Instruções para exclusão de dados"
      tituloEn="Data Deletion Instructions"
      pt={
        <>
          <Secao titulo="1. Como solicitar">
            <ul>
              <li>
                Envie um e-mail para <a href={`mailto:${LEGAL.email}?subject=${assunto}`}>{LEGAL.email}</a> com o assunto
                “Solicitação de exclusão de dados”.
              </li>
              <li>
                Informe: seu nome, o e-mail da conta no {LEGAL.produto} (ou o número de WhatsApp, se você é contato de uma
                empresa cliente), o nome da empresa/loja e o que deseja excluir (conta inteira, conexão com o WhatsApp ou
                dados específicos).
              </li>
              <li>
                Para proteger seus dados, confirmaremos a identidade antes de executar o pedido (por exemplo, respondendo
                a partir do e-mail cadastrado ou com confirmação pelo administrador da empresa).
              </li>
            </ul>
          </Secao>
          <Secao titulo="2. Desconectar a integração com a Meta (WhatsApp)">
            <p>
              A empresa pode remover o acesso do {LEGAL.produto} à sua conta do WhatsApp Business a qualquer momento: no
              Facebook/Meta Business Suite, acesse <em>Configurações → Integrações empresariais</em> (ou{" "}
              <em>Configurações do negócio → Integrações</em>), selecione o {LEGAL.produto} e remova. Depois disso não
              recebemos novas mensagens nem enviamos em nome da empresa. Para apagar também o histórico já recebido, faça
              o pedido do item 1. A exclusão no {LEGAL.produto} não apaga as conversas guardadas no aplicativo WhatsApp
              Business do celular da empresa, que continuam sob controle dela.
            </p>
          </Secao>
          <Secao titulo="3. O que acontece com os dados">
            <ul>
              <li><strong>Excluídos:</strong> conta e credenciais de acesso, mapeamento da conta/número do WhatsApp, conversas e mídias recebidas pelo WhatsApp, arquivos e comprovantes armazenados e cadastros sem obrigação de guarda.</li>
              <li><strong>Anonimizados:</strong> registros que precisam continuar íntegros para a contabilidade da empresa (por exemplo, totais de vendas), quando o vínculo com a pessoa não for necessário.</li>
              <li><strong>Mantidos pelo prazo legal:</strong> documentos fiscais, registros contábeis e financeiros exigidos por lei e registros necessários para defesa em processos. São mantidos pelo prazo legal e, após o seu término, excluídos ou anonimizados mediante revisão.</li>
              <li><strong>Cópias de segurança:</strong> são substituídas no ciclo normal do fornecedor e não são usadas para restaurar dados excluídos, salvo determinação legal.</li>
            </ul>
          </Secao>
          <Secao titulo="4. Prazo e confirmação">
            <p>
              Respondemos em até 15 dias informando o que será excluído, anonimizado ou mantido (e por qual motivo) e
              confirmamos por e-mail quando a exclusão for concluída. Se você é cliente de uma empresa que usa o {LEGAL.produto}, a empresa é a controladora dos seus
              dados: encaminharemos o pedido a ela e apoiaremos o atendimento.
            </p>
          </Secao>
          <Secao titulo="5. Mais informações">
            <p>
              Veja a <Link href="/privacy">Política de Privacidade</Link> e os <Link href="/terms">Termos de Serviço</Link>.
              Contato: <Email />.
            </p>
          </Secao>
        </>
      }
      en={
        <>
          <Secao nivel={3} titulo="1. How to request">
            <ul>
              <li>Send an email to <a href={`mailto:${LEGAL.email}?subject=${assunto}`}>{LEGAL.email}</a> with the subject “Data deletion request”.</li>
              <li>
                Include: your name, your {LEGAL.produto} account email (or your WhatsApp number, if you are a contact of a
                client business), the business/store name and what you want deleted (entire account, WhatsApp connection
                or specific data).
              </li>
              <li>To protect your data, we verify your identity before acting (for example, by replying from the registered email or with confirmation from the business administrator).</li>
            </ul>
          </Secao>
          <Secao nivel={3} titulo="2. Disconnect the Meta (WhatsApp) integration">
            <p>
              A business can remove {LEGAL.produto}&apos;s access to its WhatsApp Business account at any time: in Facebook/Meta
              Business Suite, open <em>Settings → Business integrations</em> (or <em>Business settings → Integrations</em>),
              select {LEGAL.produto} and remove it. After that we no longer receive new messages or send on the business&apos;s
              behalf. To also erase the history already received, make the request in section 1. Deleting data in{" "}
              {LEGAL.produto} does not delete the chats stored in the business&apos;s WhatsApp Business app on its phone,
              which remain under the business&apos;s control.
            </p>
          </Secao>
          <Secao nivel={3} titulo="3. What happens to the data">
            <ul>
              <li><strong>Deleted:</strong> account and access credentials, WhatsApp account/number mapping, conversations and media received through WhatsApp, stored files and receipts, and records with no retention obligation.</li>
              <li><strong>Anonymized:</strong> records that must stay intact for the business&apos;s accounting (for example, sales totals), when the link to the person is not needed.</li>
              <li><strong>Kept for the legal period:</strong> tax documents, accounting and financial records required by law and records needed to defend legal claims. They are kept for the legal period and, once it ends, deleted or anonymized after review.</li>
              <li><strong>Backups:</strong> replaced in the vendor&apos;s normal cycle and not used to restore deleted data unless legally required.</li>
            </ul>
          </Secao>
          <Secao nivel={3} titulo="4. Timeline and confirmation">
            <p>
              We reply within 15 days stating what will be deleted, anonymized or kept (and why), and we confirm by email
              when the deletion is completed. If you are a customer of a
              business that uses {LEGAL.produto}, that business is the controller of your data: we will forward the request
              to it and support the response.
            </p>
          </Secao>
          <Secao nivel={3} titulo="5. More information">
            <p>
              See the <Link href="/privacy">Privacy Policy</Link> and the <Link href="/terms">Terms of Service</Link>. Contact: <Email />.
            </p>
          </Secao>
        </>
      }
    />
  )
}
