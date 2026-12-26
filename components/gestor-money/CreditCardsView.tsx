"use client"

import * as React from "react"
import { CalendarDays, Check, ChevronLeft, ChevronRight, CreditCard, Layers, Plus, ReceiptText, ShoppingBag, SlidersHorizontal } from "lucide-react"
import { cn } from "@/lib/utils"
import type { CartaoCicloResumo, CartaoCreditoResumo, ConsultaFinanceiraSnapshot, OperacaoFeedback } from "@/lib/gestor-money/contracts"
import { comprasEmAndamento, faturaAtual, faturaEmAberto, faturasEmOrdem, itensDaFatura, prazoPagamento, proximasFaturas, rotuloFatura, rotuloParcela } from "@/lib/gestor-money/cartoes"
import type { GestorMoneyGateway } from "@/lib/gestor-money/gateway"
import { formatarCentavosBRL, formatarDataBR, hojeSaoPaulo, parseBigIntCentavos } from "@/lib/gestor-money/money"
import { diaCurto, nomeDoMes } from "@/lib/gestor-money/transactions"
import { Button } from "@/components/ui/button"
import { CompraFolha, LimiteFolha, NovoCartaoFolha } from "./CartaoFolhas"
import { CabecalhoDetalhe, CARTAO, Linha, RodapeAcao, Secao, TituloTela } from "./pecas"
import { PagarFolha, type PagamentoInformado, type PedidoPagamento } from "./PagarFolha"
import { CategoryIcon, EmptyStateCard, Picote, VALOR_OCULTO, ValorGrande } from "./shared"
import { seletorDoPerfil } from "./TransactionSheet"

const TOM_PRAZO = { atraso: "font-semibold text-(--gm-atraso-texto)", aviso: "font-semibold text-(--gm-aviso-texto)", normal: "text-muted-foreground" }
const PALETA = ["bg-(--gm-cartao-roxo)", "bg-(--gm-cartao-laranja)", "bg-(--gm-cartao-azul)", "bg-(--gm-cartao-grafite)", "bg-(--gm-cartao-vermelho)"]
/** Emissores conhecidos ganham a cor que a pessoa já associa ao cartão. */
const CORES_CONHECIDAS: Array<[RegExp, string]> = [
  [/nu\s?bank|roxinho/i, PALETA[0]],
  [/\binter\b|ita[uú]/i, PALETA[1]],
  [/caixa|mercado\s?pago|\bazul\b/i, PALETA[2]],
  [/pagbank|pagseguro|sicredi|\bc6\b|\bxp\b/i, PALETA[3]],
  [/santander|bradesco|renner|americanas/i, PALETA[4]],
]
const corDoCartao = (cartao: CartaoCreditoResumo, indice: number) => CORES_CONHECIDAS.find(([nome]) => nome.test(cartao.nome))?.[1] ?? PALETA[indice % PALETA.length]
const maiuscula = (texto: string) => texto[0].toUpperCase() + texto.slice(1)
const mesDaFatura = (fatura: CartaoCicloResumo, hoje: string) => maiuscula(rotuloFatura(fatura, hoje).replace("Fatura de ", ""))

type Pagamento = { cartao: CartaoCreditoResumo; fatura: CartaoCicloResumo; pedido: PedidoPagamento }

