"use client"

import * as React from "react"
import { BarChart3, Download, LoaderCircle } from "lucide-react"
import { cn } from "@/lib/utils"
import type { ConsultaFinanceiraSnapshot } from "@/lib/gestor-money/contracts"
import type { GestorMoneyGateway } from "@/lib/gestor-money/gateway"
import { formatarCentavosBRL, formatarDataBR, hojeSaoPaulo, parseBigIntCentavos } from "@/lib/gestor-money/money"
import { gerarCsvRelatorio, projetarRelatorioFinanceiro, seriePorMes, type SerieRelatorioPonto } from "@/lib/gestor-money/reports"
import { nomeDoMes, periodoDoMes } from "@/lib/gestor-money/transactions"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { baixarPlanilha } from "./arquivos"
import { Campo, CARTAO, Erro, Fichas, Recolhido, Secao, TituloTela } from "./pecas"
import { CaixaSelecao, VALOR_OCULTO, ValorGrande } from "./shared"
import { seletorDoPerfil } from "./TransactionSheet"

type Periodo = "mes" | "trimestre" | "ano" | "livre"
const PERIODOS: Array<{ valor: Periodo; rotulo: string }> = [
  { valor: "mes", rotulo: "Este mês" }, { valor: "trimestre", rotulo: "3 meses" }, { valor: "ano", rotulo: "Este ano" }, { valor: "livre", rotulo: "Escolher" },
]
const ZERO = BigInt(0)
const maiuscula = (texto: string) => texto[0].toUpperCase() + texto.slice(1)

