import type { Metadata } from "next"
import Link from "next/link"
import { CadastroShell } from "@/components/saas/cadastro/CadastroShell"
import { formatarPrecoMensal } from "@/lib/comercial/gestao-lojas-oferta"
import { TERMOS_VERSAO } from "@/lib/saas/cadastro/contrato"
import { PLANO_VENDAS_E_ESTOQUE } from "@/lib/saas/planos"

export const metadata: Metadata = { title: "Termos de uso (rascunho) — OmniGestão Pro", robots: { index: false, follow: false } }

/**
 * Termos de uso do cadastro self-service — RASCUNHO operacional (D-15 pendente). Só repete regras
 * comerciais já APROVADAS (oferta, teste, sem cobrança automática, sem emissão fiscal). O texto
 * jurídico definitivo é do proprietário e bloqueia a ativação pública (SAAS-006).
 */
export default function TermosPage() {
  const p = PLANO_VENDAS_E_ESTOQUE
  return (
    <CadastroShell largo>
      <article className="space-y-5 rounded-2xl border border-border bg-card p-6 text-sm leading-relaxed text-card-foreground shadow-sm">
        <header>
          <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Rascunho · versão {TERMOS_VERSAO}</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Termos de uso</h1>
          <p className="mt-2 rounded-lg border border-dashed border-border px-3 py-2 text-muted-foreground">
            Texto em revisão jurídica. Esta versão resume as condições comerciais vigentes e não substitui o contrato definitivo.
          </p>
        </header>
        <section>
          <h2 className="font-semibold">Plano e período de teste</h2>
          <p className="mt-1 text-muted-foreground">
            Plano {p.nome}: {formatarPrecoMensal(p.precoMensalCentavos)} por mês, por loja, com até {p.limiteUsuariosPorLoja} usuários por loja.
            O teste gratuito dura {p.diasTeste} dias contados da criação da conta e é concedido uma vez por pessoa ou empresa.
            Nenhuma cobrança é feita automaticamente e nenhum cartão é pedido no cadastro.
          </p>
        </section>
        <section>
          <h2 className="font-semibold">Emissão fiscal</h2>
          <p className="mt-1 text-muted-foreground">O plano não emite nota fiscal (NF-e / NFC-e). O comprovante de venda é não fiscal.</p>
        </section>
        <section>
          <h2 className="font-semibold">Conta e acesso</h2>
          <p className="mt-1 text-muted-foreground">A conta é criada depois da confirmação do email. A senha é pessoal; o responsável pela conta responde pelos usuários que cadastrar.</p>
        </section>
        <section>
          <h2 className="font-semibold">Dados</h2>
          <p className="mt-1 text-muted-foreground">O tratamento de dados segue a <Link href="/privacy" className="text-primary underline-offset-4 hover:underline">política de privacidade</Link>.</p>
        </section>
      </article>
    </CadastroShell>
  )
}
