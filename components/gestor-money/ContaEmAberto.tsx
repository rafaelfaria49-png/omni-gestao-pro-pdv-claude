"use client"

import * as React from "react"
import { Loader2 } from "lucide-react"
import type { CancelarContaInput, ConsultaFinanceiraSnapshot, DividaResumo, OperacaoFeedback, TituloFinanceiroResumo } from "@/lib/gestor-money/contracts"
import type { GestorMoneyGateway } from "@/lib/gestor-money/gateway"
import { formatarCentavosBRL, parseBigIntCentavos, subtrairCentavos } from "@/lib/gestor-money/money"
import { Button } from "@/components/ui/button"
import { Erro, Fichas, Folha } from "./pecas"
import { PagarFolha, type PagamentoInformado, type PedidoPagamento } from "./PagarFolha"
import { seletorDoPerfil } from "./shared"

type Contexto = {
  snapshot: ConsultaFinanceiraSnapshot
  gateway: GestorMoneyGateway
  onPronto: (feedback: OperacaoFeedback) => Promise<void> | void
}

/** Envia o comprovante escolhido, quando houver, e devolve o documento guardado. */
async function guardarComprovante({ snapshot, gateway }: Contexto, p: PagamentoInformado) {
  if (gateway.mode !== "real" || !p.comprovante?.conteudoBase64) return {}
  const { id } = await gateway.enviarComprovante(seletorDoPerfil(snapshot), { nomeArquivo: p.comprovante.nomeArquivo, conteudoBase64: p.comprovante.conteudoBase64 })
  return { documentoId: id }
}

/** Pagar uma conta da lista: parcela, conta fixa com valor previsto ou valor com juros, sempre pela mesma folha. */
export function usePagarConta(contexto: Contexto) {
  const { snapshot, gateway, onPronto } = contexto
  const [alvo, setAlvo] = React.useState<{ divida: DividaResumo; quitar: boolean; pedido: PedidoPagamento } | null>(null)

  const pagar = (divida: DividaResumo, { quitar = false, editar = false }: { quitar?: boolean; editar?: boolean } = {}) => {
    const [parcela, seguinte] = divida.parcelasAbertas ?? []
    const previsto = Boolean(divida.contaFixa?.valorEstimado)
    setAlvo({ divida, quitar, pedido: {
      chave: `${divida.id}:${quitar}:${Date.now()}`,
      titulo: quitar ? "Quitar tudo que falta" : parcela ? `Pagar parcela ${parcela.numero}` : `Pagar ${divida.descricao}`,
      valorCentavos: quitar || !parcela ? divida.saldoRestanteCentavos : parcela.restanteCentavos,
      // Conta de valor variável: vale o que veio neste mês. Com mais parcelas pela frente, o excesso abate a seguinte.
      maximoCentavos: previsto ? undefined : divida.saldoRestanteCentavos,
      excessoEhJuros: !previsto,
      valorFixo: quitar,
      comecarEditando: editar || previsto,
      dica: quitar ? undefined : previsto ? "Coloque o valor que veio na conta." : seguinte ? `Se pagar mais, o resto abate a parcela ${seguinte.numero}.`
        : parcela ? undefined : "Se pagar só uma parte, o resto continua em aberto.",
      comAnexo: true,
    } })
  }

  const registrar = async (p: PagamentoInformado) => {
    if (!alvo) return
    const { divida } = alvo, seletor = seletorDoPerfil(snapshot)
    const falta = parseBigIntCentavos(divida.saldoRestanteCentavos), pago = parseBigIntCentavos(p.valorCentavos)
    const previsto = Boolean(divida.contaFixa?.valorEstimado) && !alvo.quitar
    if (previsto) await gateway.informarValorConta(seletor, { tituloId: divida.id, natureza: "PAGAR", valorCentavos: p.valorCentavos })
    // Sem parcelas, pagar tudo o que falta é quitar. O que passa disso é juros, lançado como gasto à parte.
    const juros = !previsto && pago > falta ? subtrairCentavos(p.valorCentavos, divida.saldoRestanteCentavos) : null
    const quitar = alvo.quitar || previsto || Boolean(juros) || (!divida.parcelasAbertas?.length && pago === falta)
    let feedback = await gateway.pagarDivida(seletor, {
      dividaId: divida.id, quitar,
      valorCentavos: quitar ? undefined : p.valorCentavos,
      carteiraId: p.carteiraId, formaPagamento: p.formaPagamento, dataPagamento: p.dataPagamento,
      observacao: p.observacao, comprovante: p.comprovante,
      ...await guardarComprovante(contexto, p),
    })
    if (juros) {
      // A conta já está paga: uma falha aqui não pode pedir o pagamento de novo.
      feedback = await gateway.registrarDespesa(seletor, {
        descricao: `Juros e multa: ${divida.descricao}`.slice(0, 200), valorCentavos: juros, dataGasto: p.dataPagamento, pagoAgora: true,
        categoriaId: divida.categoriaId ?? "", carteiraId: p.carteiraId, formaPagamento: p.formaPagamento,
      }).then(() => ({ ...feedback, mensagem: `Conta paga, com ${formatarCentavosBRL(juros)} de juros e multa.` }),
        () => ({ ...feedback, mensagem: `Conta paga, mas faltou anotar ${formatarCentavosBRL(juros)} de juros. Lance como gasto.` }))
    }
    setAlvo(null)
    await onPronto(feedback)
  }

  return { pagar, folha: <PagarFolha pedido={alvo?.pedido ?? null} snapshot={snapshot} gateway={gateway} testid="dialog-pagar-divida" onFechar={() => setAlvo(null)} onPagar={registrar} /> }
}