export function ReportsView({ snapshot, gateway, oculto = false, podeBaixarPlanilha = true }: {
  snapshot: ConsultaFinanceiraSnapshot
  gateway: GestorMoneyGateway
  oculto?: boolean
  podeBaixarPlanilha?: boolean
}) {
  const hoje = hojeSaoPaulo(new Date(snapshot.asOf))
  const mesAtual = hoje.slice(0, 7)
  const [periodo, setPeriodo] = React.useState<Periodo>("mes")
  const [livre, setLivre] = React.useState({ dataInicio: periodoDoMes(mesAtual, -1).dataInicio, dataFim: hoje })
  const [carteiraId, setCarteiraId] = React.useState("todas")
  const [categoriaId, setCategoriaId] = React.useState("todas")
  const valor = (centavos: string) => oculto ? VALOR_OCULTO : formatarCentavosBRL(centavos)

  const { dataInicio, dataFim } = periodo === "livre" ? livre
    : { dataInicio: periodo === "mes" ? `${mesAtual}-01` : periodo === "ano" ? `${hoje.slice(0, 4)}-01-01` : periodoDoMes(mesAtual, -2).dataInicio, dataFim: hoje }
  const invertido = dataInicio > dataFim
  const { dados, falhou, tentarDeNovo } = useSnapshotDoPeriodo(snapshot, gateway, periodo === "mes" ? null : { dataInicio, dataFim })

  const relatorio = React.useMemo(
    () => dados && projetarRelatorioFinanceiro(dados, { granularidade: "semanal", dataInicio, dataFim, carteiraId, categoriaId }),
    [dados, dataInicio, dataFim, carteiraId, categoriaId],
  )
  const filtrado = carteiraId !== "todas" || categoriaId !== "todas"
  // "Este mês" mostra os últimos seis meses para comparar; os outros períodos, só o que foi pedido.
  const serie = React.useMemo<SerieRelatorioPonto[]>(() => {
    if (!relatorio) return []
    if (periodo === "mes" && !filtrado) return snapshot.evolucaoMensal.map(p => ({ ...p, chave: p.mes, quantidade: 0 }))
    const meses = seriePorMes(relatorio)
    return meses.length > 1 ? meses : relatorio.serieTemporal
  }, [relatorio, periodo, filtrado, snapshot.evolucaoMensal])

  const sobra = relatorio ? parseBigIntCentavos(relatorio.resultadoCentavos) : ZERO
  const onde = periodo === "mes" ? `em ${nomeDoMes(hoje)}` : periodo === "trimestre" ? "em 3 meses" : periodo === "ano" ? `em ${hoje.slice(0, 4)}` : "no período"

  return (
    <div className="gm-toque mx-auto min-w-0 max-w-3xl lg:max-w-5xl" data-testid="gestor-money-relatorios">
      <TituloTela titulo="Relatórios" {...(podeBaixarPlanilha ? { acao: "Planilha", icone: Download } : {})} disabled={!relatorio?.quantidadeRegistros}
        onAcao={() => { if (dados && relatorio) baixarPlanilha(`gestor-money-${dataInicio}-a-${dataFim}.csv`, gerarCsvRelatorio(dados, relatorio)) }} />

      <Fichas rotulo="Período" visivel={false} rolar opcoes={PERIODOS} valor={periodo} onMudar={setPeriodo} />
      {periodo === "livre" && (
        <div className="mt-3 grid max-w-md grid-cols-2 gap-3">
          <Campo rotulo="De">{id => <Input id={id} type="date" max={hoje} value={livre.dataInicio} onChange={e => { if (e.target.value) setLivre({ ...livre, dataInicio: e.target.value }) }} className="bg-card dark:bg-card" />}</Campo>
          <Campo rotulo="Até">{id => <Input id={id} type="date" max={hoje} value={livre.dataFim} onChange={e => { if (e.target.value) setLivre({ ...livre, dataFim: e.target.value }) }} className="bg-card dark:bg-card" />}</Campo>
        </div>
      )}

      {invertido ? <div className="mt-4"><Erro>O primeiro dia precisa vir antes do último.</Erro></div>
        : falhou ? (
          <div className="mt-4 grid gap-3">
            <Erro>Não foi possível buscar este período agora.</Erro>
            <Button type="button" variant="outline" className="bg-card font-semibold" onClick={tentarDeNovo}>Tentar de novo</Button>
          </div>
        ) : !relatorio ? (
          <p role="status" className="flex items-center justify-center gap-2 py-16 text-[15px] text-muted-foreground"><LoaderCircle aria-hidden="true" className="size-5 motion-safe:animate-spin" />Somando os lançamentos…</p>
        ) : (
          <div className="mt-4 lg:grid lg:grid-cols-2 lg:items-start lg:gap-8">
            <div className="min-w-0">
              <section aria-label="Resultado do período" className="px-0.5">
                <p className="text-[15px] text-muted-foreground">{sobra < ZERO ? "Faltou" : "Sobrou"} {onde}</p>
                <ValorGrande centavos={(sobra < ZERO ? -sobra : sobra).toString()} oculto={oculto} className="text-[2.75rem] leading-tight" classeCifra="text-2xl text-muted-foreground" />
                <p className="text-[15px]">Entrou <strong className="font-semibold tabular-nums">{valor(relatorio.totalReceitasCentavos)}</strong>, saiu <strong className="font-semibold tabular-nums">{valor(relatorio.totalDespesasCentavos)}</strong></p>
              </section>
              {serie.length > 1 && <EntrouESaiu key={`${periodo}:${serie[0].chave}:${serie.length}`} serie={serie} valor={valor} />}
              <Recolhido rotulo={filtrado ? "Filtro ligado" : "Filtrar por conta ou categoria"} aberto={filtrado}>
                <div className="grid grid-cols-2 gap-3 pb-2">
                  <Campo rotulo="Conta">{id => <CaixaSelecao id={id} value={carteiraId} onChange={e => setCarteiraId(e.target.value)}><option value="todas">Todas</option>{snapshot.contas.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}</CaixaSelecao>}</Campo>
                  <Campo rotulo="Categoria">{id => <CaixaSelecao id={id} value={categoriaId} onChange={e => setCategoriaId(e.target.value)}><option value="todas">Todas</option>{snapshot.categorias.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}</CaixaSelecao>}</Campo>
                </div>
              </Recolhido>
            </div>

            <div className="min-w-0">
              {relatorio.quantidadeRegistros === 0 ? (
                <div className={cn(CARTAO, "flex items-center gap-3 py-6 text-[15px] text-muted-foreground")}><BarChart3 aria-hidden="true" className="size-6 shrink-0" />Nenhum lançamento neste período.</div>
              ) : (
                <>
                  <PorCategoria titulo="Para onde foi" primeira valor={valor} linhas={relatorio.porCategoria.map(c => ({ id: c.categoriaId ?? c.categoria, nome: c.categoria, centavos: c.despesaCentavos }))} />
                  <PorCategoria titulo="De onde veio" valor={valor} linhas={relatorio.porCategoria.map(c => ({ id: c.categoriaId ?? c.categoria, nome: c.categoria, centavos: c.receitaCentavos }))} />
                  <Secao titulo="Por conta">
                    <ul className={cn(CARTAO, "divide-y divide-border")}>
                      {relatorio.porConta.filter(c => c.quantidade > 0).map(c => (
                        <li key={c.carteiraId} className="py-3">
                          <p className="text-[15px] font-semibold [overflow-wrap:anywhere]">{c.nome}</p>
                          <p className="mt-0.5 flex flex-wrap gap-x-4 text-sm tabular-nums text-muted-foreground"><span>Entrou {valor(c.entradasCentavos)}</span><span>Saiu {valor(c.saidasCentavos)}</span></p>
                        </li>
                      ))}
                    </ul>
                  </Secao>
                </>
              )}
              {periodo === "mes" && !filtrado && <Comparacao snapshot={snapshot} hoje={hoje} valor={valor} />}
            </div>
          </div>
        )}
    </div>
  )
}