export function CreditCardsView({ snapshot, gateway, oculto = false, detalhe, onAbrirDetalhe, onVoltar, onMutationSuccess }: {
  snapshot: ConsultaFinanceiraSnapshot
  gateway: GestorMoneyGateway
  oculto?: boolean
  /** Fatura aberta em tela própria. */
  detalhe: string | null
  onAbrirDetalhe: (id: string, trocar?: boolean) => void
  onVoltar: () => void
  onMutationSuccess: (feedback: OperacaoFeedback) => Promise<void> | void
}) {
  const [escolhido, setEscolhido] = React.useState(snapshot.cartoes[0]?.id ?? "")
  const [folha, setFolha] = React.useState<"novo" | "limite" | "compra" | null>(null)
  const [pagamento, setPagamento] = React.useState<Pagamento | null>(null)
  const hoje = hojeSaoPaulo(new Date(snapshot.asOf))
  const valor = (centavos: string) => oculto ? VALOR_OCULTO : formatarCentavosBRL(centavos)
  const cartao = snapshot.cartoes.find(c => c.id === escolhido) ?? snapshot.cartoes[0]

  const pagar = (c: CartaoCreditoResumo, fatura: CartaoCicloResumo) => setPagamento({ cartao: c, fatura, pedido: {
    chave: `${fatura.id}:${Date.now()}`,
    titulo: `Pagar ${rotuloFatura(fatura, hoje).toLowerCase()}`,
    valorCentavos: fatura.restanteCentavos,
    maximoCentavos: fatura.restanteCentavos,
    dica: "Se pagar só uma parte, o resto continua na fatura.",
  } })

  const registrar = async (p: PagamentoInformado) => {
    if (!pagamento) return
    const feedback = await gateway.pagarFatura(seletorDoPerfil(snapshot), {
      cartaoId: pagamento.cartao.id, cicloId: pagamento.fatura.id,
      carteiraId: p.carteiraId, formaPagamento: p.formaPagamento, dataPagamento: p.dataPagamento,
      ...(p.valorCentavos === pagamento.fatura.restanteCentavos ? {} : { valorCentavos: p.valorCentavos }),
    })
    setPagamento(null)
    await onMutationSuccess(feedback)
  }

  const folhaPagar = <PagarFolha pedido={pagamento?.pedido ?? null} snapshot={snapshot} gateway={gateway} testid="dialog-pagar-fatura" onFechar={() => setPagamento(null)} onPagar={registrar} />

  const cartaoDaFatura = detalhe ? snapshot.cartoes.find(c => c.ciclos.some(f => f.id === detalhe)) : undefined
  if (detalhe && cartaoDaFatura) {
    return (
      <div className="mx-auto min-w-0 max-w-3xl" data-testid="gestor-money-fatura">
        <Fatura cartao={cartaoDaFatura} faturaId={detalhe} snapshot={snapshot} hoje={hoje} valor={valor} oculto={oculto}
          onVoltar={onVoltar} onTrocar={id => onAbrirDetalhe(id, true)} onPagar={fatura => pagar(cartaoDaFatura, fatura)} />
        {folhaPagar}
      </div>
    )
  }

  const comuns = { snapshot, gateway, onFechar: () => setFolha(null), onPronto: onMutationSuccess }
  const proximas = cartao ? proximasFaturas(cartao) : []
  const parceladas = cartao ? comprasEmAndamento(cartao) : []

  return (
    <div className="mx-auto min-w-0 max-w-3xl lg:max-w-5xl" data-testid="gestor-money-cartoes">
      <TituloTela titulo="Cartões" acao="Novo" icone={Plus} testid="btn-novo-cartao" onAcao={() => setFolha("novo")} />

      {!cartao ? (
        <EmptyStateCard icon={<CreditCard className="size-5" />} title="Nenhum cartão" description="Cadastre um cartão para acompanhar a fatura, o limite e as compras parceladas."
          actionLabel="Cadastrar cartão" onAction={() => setFolha("novo")} />
      ) : (
        <div className="lg:grid lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:items-start lg:gap-8">
          <div className="min-w-0">
            <Carrossel cartoes={snapshot.cartoes} escolhido={cartao.id} onEscolher={setEscolhido} valor={valor} oculto={oculto}
              cupom={c => <Cupom cartao={c} hoje={hoje} oculto={oculto} onVer={onAbrirDetalhe} onPagar={fatura => pagar(c, fatura)} />} />
            <div className="gm-toque mt-3 grid grid-cols-2 gap-2">
              <Button type="button" variant="outline" data-testid="btn-nova-compra-cartao" className="min-w-0 bg-card px-2 font-semibold" onClick={() => setFolha("compra")}><ShoppingBag className="size-5 text-primary" />Lançar compra</Button>
              <Button type="button" variant="outline" data-testid="btn-editar-limite-cartao" className="min-w-0 bg-card px-2 font-semibold" onClick={() => setFolha("limite")}><SlidersHorizontal className="size-5 text-primary" />Mudar limite</Button>
            </div>
          </div>

          <div key={cartao.id} className="min-w-0 motion-safe:animate-in motion-safe:fade-in-0">
            {proximas.length > 0 && (
              <Secao titulo="Próximas faturas" primeira>
                <ul className={cn(CARTAO, "divide-y divide-border")}>
                  {proximas.map(f => {
                    const { compras } = itensDaFatura(cartao, f)
                    const parcelas = compras.filter(rotuloParcela).length
                    return (
                      <li key={f.id}>
                        <Linha testid={`invoice-cycle-${f.competencia}`} icone={<CalendarDays />} titulo={mesDaFatura(f, hoje)} valor={valor(f.restanteCentavos)} onClick={() => onAbrirDetalhe(f.id)}
                          detalhe={parcelas && parcelas === compras.length ? `${parcelas} ${parcelas === 1 ? "parcela já marcada" : "parcelas já marcadas"}`
                            : compras.length ? `${compras.length} ${compras.length === 1 ? "compra" : "compras"}` : `Vence ${diaCurto(f.vencimento)}`} />
                      </li>
                    )
                  })}
                </ul>
              </Secao>
            )}
            {parceladas.length > 0 && (
              <Secao titulo="Compras parceladas" primeira={proximas.length === 0}>
                <ul className={cn(CARTAO, "divide-y divide-border")}>
                  {parceladas.map(c => (
                    <li key={c.chave}>
                      <Linha icone={<Layers />} titulo={c.descricao} detalhe={`Parcela ${c.parcelaAtual} de ${c.parcelasTotal} · falta ${valor(c.faltaCentavos)}`} valor={valor(c.parcelaCentavos)} />
                    </li>
                  ))}
                </ul>
              </Secao>
            )}
          </div>
        </div>
      )}

      <NovoCartaoFolha aberta={folha === "novo"} {...comuns} />
      {cartao && <LimiteFolha key={`limite-${cartao.id}`} aberta={folha === "limite"} cartao={cartao} {...comuns} />}
      {cartao && <CompraFolha key={`compra-${cartao.id}`} aberta={folha === "compra"} cartao={cartao} onMudarLimite={() => setFolha("limite")} {...comuns} />}
      {folhaPagar}
    </div>
  )
}

