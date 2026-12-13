import { Check } from "lucide-react"
import { formatarPrecoMensal } from "@/lib/comercial/gestao-lojas-oferta"
import { PLANO_VENDAS_E_ESTOQUE } from "@/lib/saas/planos"

/**
 * Resumo da oferta no cadastro — valores lidos do catálogo (que lê a oferta da landing); nada
 * fixo aqui. Só o que existe hoje: sem botão de contratar, sem pagamento, sem recurso futuro.
 */
export function OfertaResumo() {
  const p = PLANO_VENDAS_E_ESTOQUE
  const itens = [
    `${p.diasTeste} dias gratuitos para testar`,
    "Sem cartão de crédito para começar",
    "Nenhuma cobrança automática no cadastro",
    `Até ${p.limiteUsuariosPorLoja} usuários por loja`,
    "PDV, caixa, produtos, estoque, clientes e relatórios",
  ]
  return (
    <div className="rounded-2xl border border-border bg-card p-6 text-card-foreground shadow-sm">
      <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Plano</p>
      <h2 className="mt-1 text-xl font-semibold tracking-tight">{p.nome.replace("OmniGestão Pro — ", "")}</h2>
      <p className="mt-3 flex items-baseline gap-1">
        <span className="text-3xl font-bold tracking-tight" data-testid="oferta-preco">{formatarPrecoMensal(p.precoMensalCentavos)}</span>
        <span className="text-sm text-muted-foreground">/mês por loja, depois do teste</span>
      </p>
      <ul className="mt-5 space-y-2.5 text-sm">
        {itens.map((t) => (
          <li key={t} className="flex min-w-0 items-start gap-2">
            <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
            <span className="min-w-0">{t}</span>
          </li>
        ))}
      </ul>
      <p className="mt-5 border-t border-border pt-4 text-xs leading-relaxed text-muted-foreground">
        Ao fim do teste nada é cobrado sem a sua contratação. A contratação e o pagamento ainda são feitos com a equipe.
      </p>
    </div>
  )
}
