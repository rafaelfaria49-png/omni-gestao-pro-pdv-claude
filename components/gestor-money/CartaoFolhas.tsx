"use client"

import * as React from "react"
import { Check, Loader2, SlidersHorizontal } from "lucide-react"
import type { CartaoCreditoResumo, ConsultaFinanceiraSnapshot, OperacaoFeedback } from "@/lib/gestor-money/contracts"
import { GestorMoneyBoundaryError, type GestorMoneyGateway } from "@/lib/gestor-money/gateway"
import { formatarCentavosBRL, formatarDataBR, hojeSaoPaulo, parseBigIntCentavos, parseBRLParaCentavos } from "@/lib/gestor-money/money"
import { dividirParcelas } from "@/lib/gastos/parcelas"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { centavosParaTexto } from "./QuickEntrySheet"
import { Campo, Erro, Folha, Recolhido } from "./pecas"
import { CaixaSelecao } from "./shared"
import { seletorDoPerfil } from "./TransactionSheet"

const BANDEIRAS = ["Mastercard", "Visa", "Elo", "American Express", "Hipercard", "Outra"]
const DIAS = Array.from({ length: 28 }, (_, i) => String(i + 1))
const ENTRADA = "bg-card dark:bg-card"
const soDigitos = (texto: string) => texto.replace(/\D/g, "").slice(0, 4)

interface FolhaDoCartao {
  aberta: boolean
  onFechar: () => void
  snapshot: ConsultaFinanceiraSnapshot
  gateway: GestorMoneyGateway
  /** Recebe o resultado depois que a folha fecha. */
  onPronto: (feedback: OperacaoFeedback) => Promise<void> | void
}

/** Envia o formulário uma vez só e guarda o erro para mostrar na própria folha. */
function useEnvio(onPronto: FolhaDoCartao["onPronto"], onFechar: () => void) {
  const [enviando, setEnviando] = React.useState(false)
  const [erro, setErro] = React.useState<{ texto: string; codigo: string | null } | null>(null)
  const enviar = async (operacao: () => Promise<OperacaoFeedback>) => {
    setErro(null)
    setEnviando(true)
    try {
      const feedback = await operacao()
      onFechar()
      await onPronto(feedback)
    } catch (falha) {
      setErro({
        texto: falha instanceof Error ? falha.message : "Não foi possível salvar.",
        codigo: falha instanceof GestorMoneyBoundaryError ? falha.code : null,
      })
    } finally {
      setEnviando(false)
    }
  }
  return { enviando, erro, enviar }
}

function Salvar({ enviando, testid, children }: { enviando: boolean; testid: string; children: React.ReactNode }) {
  return (
    <Button type="submit" data-testid={testid} disabled={enviando} className="gm-toque-principal w-full font-semibold">
      {enviando ? <Loader2 className="size-5 motion-safe:animate-spin" /> : <Check className="size-5" />}{children}
    </Button>
  )
}

export function NovoCartaoFolha(props: FolhaDoCartao) {
  return (
    <Folha aberta={props.aberta} onFechar={props.onFechar} titulo="Novo cartão" descricao="Dados do cartão que você quer acompanhar." testid="dialog-novo-cartao">
      <NovoCartao {...props} />
    </Folha>
  )
}

