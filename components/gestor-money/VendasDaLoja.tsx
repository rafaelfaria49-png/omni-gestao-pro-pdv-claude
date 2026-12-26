"use client"

import * as React from "react"
import { Check, Loader2, Plus, Store } from "lucide-react"
import {
  contaServeParaForma, lerTaxa, MAX_PARCELAS_CARTAO, PRAZOS_RECEBIMENTO, textoTaxa, type RegraRecebimento, type VersaoRecebimentos,
} from "@/lib/gastos/recebimentos-contas"
import type { ConsultaFinanceiraSnapshot, OperacaoFeedback } from "@/lib/gestor-money/contracts"
import type { GestorMoneyGateway } from "@/lib/gestor-money/gateway"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Campo, Erro, Folha, Linha, Recolhido, Segmentos } from "./pecas"
import { CaixaSelecao } from "./shared"
import { seletorDoPerfil } from "./TransactionSheet"

type Formas = VersaoRecebimentos["formas"]
const ENTRADA = "bg-card dark:bg-card"
const PRAZOS: Record<number, string> = { 0: "Na hora", 1: "1 dia depois", 14: "14 dias depois", 30: "30 dias depois" }

/** "Dinheiro em Caixa · Pix e cartão em PagBank" */
export function resumoRecebimentos(formas: Formas, nomeDaConta: (id: string) => string | undefined) {
  const porConta = new Map<string, string[]>()
  for (const [rotulo, regra] of [["Dinheiro", formas.dinheiro], ["Pix", formas.pix], ["Cartão", formas.cartaoCredito]] as const) {
    if (regra.contaId) porConta.set(regra.contaId, [...(porConta.get(regra.contaId) ?? []), rotulo])
  }
  return [...porConta].map(([id, rotulos]) => `${rotulos.map((r, i) => i ? r.toLowerCase().replace("pix", "Pix") : r).join(" e ")} em ${nomeDaConta(id) ?? "conta desligada"}`).join(" · ")
}

export function VendasDaLoja({ snapshot, gateway, onCadastrarCaixa, onPronto }: {
  snapshot: ConsultaFinanceiraSnapshot
  gateway: GestorMoneyGateway
  onCadastrarCaixa: () => void
  onPronto: (feedback: OperacaoFeedback) => Promise<void> | void
}) {
  const [aberta, setAberta] = React.useState(false)
  const formas = snapshot.recebimentos?.formas
  const resumo = formas ? resumoRecebimentos(formas, id => snapshot.contas.find(c => c.id === id)?.nome) : ""
  return (
    <>
      <Linha testid="btn-vendas-da-loja" icone={<Store />} tom={resumo ? undefined : "destaque"} titulo="Vendas da loja"
        detalhe={resumo || "Escolha a conta em que cai cada pagamento"} onClick={() => setAberta(true)} />
      <Folha aberta={aberta} onFechar={() => setAberta(false)} titulo="Vendas da loja" descricao="Conta, taxa e prazo de cada forma de pagamento da loja." testid="folha-vendas-da-loja">
        <Formulario snapshot={snapshot} gateway={gateway} onCadastrarCaixa={() => { setAberta(false); onCadastrarCaixa() }}
          onPronto={async feedback => { setAberta(false); await onPronto(feedback) }} />
      </Folha>
    </>
  )
}