/** Um cartão por vez, com o seguinte aparecendo na beirada. O cupom da fatura fica preso ao cartão. */
function Carrossel({ cartoes, escolhido, onEscolher, valor, oculto, cupom }: {
  cartoes: CartaoCreditoResumo[]
  escolhido: string
  onEscolher: (id: string) => void
  valor: (centavos: string) => string
  oculto: boolean
  cupom: (cartao: CartaoCreditoResumo) => React.ReactNode
}) {
  const trilho = React.useRef<HTMLUListElement>(null)
  const inicial = React.useRef(escolhido)
  const posicao = (el: Element) => (el as HTMLElement).offsetLeft - ((trilho.current?.clientWidth ?? 0) - (el as HTMLElement).offsetWidth) / 2

  // Ao voltar da fatura, o cartão escolhido continua no centro.
  React.useLayoutEffect(() => {
    const el = trilho.current?.children[cartoes.findIndex(c => c.id === inicial.current)]
    if (trilho.current && el) trilho.current.scrollLeft = posicao(el)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- só ao montar
  }, [])

  const aoRolar = () => {
    const lista = trilho.current
    if (!lista) return
    let melhor = 0
    let distancia = Infinity
    Array.from(lista.children).forEach((el, i) => {
      const d = Math.abs(posicao(el) - lista.scrollLeft)
      if (d < distancia) { distancia = d; melhor = i }
    })
    // Nas pontas o centro não alcança o primeiro nem o último cartão.
    if (lista.scrollLeft <= 4) melhor = 0
    else if (lista.scrollLeft + lista.clientWidth >= lista.scrollWidth - 4) melhor = cartoes.length - 1
    if (cartoes[melhor] && cartoes[melhor].id !== escolhido) onEscolher(cartoes[melhor].id)
  }

  const escolher = (id: string, el: HTMLElement) => {
    onEscolher(id)
    const suave = !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    trilho.current?.scrollTo?.({ left: posicao(el.closest("li")!), behavior: suave ? "smooth" : "auto" })
  }

  return (
    <ul ref={trilho} onScroll={aoRolar} aria-label="Seus cartões"
      className="relative -mx-3.5 flex snap-x snap-mandatory items-start gap-3 overflow-x-auto overscroll-x-contain px-3.5 [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden">
      {cartoes.map((c, i) => {
        const ativo = c.id === escolhido
        return (
          <li key={c.id} className={cn("shrink-0 snap-center", cartoes.length === 1 ? "w-full max-w-md" : "w-[min(21.25rem,calc(100%-3rem))]")}>
            <button type="button" data-testid={`credit-card-${c.id}`} aria-pressed={ativo} onClick={e => escolher(c.id, e.currentTarget)}
              className={cn("relative z-10 flex h-[12.4rem] w-full flex-col rounded-[1.4rem] px-5 pb-5 pt-4 text-left text-(--gm-cartao-texto) focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-(--gm-cartao-texto)", corDoCartao(c, i))}>
              <FaceDoCartao cartao={c} ativo={ativo} valor={valor} oculto={oculto} />
            </button>
            <div inert={!ativo} aria-hidden={!ativo} className={cn("mx-4 motion-safe:transition-[opacity,translate] motion-safe:duration-300", !ativo && "-translate-y-3 opacity-0")}>
              {cupom(c)}
            </div>
          </li>
        )
      })}
    </ul>
  )
}