function NovoCartao({ snapshot, gateway, onPronto, onFechar }: FolhaDoCartao) {
  const { enviando, erro, enviar } = useEnvio(onPronto, onFechar)
  const [nome, setNome] = React.useState("")
  const [ultimos4, setUltimos4] = React.useState("")
  const [bandeira, setBandeira] = React.useState(BANDEIRAS[0])
  const [limite, setLimite] = React.useState("")
  const [fecha, setFecha] = React.useState("5")
  const [vence, setVence] = React.useState("12")

  const salvar = (e: React.FormEvent) => {
    e.preventDefault()
    void enviar(async () => {
      const limiteCentavos = limite.trim() ? parseBRLParaCentavos(limite) : undefined
      if (limiteCentavos === null) throw new Error("Informe um limite válido, como 5.000,00, ou deixe em branco.")
      return gateway.criarCartao(seletorDoPerfil(snapshot), {
        nome, bandeira, ultimos4, ...(limiteCentavos !== undefined ? { limiteCentavos } : {}),
        fechamentoDia: Number(fecha), vencimentoDia: Number(vence),
      })
    })
  }

  return (
    <form onSubmit={salvar} className="mt-3 grid gap-4">
      <Campo rotulo="Nome do cartão">
        {id => <Input id={id} data-testid="input-novo-cartao-nome" required placeholder="Ex.: Nubank" value={nome} onChange={e => setNome(e.target.value)} className={ENTRADA} />}
      </Campo>
      <div className="grid grid-cols-2 gap-3">
        <Campo rotulo="Últimos 4 números">
          {id => <Input id={id} data-testid="input-novo-cartao-ultimos4" required inputMode="numeric" pattern="\d{4}" title="Digite os 4 últimos números" maxLength={4} value={ultimos4} onChange={e => setUltimos4(soDigitos(e.target.value))} className={ENTRADA} />}
        </Campo>
        <Campo rotulo="Bandeira">
          {id => <CaixaSelecao id={id} value={bandeira} onChange={e => setBandeira(e.target.value)}>{BANDEIRAS.map(b => <option key={b}>{b}</option>)}</CaixaSelecao>}
        </Campo>
        <Campo rotulo="Fecha no dia">
          {id => <CaixaSelecao id={id} value={fecha} onChange={e => setFecha(e.target.value)}>{DIAS.map(d => <option key={d}>{d}</option>)}</CaixaSelecao>}
        </Campo>
        <Campo rotulo="Vence no dia">
          {id => <CaixaSelecao id={id} value={vence} onChange={e => setVence(e.target.value)}>{DIAS.map(d => <option key={d}>{d}</option>)}</CaixaSelecao>}
        </Campo>
      </div>
      <Campo rotulo="Limite (R$)" dica="Pode deixar em branco e informar depois.">
        {id => <Input id={id} data-testid="input-novo-cartao-limite" inputMode="decimal" placeholder="0,00" value={limite} onChange={e => setLimite(e.target.value)} className={ENTRADA} />}
      </Campo>
      {erro && <Erro>{erro.texto}</Erro>}
      <Salvar enviando={enviando} testid="btn-submit-novo-cartao">Salvar cartão</Salvar>
    </form>
  )
}

const ACAO_LIMITE = { CADASTRO: "Limite informado", ALTERACAO: "Limite mudado", REMOCAO: "Limite retirado" }

export function LimiteFolha(props: FolhaDoCartao & { cartao: CartaoCreditoResumo }) {
  return (
    <Folha aberta={props.aberta} onFechar={props.onFechar} titulo="Mudar limite" descricao={`Limite do cartão ${props.cartao.nome}.`} testid="dialog-editar-cartao">
      <Limite {...props} />
    </Folha>
  )
}