/** O dinheiro de uma conta a receber entrou. */
export function useReceberConta({ snapshot, gateway, onPronto }: Contexto) {
  const [alvo, setAlvo] = React.useState<{ titulo: TituloFinanceiroResumo; pedido: PedidoPagamento } | null>(null)

  const receber = (titulo: TituloFinanceiroResumo) => {
    const previsto = Boolean(titulo.contaFixa?.valorEstimado)
    setAlvo({ titulo, pedido: {
      chave: `${titulo.id}:${Date.now()}`, titulo: `Receber ${titulo.descricao}`, receber: true,
      valorCentavos: titulo.restanteCentavos, maximoCentavos: previsto ? undefined : titulo.restanteCentavos, comecarEditando: previsto,
      dica: previsto ? "Coloque o valor que você recebeu." : "Se recebeu só uma parte, o resto continua em aberto.",
    } })
  }

  const registrar = async (p: PagamentoInformado) => {
    if (!alvo) return
    const { titulo } = alvo, seletor = seletorDoPerfil(snapshot), previsto = Boolean(titulo.contaFixa?.valorEstimado)
    if (previsto) await gateway.informarValorConta(seletor, { tituloId: titulo.id, natureza: "RECEBER", valorCentavos: p.valorCentavos })
    const quitar = previsto || p.valorCentavos === titulo.restanteCentavos
    const feedback = await gateway.receberConta(seletor, { tituloId: titulo.id, quitar, valorCentavos: quitar ? undefined : p.valorCentavos,
      carteiraId: p.carteiraId, formaPagamento: p.formaPagamento, dataPagamento: p.dataPagamento })
    setAlvo(null)
    await onPronto(feedback)
  }

  return { receber, folha: <PagarFolha pedido={alvo?.pedido ?? null} snapshot={snapshot} gateway={gateway} testid="dialog-receber-conta" onFechar={() => setAlvo(null)} onPagar={registrar} /> }
}

const MOTIVOS = ["Lancei errado", "Não vou mais pagar", "Já paguei de outro jeito"].map(m => ({ valor: m, rotulo: m }))
const MOTIVOS_RECEBER = ["Lancei errado", "Não vou mais receber", "Já recebi de outro jeito"].map(m => ({ valor: m, rotulo: m }))

/** Tira da lista uma conta sem pagamento. Ela não é apagada: fica como cancelada, com o motivo. */
export function TirarDaLista({ conta, snapshot, gateway, onFechar, onPronto }: Contexto & {
  conta: (Pick<CancelarContaInput, "tituloId" | "natureza"> & { descricao: string; valorCentavos: string; contaFixa?: boolean }) | null
  onFechar: () => void
}) {
  const ultima = React.useRef(conta)
  if (conta) ultima.current = conta
  const atual = conta ?? ultima.current
  const [motivo, setMotivo] = React.useState(MOTIVOS[0].valor)
  const [enviando, setEnviando] = React.useState(false)
  const [erro, setErro] = React.useState<string | null>(null)
  if (!atual) return null

  const tirar = async () => {
    setErro(null)
    setEnviando(true)
    try {
      const feedback = await gateway.cancelarConta(seletorDoPerfil(snapshot), { tituloId: atual.tituloId, natureza: atual.natureza, motivo })
      onFechar()
      await onPronto(feedback)
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : "Não foi possível tirar a conta da lista.")
    } finally {
      setEnviando(false)
    }
  }

  return (
    <Folha aberta={Boolean(conta)} onFechar={onFechar} titulo="Tirar da lista" descricao="Escolha o motivo para tirar esta conta da lista." testid="dialog-tirar-conta">
      <div className="mt-3 grid gap-4">
        <p className="text-[15px]"><strong className="font-semibold">{atual.descricao}</strong>, {formatarCentavosBRL(atual.valorCentavos)}, deixa de ser cobrada.
          {atual.contaFixa && " As próximas continuam entrando. Para parar todas, desligue em Contas fixas."}</p>
        <Fichas rotulo="Por quê?" valor={motivo} onMudar={setMotivo} opcoes={atual.natureza === "PAGAR" ? MOTIVOS : MOTIVOS_RECEBER} />
        {erro && <Erro>{erro}</Erro>}
        <Button type="button" data-testid="tirar-conta-confirmar" disabled={enviando} className="gm-toque-principal w-full font-semibold" onClick={() => void tirar()}>
          {enviando && <Loader2 className="size-5 motion-safe:animate-spin" />}Tirar da lista
        </Button>
      </div>
    </Folha>
  )
}
