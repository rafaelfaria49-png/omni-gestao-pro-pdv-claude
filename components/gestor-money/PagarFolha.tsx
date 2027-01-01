"use client"

import * as React from "react"
import { Check, Loader2, PenLine } from "lucide-react"
import type { ComprovanteUploadDraft, ConsultaFinanceiraSnapshot, MeioPagamentoGasto } from "@/lib/gestor-money/contracts"
import type { GestorMoneyGateway } from "@/lib/gestor-money/gateway"
import { contaParaMeio, formatarCentavosBRL, hojeSaoPaulo, meioParaConta, parseBigIntCentavos, parseBRLParaCentavos, rotuloMeioPagamento, somarDias, subtrairCentavos } from "@/lib/gestor-money/money"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { centavosParaTexto } from "./QuickEntrySheet"
import { Erro, Fichas, Folha, JuntarComprovante } from "./pecas"
import { ValorGrande } from "./shared"

const MEIOS: MeioPagamentoGasto[] = ["pix", "boleto", "debito", "dinheiro", "transferencia"]

export interface PagamentoInformado {
  valorCentavos: string
  carteiraId: string
  formaPagamento: MeioPagamentoGasto
  dataPagamento: string
  observacao?: string
  comprovante?: ComprovanteUploadDraft
}

export interface PedidoPagamento {
  /** Muda a cada abertura: a folha começa sempre limpa. */
  chave: string
  titulo: string
  valorCentavos: string
  /** O que falta ao todo; acima disso o pagamento não é aceito. Ausente quando o valor da conta varia. */
  maximoCentavos?: string
  /** O que passar do que falta é aceito e vira juros e multa. */
  excessoEhJuros?: boolean
  /** Dinheiro que entra, em vez de sair. */
  receber?: boolean
  valorFixo?: boolean
  comecarEditando?: boolean
  dica?: string
  /** Pagamentos que guardam comprovante e observação. */
  comAnexo?: boolean
}

/** Folha única de pagamento: conta, parcela, fatura do cartão ou valor recebido. */
export function PagarFolha({ pedido, snapshot, gateway, testid, onFechar, onPagar }: {
  pedido: PedidoPagamento | null
  snapshot: ConsultaFinanceiraSnapshot
  gateway: GestorMoneyGateway
  testid?: string
  onFechar: () => void
  /** Registra o pagamento; o erro aparece na própria folha. */
  onPagar: (pagamento: PagamentoInformado) => Promise<void>
}) {
  // Mantém o conteúdo enquanto a folha desce.
  const ultimo = React.useRef(pedido)
  if (pedido) ultimo.current = pedido
  const atual = pedido ?? ultimo.current
  return (
    <Folha aberta={Boolean(pedido)} onFechar={onFechar} titulo={atual?.titulo ?? "Pagar"} descricao="Confira o valor, a conta e a data antes de registrar." testid={testid}>
      {atual && <Formulario key={atual.chave} pedido={atual} snapshot={snapshot} gateway={gateway} onPagar={onPagar} />}
    </Folha>
  )
}

