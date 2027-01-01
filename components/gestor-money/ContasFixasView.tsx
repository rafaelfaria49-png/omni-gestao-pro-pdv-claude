"use client"

import * as React from "react"
import { CalendarSync, Check, Loader2, Plus } from "lucide-react"
import { cn } from "@/lib/utils"
import type { ConsultaFinanceiraSnapshot, ContaFixaResumo, OperacaoFeedback } from "@/lib/gestor-money/contracts"
import type { GestorMoneyGateway } from "@/lib/gestor-money/gateway"
import { formatarCentavosBRL, formatarDataBR, hojeSaoPaulo, parseBigIntCentavos, parseBRLParaCentavos, somarCentavos } from "@/lib/gestor-money/money"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Campo, CARTAO, Erro, Fichas, Folha, Linha, Recolhido, Segmentos, TituloTela } from "./pecas"
import { centavosParaTexto } from "./QuickEntrySheet"
import { CaixaSelecao, CategoryIcon, EmptyStateCard, VALOR_OCULTO, ValorGrande } from "./shared"
import { seletorDoPerfil } from "./TransactionSheet"

type Natureza = ContaFixaResumo["natureza"]
const NATUREZAS = [{ valor: "PAGAR", rotulo: "Para pagar" }, { valor: "RECEBER", rotulo: "Para receber" }] as const
const FREQUENCIAS = [{ valor: "MENSAL", rotulo: "Todo mês" }, { valor: "SEMANAL", rotulo: "Toda semana" }, { valor: "ANUAL", rotulo: "Todo ano" }] as const
const ENTRADA = "bg-card dark:bg-card"
const DIAS_DA_SEMANA = ["Todo domingo", "Toda segunda", "Toda terça", "Toda quarta", "Toda quinta", "Toda sexta", "Todo sábado"]

/** "Todo dia 10", "Toda segunda", "Todo ano em 10/03". */
export function rotuloRepeticao({ frequencia, dia, proximoEm }: Pick<ContaFixaResumo, "frequencia" | "dia" | "proximoEm">) {
  if (frequencia === "SEMANAL") return DIAS_DA_SEMANA[new Date(`${proximoEm}T00:00:00Z`).getUTCDay()]
  return frequencia === "ANUAL" ? `Todo ano em ${formatarDataBR(proximoEm).slice(0, 5)}` : `Todo dia ${dia}`
}

/** Quanto a conta pesa num mês comum: a semanal entra 52 vezes no ano; a anual, uma. */
function pesoMensal({ frequencia, valorCentavos }: ContaFixaResumo) {
  const valor = parseBigIntCentavos(valorCentavos)
  return (frequencia === "SEMANAL" ? valor * BigInt(52) / BigInt(12) : frequencia === "ANUAL" ? valor / BigInt(12) : valor).toString()
}

