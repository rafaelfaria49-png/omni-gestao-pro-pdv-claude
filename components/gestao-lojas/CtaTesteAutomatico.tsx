import Link from "next/link"
import { OFERTA_COMERCIAL_GESTAO_LOJAS, formatarPrecoMensal } from "@/lib/comercial/gestao-lojas-oferta"

/**
 * CTA preparado para a fase de ativação do cadastro público (SAAS-006A · §9).
 *
 * Só é renderizado na landing `/gestao-lojas` quando `lerSaasFlags().cadastroPublico === true`
 * (o que exige `ATIVACAO_COMERCIAL_LIBERADA = true` + enforcement efetivo + proxy confiável).
 * Enquanto a ativação comercial permanecer desligada (`ATIVACAO_COMERCIAL_LIBERADA = false`),
 * a landing preserva 100% da comunicação atual de teste acompanhado pela equipe.
 */
export function CtaTesteAutomatico() {
  const preco = formatarPrecoMensal(OFERTA_COMERCIAL_GESTAO_LOJAS.precoMensalCentavos)
  return (
    <div data-testid="landing-cta-teste-automatico">
      <Link className="gl-btn gl-btn--primary" href="/cadastro">
        Começar teste grátis de {OFERTA_COMERCIAL_GESTAO_LOJAS.diasTesteGratuito} dias
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M5 12h14M13 5l7 7-7 7" />
        </svg>
      </Link>
      <p className="gl-hero__note">
        Plano {OFERTA_COMERCIAL_GESTAO_LOJAS.subtitulo}: {preco} por loja/mês · até{" "}
        {OFERTA_COMERCIAL_GESTAO_LOJAS.usuariosInclusos} usuários por loja · sem cartão obrigatório
        e sem cobrança automática no cadastro. Inclui PDV, caixa, produtos, estoque, clientes e
        relatórios (não inclui emissão de NF-e/NFC-e). Ao fim dos{" "}
        {OFERTA_COMERCIAL_GESTAO_LOJAS.diasTesteGratuito} dias, sem contratação a loja entra em modo
        limitado sem apagar seus dados.
      </p>
    </div>
  )
}