function Limite({ cartao, snapshot, gateway, onPronto, onFechar }: FolhaDoCartao & { cartao: CartaoCreditoResumo }) {
  const { enviando, erro, enviar } = useEnvio(onPronto, onFechar)
  const [limite, setLimite] = React.useState(cartao.limiteCentavos === null ? "" : centavosParaTexto(cartao.limiteCentavos))
  const [semLimite, setSemLimite] = React.useState(cartao.limiteCentavos === null)
  const [motivo, setMotivo] = React.useState("")
  const [nome, setNome] = React.useState(cartao.nome)
  const [ultimos4, setUltimos4] = React.useState(cartao.ultimos4)
  const idSem = React.useId()

  const salvar = (e: React.FormEvent) => {
    e.preventDefault()
    void enviar(async () => {
      const limiteCentavos = semLimite ? null : limite.trim() ? parseBRLParaCentavos(limite) : undefined
      if (!semLimite && limiteCentavos === null) throw new Error("Informe um limite válido, como 8.500,00.")
      return gateway.editarCartao(seletorDoPerfil(snapshot), {
        cartaoId: cartao.id, nome: nome.trim() || undefined, ultimos4: ultimos4 || undefined,
        ...(limiteCentavos !== undefined ? { limiteCentavos } : {}),
        ...(motivo.trim() ? { motivo: motivo.trim() } : {}),
      })
    })
  }

  return (
    <>
      <form onSubmit={salvar} className="mt-3 grid gap-4">
        <Campo rotulo={`Limite do ${cartao.nome} (R$)`}>
          {id => <Input id={id} data-testid="input-editar-limite" inputMode="decimal" disabled={semLimite} placeholder={semLimite ? "Sem limite informado" : "0,00"} value={semLimite ? "" : limite}
            onChange={e => setLimite(e.target.value)} className={`${ENTRADA} font-display font-semibold tabular-nums [--density-control-h:3.5rem] [--density-control-text:1.5rem]`} />}
        </Campo>
        <label htmlFor={idSem} className="flex min-h-12 items-center justify-between gap-3 text-[15px]">
          Não quero informar o limite
          <Switch id={idSem} data-testid="switch-remover-limite" checked={semLimite} onCheckedChange={setSemLimite} />
        </label>
        <Campo rotulo="Por que mudou? (opcional)">
          {id => <Input id={id} data-testid="input-editar-limite-motivo" maxLength={500} placeholder="Ex.: o banco aumentou" value={motivo} onChange={e => setMotivo(e.target.value)} className={ENTRADA} />}
        </Campo>
        <Recolhido rotulo="Nome e final do cartão">
          <div className="grid grid-cols-[1fr_7rem] gap-3 pb-2">
            <Campo rotulo="Nome">{id => <Input id={id} required value={nome} onChange={e => setNome(e.target.value)} className={ENTRADA} />}</Campo>
            <Campo rotulo="Final">{id => <Input id={id} inputMode="numeric" pattern="\d{4}" title="Digite os 4 últimos números" maxLength={4} value={ultimos4} onChange={e => setUltimos4(soDigitos(e.target.value))} className={ENTRADA} />}</Campo>
          </div>
        </Recolhido>
        {erro && <Erro>{erro.texto}</Erro>}
        <Salvar enviando={enviando} testid="btn-submit-editar-cartao">Salvar</Salvar>
      </form>
      {cartao.historicoLimites.length > 0 && (
        <Recolhido rotulo="Mudanças de limite">
          <ul data-testid="card-limit-history-panel" className="divide-y divide-border">
            {cartao.historicoLimites.map(ev => (
              <li key={ev.id} data-testid={`limit-event-${ev.id}`} className="flex items-start justify-between gap-3 py-2.5 text-sm">
                <div className="min-w-0">
                  <p className="font-semibold">{ACAO_LIMITE[ev.acao]}</p>
                  <p className="text-muted-foreground [overflow-wrap:anywhere]">{[formatarDataBR(ev.criadoEm), ev.motivo].filter(Boolean).join(" · ")}</p>
                </div>
                <p className="shrink-0 font-semibold tabular-nums">{ev.limiteNovoCentavos === null ? "Sem limite" : formatarCentavosBRL(ev.limiteNovoCentavos)}</p>
              </li>
            ))}
          </ul>
        </Recolhido>
      )}
    </>
  )
}

export function CompraFolha(props: FolhaDoCartao & { cartao: CartaoCreditoResumo; onMudarLimite: () => void }) {
  return (
    <Folha aberta={props.aberta} onFechar={props.onFechar} titulo="Lançar compra" descricao={`Compra no cartão ${props.cartao.nome}.`} testid="dialog-nova-compra-cartao">
      <Compra {...props} />
    </Folha>
  )
}

