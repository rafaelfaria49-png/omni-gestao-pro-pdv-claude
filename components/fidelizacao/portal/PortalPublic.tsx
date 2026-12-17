import Link from "next/link"
import { Button } from "@/components/ui/button"
import type { PublicClubRulesDTO } from "@/lib/loyalty/contracts"
import { pctFromBp } from "../shared/format"
import { PortalBody, PortalTopBar } from "./PortalShell"

/** Texto curto do regulamento a partir das REGRAS (sem dado de membro). */
export function regulationSummary(r: PublicClubRulesDTO): string {
  return `Cashback libera após um prazo de segurança e vale ${r.validityDays.cashback} dias. Use até ${pctFromBp(r.caps.redeemPctBp)} de cada compra elegível. Nível vale ${r.tierPolicy.statusMonths} meses.`
}

function headlineCategory(r: PublicClubRulesDTO) {
  return r.categories.filter((c) => c.kind === "MERCADORIA").sort((a, b) => Math.max(...Object.values(b.ratesBp)) - Math.max(...Object.values(a.ratesBp)))[0]
}

/** Página pública (QR do recibo): só regras do programa, nunca carteira. */
export function PortalPublic({ clubName, rules: r, storeId, demo = false }: { clubName: string; rules: PublicClubRulesDTO; storeId?: string | null; demo?: boolean }) {
  const cat = headlineCategory(r)
  const top = cat ? Math.max(...Object.values(cat.ratesBp)) : 0
  const lojaQs = storeId ? `?loja=${encodeURIComponent(storeId)}` : ""
  return (
    <>
      <PortalTopBar title={<strong>{clubName}</strong>} right={<Button asChild variant="ghost" size="lg" className="h-11"><Link href={`/clube/regulamento${lojaQs}`}>Regulamento</Link></Button>} />
      <PortalBody>
        <div>
          <h1 className="font-display text-3xl font-bold leading-tight">Compre, ganhe de volta e suba de nível.</h1>
          {cat ? <p className="mt-2 text-sm text-muted-foreground">Até {pctFromBp(top)} de volta em {cat.label.toLowerCase()}. Grátis para clientes da loja.</p> : null}
        </div>
        <ol className="grid gap-2">
          {["Compre identificado no balcão.", `O cashback libera em alguns dias e vale por ${r.validityDays.cashback} dias.`, `Use até ${pctFromBp(r.caps.redeemPctBp)} de cada compra elegível.`].map((s, i) => (
            <li key={i} className="flex min-w-0 items-center gap-3 rounded-2xl bg-card p-3 text-sm">
              <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary font-bold text-primary-foreground">{i + 1}</span>
              <span className="min-w-0">{s}</span>
            </li>
          ))}
        </ol>
        {cat ? (
          <section aria-label="Níveis" className="grid grid-cols-2 gap-2">
            {r.tiers.map((t) => (
              <div key={t.code} className="min-w-0 rounded-2xl border border-border p-3 text-sm">
                <strong className="block">{t.label}</strong>
                <span className="text-muted-foreground">{pctFromBp(cat.ratesBp[t.code] ?? 0)} de volta</span>
              </div>
            ))}
            <p className="col-span-2 text-xs text-muted-foreground">Percentuais em {cat.label.toLowerCase()}. Outras categorias no regulamento.</p>
          </section>
        ) : null}
        <div className="mt-auto grid gap-2 rounded-2xl bg-card p-4 text-sm">
          <p>Para participar ou ver sua carteira, <strong>faça a adesão e ative o acesso no balcão da loja</strong>. Leva menos de um minuto.</p>
          <Button asChild size="xl" variant="outline" className="h-11"><Link href="/clube/carteira">Já ativei neste celular · Entrar</Link></Button>
          {demo ? (
            <Button asChild size="xl" className="h-11"><Link href={`/clube/cadastro${lojaQs}`}>Quero entrar no Clube</Link></Button>
          ) : (
            <Button asChild size="xl" className="h-11"><Link href="/clube/ativar">Tenho um código de ativação do balcão</Link></Button>
          )}
        </div>
      </PortalBody>
    </>
  )
}

/** Regulamento resumido a partir das regras vigentes. O texto jurídico completo vem da API. */
export function PortalRegulation({ clubName, rules: r, version, storeId }: { clubName: string; rules: PublicClubRulesDTO; version: string; storeId?: string | null }) {
  const backHref = storeId ? `/clube?loja=${encodeURIComponent(storeId)}` : "/clube/carteira"
  const items = [
    `Participação gratuita, para clientes identificados na loja.`,
    `O cashback é calculado sobre o valor pago em cada item elegível, depois de descontos, e conforme o seu nível.`,
    `O cashback de compras fica pendente por ${r.releaseDays.venda} dias (prazo de segurança) e vale ${r.validityDays.cashback} dias depois de liberado. Bônus promocionais valem ${r.validityDays.campaignBonus} dias.`,
    `Em cada compra elegível você usa até ${pctFromBp(r.caps.redeemPctBp)} do valor com cashback; com bônus de campanha, o total nunca passa de ${pctFromBp(r.caps.combinedRedeemCapBp)}.`,
    `O que vence primeiro é usado primeiro.`,
    `Pontos medem o seu progresso e não valem dinheiro. O nível vale ${r.tierPolicy.statusMonths} meses e, na reavaliação, cai no máximo ${r.tierPolicy.maxDropPerReview} nível.`,
    `Compras devolvidas cancelam o cashback correspondente. A parte paga a prazo não gera cashback.`,
    `Cashback não é dinheiro: não pode ser sacado nem trocado por dinheiro.`,
    `Mensagens promocionais só com o seu consentimento, que você desliga quando quiser.`,
  ]
  return (
    <>
      <PortalTopBar back={backHref} title={<strong>Regulamento</strong>} />
      <PortalBody>
        <h1 className="font-display text-2xl font-bold">{clubName} · regulamento {version}</h1>
        <p className="text-xs text-muted-foreground">Resumo gerado a partir das regras vigentes. O texto completo e o histórico de versões ficam disponíveis com a carteira ligada.</p>
        <ol className="grid list-inside list-decimal gap-2 text-sm">{items.map((t, i) => <li key={i}>{t}</li>)}</ol>
      </PortalBody>
    </>
  )
}
