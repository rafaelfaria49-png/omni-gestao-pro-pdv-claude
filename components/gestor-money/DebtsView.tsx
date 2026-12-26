"use client"

import * as React from "react"
import { CheckCheck, EllipsisVertical, Plus, Scale, Search } from "lucide-react"
import { cn } from "@/lib/utils"
import type { ConsultaFinanceiraSnapshot, DividaResumo, OperacaoFeedback } from "@/lib/gestor-money/contracts"
import { prazoPagamento } from "@/lib/gestor-money/cartoes"
import { cobrancaMaisProxima, folhasDoCarne, type FolhaCarne } from "@/lib/gestor-money/dividas"
import type { GestorMoneyGateway } from "@/lib/gestor-money/gateway"
import { formatarCentavosBRL, formatarDataBR, hojeSaoPaulo, normalizarNomeCategoria, percentualCentavos, rotuloMeioPagamento, somarCentavos } from "@/lib/gestor-money/money"
import { nomeDoMes } from "@/lib/gestor-money/transactions"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { CabecalhoDetalhe, CARTAO, Folha, RodapeAcao, Segmentos, TituloTela, TracosParcelas } from "./pecas"
import { PagarFolha, type PagamentoInformado, type PedidoPagamento } from "./PagarFolha"
import type { QuickEntryTab } from "./QuickEntrySheet"
import { EmptyStateCard, VALOR_OCULTO, ValorGrande } from "./shared"
import { seletorDoPerfil } from "./TransactionSheet"

/** A busca só aparece quando a lista já não cabe no olho. */
const MUITAS_DIVIDAS = 6
const TOM_PRAZO = { atraso: "font-semibold text-(--gm-atraso-texto)", aviso: "font-semibold text-(--gm-aviso-texto)", normal: "text-muted-foreground" }
const maiuscula = (texto: string) => texto[0].toUpperCase() + texto.slice(1)

