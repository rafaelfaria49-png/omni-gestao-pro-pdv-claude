"use client"

import * as React from "react"
import { cn } from "@/lib/utils"
import type { ConsultaFinanceiraSnapshot } from "@/lib/gestor-money/contracts"
import { formatarCentavosBRL, hojeSaoPaulo, parseBigIntCentavos } from "@/lib/gestor-money/money"
import { previsaoDosMeses, type ItemPrevisto } from "@/lib/gestor-money/previsao"
import { diaCurto, nomeDoMes, rotuloDia } from "@/lib/gestor-money/transactions"
import { CARTAO, Secao, Segmentos, TituloTela } from "./pecas"
import { VALOR_OCULTO, ValorGrande } from "./shared"

const maiuscula = (texto: string) => texto[0].toUpperCase() + texto.slice(1)

/** Quanto deve sobrar no fim do mês, com o que já está marcado, e a lista do que foi contado. */
export function PrevisaoView({ snapshot, oculto = false, onContasFixas }: {
  snapshot: ConsultaFinanceiraSnapshot
  oculto?: boolean
  onContasFixas: () => void
}) {
  const { meses, atrasadoReceberCentavos } = React.useMemo(() => previsaoDosMeses(snapshot), [snapshot])
  const [mes, setMes] = React.useState(meses[0].mes)
  const hoje = hojeSaoPaulo(new Date(snapshot.asOf))
  const p = meses.find(m => m.mes === mes) ?? meses[0]
  const atual = p === meses[0]
  const nome = nomeDoMes(`${p.mes}-01`)
  const valor = (centavos: string) => oculto ? VALOR_OCULTO : formatarCentavosBRL(centavos)
  const negativo = p.sobraCentavos.startsWith("-")
  const conta = [
    [atual ? "Saldo de hoje" : `Começa ${nome} com`, p.comecaCentavos, ""],
    ["Entra", p.entraCentavos, "+"],
    ["Sai", p.saiCentavos, "−"],
  ]

  const lista = (itens: ItemPrevisto[]) => (
    <ul className={cn(CARTAO, "divide-y divide-border")}>
      {itens.map(item => (
        <li key={item.id} className="flex min-h-14 items-center justify-between gap-3 py-2.5">
          <span className="min-w-0">
            <span className="block text-[15px] font-semibold leading-snug [overflow-wrap:anywhere]">{item.titulo}</span>
            <span className={cn("block text-sm", item.atrasado ? "font-semibold text-(--gm-atraso-texto)" : "text-muted-foreground")}>
              {item.atrasado ? `Venceu em ${diaCurto(item.dia)}` : rotuloDia(item.dia, hoje)}{item.previsto && ", valor previsto"}
            </span>
          </span>
          <span className="shrink-0 text-[15px] font-semibold tabular-nums">{valor(item.valorCentavos)}</span>
        </li>
      ))}
    </ul>
  )

  return (
    <div className="mx-auto min-w-0 max-w-3xl" data-testid="gestor-money-previsao">
      <TituloTela titulo="Previsão" />
      <Segmentos rotulo="Mês da previsão" valor={p.mes} onMudar={setMes} opcoes={meses.map(m => ({ valor: m.mes, rotulo: maiuscula(nomeDoMes(`${m.mes}-01`)) }))} />

      <section aria-label={`Previsão de ${nome}`} className="mt-3 rounded-[1.25rem] border border-border bg-card px-4 pb-4 pt-3.5">
        <p className="text-[15px] text-muted-foreground">{negativo ? `Falta no fim de ${nome}` : `Sobra no fim de ${nome}`}</p>
        <div data-testid="previsao-sobra" className={cn(negativo && !oculto && "text-(--gm-atraso-texto)")}>
          <ValorGrande centavos={p.sobraCentavos.replace("-", "")} oculto={oculto} className="text-[2.5rem] leading-tight" classeCifra={cn("text-2xl", !negativo && "text-muted-foreground")} />
        </div>
        <dl className="mt-3 grid gap-2 text-[15px]">
          {conta.map(([rotulo, centavos, sinal]) => (
            <div key={rotulo} className="flex justify-between gap-4">
              <dt className="text-muted-foreground">{rotulo}</dt>
              <dd className="font-semibold tabular-nums">{oculto ? VALOR_OCULTO : `${sinal && centavos !== "0" ? `${sinal} ` : ""}${formatarCentavosBRL(centavos)}`}</dd>
            </div>
          ))}
        </dl>
      </section>

      {p.falta && (
        <p role="status" data-testid="previsao-falta" className="mt-3 rounded-2xl bg-(--gm-aviso) px-4 py-3 text-[15px] text-(--gm-aviso-texto)">
          <strong className="font-semibold">{p.falta.dia === hoje ? "Hoje" : `No dia ${Number(p.falta.dia.slice(8, 10))}`} o saldo não cobre as contas.</strong>{" "}
          {oculto ? "Veja a lista abaixo." : `Faltam ${formatarCentavosBRL(p.falta.centavos)}.`}
        </p>
      )}

      {p.costume && !oculto && (
        <section aria-label="Se o mês for como os últimos" className="mt-3 rounded-[1.25rem] border border-dashed border-border px-4 py-3.5" data-testid="previsao-costume">
          <p className="text-[15px]">Se {nome} for parecido com os últimos meses, termina com{" "}
            <strong className={cn("whitespace-nowrap font-semibold tabular-nums", p.costume.sobraCentavos.startsWith("-") && "text-(--gm-atraso-texto)")}>{formatarCentavosBRL(p.costume.sobraCentavos)}</strong>.</p>
          <p className="mt-1 text-sm text-muted-foreground">Estimativa: soma {snapshot.perfil.tipo === "EMPRESA" ? "as vendas e os gastos" : "o que costuma entrar e os gastos"} do dia a dia, que ainda não estão marcados.</p>
        </section>
      )}

      <Secao titulo="O que sai" lado={p.saidas.length ? undefined : "Nada marcado"} acao={p.saidas.length ? "Contas fixas" : undefined} onAcao={onContasFixas}>
        {p.saidas.length ? lista(p.saidas) : <p className={cn(CARTAO, "py-4 text-[15px] text-muted-foreground")}>Nenhuma conta para {nome}. <button type="button" onClick={onContasFixas} className="min-h-11 font-semibold text-primary focus-visible:outline-2 focus-visible:outline-ring">Cadastrar contas fixas</button></p>}
      </Secao>
      {(p.entradas.length > 0 || parseBigIntCentavos(atrasadoReceberCentavos) > BigInt(0)) && (
        <Secao titulo="O que entra">
          {p.entradas.length > 0 && lista(p.entradas)}
          {atual && parseBigIntCentavos(atrasadoReceberCentavos) > BigInt(0) && (
            <p className="mt-2.5 px-1 text-sm text-muted-foreground">Há {valor(atrasadoReceberCentavos)} atrasados para receber. Não entraram na conta, porque podem não vir.</p>
          )}
        </Secao>
      )}
    </div>
  )
}