export function ContasFixasView({ snapshot, gateway, oculto = false, onMutationSuccess }: {
  snapshot: ConsultaFinanceiraSnapshot
  gateway: GestorMoneyGateway
  oculto?: boolean
  onMutationSuccess: (feedback: OperacaoFeedback) => Promise<void> | void
}) {
  const [natureza, setNatureza] = React.useState<Natureza>("PAGAR")
  const [nova, setNova] = React.useState(false)
  const [abertaId, setAbertaId] = React.useState<string | null>(null)
  const daNatureza = snapshot.contasFixas.filter(c => c.natureza === natureza)
  const ligadas = daNatureza.filter(c => c.ativo), desligadas = daNatureza.filter(c => !c.ativo)
  const aberta = snapshot.contasFixas.find(c => c.id === abertaId)
  const ultima = React.useRef(aberta)
  if (aberta) ultima.current = aberta
  const icones = new Map(snapshot.categorias.map(c => [c.id, c.icone]))
  const pronto = async (feedback: OperacaoFeedback) => { setNova(false); setAbertaId(null); await onMutationSuccess(feedback) }

  const linha = (c: ContaFixaResumo) => (
    <li key={c.id} className={cn(!c.ativo && "opacity-70")}>
      <Linha testid={`conta-fixa-${c.id}`} icone={<CategoryIcon name={c.categoriaId ? icones.get(c.categoriaId) : undefined} />} titulo={c.descricao} onClick={() => setAbertaId(c.id)}
        detalhe={[rotuloRepeticao(c), c.fimEm && c.ativo ? `até ${formatarDataBR(c.fimEm)}` : ""].filter(Boolean).join(", ")}
        valor={oculto ? VALOR_OCULTO : <>{c.valorVaria && <span className="block text-xs font-normal text-muted-foreground">cerca de</span>}{formatarCentavosBRL(c.valorCentavos)}</>} />
    </li>
  )

  return (
    <div className="gm-toque mx-auto min-w-0 max-w-3xl" data-testid="gestor-money-contas-fixas">
      <TituloTela titulo="Contas fixas" acao="Nova" icone={Plus} testid="btn-nova-conta-fixa" onAcao={() => setNova(true)} />
      <Segmentos rotulo="Tipo de conta fixa" opcoes={NATUREZAS} valor={natureza} onMudar={setNatureza} />

      {daNatureza.length === 0 ? (
        <div className="mt-4">
          <EmptyStateCard icon={<CalendarSync className="size-5" />} title={natureza === "PAGAR" ? "Nenhuma conta fixa" : "Nenhum recebimento fixo"}
            description={natureza === "PAGAR" ? "Aluguel, internet, luz: cadastre uma vez e a conta entra sozinha na lista todo mês." : "Salário, aluguel ou contrato: cadastre uma vez e ele entra sozinho na lista todo mês."}
            actionLabel="Cadastrar" onAction={() => setNova(true)} />
        </div>
      ) : (
        <>
          {ligadas.length > 0 && (
            <section aria-label="Total das contas fixas" className="mt-4 px-0.5">
              <p className="text-[15px] text-muted-foreground">{natureza === "PAGAR" ? "Sai por mês" : "Entra por mês"}</p>
              <ValorGrande centavos={somarCentavos(ligadas.map(pesoMensal))} oculto={oculto} className="text-[2.5rem] leading-tight" classeCifra="text-2xl text-muted-foreground" />
            </section>
          )}
          {ligadas.length > 0 && <ul aria-label="Contas fixas" className={cn(CARTAO, "mt-3 divide-y divide-border")}>{ligadas.map(linha)}</ul>}
          <p className="mt-2.5 px-1 text-sm text-muted-foreground">Cada uma entra em “{natureza === "PAGAR" ? "Contas a pagar" : "A receber"}” um mês antes de vencer.</p>
          {desligadas.length > 0 && (
            <Recolhido rotulo={desligadas.length === 1 ? "1 desligada" : `${desligadas.length} desligadas`} aberto={ligadas.length === 0}>
              <ul className={cn(CARTAO, "divide-y divide-border")}>{desligadas.map(linha)}</ul>
            </Recolhido>
          )}
        </>
      )}

      <Folha aberta={nova} onFechar={() => setNova(false)} titulo="Nova conta fixa" descricao="Nome, valor e de quanto em quanto tempo ela se repete." testid="dialog-nova-conta-fixa">
        <Formulario naturezaInicial={natureza} snapshot={snapshot} gateway={gateway} onPronto={async feedback => pronto(feedback)} />
      </Folha>
      <Folha aberta={Boolean(aberta)} onFechar={() => setAbertaId(null)} titulo={(aberta ?? ultima.current)?.descricao ?? "Conta fixa"} descricao="Mudar ou desligar esta conta fixa." testid="dialog-conta-fixa">
        {(aberta ?? ultima.current) && <Detalhe key={(aberta ?? ultima.current)!.id} conta={(aberta ?? ultima.current)!} snapshot={snapshot} gateway={gateway} onPronto={pronto} />}
      </Folha>
    </div>
  )
}

