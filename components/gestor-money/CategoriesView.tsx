"use client"

import * as React from "react"
import { Check, Loader2, Plus, Search, Tag } from "lucide-react"
import { cn } from "@/lib/utils"
import { CATEGORIAS_SUGERIDAS, type CategoriaGestorMoney, type ConsultaFinanceiraSnapshot, type NaturezaCategoria, type OperacaoFeedback } from "@/lib/gestor-money/contracts"
import type { GestorMoneyGateway } from "@/lib/gestor-money/gateway"
import { formatarCentavosBRL, hojeSaoPaulo, normalizarNomeCategoria, parseBigIntCentavos, parseBRLParaCentavos, somarCentavos } from "@/lib/gestor-money/money"
import { CATEGORIA_TAXA } from "@/lib/gastos/recebimentos-contas"
import { situacaoDoLimite } from "@/lib/gestor-money/limites"
import { diaCurto, nomeDoMes } from "@/lib/gestor-money/transactions"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { BarraLimite, Campo, CARTAO, Erro, Folha, Linha, Recolhido, Segmentos, TituloTela } from "./pecas"
import { centavosParaTexto } from "./QuickEntrySheet"
import { CategoryIcon, EmptyStateCard, VALOR_OCULTO, ValorGrande } from "./shared"
import { seletorDoPerfil } from "./TransactionSheet"

const NATUREZAS = [{ valor: "DESPESA", rotulo: "Gastos" }, { valor: "RECEITA", rotulo: "Entradas" }] as const
/** A busca só aparece quando a lista já não cabe no olho. */
const MUITAS_CATEGORIAS = 12

