"use client"

import * as React from "react"
import { ArrowLeftRight, ArrowRight, Banknote, Building, Check, Landmark, Loader2, PenLine, Plus, QrCode, Smartphone, Wallet } from "lucide-react"
import { cn } from "@/lib/utils"
import { TIPOS_CONTA_CARTEIRA, type ConsultaFinanceiraSnapshot, type ContaCarteira, type EventoFinanceiroResumo, type OperacaoFeedback, type TipoContaCarteira } from "@/lib/gestor-money/contracts"
import type { GestorMoneyGateway } from "@/lib/gestor-money/gateway"
import { formatarCentavosBRL, parseBigIntCentavos, parseBRLParaCentavos, rotuloTipoConta, somarCentavos } from "@/lib/gestor-money/money"
import { diaCurto } from "@/lib/gestor-money/transactions"
import { ORIGEM_ACERTO_SALDO } from "@/lib/gastos/recebimentos-contas"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Campo, CARTAO, Erro, Folha, Linha, Recolhido, Secao, TituloTela } from "./pecas"
import type { QuickEntryTab } from "./QuickEntrySheet"
import { CaixaSelecao, EmptyStateCard, VALOR_OCULTO, ValorGrande } from "./shared"
import { seletorDoPerfil } from "./TransactionSheet"
import { VendasDaLoja } from "./VendasDaLoja"

const ICONES: Record<TipoContaCarteira, React.ComponentType> = {
  dinheiro: Banknote, banco: Landmark, pix: QrCode, carteira_digital: Smartphone, caixa: Building, investimento: Wallet,
}
/** Cada conta mantém a sua cor na barra e na lista; da quarta em diante, uma cor só. */
const CORES = ["bg-primary", "bg-(--gm-barra)", "bg-(--gm-ambar)"]
const OUTRAS = "bg-muted-foreground/60"
const ENTRADA = "bg-card dark:bg-card"

/** Uma linha por transferência: a saída de uma conta e a entrada na outra são a mesma operação. */
function transferenciasRecentes(eventos: EventoFinanceiroResumo[]) {
  const grupos = new Map<string, EventoFinanceiroResumo[]>()
  for (const e of eventos) {
    if (!e.transferencia || e.origem === ORIGEM_ACERTO_SALDO) continue
    const chave = e.grupoTransferenciaId ?? e.movimentoId
    grupos.set(chave, [...(grupos.get(chave) ?? []), e])
  }
  return [...grupos].slice(0, 5).map(([id, lados]) => {
    const saida = lados.find(e => e.tipo === "saida")
    const entrada = lados.find(e => e.tipo === "entrada")
    return { id, dia: lados[0].dia, valorCentavos: lados[0].valorCentavos.replace("-", ""), titulo: saida && entrada ? `${saida.carteiraNome} para ${entrada.carteiraNome}` : lados[0].descricao }
  })
}