function FaceDoCartao({ cartao: c, ativo, valor, oculto }: { cartao: CartaoCreditoResumo; ativo: boolean; valor: (centavos: string) => string; oculto: boolean }) {
  const passou = c.limiteExcedidoCentavos !== null && parseBigIntCentavos(c.limiteExcedidoCentavos) > BigInt(0)
  const semLimite = c.limiteCentavos === null
  const [rotulo, destaque] = semLimite ? ["Já usado", c.usadoCentavos] : passou ? ["Passou do limite em", c.limiteExcedidoCentavos!] : ["Disponível", c.disponivelCentavos ?? "0"]
  return (
    <>
      <span className="flex w-full items-baseline justify-between gap-3">
        <span className="min-w-0 truncate text-lg font-semibold">{c.nome}</span>
        {c.ultimos4 && <span className="shrink-0 text-[15px] opacity-90">final {c.ultimos4}</span>}
      </span>
      <span className="mt-auto text-[15px] opacity-90">{rotulo}</span>
      <ValorGrande como="span" centavos={destaque} oculto={oculto} className="block text-[2.1rem] leading-tight" classeCifra="text-lg" />
      {semLimite ? (
        <span className="mt-2 text-[15px]">Limite não informado</span>
      ) : (
        <>
          <span aria-hidden="true" className="mt-2.5 block h-2 w-full overflow-hidden rounded-full bg-(--gm-cartao-texto)/25">
            {!oculto && <span className="block h-full rounded-full bg-(--gm-cartao-texto) motion-safe:transition-[width] motion-safe:duration-500" style={{ width: `${Math.min(100, Math.max(0, c.limiteComprometidoPercentual ?? 0))}%` }} />}
          </span>
          <span data-testid={ativo ? "active-card-limit-summary" : undefined} className="mt-2 text-sm tabular-nums">Usado {valor(c.usadoCentavos)} de {valor(c.limiteCentavos!)}</span>
          {c.limiteComprometidoPercentual !== null && !oculto && (
            <span data-testid={ativo ? "active-card-limit-pct" : undefined} className="sr-only">{c.limiteComprometidoPercentual.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}% do limite usado</span>
          )}
        </>
      )}
    </>
  )
}