function Detalhe({ conta, snapshot, gateway, onPronto }: {
  conta: ContaFixaResumo
  snapshot: ConsultaFinanceiraSnapshot
  gateway: GestorMoneyGateway
  onPronto: (feedback: OperacaoFeedback) => Promise<void>
}) {
  const [desligando, setDesligando] = React.useState(false)
  const [enviando, setEnviando] = React.useState(false)
  const [erro, setErro] = React.useState<string | null>(null)
  const naLista = [...snapshot.dividas, ...snapshot.receber].filter(t => t.contaFixa?.id === conta.id && t.podeCancelar && t.vencimento >= hojeSaoPaulo(new Date(snapshot.asOf))).length

  const alternar = async (ativo: boolean, cancelarAbertas = false) => {
    setErro(null)
    setEnviando(true)
    try {
      await onPronto(await gateway.alternarContaFixa(seletorDoPerfil(snapshot), { id: conta.id, ativo, cancelarAbertas }))
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : "Não foi possível mudar a conta fixa.")
    } finally {
      setEnviando(false)
    }
  }

  if (!conta.ativo) return (
    <div className="mt-3 grid gap-3">
      <p className="text-[15px] text-muted-foreground">Está desligada: nenhuma conta nova entra na lista. O que já foi pago continua no histórico.</p>
      {erro && <Erro>{erro}</Erro>}
      <Button type="button" disabled={enviando} className="gm-toque-principal w-full font-semibold" onClick={() => void alternar(true)}>{enviando && <Loader2 className="size-5 motion-safe:animate-spin" />}Ligar de novo</Button>
    </div>
  )
  if (desligando) return (
    <div className="mt-3 grid gap-3">
      <p className="text-[15px] text-muted-foreground">{naLista === 1 ? "Uma conta que ainda não venceu já está na lista. O que fazer com ela?" : `${naLista} contas que ainda não venceram já estão na lista. O que fazer com elas?`}</p>
      {erro && <Erro>{erro}</Erro>}
      <Button type="button" disabled={enviando} className="w-full font-semibold" onClick={() => void alternar(false, true)}>Tirar da lista também</Button>
      <Button type="button" variant="outline" disabled={enviando} className="w-full bg-card font-semibold" onClick={() => void alternar(false)}>{naLista === 1 ? "Deixar, ainda vou pagar" : "Deixar, ainda vou pagar todas"}</Button>
      <Button type="button" variant="ghost" disabled={enviando} className="w-full font-semibold" onClick={() => setDesligando(false)}>Voltar</Button>
    </div>
  )
  return (
    <>
      <Formulario conta={conta} naturezaInicial={conta.natureza} snapshot={snapshot} gateway={gateway} onPronto={onPronto} />
      {erro && <div className="mt-3"><Erro>{erro}</Erro></div>}
      <Button type="button" variant="outline" disabled={enviando} data-testid="conta-fixa-desligar" className="mt-3 w-full bg-card font-semibold" onClick={() => naLista ? setDesligando(true) : void alternar(false)}>Desligar esta conta fixa</Button>
    </>
  )
}