export function AccountsWalletsView({ snapshot, gateway, oculto = false, onOpenQuickEntry, onMutationSuccess }: {
  snapshot: ConsultaFinanceiraSnapshot
  gateway: GestorMoneyGateway
  oculto?: boolean
  onOpenQuickEntry: (tab: QuickEntryTab) => void
  onMutationSuccess: (feedback: OperacaoFeedback) => Promise<void> | void
}) {
  const [nova, setNova] = React.useState<TipoContaCarteira | null>(null)
  const [abertaId, setAbertaId] = React.useState<string | null>(null)
  const valor = (centavos: string) => oculto ? VALOR_OCULTO : formatarCentavosBRL(centavos)

  const ativas = snapshot.contas.filter(c => c.ativo)
  const desligadas = snapshot.contas.filter(c => !c.ativo)
  const transferencias = transferenciasRecentes(snapshot.eventos)
  const total = somarCentavos(ativas.map(c => c.saldoCentavos))
  const corDe = (conta: ContaCarteira) => CORES[ativas.indexOf(conta)] ?? OUTRAS
  const positivas = ativas.filter(c => parseBigIntCentavos(c.saldoCentavos) > BigInt(0))
  const aberta = snapshot.contas.find(c => c.id === abertaId)

  const linha = (conta: ContaCarteira, cor?: string) => {
    const Icone = ICONES[conta.tipo] ?? Wallet
    return (
      <li key={conta.id} className={cn(!conta.ativo && "opacity-70")}>
        <Linha testid={`wallet-card-${conta.id}`} icone={<Icone />} titulo={conta.nome} valor={valor(conta.saldoCentavos)} onClick={() => setAbertaId(conta.id)}
          detalhe={<span className="flex items-center gap-1.5">{cor && <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", cor)} />}{rotuloTipoConta(conta.tipo)}</span>} />
      </li>
    )
  }

  return (
    <div className="gm-toque mx-auto min-w-0 max-w-3xl" data-testid="gestor-money-contas">
      <TituloTela titulo="Contas" acao="Nova" icone={Plus} testid="btn-nova-conta" onAcao={() => setNova("banco")} />

      {snapshot.contas.length === 0 ? (
        <EmptyStateCard icon={<Wallet className="size-5" />} title="Nenhuma conta" description="Cadastre o banco, a carteira ou o caixa onde o seu dinheiro fica." actionLabel="Cadastrar conta" onAction={() => setNova("banco")} />
      ) : (
        <>
          <section aria-label="Saldo de todas as contas" className="px-0.5">
            <p className="text-[15px] text-muted-foreground">Você tem ao todo</p>
            <ValorGrande centavos={total} oculto={oculto} className="text-[2.75rem] leading-tight" classeCifra="text-2xl text-muted-foreground" />
            {positivas.length > 1 && !oculto && (
              <div aria-hidden="true" className="mt-3 flex h-2.5 gap-[3px]">
                {positivas.map(c => <span key={c.id} className={cn("min-w-1.5 first:rounded-l-full last:rounded-r-full", corDe(c))} style={{ flexGrow: Number(parseBigIntCentavos(c.saldoCentavos)), flexBasis: 0 }} />)}
              </div>
            )}
          </section>

          {ativas.length > 0 && <ul aria-label="Contas" className={cn(CARTAO, "mt-4 divide-y divide-border")}>{ativas.map(c => linha(c, corDe(c)))}</ul>}

          {snapshot.perfil.tipo === "EMPRESA" && ativas.length > 0 && (
            <div className={cn(CARTAO, "mt-3")}>
              <VendasDaLoja snapshot={snapshot} gateway={gateway} onCadastrarCaixa={() => setNova("dinheiro")} onPronto={onMutationSuccess} />
            </div>
          )}

          {ativas.length > 1 && (
            <Button type="button" variant="outline" data-testid="btn-transferir-contas" className="mt-3 w-full bg-card font-semibold" onClick={() => onOpenQuickEntry("transferencia")}>
              <ArrowLeftRight className="size-5 text-primary" />Transferir entre contas
            </Button>
          )}

          {transferencias.length > 0 && (
            <Secao titulo="Últimas transferências">
              <ul className={cn(CARTAO, "divide-y divide-border")}>
                {transferencias.map(t => (
                  <li key={t.id}>
                    <Linha icone={<ArrowRight />} titulo={t.titulo} detalhe={diaCurto(t.dia)} valor={valor(t.valorCentavos)} />
                  </li>
                ))}
              </ul>
            </Secao>
          )}

          {desligadas.length > 0 && (
            <Recolhido rotulo={desligadas.length === 1 ? "1 conta desligada" : `${desligadas.length} contas desligadas`} aberto={ativas.length === 0}>
              <ul className={cn(CARTAO, "divide-y divide-border")}>{desligadas.map(c => linha(c))}</ul>
            </Recolhido>
          )}
        </>
      )}

      <Folha aberta={nova !== null} onFechar={() => setNova(null)} titulo="Nova conta" descricao="Banco, carteira ou caixa onde o dinheiro fica." testid="dialog-nova-conta">
        <NovaConta tipoInicial={nova ?? "banco"} snapshot={snapshot} gateway={gateway} onPronto={async feedback => { setNova(null); await onMutationSuccess(feedback) }} />
      </Folha>
      <DetalheConta conta={aberta} snapshot={snapshot} gateway={gateway} valor={valor} oculto={oculto} onFechar={() => setAbertaId(null)} onMutationSuccess={onMutationSuccess} />
    </div>
  )
}

function DetalheConta({ conta, snapshot, gateway, valor, oculto, onFechar, onMutationSuccess }: {
  conta: ContaCarteira | undefined
  snapshot: ConsultaFinanceiraSnapshot
  gateway: GestorMoneyGateway
  valor: (centavos: string) => string
  oculto: boolean
  onFechar: () => void
  onMutationSuccess: (feedback: OperacaoFeedback) => Promise<void> | void
}) {
  const ultima = React.useRef(conta)
  if (conta) ultima.current = conta
  const atual = conta ?? ultima.current
  const [erro, setErro] = React.useState<string | null>(null)
  const [enviando, setEnviando] = React.useState(false)
  if (!atual) return null

  const alternar = async () => {
    setErro(null)
    setEnviando(true)
    try {
      const feedback = await gateway.alternarContaAtiva(seletorDoPerfil(snapshot), atual.id, !atual.ativo)
      onFechar()
      await onMutationSuccess(feedback)
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : "Não foi possível mudar a conta.")
    } finally {
      setEnviando(false)
    }
  }

  const linhas = [["Entrou no mês", valor(atual.entradasCentavos)], ["Saiu no mês", valor(atual.saidasCentavos)]]
  if (atual.taxasCentavos && atual.taxasCentavos !== "0") linhas.push(["Taxas de cartão e Pix no mês", valor(atual.taxasCentavos)])
  if (atual.aCairCentavos && atual.aCairCentavos !== "0") linhas.push(["Cartão que ainda vai cair", valor(atual.aCairCentavos)])
  linhas.push(["Saldo de quando foi cadastrada", valor(atual.saldoInicialCentavos)])
  if (atual.instituicao) linhas.push(["Banco", atual.instituicao])
  if (atual.identificadorInstrumento) linhas.push(["Identificação", atual.identificadorInstrumento])
  return (
    <Folha aberta={Boolean(conta)} onFechar={() => { setErro(null); onFechar() }} titulo={atual.nome} descricao="Saldo e movimento desta conta.">
      <p className="text-sm text-muted-foreground">{rotuloTipoConta(atual.tipo)}</p>
      <ValorGrande centavos={atual.saldoCentavos} oculto={oculto} className="mt-2 text-[2.5rem] leading-tight" classeCifra="text-2xl text-muted-foreground" />
      <dl className="my-4 grid gap-2.5 text-[15px]">
        {linhas.map(([rotulo, texto]) => <div key={rotulo} className="flex justify-between gap-4"><dt className="text-muted-foreground">{rotulo}</dt><dd className="min-w-0 text-right font-semibold tabular-nums [overflow-wrap:anywhere]">{texto}</dd></div>)}
      </dl>
      {atual.ativo && atual.tipoG002 !== "credito" && !oculto && (
        <AcertarSaldo key={`${atual.id}:${atual.saldoCentavos}`} conta={atual} snapshot={snapshot} gateway={gateway} onPronto={async feedback => { onFechar(); await onMutationSuccess(feedback) }} />
      )}
      {erro && <Erro>{erro}</Erro>}
      <Button type="button" variant="outline" disabled={enviando} className="mt-3 w-full bg-card font-semibold" onClick={() => void alternar()}>
        {enviando && <Loader2 className="size-5 motion-safe:animate-spin" />}{atual.ativo ? "Desligar esta conta" : "Ligar de novo"}
      </Button>
      {atual.ativo && <p className="mt-2 text-center text-sm text-muted-foreground">Ela sai das escolhas e do total. O histórico continua guardado.</p>}
    </Folha>
  )
}

/** Põe a conta no valor conferido no banco ou contado na gaveta. */
function AcertarSaldo({ conta, snapshot, gateway, onPronto }: { conta: ContaCarteira; snapshot: ConsultaFinanceiraSnapshot; gateway: GestorMoneyGateway; onPronto: (feedback: OperacaoFeedback) => Promise<void> }) {
  const [aberto, setAberto] = React.useState(false)
  const [saldo, setSaldo] = React.useState("")
  const [enviando, setEnviando] = React.useState(false)
  const [erro, setErro] = React.useState<string | null>(null)

  const salvar = async (e: React.FormEvent) => {
    e.preventDefault()
    const saldoCentavos = parseBRLParaCentavos(saldo)
    if (saldoCentavos === null) return setErro("Informe um saldo válido, como 1.250,00.")
    setErro(null)
    setEnviando(true)
    try {
      await onPronto(await gateway.acertarSaldo(seletorDoPerfil(snapshot), { contaId: conta.id, saldoCentavos, saldoVistoCentavos: conta.saldoCentavos }))
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : "Não foi possível acertar o saldo.")
      setEnviando(false)
    }
  }

  if (!aberto) return (
    <Button type="button" variant="outline" data-testid="btn-acertar-saldo" className="w-full bg-card font-semibold" onClick={() => setAberto(true)}><PenLine className="size-5 text-primary" />Acertar saldo</Button>
  )
  return (
    <form onSubmit={salvar} className="grid gap-3 border-t border-border pt-4">
      <Campo rotulo="Quanto tem de verdade hoje (R$)" dica="A diferença entra como “Acerto de saldo”. Não conta como gasto nem como receita.">
        {id => <Input id={id} autoFocus inputMode="decimal" placeholder="0,00" value={saldo} onChange={e => setSaldo(e.target.value)} className={ENTRADA} />}
      </Campo>
      {erro && <Erro>{erro}</Erro>}
      <Button type="submit" disabled={enviando} className="gm-toque-principal w-full font-semibold">{enviando ? <Loader2 className="size-5 motion-safe:animate-spin" /> : <Check className="size-5" />}Salvar saldo</Button>
    </form>
  )
}