function Formulario({ pedido, snapshot, gateway, onPagar }: {
  pedido: PedidoPagamento
  snapshot: ConsultaFinanceiraSnapshot
  gateway: GestorMoneyGateway
  onPagar: (pagamento: PagamentoInformado) => Promise<void>
}) {
  const hoje = hojeSaoPaulo()
  const contas = snapshot.contas.filter(c => c.ativo)
  const [editando, setEditando] = React.useState(Boolean(pedido.comecarEditando))
  const [texto, setTexto] = React.useState(() => centavosParaTexto(pedido.valorCentavos))
  const [carteiraId, setCarteiraId] = React.useState(contas[0]?.id ?? "")
  const [formaPagamento, setFormaPagamento] = React.useState<MeioPagamentoGasto>(() => meioParaConta(contas, contas[0]?.id ?? "", "pix"))
  const [quando, setQuando] = React.useState<"hoje" | "ontem" | "outro">("hoje")
  const [outroDia, setOutroDia] = React.useState(hoje)
  const [observacao, setObservacao] = React.useState<string | null>(null)
  const [comprovante, setComprovante] = React.useState<ComprovanteUploadDraft | undefined>()
  const [enviando, setEnviando] = React.useState(false)
  const [erro, setErro] = React.useState<string | null>(null)
  const conta = contas.find(c => c.id === carteiraId)
  const idValor = React.useId()
  const digitado = pedido.valorFixo ? null : parseBRLParaCentavos(texto)
  const juros = pedido.excessoEhJuros && pedido.maximoCentavos && digitado && parseBigIntCentavos(digitado) > parseBigIntCentavos(pedido.maximoCentavos)
    ? subtrairCentavos(digitado, pedido.maximoCentavos) : null

  const registrar = async (e: React.FormEvent) => {
    e.preventDefault()
    const valorCentavos = pedido.valorFixo ? pedido.valorCentavos : parseBRLParaCentavos(texto)
    if (!valorCentavos || parseBigIntCentavos(valorCentavos) <= BigInt(0)) return setErro("Informe um valor de pagamento válido.")
    if (pedido.maximoCentavos && !pedido.excessoEhJuros && parseBigIntCentavos(valorCentavos) > parseBigIntCentavos(pedido.maximoCentavos)) {
      return setErro(`O valor passa do que falta: ${formatarCentavosBRL(pedido.maximoCentavos)}.`)
    }
    if (!conta) return setErro(pedido.receber ? "Escolha a conta em que o dinheiro entrou." : "Escolha a conta de onde o dinheiro saiu.")
    setErro(null)
    setEnviando(true)
    try {
      await onPagar({
        valorCentavos, carteiraId, formaPagamento,
        dataPagamento: quando === "hoje" ? hoje : quando === "ontem" ? somarDias(hoje, -1) : outroDia,
        observacao: observacao?.trim() || undefined,
        comprovante,
      })
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : "Não foi possível registrar o pagamento.")
    } finally {
      setEnviando(false)
    }
  }

  return (
    <form onSubmit={registrar} className="mt-3 grid gap-4">
      <div>
        {editando ? (
          <>
            <label htmlFor={idValor} className="mb-2 block text-sm font-semibold">Valor (R$)</label>
            <Input id={idValor} data-testid="debt-pay-value" inputMode="decimal" autoFocus value={texto} onChange={e => setTexto(e.target.value)} onFocus={e => e.target.select()}
              className="bg-card font-display font-semibold tabular-nums [--density-control-h:3.5rem] [--density-control-text:1.5rem] dark:bg-card" />
          </>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">Valor</p>
            <div className="flex items-center justify-between gap-3">
              <ValorGrande centavos={pedido.valorCentavos} className="min-w-0 text-[2.5rem] leading-tight" classeCifra="text-2xl text-muted-foreground" />
              {!pedido.valorFixo && (
                <button type="button" data-testid="pagar-mudar-valor" onClick={() => setEditando(true)}
                  className="flex min-h-12 shrink-0 items-center gap-1.5 rounded-full px-2 text-[15px] font-semibold text-primary focus-visible:outline-2 focus-visible:outline-ring">
                  <PenLine aria-hidden="true" className="size-[1.125rem]" />Mudar
                </button>
              )}
            </div>
          </>
        )}
        {juros ? <p role="status" data-testid="pagar-juros" className="mt-1 text-sm font-semibold text-(--gm-aviso-texto)">{formatarCentavosBRL(juros)} a mais entram como juros e multa.</p>
          : pedido.dica && <p className="mt-1 text-sm text-muted-foreground">{pedido.dica}</p>}
      </div>

      {contas.length === 0 ? <Erro>Ligue ou crie uma conta antes de registrar o pagamento.</Erro> : (
        <div>
          <Fichas rotulo={pedido.receber ? "Entrou em qual conta?" : "Saiu de qual conta?"} valor={carteiraId} onMudar={id => { setCarteiraId(id); setFormaPagamento(meio => meioParaConta(contas, id, meio)) }} opcoes={contas.map(c => ({ valor: c.id, rotulo: c.nome }))} />
          {conta && <p className="mt-1.5 text-sm text-muted-foreground">Saldo: {formatarCentavosBRL(conta.saldoCentavos)}</p>}
        </div>
      )}
      <Fichas rotulo={pedido.receber ? "Como recebeu?" : "Como pagou?"} valor={formaPagamento} onMudar={meio => { setFormaPagamento(meio); setCarteiraId(id => contaParaMeio(contas, id, meio)) }} opcoes={MEIOS.map(meio => ({ valor: meio, rotulo: rotuloMeioPagamento(meio) }))} />
      <div>
        <Fichas rotulo="Quando?" valor={quando} onMudar={setQuando}
          opcoes={[{ valor: "hoje", rotulo: "Hoje" }, { valor: "ontem", rotulo: "Ontem" }, { valor: "outro", rotulo: "Outro dia" }]} />
        {quando === "outro" && <Input type="date" aria-label={pedido.receber ? "Dia do recebimento" : "Dia do pagamento"} required value={outroDia} onChange={e => setOutroDia(e.target.value)} className="mt-2.5 bg-card dark:bg-card" />}
      </div>

      {pedido.comAnexo && (
        <div>
          <JuntarComprovante valor={comprovante} onMudar={setComprovante} snapshot={snapshot} gateway={gateway} disabled={enviando} />
          {observacao === null ? (
            <button type="button" onClick={() => setObservacao("")} className="min-h-12 w-full text-[15px] font-semibold text-primary focus-visible:outline-2 focus-visible:outline-ring">Escrever uma observação</button>
          ) : (
            <Input aria-label="Observação" placeholder="Observação" autoFocus maxLength={500} value={observacao} onChange={e => setObservacao(e.target.value)} className="mt-2.5 bg-card dark:bg-card" />
          )}
        </div>
      )}

      {erro && <Erro>{erro}</Erro>}
      <div className="sticky bottom-0 -mx-4 bg-background px-4 pt-1">
        <Button type="submit" data-testid="debt-pay-submit" disabled={enviando || !conta} className="gm-toque-principal w-full font-semibold">
          {enviando ? <Loader2 className="size-5 motion-safe:animate-spin" /> : <Check className="size-5" />}{enviando ? "Registrando…" : pedido.receber ? "Registrar recebimento" : "Registrar pagamento"}
        </Button>
        <p className="mt-2.5 text-center text-sm text-muted-foreground">{pedido.receber ? "O app só anota. O dinheiro entra pelo seu banco." : "O app só anota. O dinheiro sai pelo seu banco."}</p>
      </div>
    </form>
  )
}