function Formulario({ snapshot, gateway, onCadastrarCaixa, onPronto }: {
  snapshot: ConsultaFinanceiraSnapshot
  gateway: GestorMoneyGateway
  onCadastrarCaixa: () => void
  onPronto: (feedback: OperacaoFeedback) => Promise<void>
}) {
  const atuais = snapshot.recebimentos?.formas
  const taxaInicial = (regra: RegraRecebimento | undefined) => regra?.contaId ? textoTaxa(regra.taxas[0]) : ""
  const [dinheiro, setDinheiro] = React.useState(atuais?.dinheiro.contaId ?? "")
  const [pix, setPix] = React.useState(atuais?.pix.contaId ?? "")
  const [cartao, setCartao] = React.useState(atuais?.cartaoCredito.contaId ?? "")
  const [taxaPix, setTaxaPix] = React.useState(taxaInicial(atuais?.pix))
  const [taxaDebito, setTaxaDebito] = React.useState(taxaInicial(atuais?.cartaoDebito))
  const [prazoDebito, setPrazoDebito] = React.useState(atuais?.cartaoDebito.contaId ? String(atuais.cartaoDebito.prazoDias) : "")
  const [prazoCredito, setPrazoCredito] = React.useState(atuais?.cartaoCredito.contaId ? String(atuais.cartaoCredito.prazoDias) : "")
  /** Posição 0 = à vista. A parcela em branco segue a taxa da anterior. */
  const [taxasCredito, setTaxasCredito] = React.useState<string[]>(() => {
    const salvas = atuais?.cartaoCredito.contaId ? atuais.cartaoCredito.taxas : []
    return Array.from({ length: MAX_PARCELAS_CARTAO }, (_, i) => i < salvas.length && (i === 0 || salvas[i] !== salvas[i - 1]) ? textoTaxa(salvas[i]) : "")
  })
  const [alcance, setAlcance] = React.useState<"PROXIMAS" | "TODAS">("PROXIMAS")
  const [enviando, setEnviando] = React.useState(false)
  const [erro, setErro] = React.useState<string | null>(null)
  const base = React.useId()

  const ativas = snapshot.contas.filter(c => c.ativo)
  const caixas = ativas.filter(c => contaServeParaForma(c.tipoG002, "dinheiro")), bancos = ativas.filter(c => contaServeParaForma(c.tipoG002, "pix"))

  const montar = (): Formas | string => {
    const semConta = { contaId: null, prazoDias: 0, taxas: [0] }
    const tPix = lerTaxa(taxaPix), tDebito = lerTaxa(taxaDebito), tVista = lerTaxa(taxasCredito[0])
    if (pix && tPix === null) return "Informe a taxa do Pix. Se não cobram nada, escreva 0."
    if (cartao && tDebito === null) return "Informe a taxa do débito."
    if (cartao && tVista === null) return "Informe a taxa do crédito à vista."
    if (cartao && (!prazoDebito || !prazoCredito)) return "Escolha quando cai o dinheiro do cartão."
    const taxas: number[] = [tVista ?? 0]
    for (let i = 1; i < MAX_PARCELAS_CARTAO; i++) {
      const lida = taxasCredito[i].trim() ? lerTaxa(taxasCredito[i]) : taxas[i - 1]
      if (cartao && lida === null) return `Confira a taxa em ${i + 1}x.`
      taxas.push(lida ?? 0)
    }
    return {
      dinheiro: { ...semConta, contaId: dinheiro || null },
      pix: pix ? { contaId: pix, prazoDias: 0, taxas: [tPix!] } : semConta,
      cartaoDebito: cartao ? { contaId: cartao, prazoDias: Number(prazoDebito), taxas: [tDebito!] } : semConta,
      cartaoCredito: cartao ? { contaId: cartao, prazoDias: Number(prazoCredito), taxas } : semConta,
    }
  }

  const salvar = async (e: React.FormEvent) => {
    e.preventDefault()
    const formas = montar()
    if (typeof formas === "string") return setErro(formas)
    if (!atuais && !dinheiro && !pix && !cartao) return setErro("Escolha pelo menos uma conta.")
    setErro(null)
    setEnviando(true)
    try {
      await onPronto(await gateway.salvarRecebimentos(seletorDoPerfil(snapshot), { formas, corrigirTudo: alcance === "TODAS" }))
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : "Não foi possível salvar.")
      setEnviando(false)
    }
  }

  const conta = (rotulo: string, valor: string, mudar: (id: string) => void, opcoes: typeof ativas) => (
    <Campo rotulo={rotulo}>
      {id => (
        <CaixaSelecao id={id} value={valor} onChange={e => mudar(e.target.value)}>
          <option value="">Não entra em conta</option>
          {opcoes.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}
        </CaixaSelecao>
      )}
    </Campo>
  )
  const taxa = (rotulo: string, valor: string, mudar: (texto: string) => void, dica?: string) => (
    <Campo rotulo={rotulo}>
      {id => <Input id={id} inputMode="decimal" autoComplete="off" placeholder={dica} value={valor} onChange={e => mudar(e.target.value)} className={ENTRADA} />}
    </Campo>
  )
  const prazo = (rotulo: string, valor: string, mudar: (dias: string) => void) => (
    <Campo rotulo={rotulo}>
      {id => (
        <CaixaSelecao id={id} value={valor} onChange={e => mudar(e.target.value)}>
          <option value="" disabled>Escolha</option>
          {PRAZOS_RECEBIMENTO.map(d => <option key={d} value={d}>{PRAZOS[d]}</option>)}
        </CaixaSelecao>
      )}
    </Campo>
  )

  return (
    <form onSubmit={salvar} className="mt-1 grid gap-5">
      <p className="text-[15px] text-muted-foreground">Cada venda entra sozinha na conta escolhida, já sem a taxa. Não precisa lançar de novo.</p>

      <section aria-labelledby={`${base}-dinheiro`} className="grid gap-3">
        <h3 id={`${base}-dinheiro`} className="font-display text-lg font-semibold tracking-tight">Dinheiro</h3>
        {caixas.length ? conta("Conta do caixa", dinheiro, setDinheiro, caixas) : (
          <>
            <p className="text-[15px] text-muted-foreground">Cadastre uma conta do tipo Dinheiro para o caixa da loja.</p>
            <Button type="button" variant="outline" className="w-full bg-card font-semibold" onClick={onCadastrarCaixa}><Plus className="size-5 text-primary" />Cadastrar o caixa</Button>
          </>
        )}
      </section>

      <section aria-labelledby={`${base}-pix`} className="grid gap-3 border-t border-border pt-4">
        <h3 id={`${base}-pix`} className="font-display text-lg font-semibold tracking-tight">Pix</h3>
        {conta("Conta do Pix", pix, setPix, bancos)}
        {pix && taxa("Taxa do Pix (%)", taxaPix, setTaxaPix)}
      </section>

      <section aria-labelledby={`${base}-cartao`} className="grid gap-3 border-t border-border pt-4">
        <h3 id={`${base}-cartao`} className="font-display text-lg font-semibold tracking-tight">Cartão</h3>
        {conta("Conta do cartão", cartao, setCartao, bancos)}
        {cartao && (
          <>
            <div className="grid grid-cols-2 gap-3">
              {taxa("Débito (%)", taxaDebito, setTaxaDebito)}
              {prazo("Débito cai", prazoDebito, setPrazoDebito)}
              {taxa("Crédito à vista (%)", taxasCredito[0], t => setTaxasCredito(v => v.map((x, i) => i ? x : t)))}
              {prazo("Crédito cai", prazoCredito, setPrazoCredito)}
            </div>
            <Recolhido rotulo="Taxas do parcelado" aberto={taxasCredito.slice(1).some(Boolean)}>
              <p className="mb-3 text-sm text-muted-foreground">Em branco, vale a taxa da parcela anterior.</p>
              <div className="grid grid-cols-3 gap-3 pb-2">
                {taxasCredito.slice(1).map((valor, i) => (
                  <React.Fragment key={i}>{taxa(`${i + 2}x (%)`, valor, t => setTaxasCredito(v => v.map((x, j) => j === i + 1 ? t : x)))}</React.Fragment>
                ))}
              </div>
            </Recolhido>
          </>
        )}
      </section>

      {atuais && (
        <div className="grid gap-2 border-t border-border pt-4">
          <p className="text-sm font-semibold">A mudança vale para</p>
          <Segmentos rotulo="A mudança vale para" opcoes={[{ valor: "PROXIMAS", rotulo: "Próximas vendas" }, { valor: "TODAS", rotulo: "Todas, desde o início" }]} valor={alcance} onMudar={setAlcance} />
        </div>
      )}
      {!atuais && (dinheiro || pix || cartao) && <p className="text-sm text-muted-foreground">Entram as vendas feitas depois que você cadastrou cada conta.</p>}
      {erro && <Erro>{erro}</Erro>}
      <Button type="submit" data-testid="salvar-vendas-da-loja" disabled={enviando} className="gm-toque-principal w-full font-semibold">{enviando ? <Loader2 className="size-5 motion-safe:animate-spin" /> : <Check className="size-5" />}Salvar</Button>
    </form>
  )
}