/** Resumo da fatura, preso embaixo do cartão como um canhoto. */
function Cupom({ cartao, hoje, oculto, onVer, onPagar }: {
  cartao: CartaoCreditoResumo
  hoje: string
  oculto: boolean
  onVer: (id: string) => void
  onPagar: (fatura: CartaoCicloResumo) => void
}) {
  const fatura = faturaAtual(cartao)
  if (!fatura) {
    return <p className="rounded-b-[1.4rem] border border-t-0 border-border bg-card px-5 py-5 text-[15px] text-muted-foreground">Ainda sem fatura. Ela aparece aqui quando você lançar a primeira compra.</p>
  }
  const aberta = faturaEmAberto(fatura)
  const compras = itensDaFatura(cartao, fatura).compras.length
  const prazo = prazoPagamento(fatura.vencimento, hoje)
  const vazia = parseBigIntCentavos(fatura.totalCentavos) <= BigInt(0)
  return (
    <div className="rounded-b-[1.4rem] border border-t-0 border-border bg-card">
      <div className="px-5 pb-1 pt-3.5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[15px] font-semibold">{rotuloFatura(fatura, hoje)}</p>
            <ValorGrande centavos={aberta ? fatura.restanteCentavos : fatura.totalCentavos} oculto={oculto} className="text-[2.1rem] leading-tight" classeCifra="text-xl text-muted-foreground" />
          </div>
          {!aberta && !vazia && <CarimboPaga className="mt-3" />}
        </div>
        {aberta ? <p className={cn("text-sm", TOM_PRAZO[prazo.tom])}>{prazo.texto}</p>
          : <p className="text-sm text-muted-foreground">{vazia ? "Nenhuma compra nesta fatura." : "Tudo pago."}</p>}
        <button type="button" onClick={() => onVer(fatura.id)} className="flex min-h-12 items-center gap-1 text-[15px] font-semibold text-primary focus-visible:outline-2 focus-visible:outline-ring">
          {compras === 0 ? "Ver a fatura" : compras === 1 ? "Ver a compra" : `Ver as ${compras} compras`}<ChevronRight aria-hidden="true" className="size-5" />
        </button>
      </div>
      {aberta && (
        <>
          <Picote />
          <div className="px-5 pb-5 pt-3">
            <Button type="button" data-testid={`pay-invoice-${fatura.id}`} className="gm-toque gm-toque-principal w-full font-semibold" onClick={() => onPagar(fatura)}>Pagar fatura</Button>
          </div>
        </>
      )}
    </div>
  )
}

const CarimboPaga = ({ className, novo }: { className?: string; novo?: boolean }) => (
  <span className={cn("shrink-0 -rotate-[7deg] rounded-lg border-2 border-primary px-3 py-0.5 text-sm font-bold text-primary", novo && "gm-carimbo", className)}>Paga</span>
)