export function CategoriesView({ snapshot, gateway, oculto = false, onMutationSuccess }: {
  snapshot: ConsultaFinanceiraSnapshot
  gateway: GestorMoneyGateway
  oculto?: boolean
  onMutationSuccess: (feedback: OperacaoFeedback) => Promise<void> | void
}) {
  const [natureza, setNatureza] = React.useState<NaturezaCategoria>("DESPESA")
  const [busca, setBusca] = React.useState("")
  const [nova, setNova] = React.useState(false)
  const [abertaId, setAbertaId] = React.useState<string | null>(null)
  const valor = (centavos: string) => oculto ? VALOR_OCULTO : formatarCentavosBRL(centavos)
  const mes = nomeDoMes(hojeSaoPaulo(new Date(snapshot.asOf)))

  const daNatureza = snapshot.categorias.filter(c => c.natureza === natureza)
  // A das taxas da maquininha nasce sozinha: um perfil só com ela ainda não escolheu as suas.
  const soDoSistema = daNatureza.every(c => c.nome === CATEGORIA_TAXA)
  const termo = normalizarNomeCategoria(busca)
  const ativas = daNatureza.filter(c => c.ativo && (!termo || normalizarNomeCategoria(c.nome).includes(termo)))
    .sort((a, b) => Number(parseBigIntCentavos(b.totalPeriodoCentavos) - parseBigIntCentavos(a.totalPeriodoCentavos)) || a.nome.localeCompare(b.nome, "pt-BR"))
  const desligadas = daNatureza.filter(c => !c.ativo)
  const aberta = snapshot.categorias.find(c => c.id === abertaId)

  const detalheDa = (c: CategoriaGestorMoney) => {
    const limite = situacaoDoLimite(c)
    if (limite && !oculto) return limite.tom === "atraso" ? <span className="font-semibold text-(--gm-atraso-texto)">Passou do limite de {valor(limite.limiteCentavos)}</span>
      : <span className={cn(limite.tom === "aviso" && "font-semibold text-(--gm-aviso-texto)")}>{Math.round(limite.percentual)}% do limite de {valor(limite.limiteCentavos)}</span>
    return c.quantidadeRegistros === 0 ? "Nada este mês" : `${c.quantidadeRegistros} ${c.quantidadeRegistros === 1 ? "lançamento" : "lançamentos"}`
  }

  const linha = (c: CategoriaGestorMoney) => (
    <li key={c.id} className={cn(!c.ativo && "opacity-70")}>
      <Linha testid={`category-card-${c.id}`} icone={<CategoryIcon name={c.icone} />} titulo={c.nome} onClick={() => setAbertaId(c.id)}
        detalhe={detalheDa(c)}
        valor={c.quantidadeRegistros === 0 ? undefined : valor(c.totalPeriodoCentavos)} />
    </li>
  )

  return (
    <div className="gm-toque mx-auto min-w-0 max-w-3xl" data-testid="gestor-money-categorias">
      <TituloTela titulo="Categorias" acao="Nova" icone={Plus} testid="btn-nova-categoria" onAcao={() => setNova(true)} />
      <Segmentos rotulo="Tipo de categoria" opcoes={NATUREZAS} valor={natureza} onMudar={setNatureza} />

      {daNatureza.length > MUITAS_CATEGORIAS && (
        <div className="relative mt-3">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" />
          <Input type="search" aria-label="Buscar categoria" placeholder="Buscar" value={busca} onChange={e => setBusca(e.target.value)} className="bg-card pl-11 [--density-control-text:1rem] dark:bg-card" />
        </div>
      )}

      {soDoSistema && (
        <div className="mt-4">
          {natureza === "DESPESA"
            ? <ComecarCategorias snapshot={snapshot} gateway={gateway} onPronto={onMutationSuccess} onCriarUma={() => setNova(true)} />
            : <EmptyStateCard icon={<Tag className="size-5" />} title="Nenhuma categoria" description="Crie categorias para saber de onde o dinheiro vem." actionLabel="Criar categoria" onAction={() => setNova(true)} />}
        </div>
      )}
      {daNatureza.length > 0 && (
        <>
          <p className="mt-4 flex justify-between gap-3 px-1 text-[15px] text-muted-foreground"><span>Em {mes}</span><span className="tabular-nums">{valor(somarCentavos(daNatureza.map(c => c.totalPeriodoCentavos)))}</span></p>
          {ativas.length > 0
            ? <ul className={cn(CARTAO, "mt-2 divide-y divide-border")}>{ativas.map(linha)}</ul>
            : <p className="px-1 py-8 text-center text-[15px] text-muted-foreground">{termo ? "Nenhuma categoria com esse nome." : "Todas as categorias estão desligadas."}</p>}
          {desligadas.length > 0 && !termo && (
            <Recolhido rotulo={desligadas.length === 1 ? "1 categoria desligada" : `${desligadas.length} categorias desligadas`}>
              <ul className={cn(CARTAO, "divide-y divide-border")}>{desligadas.map(linha)}</ul>
            </Recolhido>
          )}
        </>
      )}

      <Folha aberta={nova} onFechar={() => setNova(false)} titulo="Nova categoria" descricao="Nome e tipo da categoria." testid="dialog-nova-categoria">
        <NovaCategoria naturezaInicial={natureza} snapshot={snapshot} gateway={gateway} onPronto={async feedback => { setNova(false); await onMutationSuccess(feedback) }} />
      </Folha>
      <DetalheCategoria categoria={aberta} mes={mes} snapshot={snapshot} gateway={gateway} valor={valor} oculto={oculto} onFechar={() => setAbertaId(null)} onMutationSuccess={onMutationSuccess} />
    </div>
  )
}

/** Perfil novo: as categorias mais comuns com um toque, em vez de uma por uma. */
function ComecarCategorias({ snapshot, gateway, onPronto, onCriarUma }: {
  snapshot: ConsultaFinanceiraSnapshot
  gateway: GestorMoneyGateway
  onPronto: (feedback: OperacaoFeedback) => Promise<void> | void
  onCriarUma: () => void
}) {
  const [enviando, setEnviando] = React.useState(false)
  const [erro, setErro] = React.useState<string | null>(null)
  const sugeridas = CATEGORIAS_SUGERIDAS[snapshot.perfil.tipo]
  const criar = async () => {
    setErro(null)
    setEnviando(true)
    try {
      await onPronto(await gateway.criarCategoriasSugeridas(seletorDoPerfil(snapshot)))
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : "Não foi possível criar as categorias.")
    } finally {
      setEnviando(false)
    }
  }
  return (
    <EmptyStateCard icon={<Tag className="size-5" />} title="Comece com as mais usadas" description={`${sugeridas.join(", ")}.`}
      actionLabel={enviando ? "Criando…" : `Criar estas ${sugeridas.length}`} onAction={() => void criar()} disabledAction={enviando}>
      <Button type="button" variant="ghost" disabled={enviando} className="mt-1 font-semibold" onClick={onCriarUma}>Prefiro criar uma por uma</Button>
      {erro && <div className="mt-3 w-full"><Erro>{erro}</Erro></div>}
    </EmptyStateCard>
  )
}