function Compra({ cartao, snapshot, gateway, onPronto, onFechar, onMudarLimite }: FolhaDoCartao & { cartao: CartaoCreditoResumo; onMudarLimite: () => void }) {
  const { enviando, erro, enviar } = useEnvio(onPronto, onFechar)
  const hoje = hojeSaoPaulo()
  const categorias = snapshot.categorias.filter(c => c.natureza === "DESPESA" && c.ativo)
  const [valor, setValor] = React.useState("")
  const [descricao, setDescricao] = React.useState("")
  const [estabelecimento, setEstabelecimento] = React.useState("")
  const [parcelas, setParcelas] = React.useState("1")
  const [categoriaId, setCategoriaId] = React.useState(categorias[0]?.id ?? "")
  const [dataCompra, setDataCompra] = React.useState(hoje)
  const centavos = parseBRLParaCentavos(valor)
  const passaDoLimite = Boolean(centavos && cartao.disponivelCentavos !== null && parseBigIntCentavos(centavos) > parseBigIntCentavos(cartao.disponivelCentavos))
  const semLimite = erro?.codigo === "limite_cartao_insuficiente" || erro?.codigo === "limite_insuficiente"

  const salvar = (e: React.FormEvent) => {
    e.preventDefault()
    void enviar(async () => {
      if (!centavos || parseBigIntCentavos(centavos) <= BigInt(0)) throw new Error("Informe o valor da compra.")
      return gateway.registrarCompraCartao(seletorDoPerfil(snapshot), {
        cartaoId: cartao.id, descricao, estabelecimento, valorTotalCentavos: centavos, parcelasTotal: Number(parcelas), categoriaId, dataCompra,
      })
    })
  }

  return (
    <form onSubmit={salvar} className="mt-3 grid gap-4">
      <p className="-mt-2 text-sm text-muted-foreground">{cartao.nome}{cartao.ultimos4 ? `, final ${cartao.ultimos4}` : ""}</p>
      <Campo rotulo="Valor total (R$)">
        {id => <Input id={id} data-testid="input-compra-valor" required inputMode="decimal" placeholder="0,00" value={valor} onChange={e => setValor(e.target.value)}
          className={`${ENTRADA} font-display font-semibold tabular-nums [--density-control-h:3.5rem] [--density-control-text:1.5rem]`} />}
      </Campo>
      {passaDoLimite && cartao.disponivelCentavos !== null && (
        <p data-testid="card-limit-precheck-warning" className="-mt-2 rounded-2xl bg-(--gm-aviso) px-3.5 py-2.5 text-sm text-(--gm-aviso-texto)">
          Passa do que está disponível neste cartão: {formatarCentavosBRL(cartao.disponivelCentavos)}.
        </p>
      )}
      <Campo rotulo="Em quantas vezes?">
        {id => (
          <CaixaSelecao id={id} data-testid="input-compra-parcelas" value={parcelas} onChange={e => setParcelas(e.target.value)}>
            <option value="1">À vista</option>
            {Array.from({ length: 23 }, (_, i) => i + 2).map(n => (
              <option key={n} value={n}>{n}x{centavos && parseBigIntCentavos(centavos) > BigInt(0) ? ` de ${formatarCentavosBRL(dividirParcelas(centavos, n)[n - 1])}` : ""}</option>
            ))}
          </CaixaSelecao>
        )}
      </Campo>
      <Campo rotulo="O que você comprou?">
        {id => <Input id={id} data-testid="input-compra-descricao" required maxLength={300} placeholder="Ex.: Tênis" value={descricao} onChange={e => setDescricao(e.target.value)} className={ENTRADA} />}
      </Campo>
      <Campo rotulo="Onde?">
        {id => <Input id={id} data-testid="input-compra-estabelecimento" required maxLength={180} placeholder="Nome da loja" value={estabelecimento} onChange={e => setEstabelecimento(e.target.value)} className={ENTRADA} />}
      </Campo>
      <div className="grid grid-cols-2 gap-3">
        <Campo rotulo="Categoria">
          {id => <CaixaSelecao id={id} value={categoriaId} onChange={e => setCategoriaId(e.target.value)}><option value="">Sem categoria</option>{categorias.map(c => <option key={c.id} value={c.id}>{c.nome}</option>)}</CaixaSelecao>}
        </Campo>
        <Campo rotulo="Dia da compra">
          {id => <Input id={id} type="date" required value={dataCompra} onChange={e => setDataCompra(e.target.value)} className={ENTRADA} />}
        </Campo>
      </div>
      {erro && (
        <Erro testid={semLimite ? "card-insufficient-limit-alert" : undefined}>
          {erro.texto}
          {semLimite && (
            <Button type="button" variant="outline" className="mt-2.5 w-full bg-card font-semibold text-foreground" onClick={onMudarLimite}><SlidersHorizontal className="size-5" />Mudar limite</Button>
          )}
        </Erro>
      )}
      <Salvar enviando={enviando} testid="btn-submit-compra-cartao">Lançar compra</Salvar>
    </form>
  )
}