function Formulario({ conta, naturezaInicial, snapshot, gateway, onPronto }: {
  /** Presente ao editar. */
  conta?: ContaFixaResumo
  naturezaInicial: Natureza
  snapshot: ConsultaFinanceiraSnapshot
  gateway: GestorMoneyGateway
  onPronto: (feedback: OperacaoFeedback) => Promise<void>
}) {
  const [natureza, setNatureza] = React.useState(naturezaInicial)
  const [descricao, setDescricao] = React.useState(conta?.descricao ?? "")
  const [valor, setValor] = React.useState(conta ? centavosParaTexto(conta.valorCentavos) : "")
  const [valorVaria, setValorVaria] = React.useState(conta?.valorVaria ?? false)
  const [frequencia, setFrequencia] = React.useState<ContaFixaResumo["frequencia"]>(conta?.frequencia ?? "MENSAL")
  const [primeiro, setPrimeiro] = React.useState(() => hojeSaoPaulo(new Date(snapshot.asOf)))
  const [dia, setDia] = React.useState(String(conta?.dia ?? ""))
  const [categoriaId, setCategoriaId] = React.useState(conta?.categoriaId ?? "")
  const [contraparte, setContraparte] = React.useState(conta?.contraparte ?? "")
  const [fimEm, setFimEm] = React.useState(conta?.fimEm ?? "")
  const [enviando, setEnviando] = React.useState(false)
  const [erro, setErro] = React.useState<string | null>(null)
  // Tocar de novo em Salvar depois de uma falha de rede não cria outra conta.
  const chave = React.useRef(crypto.randomUUID())
  const categorias = snapshot.categorias.filter(c => c.natureza === (natureza === "PAGAR" ? "DESPESA" : "RECEITA") && (c.ativo || c.id === conta?.categoriaId))
  const idVaria = React.useId()

  const salvar = async (e: React.FormEvent) => {
    e.preventDefault()
    const valorCentavos = parseBRLParaCentavos(valor)
    if (!valorCentavos || parseBigIntCentavos(valorCentavos) <= BigInt(0)) return setErro("Informe um valor, como 120,00.")
    setErro(null)
    setEnviando(true)
    const campos = { descricao, valorCentavos, valorVaria, contraparte: contraparte.trim() || undefined, categoriaId: categoriaId || undefined, fimEm: fimEm || undefined }
    const seletor = seletorDoPerfil(snapshot)
    try {
      await onPronto(conta
        ? await gateway.editarContaFixa(seletor, { ...campos, id: conta.id, ...(conta.frequencia === "MENSAL" ? { dia: Number(dia) } : {}) })
        : await gateway.criarContaFixa(seletor, { ...campos, natureza, frequencia, primeiroVencimento: primeiro }, chave.current))
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : "Não foi possível salvar a conta fixa.")
    } finally {
      setEnviando(false)
    }
  }

  return (
    <form onSubmit={salvar} className="mt-3 grid gap-4">
      {!conta && <Segmentos rotulo="Tipo de conta fixa" opcoes={NATUREZAS} valor={natureza} onMudar={nova => { setNatureza(nova); setCategoriaId("") }} />}
      <Campo rotulo="Nome">{id => <Input id={id} data-testid="conta-fixa-nome" required minLength={2} maxLength={200} placeholder={natureza === "PAGAR" ? "Ex.: Internet" : "Ex.: Contrato mensal"} value={descricao} onChange={e => setDescricao(e.target.value)} className={ENTRADA} />}</Campo>
      <div className="grid grid-cols-2 gap-3">
        <Campo rotulo={valorVaria ? "Valor de costume (R$)" : "Valor (R$)"}>{id => <Input id={id} data-testid="conta-fixa-valor" required inputMode="decimal" placeholder="0,00" value={valor} onChange={e => setValor(e.target.value)} className={cn(ENTRADA, "font-semibold tabular-nums")} />}</Campo>
        {!conta ? (
          <Campo rotulo="Primeiro vencimento">{id => <Input id={id} type="date" required value={primeiro} onChange={e => setPrimeiro(e.target.value)} className={ENTRADA} />}</Campo>
        ) : conta.frequencia === "MENSAL" ? (
          <Campo rotulo="Dia do vencimento">{id => <Input id={id} type="number" required min={1} max={31} value={dia} onChange={e => setDia(e.target.value)} className={ENTRADA} />}</Campo>
        ) : <Campo rotulo="Repete">{id => <p id={id} className="flex min-h-12 items-center text-[15px]">{rotuloRepeticao(conta)}</p>}</Campo>}
      </div>
      <label htmlFor={idVaria} className="flex items-center justify-between gap-3 rounded-[1.25rem] border border-border bg-card px-3.5 py-3">
        <span className="min-w-0">
          <span className="block text-[15px] font-semibold">O valor muda a cada vez</span>
          <span className="block text-sm text-muted-foreground">{natureza === "PAGAR" ? "Como luz e água: você informa o valor certo ao pagar." : "Você informa o valor certo ao receber."}</span>
        </span>
        <Switch id={idVaria} checked={valorVaria} onCheckedChange={setValorVaria} />
      </label>
      {!conta && <Fichas rotulo="Repete" opcoes={FREQUENCIAS} valor={frequencia} onMudar={setFrequencia} />}
      <Campo rotulo="Categoria">
        {id => <CaixaSelecao id={id} value={categoriaId} onChange={e => setCategoriaId(e.target.value)}><option value="">Sem categoria</option>{categorias.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}</CaixaSelecao>}
      </Campo>
      <Recolhido rotulo={natureza === "PAGAR" ? "Para quem e até quando (opcional)" : "De quem e até quando (opcional)"} aberto={Boolean(conta?.contraparte || conta?.fimEm)}>
        <div className="grid gap-4 pb-2">
          <Campo rotulo={natureza === "PAGAR" ? "Para quem" : "De quem"}>{id => <Input id={id} maxLength={200} value={contraparte} onChange={e => setContraparte(e.target.value)} className={ENTRADA} />}</Campo>
          <Campo rotulo="Última vez em" dica="Deixe vazio se não tem data para acabar.">{id => <Input id={id} type="date" value={fimEm} onChange={e => setFimEm(e.target.value)} className={ENTRADA} />}</Campo>
        </div>
      </Recolhido>
      {conta && <p className="text-sm text-muted-foreground">A mudança vale de hoje em diante. Contas pagas e atrasadas ficam como estão.</p>}
      {erro && <Erro>{erro}</Erro>}
      <Button type="submit" data-testid="conta-fixa-salvar" disabled={enviando} className="gm-toque-principal w-full font-semibold">{enviando ? <Loader2 className="size-5 motion-safe:animate-spin" /> : <Check className="size-5" />}{conta ? "Salvar mudança" : "Salvar conta fixa"}</Button>
    </form>
  )
}