function DetalheCategoria({ categoria, mes, snapshot, gateway, valor, oculto, onFechar, onMutationSuccess }: {
  categoria: CategoriaGestorMoney | undefined
  mes: string
  snapshot: ConsultaFinanceiraSnapshot
  gateway: GestorMoneyGateway
  valor: (centavos: string) => string
  oculto: boolean
  onFechar: () => void
  onMutationSuccess: (feedback: OperacaoFeedback) => Promise<void> | void
}) {
  const ultima = React.useRef(categoria)
  if (categoria) ultima.current = categoria
  const atual = categoria ?? ultima.current
  const [erro, setErro] = React.useState<string | null>(null)
  const [enviando, setEnviando] = React.useState(false)
  if (!atual) return null
  const lancamentos = snapshot.eventos.filter(e => e.categoriaId === atual.id && !e.transferencia).sort((a, b) => b.ocorridoEm.localeCompare(a.ocorridoEm)).slice(0, 10)

  const alternar = async () => {
    setErro(null)
    setEnviando(true)
    try {
      const feedback = await gateway.alternarCategoriaAtiva(seletorDoPerfil(snapshot), atual.id, !atual.ativo)
      onFechar()
      await onMutationSuccess(feedback)
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : "Não foi possível mudar a categoria.")
    } finally {
      setEnviando(false)
    }
  }

  return (
    <Folha aberta={Boolean(categoria)} onFechar={() => { setErro(null); onFechar() }} titulo={atual.nome} descricao="Total e lançamentos do mês nesta categoria.">
      <p className="mt-2 text-sm text-muted-foreground">Em {mes}</p>
      <ValorGrande centavos={atual.totalPeriodoCentavos} oculto={oculto} className="text-[2.5rem] leading-tight" classeCifra="text-2xl text-muted-foreground" />
      {atual.natureza === "DESPESA" && atual.ativo && !oculto && (
        <LimiteDaCategoria key={`${atual.id}:${atual.limiteMensalCentavos}`} categoria={atual} snapshot={snapshot} gateway={gateway} onPronto={onMutationSuccess} />
      )}
      {lancamentos.length > 0 && (
        <ul aria-label="Últimos lançamentos" className={cn(CARTAO, "mt-3 divide-y divide-border")}>
          {lancamentos.map(e => (
            <li key={e.id} className="flex items-baseline justify-between gap-3 py-2.5 text-[15px]">
              <span className="min-w-0"><span className="font-medium [overflow-wrap:anywhere]">{e.descricao}</span><span className="block text-sm text-muted-foreground">{diaCurto(e.dia)}</span></span>
              <span className="shrink-0 font-semibold tabular-nums">{valor(e.valorCentavos.replace("-", ""))}</span>
            </li>
          ))}
        </ul>
      )}
      {erro && <div className="mt-3"><Erro>{erro}</Erro></div>}
      <Button type="button" variant="outline" disabled={enviando} className="mt-4 w-full bg-card font-semibold" onClick={() => void alternar()}>
        {enviando && <Loader2 className="size-5 motion-safe:animate-spin" />}{atual.ativo ? "Desligar esta categoria" : "Ligar de novo"}
      </Button>
      {atual.ativo && <p className="mt-2 text-center text-sm text-muted-foreground">Ela sai das escolhas. Os lançamentos continuam guardados.</p>}
    </Folha>
  )
}