function NovaConta({ tipoInicial, snapshot, gateway, onPronto }: { tipoInicial: TipoContaCarteira; snapshot: ConsultaFinanceiraSnapshot; gateway: GestorMoneyGateway; onPronto: (feedback: OperacaoFeedback) => Promise<void> }) {
  const [nome, setNome] = React.useState("")
  const [tipo, setTipo] = React.useState(tipoInicial)
  const [saldo, setSaldo] = React.useState("")
  const [instituicao, setInstituicao] = React.useState("")
  const [identificador, setIdentificador] = React.useState("")
  const [enviando, setEnviando] = React.useState(false)
  const [erro, setErro] = React.useState<string | null>(null)

  const salvar = async (e: React.FormEvent) => {
    e.preventDefault()
    const saldoInicialCentavos = saldo.trim() ? parseBRLParaCentavos(saldo) : "0"
    if (saldoInicialCentavos === null) return setErro("Informe um saldo válido, como 1.250,00.")
    setErro(null)
    setEnviando(true)
    try {
      await onPronto(await gateway.criarConta(seletorDoPerfil(snapshot), {
        nome, tipo, saldoInicialCentavos, instituicao: instituicao.trim() || undefined, identificadorInstrumento: identificador.trim() || undefined,
      }))
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : "Não foi possível criar a conta.")
    } finally {
      setEnviando(false)
    }
  }

  return (
    <form onSubmit={salvar} className="mt-3 grid gap-4">
      <Campo rotulo="Nome da conta">{id => <Input id={id} required placeholder="Ex.: Itaú" value={nome} onChange={e => setNome(e.target.value)} className={ENTRADA} />}</Campo>
      <div className="grid grid-cols-2 gap-3">
        <Campo rotulo="Tipo">
          {id => <CaixaSelecao id={id} value={tipo} onChange={e => setTipo(e.target.value as TipoContaCarteira)}>{TIPOS_CONTA_CARTEIRA.map(t => <option key={t} value={t}>{rotuloTipoConta(t)}</option>)}</CaixaSelecao>}
        </Campo>
        <Campo rotulo="Quanto tem hoje (R$)">{id => <Input id={id} inputMode="decimal" placeholder="0,00" value={saldo} onChange={e => setSaldo(e.target.value)} className={ENTRADA} />}</Campo>
      </div>
      <Recolhido rotulo="Banco e identificação (opcional)">
        <div className="grid gap-4 pb-2">
          <Campo rotulo="Banco">{id => <Input id={id} maxLength={120} value={instituicao} onChange={e => setInstituicao(e.target.value)} className={ENTRADA} />}</Campo>
          <Campo rotulo="Como identificar" dica="Um apelido ou o final da conta. Não informe senhas.">{id => <Input id={id} maxLength={120} value={identificador} onChange={e => setIdentificador(e.target.value)} className={ENTRADA} />}</Campo>
        </div>
      </Recolhido>
      {erro && <Erro>{erro}</Erro>}
      <Button type="submit" disabled={enviando} className="gm-toque-principal w-full font-semibold">{enviando ? <Loader2 className="size-5 motion-safe:animate-spin" /> : <Check className="size-5" />}Salvar conta</Button>
    </form>
  )
}