/** O retrato inicial cobre só o mês; os outros períodos são buscados quando a pessoa escolhe. */
function useSnapshotDoPeriodo(snapshot: ConsultaFinanceiraSnapshot, gateway: GestorMoneyGateway, intervalo: { dataInicio: string; dataFim: string } | null) {
  const [resposta, setResposta] = React.useState<{ chave: string; dados: ConsultaFinanceiraSnapshot | null } | null>(null)
  const [tentativa, setTentativa] = React.useState(0)
  const { dataInicio, dataFim } = intervalo ?? {}
  const chave = `${snapshot.perfil.perfilId}|${snapshot.asOf}|${dataInicio}|${dataFim}|${tentativa}`
  React.useEffect(() => {
    if (!dataInicio || !dataFim || dataInicio > dataFim) return
    let ativo = true
    gateway.obterSnapshot(seletorDoPerfil(snapshot), { dataInicio, dataFim })
      .catch(() => null)
      .then(dados => { if (ativo) setResposta({ chave, dados }) })
    return () => { ativo = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a chave já resume perfil, retrato e datas
  }, [chave, gateway])
  if (!intervalo) return { dados: snapshot, falhou: false, tentarDeNovo: () => undefined }
  const atual = resposta?.chave === chave ? resposta : null
  return { dados: atual?.dados ?? null, falhou: Boolean(atual && !atual.dados), tentarDeNovo: () => setTentativa(n => n + 1) }
}

/** Entrou e saiu lado a lado. Tocar numa coluna mostra os valores dela. */
function EntrouESaiu({ serie, valor }: { serie: SerieRelatorioPonto[]; valor: (centavos: string) => string }) {
  const [escolhido, setEscolhido] = React.useState(serie[serie.length - 1].chave)
  const reais = (centavos: string) => Number(parseBigIntCentavos(centavos)) / 100
  const maior = Math.max(...serie.flatMap(p => [reais(p.receitaCentavos), reais(p.despesaCentavos)]), 1)
  const atual = serie.find(p => p.chave === escolhido) ?? serie[serie.length - 1]
  const porMes = atual.chave.length === 7
  const curto = (p: SerieRelatorioPonto) => porMes ? nomeDoMes(p.chave).slice(0, 3) : formatarDataBR(p.chave).slice(0, 5)
  const longo = (p: SerieRelatorioPonto) => porMes ? maiuscula(nomeDoMes(p.chave)) : `Semana de ${formatarDataBR(p.chave).slice(0, 5)}`
  const altura = (centavos: string) => ({ height: `${Math.max(2, reais(centavos) / maior * 100)}%` })
  return (
    <section aria-label="Entrou e saiu" className={cn(CARTAO, "mt-3.5 pb-3 pt-3.5")}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm" aria-live="polite">
        <p className="font-semibold">{longo(atual)}</p>
        <p className="flex flex-wrap gap-x-4 tabular-nums">
          <span className="flex items-center gap-1.5"><span aria-hidden="true" className="size-2.5 rounded-[3px] bg-(--gm-entrou)" />Entrou {valor(atual.receitaCentavos)}</span>
          <span className="flex items-center gap-1.5"><span aria-hidden="true" className="size-2.5 rounded-[3px] bg-(--gm-ambar)" />Saiu {valor(atual.despesaCentavos)}</span>
        </p>
      </div>
      <div role="group" aria-label="Escolha uma coluna para ver os valores" className="mt-3 flex">
        {serie.map(p => {
          const ativo = p.chave === atual.chave
          return (
            <button key={p.chave} type="button" aria-pressed={ativo} aria-label={`${longo(p)}: entrou ${valor(p.receitaCentavos)}, saiu ${valor(p.despesaCentavos)}`} onClick={() => setEscolhido(p.chave)}
              className={cn("group min-w-0 flex-1 text-center text-[13px] text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring", serie.length > 8 && "text-[11px]")}>
              <span className={cn("mx-auto flex h-36 max-w-14 items-end justify-center gap-0.5 rounded-t-lg border-b border-border px-1", ativo && "bg-muted")}>
                <span className="w-4 rounded-t-[4px] bg-(--gm-entrou)" style={altura(p.receitaCentavos)} />
                <span className="w-4 rounded-t-[4px] bg-(--gm-ambar)" style={altura(p.despesaCentavos)} />
              </span>
              <span className={cn("mt-1.5 block truncate", ativo && "font-bold text-foreground")}>{curto(p)}</span>
            </button>
          )
        })}
      </div>
    </section>
  )
}

function PorCategoria({ titulo, linhas, valor, primeira }: { titulo: string; linhas: Array<{ id: string; nome: string; centavos: string }>; valor: (centavos: string) => string; primeira?: boolean }) {
  const comValor = linhas.filter(l => parseBigIntCentavos(l.centavos) > ZERO).sort((a, b) => Number(parseBigIntCentavos(b.centavos) - parseBigIntCentavos(a.centavos)))
  if (!comValor.length) return null
  const maior = Number(parseBigIntCentavos(comValor[0].centavos))
  const lista = (itens: typeof comValor) => (
    <ul className={cn(CARTAO, "grid gap-3.5 py-3.5")}>
      {itens.map(l => (
        <li key={l.id}>
          <p className="flex justify-between gap-3 text-[15px]"><span className="min-w-0 [overflow-wrap:anywhere]">{l.nome}</span><span className="shrink-0 font-semibold tabular-nums">{valor(l.centavos)}</span></p>
          <span aria-hidden="true" className="mt-1.5 block h-2.5 rounded-r-full bg-muted"><span className="block h-full rounded-r-full bg-primary" style={{ width: `${Math.max(1.5, Number(parseBigIntCentavos(l.centavos)) / maior * 100)}%` }} /></span>
        </li>
      ))}
    </ul>
  )
  return (
    <Secao titulo={titulo} primeira={primeira}>
      {lista(comValor.slice(0, 6))}
      {comValor.length > 6 && <Recolhido rotulo={`Mais ${comValor.length - 6}`}>{lista(comValor.slice(6))}</Recolhido>}
    </Secao>
  )
}

function Comparacao({ snapshot, hoje, valor }: { snapshot: ConsultaFinanceiraSnapshot; hoje: string; valor: (centavos: string) => string }) {
  const c = snapshot.comparativos
  const sobra = (entrou: string, saiu: string) => (parseBigIntCentavos(entrou) - parseBigIntCentavos(saiu)).toString()
  if (c.receitaMesAnteriorCentavos === "0" && c.despesaMesAnteriorCentavos === "0") return null
  const anterior = nomeDoMes(periodoDoMes(hoje.slice(0, 7), -1).dataInicio)
  const linhas = [
    ["Entrou", c.receitaMesAtualCentavos, c.receitaMesAnteriorCentavos],
    ["Saiu", c.despesaMesAtualCentavos, c.despesaMesAnteriorCentavos],
    ["Sobrou", sobra(c.receitaMesAtualCentavos, c.despesaMesAtualCentavos), sobra(c.receitaMesAnteriorCentavos, c.despesaMesAnteriorCentavos)],
  ]
  return (
    <Secao titulo={`Comparado com ${anterior}`}>
      <table className={cn(CARTAO, "block py-1 text-[15px]")}>
        <tbody className="grid divide-y divide-border">
          <tr className="grid grid-cols-[1fr_1.3fr_1.3fr] gap-2 py-2.5 text-right text-sm text-muted-foreground"><td /><th scope="col" className="font-medium">Até hoje</th><th scope="col" className="font-medium">{maiuscula(anterior)} inteiro</th></tr>
          {linhas.map(([rotulo, atual, antes]) => (
            <tr key={rotulo} className="grid grid-cols-[1fr_1.3fr_1.3fr] gap-2 py-2.5 text-right tabular-nums"><th scope="row" className="text-left text-[15px] font-medium">{rotulo}</th><td className="font-semibold">{valor(atual)}</td><td className="text-muted-foreground">{valor(antes)}</td></tr>
          ))}
        </tbody>
      </table>
    </Secao>
  )
}