function Fatura({ cartao, faturaId, snapshot, hoje, valor, oculto, onVoltar, onTrocar, onPagar }: {
  cartao: CartaoCreditoResumo
  faturaId: string
  snapshot: ConsultaFinanceiraSnapshot
  hoje: string
  valor: (centavos: string) => string
  oculto: boolean
  onVoltar: () => void
  onTrocar: (id: string) => void
  onPagar: (fatura: CartaoCicloResumo) => void
}) {
  const faturas = faturasEmOrdem(cartao)
  const indice = faturas.findIndex(f => f.id === faturaId)
  const fatura = faturas[indice]
  const { compras, pagamentos } = itensDaFatura(cartao, fatura)
  const aberta = faturaEmAberto(fatura)
  const pagoEmParte = aberta && parseBigIntCentavos(fatura.pagoCentavos) > BigInt(0)
  const prazo = prazoPagamento(fatura.vencimento, hoje)
  const fechou = fatura.fechamentoEm.slice(0, 10) < hoje
  const icone = (categoria?: string) => <CategoryIcon name={snapshot.categorias.find(c => c.nome === categoria)?.icone} />
  const diaDoFechamento = Number(fatura.fechamentoEm.slice(8, 10))
  const mesmoMes = fatura.fechamentoEm.slice(0, 7) === hoje.slice(0, 7)

  // Carimba a fatura paga agora, não as que já estavam pagas.
  const abertaAntes = React.useRef<string | null>(null)
  const novoCarimbo = !aberta && abertaAntes.current === fatura.id
  React.useEffect(() => { if (aberta) abertaAntes.current = fatura.id }, [aberta, fatura.id])

  const seta = "grid size-12 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-30"
  return (
    <>
      <CabecalhoDetalhe titulo={`Fatura do ${cartao.nome}`} detalhe={cartao.ultimos4 ? `Cartão final ${cartao.ultimos4}` : undefined} onVoltar={onVoltar} />
      <div className="flex items-center justify-between">
        <button type="button" aria-label="Fatura anterior" disabled={indice <= 0} onClick={() => onTrocar(faturas[indice - 1].id)} className={seta}><ChevronLeft className="size-6" /></button>
        <p aria-live="polite" className="text-[1.0625rem] font-semibold">{mesDaFatura(fatura, hoje)}</p>
        <button type="button" aria-label="Próxima fatura" disabled={indice >= faturas.length - 1} onClick={() => onTrocar(faturas[indice + 1].id)} className={seta}><ChevronRight className="size-6" /></button>
      </div>

      <div key={fatura.id} className="motion-safe:animate-in motion-safe:fade-in-0">
        <div className="flex flex-col items-center text-center">
          <div className="flex items-center gap-3">
            <ValorGrande centavos={aberta ? fatura.restanteCentavos : fatura.totalCentavos} oculto={oculto} className="text-[2.75rem] leading-tight" classeCifra="text-2xl text-muted-foreground" />
            {!aberta && compras.length > 0 && <CarimboPaga novo={novoCarimbo} />}
          </div>
          {pagoEmParte && <p className="text-sm text-muted-foreground">Total de {valor(fatura.totalCentavos)}, você já pagou {valor(fatura.pagoCentavos)}.</p>}
          <p className="text-[15px] text-muted-foreground">
            {fechou ? "Fechou" : "Fecha"} dia {diaDoFechamento}{mesmoMes ? "" : ` de ${nomeDoMes(fatura.fechamentoEm)}`}.{" "}
            {aberta && <span className={TOM_PRAZO[prazo.tom]}>{prazo.texto}.</span>}
          </p>
        </div>

        {compras.length > 0 ? (
          <ul aria-label="Compras" className={cn(CARTAO, "mt-4 divide-y divide-border")}>
            {compras.map(item => (
              <li key={item.id}>
                <Linha icone={icone(item.categoriaNome)} titulo={item.descricao} valor={valor(item.valorCentavos)}
                  detalhe={[diaCurto(item.data), rotuloParcela(item)].filter(Boolean).join(" · ")} />
              </li>
            ))}
          </ul>
        ) : (
          <div className={cn(CARTAO, "mt-4 flex items-center gap-3 py-6 text-[15px] text-muted-foreground")}><ReceiptText aria-hidden="true" className="size-6 shrink-0" />Nenhuma compra nesta fatura.</div>
        )}

        {pagamentos.length > 0 && (
          <Secao titulo="Pagamentos">
            <ul className={cn(CARTAO, "divide-y divide-border")}>
              {pagamentos.map(item => (
                <li key={item.id}><Linha icone={<Check />} tom="destaque" titulo="Pagamento da fatura" detalhe={formatarDataBR(item.data)} valor={valor(item.valorCentavos)} /></li>
              ))}
            </ul>
          </Secao>
        )}
      </div>

      {aberta && (
        <RodapeAcao>
          <Button type="button" data-testid={`pay-invoice-${fatura.id}`} className="gm-toque-principal w-full font-semibold" onClick={() => onPagar(fatura)}><Check className="size-5" />Pagar fatura</Button>
        </RodapeAcao>
      )}
    </>
  )
}