export function DebtsView({ snapshot, gateway, oculto = false, detalhe, onAbrirDetalhe, onVoltar, onOpenQuickEntry, onMutationSuccess }: {
  snapshot: ConsultaFinanceiraSnapshot
  gateway: GestorMoneyGateway
  oculto?: boolean
  /** Dívida aberta em carnê. */
  detalhe: string | null
  onAbrirDetalhe: (id: string) => void
  onVoltar: () => void
  onOpenQuickEntry: (tab: QuickEntryTab) => void
  onMutationSuccess: (feedback: OperacaoFeedback) => Promise<void> | void
}) {
  const [quitadas, setQuitadas] = React.useState(false)
  const [busca, setBusca] = React.useState("")
  const [alvo, setAlvo] = React.useState<{ divida: DividaResumo; quitar: boolean; pedido: PedidoPagamento } | null>(null)
  const hoje = hojeSaoPaulo(new Date(snapshot.asOf))
  const valor = (centavos: string) => oculto ? VALOR_OCULTO : formatarCentavosBRL(centavos)

  const abertas = snapshot.dividas.filter(d => d.status !== "quitada")
  const pagas = snapshot.dividas.filter(d => d.status === "quitada")
  const termo = normalizarNomeCategoria(busca)
  const lista = (quitadas ? pagas : abertas).filter(d => !termo || normalizarNomeCategoria(`${d.credor} ${d.descricao} ${d.categoriaNome}`).includes(termo))

  const pagar = (divida: DividaResumo, quitar: boolean, comecarEditando = false) => {
    const parcela = divida.parcelasAbertas?.[0]
    const seguinte = divida.parcelasAbertas?.[1]
    setAlvo({ divida, quitar, pedido: {
      chave: `${divida.id}:${quitar}:${Date.now()}`,
      titulo: quitar ? "Quitar tudo que falta" : parcela ? `Pagar parcela ${parcela.numero}` : "Pagar dívida",
      valorCentavos: quitar || !parcela ? divida.saldoRestanteCentavos : parcela.restanteCentavos,
      maximoCentavos: divida.saldoRestanteCentavos,
      valorFixo: quitar,
      comecarEditando,
      dica: quitar ? undefined : seguinte ? `Se pagar mais, o resto abate a parcela ${seguinte.numero}.` : parcela ? undefined : "Se pagar só uma parte, o resto continua em aberto.",
      comAnexo: true,
    } })
  }

  const registrar = async (p: PagamentoInformado) => {
    if (!alvo) return
    const seletor = seletorDoPerfil(snapshot)
    // Sem parcelas, pagar tudo o que falta é quitar.
    const quitar = alvo.quitar || (!alvo.divida.parcelasAbertas?.length && p.valorCentavos === alvo.divida.saldoRestanteCentavos)
    const documento = gateway.mode === "real" && p.comprovante?.conteudoBase64
      ? await gateway.enviarComprovante(seletor, { nomeArquivo: p.comprovante.nomeArquivo, conteudoBase64: p.comprovante.conteudoBase64 })
      : null
    const feedback = await gateway.pagarDivida(seletor, {
      dividaId: alvo.divida.id, quitar,
      valorCentavos: quitar ? undefined : p.valorCentavos,
      carteiraId: p.carteiraId, formaPagamento: p.formaPagamento, dataPagamento: p.dataPagamento,
      observacao: p.observacao, comprovante: p.comprovante,
      ...(documento ? { documentoId: documento.id } : {}),
    })
    setAlvo(null)
    await onMutationSuccess(feedback)
  }

  const aberta = detalhe ? snapshot.dividas.find(d => d.id === detalhe) : undefined
  const folha = <PagarFolha pedido={alvo?.pedido ?? null} snapshot={snapshot} gateway={gateway} testid="dialog-pagar-divida" onFechar={() => setAlvo(null)} onPagar={registrar} />
  if (aberta) {
    return (
      <div className="mx-auto min-w-0 max-w-3xl" data-testid="gestor-money-divida">
        <Carne key={aberta.id} divida={aberta} hoje={hoje} valor={valor} oculto={oculto} onVoltar={onVoltar} onPagar={(quitar, editar) => pagar(aberta, quitar, editar)} />
        {folha}
      </div>
    )
  }

  const falta = somarCentavos(abertas.map(d => d.saldoRestanteCentavos))
  const jaPago = somarCentavos(abertas.map(d => d.valorPagoCentavos))
  const proxima = cobrancaMaisProxima(abertas, hoje)
  const progresso = percentualCentavos(jaPago, somarCentavos([falta, jaPago]))

  return (
    <div className="mx-auto min-w-0 max-w-3xl" data-testid="gestor-money-dividas">
      <TituloTela titulo="Dívidas" acao="Nova" icone={Plus} testid="btn-nova-divida" onAcao={() => onOpenQuickEntry("divida")} />

      {snapshot.dividas.length === 0 ? (
        <EmptyStateCard icon={<Scale className="size-5" />} title="Nenhuma dívida" description="Registre um financiamento, um empréstimo ou uma compra parcelada para acompanhar o que falta."
          actionLabel="Registrar dívida" onAction={() => onOpenQuickEntry("divida")} />
      ) : (
        <>
          {abertas.length > 0 && (
            <section aria-label="Resumo das dívidas" className="rounded-[1.25rem] border border-border bg-card px-4 pb-4 pt-3.5">
              <p className="text-[15px] text-muted-foreground">Falta pagar</p>
              <ValorGrande centavos={falta} oculto={oculto} className="text-[2.5rem] leading-tight" classeCifra="text-2xl text-muted-foreground" />
              <div role="img" aria-label={oculto ? "Parte já paga" : `${Math.round(progresso)}% já pago`} className="mt-3 flex h-2.5 gap-[3px]">
                {!oculto && progresso > 0 && <span className="rounded-full rounded-r-[3px] bg-primary" style={{ width: `${Math.max(3, progresso)}%` }} />}
                <span className="min-w-0 flex-1 rounded-full rounded-l-[3px] bg-muted" />
              </div>
              <div className="mt-2.5 flex flex-wrap justify-between gap-x-4 gap-y-1 text-sm text-muted-foreground">
                <p>Já pagou <strong className="font-semibold tabular-nums text-foreground">{valor(jaPago)}</strong></p>
                {proxima && (
                  <p className={cn(!proxima.mes && "text-(--gm-atraso-texto)")}>{proxima.mes ? maiuscula(nomeDoMes(`${proxima.mes}-01`)) : "Atrasado"}{" "}
                    <strong className={cn("font-semibold tabular-nums", proxima.mes && "text-foreground")}>{valor(proxima.centavos)}</strong></p>
                )}
              </div>
            </section>
          )}

          <div className="mt-3">
            <Segmentos rotulo="Mostrar" valor={quitadas ? "quitadas" : "abertas"} onMudar={v => setQuitadas(v === "quitadas")}
              opcoes={[{ valor: "abertas", rotulo: `Em aberto (${abertas.length})` }, { valor: "quitadas", rotulo: `Quitadas (${pagas.length})` }]} />
          </div>

          {snapshot.dividas.length > MUITAS_DIVIDAS && (
            <div className="gm-toque relative mt-3">
              <Search aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" />
              <Input type="search" aria-label="Buscar dívidas" placeholder="Buscar" value={busca} onChange={e => setBusca(e.target.value)} className="bg-card pl-11 [--density-control-text:1rem] dark:bg-card" />
            </div>
          )}

          {lista.length > 0 ? (
            <ul className={cn(CARTAO, "mt-3 divide-y divide-border")}>
              {lista.map(d => (
                <li key={d.id}>
                  <LinhaDivida divida={d} hoje={hoje} valor={valor} onAbrir={() => onAbrirDetalhe(d.id)} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-1 py-8 text-center text-[15px] text-muted-foreground">
              {termo ? "Nada combina com a busca." : quitadas ? "Quando você quitar uma dívida, ela aparece aqui." : "Você não deve nada. Tudo quitado."}
            </p>
          )}
        </>
      )}
      {folha}
    </div>
  )
}

function LinhaDivida({ divida: d, hoje, valor, onAbrir }: { divida: DividaResumo; hoje: string; valor: (centavos: string) => string; onAbrir: () => void }) {
  const quitada = d.status === "quitada"
  const parcela = d.parcelasAbertas?.[0]
  const { tom } = prazoPagamento(d.vencimento, hoje)
  return (
    <button type="button" data-testid={`debt-card-${d.id}`} onClick={onAbrir} className="block w-full py-3.5 text-left focus-visible:outline-2 focus-visible:outline-ring">
      <span className="flex justify-between gap-3">
        <span className="min-w-0 text-base font-semibold leading-snug [overflow-wrap:anywhere]">{d.descricao}</span>
        <span className="shrink-0 whitespace-nowrap text-base font-semibold tabular-nums">{valor(quitada ? d.valorOriginalCentavos : parcela?.restanteCentavos ?? d.saldoRestanteCentavos)}</span>
      </span>
      <span className="mt-0.5 flex justify-between gap-3 text-sm text-muted-foreground">
        <span className="min-w-0">{quitada ? (d.parcelasTotal > 1 ? `${d.parcelasTotal} parcelas pagas` : d.credor) : parcela ? `Parcela ${parcela.numero} de ${d.parcelasTotal}` : "Uma vez só"}</span>
        {quitada ? <span className="shrink-0 font-semibold text-primary">Quitada</span>
          : <span className={cn("shrink-0 tabular-nums", tom === "atraso" && TOM_PRAZO.atraso)}>{tom === "atraso" ? "Venceu " : ""}{formatarDataBR(d.vencimento).slice(0, 5)}</span>}
      </span>
      {!quitada && d.parcelasTotal > 1 && (
        <>
          <TracosParcelas total={d.parcelasTotal} pagas={d.parcelasPagas} className="mt-2.5" />
          <span className="mt-1.5 block text-sm text-muted-foreground">Falta {valor(d.saldoRestanteCentavos)}</span>
        </>
      )}
    </button>
  )
}

/** Uma dívida aberta: cada parcela é uma folha destacável. */
function Carne({ divida: d, hoje, valor, oculto, onVoltar, onPagar }: {
  divida: DividaResumo
  hoje: string
  valor: (centavos: string) => string
  oculto: boolean
  onVoltar: () => void
  onPagar: (quitar: boolean, editar?: boolean) => void
}) {
  const [historico, setHistorico] = React.useState(false)
  const [verTodas, setVerTodas] = React.useState(false)
  const folhas = folhasDoCarne(d)
  const pagas = folhas.filter(f => f.estado === "paga")
  const quitada = d.status === "quitada"
  // Só as duas últimas pagas ficam à vista: a próxima aparece sem rolar.
  const escondidas = verTodas || quitada ? 0 : Math.max(0, pagas.length - 2)
  const abertas = folhas.length - pagas.length
  const fim = d.parcelasAbertas?.at(-1)?.vencimento
  const prazo = prazoPagamento(d.vencimento, hoje)

  // Carimba só a parcela paga agora, não as que já estavam pagas ao abrir.
  const jaCarimbadas = React.useRef(new Set(pagas.map(f => f.numero)))

  return (
    <>
      <CabecalhoDetalhe titulo={d.descricao} detalhe={d.credor} onVoltar={onVoltar}>
        <DropdownMenu>
          <DropdownMenuTrigger aria-label="Mais opções" className="grid size-12 shrink-0 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-ring">
            <EllipsisVertical className="size-6" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-56 rounded-2xl p-1.5">
            {!quitada && <DropdownMenuItem className="min-h-12 rounded-xl px-3 text-[15px]" onSelect={() => onPagar(false, true)}>Pagar outro valor</DropdownMenuItem>}
            <DropdownMenuItem className="min-h-12 rounded-xl px-3 text-[15px]" onSelect={() => setHistorico(true)}>Ver histórico</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </CabecalhoDetalhe>

      <section aria-label="Resumo da dívida" className="px-0.5">
        <p className="text-[15px] text-muted-foreground">{quitada ? "Tudo pago" : "Falta pagar"}</p>
        <ValorGrande centavos={quitada ? d.valorOriginalCentavos : d.saldoRestanteCentavos} oculto={oculto} className="text-[2.5rem] leading-tight" classeCifra="text-2xl text-muted-foreground" />
        {d.parcelasTotal > 1 && <TracosParcelas total={d.parcelasTotal} pagas={d.parcelasPagas} className="mt-3 h-3" />}
        <p className={cn("mt-2 text-sm", folhas.length || quitada ? "text-muted-foreground" : TOM_PRAZO[prazo.tom])}>
          {quitada ? (d.parcelasTotal > 1 ? `As ${d.parcelasTotal} parcelas foram pagas.` : "Dívida quitada.")
            : !folhas.length ? `${prazo.texto}.`
              : `${d.parcelasPagas} ${d.parcelasPagas === 1 ? "paga" : "pagas"}, ${abertas} pela frente.${fim ? ` Termina em ${nomeDoMes(fim)} de ${fim.slice(0, 4)}.` : ""}`}
        </p>
      </section>

      {folhas.length > 0 && (
        <>
          {escondidas > 0 && (
            <button type="button" onClick={() => setVerTodas(true)} className="mt-2 min-h-12 px-0.5 text-[15px] font-semibold text-primary focus-visible:outline-2 focus-visible:outline-ring">
              Ver {escondidas === 1 ? "a parcela anterior" : `as ${escondidas} primeiras`}
            </button>
          )}
          <ol aria-label="Parcelas" className={cn("grid gap-2", escondidas === 0 && "mt-4")}>
            {folhas.slice(escondidas).map(folha => (
              <FolhaDoCarne key={folha.numero} folha={folha} total={d.parcelasTotal} hoje={hoje} valor={valor} dividaId={d.id}
                novoCarimbo={folha.estado === "paga" && !jaCarimbadas.current.has(folha.numero)} onPagar={() => onPagar(false)} />
            ))}
          </ol>
        </>
      )}

      {!quitada && (
        <RodapeAcao>
          {folhas.length > 0 ? (
            <Button type="button" variant="outline" data-testid={`debt-settle-${d.id}`} className="gm-toque-principal w-full bg-card font-semibold" onClick={() => onPagar(true)}><CheckCheck className="size-5" />Quitar tudo que falta</Button>
          ) : (
            <Button type="button" data-testid={`debt-partial-${d.id}`} className="gm-toque-principal w-full font-semibold" onClick={() => onPagar(false)}>Pagar</Button>
          )}
        </RodapeAcao>
      )}

      <Folha aberta={historico} onFechar={() => setHistorico(false)} titulo="Histórico" descricao="Dados da dívida e pagamentos registrados.">
        <dl className="mt-3 grid gap-2 text-[15px]">
          {[["Valor original", valor(d.valorOriginalCentavos)], ["Já pagou", valor(d.valorPagoCentavos)], ["Categoria", d.categoriaNome], ...(d.observacao ? [["Observação", d.observacao]] : [])].map(([rotulo, texto]) => (
            <div key={rotulo} className="flex justify-between gap-4"><dt className="text-muted-foreground">{rotulo}</dt><dd className="min-w-0 text-right font-semibold [overflow-wrap:anywhere]">{texto}</dd></div>
          ))}
        </dl>
        <ul className={cn(CARTAO, "mt-4 divide-y divide-border")}>
          {[...d.historico].reverse().map(h => (
            <li key={h.id} className="flex items-start justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="text-[15px] font-semibold">{h.tipo === "QUITACAO" ? "Quitação" : h.tipo === "PAGAMENTO_PARCIAL" ? "Pagamento" : "Dívida registrada"}</p>
                <p className="text-sm text-muted-foreground">{[formatarDataBR(h.dataPagamento), h.formaPagamento && rotuloMeioPagamento(h.formaPagamento), h.carteiraNome].filter(Boolean).join(" · ")}</p>
                {h.observacao && <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{h.observacao}</p>}
                {h.documentoId && <p className="text-sm font-semibold text-primary">Com comprovante</p>}
              </div>
              <p className="shrink-0 text-[15px] font-semibold tabular-nums">{valor(h.valorCentavos)}</p>
            </li>
          ))}
        </ul>
      </Folha>
    </>
  )
}

function FolhaDoCarne({ folha, total, hoje, valor, dividaId, novoCarimbo, onPagar }: {
  folha: FolhaCarne
  total: number
  hoje: string
  valor: (centavos: string) => string
  dividaId: string
  novoCarimbo: boolean
  onPagar: () => void
}) {
  const proxima = folha.estado === "proxima"
  const paga = folha.estado === "paga"
  const prazo = folha.dia && !paga ? prazoPagamento(folha.dia, hoje) : null
  const data = folha.dia ? formatarDataBR(folha.dia).slice(0, folha.dia.slice(0, 4) === hoje.slice(0, 4) || proxima ? 5 : 10) : ""
  return (
    <li className={cn("flex items-stretch border bg-card", proxima ? "min-h-24 rounded-2xl border-primary" : "min-h-16 rounded-xl border-border", paga && "text-muted-foreground")}>
      <span className="grid w-16 shrink-0 place-content-center border-r-2 border-dashed border-border text-center text-xs leading-tight">
        <span className={cn("font-display font-semibold", proxima ? "text-2xl" : "text-xl")}>{folha.numero}</span>
        <span>de {total}</span>
      </span>
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-2 px-3.5 py-2.5">
        <span className="min-w-0 flex-[1_1_8rem]">
          <span className={cn("block font-semibold tabular-nums", proxima ? "font-display text-xl" : "text-[15px]")}>{valor(folha.valorCentavos)}</span>
          <span className={cn("block text-sm", prazo?.tom === "atraso" ? TOM_PRAZO.atraso : "text-muted-foreground")}>
            {paga ? (data ? `Paga em ${data}` : "Paga") : proxima && prazo ? prazo.texto : prazo?.tom === "atraso" ? `Venceu ${data}` : `Vence ${data}`}
          </span>
        </span>
        {paga && <span aria-hidden="true" className={cn("shrink-0 -rotate-[7deg] rounded-lg border-2 border-primary px-3 py-0.5 text-sm font-bold text-primary", novoCarimbo && "gm-carimbo")}>Paga</span>}
        {proxima && <Button type="button" data-testid={`debt-partial-${dividaId}`} className="gm-toque shrink-0 px-6 font-semibold" onClick={onPagar}>Pagar</Button>}
      </span>
    </li>
  )
}