/** Limite opcional: avisa no Início e ao lançar o gasto, sem impedir nada. */
function LimiteDaCategoria({ categoria, snapshot, gateway, onPronto }: {
  categoria: CategoriaGestorMoney
  snapshot: ConsultaFinanceiraSnapshot
  gateway: GestorMoneyGateway
  onPronto: (feedback: OperacaoFeedback) => Promise<void> | void
}) {
  const situacao = situacaoDoLimite(categoria)
  const [aberto, setAberto] = React.useState(false)
  const [texto, setTexto] = React.useState(categoria.limiteMensalCentavos ? centavosParaTexto(categoria.limiteMensalCentavos) : "")
  const [enviando, setEnviando] = React.useState(false)
  const [erro, setErro] = React.useState<string | null>(null)

  const salvar = async (limite: string | null) => {
    setErro(null)
    setEnviando(true)
    try {
      await onPronto(await gateway.definirLimiteCategoria(seletorDoPerfil(snapshot), categoria.id, limite))
      setAberto(false)
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : "Não foi possível guardar o limite.")
    } finally {
      setEnviando(false)
    }
  }
  const enviar = (e: React.FormEvent) => {
    e.preventDefault()
    const limite = parseBRLParaCentavos(texto)
    if (!limite || parseBigIntCentavos(limite) <= BigInt(0)) return setErro("Informe um valor, como 400,00.")
    void salvar(limite)
  }

  return (
    <div className={cn(CARTAO, "mt-3 py-3.5")} data-testid="categoria-limite">
      {situacao && <BarraLimite nome="Limite do mês" situacao={situacao} oculto={false} />}
      {aberto ? (
        <form onSubmit={enviar} className={cn("grid gap-3", situacao && "mt-3")}>
          <Campo rotulo="Limite por mês (R$)">{id => <Input id={id} data-testid="categoria-limite-valor" autoFocus inputMode="decimal" placeholder="0,00" value={texto} onChange={e => setTexto(e.target.value)} className="bg-card font-semibold tabular-nums dark:bg-card" />}</Campo>
          {erro && <Erro>{erro}</Erro>}
          <Button type="submit" data-testid="categoria-limite-salvar" disabled={enviando} className="w-full font-semibold">{enviando ? <Loader2 className="size-5 motion-safe:animate-spin" /> : <Check className="size-5" />}Salvar limite</Button>
          {situacao && <Button type="button" variant="ghost" disabled={enviando} className="w-full font-semibold" onClick={() => void salvar(null)}>Tirar o limite</Button>}
        </form>
      ) : (
        <button type="button" data-testid="categoria-limite-abrir" onClick={() => setAberto(true)} className="flex min-h-11 w-full items-center justify-between gap-3 text-left text-[15px] font-semibold text-primary focus-visible:outline-2 focus-visible:outline-ring">
          {situacao ? "Mudar o limite" : <span>Definir um limite por mês<span className="block text-sm font-normal text-muted-foreground">O app avisa quando estiver perto.</span></span>}
        </button>
      )}
    </div>
  )
}

function NovaCategoria({ naturezaInicial, snapshot, gateway, onPronto }: {
  naturezaInicial: NaturezaCategoria
  snapshot: ConsultaFinanceiraSnapshot
  gateway: GestorMoneyGateway
  onPronto: (feedback: OperacaoFeedback) => Promise<void>
}) {
  const [nome, setNome] = React.useState("")
  const [natureza, setNatureza] = React.useState(naturezaInicial)
  const [enviando, setEnviando] = React.useState(false)
  const [erro, setErro] = React.useState<string | null>(null)
  const salvar = async (e: React.FormEvent) => {
    e.preventDefault()
    setErro(null)
    setEnviando(true)
    try {
      await onPronto(await gateway.criarCategoria(seletorDoPerfil(snapshot), { nome, natureza }))
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : "Não foi possível criar a categoria.")
    } finally {
      setEnviando(false)
    }
  }
  return (
    <form onSubmit={salvar} className="mt-3 grid gap-4">
      <Segmentos rotulo="Tipo de categoria" opcoes={NATUREZAS} valor={natureza} onMudar={setNatureza} />
      <Campo rotulo="Nome">{id => <Input id={id} data-testid="cat-input-nome" required maxLength={120} placeholder={natureza === "DESPESA" ? "Ex.: Academia" : "Ex.: Aluguel recebido"} value={nome} onChange={e => setNome(e.target.value)} className="bg-card dark:bg-card" />}</Campo>
      {erro && <Erro>{erro}</Erro>}
      <Button type="submit" data-testid="cat-submit-button" disabled={enviando} className="gm-toque-principal w-full font-semibold">{enviando ? <Loader2 className="size-5 motion-safe:animate-spin" /> : <Check className="size-5" />}Salvar categoria</Button>
    </form>
  )
}
