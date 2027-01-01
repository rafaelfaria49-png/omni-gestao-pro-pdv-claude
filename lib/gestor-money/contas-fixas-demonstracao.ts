import { chaveDaRecorrencia, DIAS_ANTECEDENCIA_RECORRENCIA, primeiroVencimentoDesde, somarDiasCivis, trocarDia, vencimentosAte } from "@/lib/gastos/recorrencias-regra"
import {
  alternarContaFixaInputSchema, cancelarContaInputSchema, criarContaFixaInputSchema, editarContaFixaInputSchema,
  informarValorContaInputSchema, receberContaInputSchema, type ContaFixaResumo, type DividaResumo, type OperacaoFeedback, type TituloFinanceiroResumo,
} from "./contracts"
import { diasEntreDatasCivil, hojeSaoPaulo, parseBigIntCentavos, somarCentavos, subtrairCentavos } from "./money"
import type { PerfilSyntheticState } from "./synthetic-dataset"

type Validador<T> = { safeParse: (raw: unknown) => { success: true; data: T } | { success: false; error: { issues: Array<{ message: string }> } } }
type Ajudas = { nextId: (prefixo: string) => string; recusar: (codigo: string, mensagem: string) => Error }

/** As mesmas regras de `lib/gastos/recorrencias.ts`, sobre os dados fictícios. */
export function gerarContasFixasDemonstracao(st: PerfilSyntheticState, hoje = hojeSaoPaulo()) {
  for (const fixa of st.contasFixas.filter(c => c.ativo)) {
    const { datas, proximoEm, terminou } = vencimentosAte(fixa, somarDiasCivis(hoje, DIAS_ANTECEDENCIA_RECORRENCIA))
    for (const vencimento of datas) {
      const id = chaveDaRecorrencia(fixa.id, vencimento)
      const comum = { id, descricao: fixa.descricao, categoriaId: fixa.categoriaId, categoriaNome: fixa.categoriaNome, vencimento,
        contaFixa: { id: fixa.id, valorEstimado: fixa.valorVaria }, podeCancelar: true, createdAt: new Date().toISOString() }
      if (fixa.natureza === "PAGAR") {
        st.dividas.unshift({ ...comum, perfilId: st.perfil.perfilId, credor: fixa.contraparte || fixa.descricao, valorOriginalCentavos: fixa.valorCentavos,
          valorPagoCentavos: "0", saldoRestanteCentavos: fixa.valorCentavos, parcelasPagas: 0, parcelasTotal: 1,
          status: diasEntreDatasCivil(hoje, vencimento) < 0 ? "vencida" : "aberta",
          historico: [{ id: `${id}:criacao`, tipo: "CRIACAO", valorCentavos: fixa.valorCentavos, dataPagamento: hoje }] })
      } else {
        st.receber.unshift({ ...comum, natureza: "RECEBER", contraparte: fixa.contraparte || "Não informado", carteiraId: null, valorCentavos: fixa.valorCentavos,
          pagoCentavos: "0", restanteCentavos: fixa.valorCentavos, status: diasEntreDatasCivil(hoje, vencimento) < 0 ? "vencido" : "aberto", documentoIds: [] })
      }
    }
    fixa.proximoEm = proximoEm
    if (terminou) fixa.ativo = false
  }
}

export function operacoesContasFixasDemonstracao({ nextId, recusar }: Ajudas) {
  const validar = <T,>(schema: Validador<T>, raw: unknown): T => {
    const parsed = schema.safeParse(raw)
    if (!parsed.success) throw recusar("validacao_conta_fixa", parsed.error.issues[0]?.message ?? "Dados inválidos.")
    return parsed.data
  }
  const feito = (operacaoId: string, contratoG004: string, mensagem: string): OperacaoFeedback => ({ ok: true, operacaoId, contratoG004, mensagem })
  const achar = (st: PerfilSyntheticState, id: string) => {
    const fixa = st.contasFixas.find(c => c.id === id)
    if (!fixa) throw recusar("conta_fixa_indisponivel", "Esta conta fixa não está mais disponível.")
    return fixa
  }
  const nomeCategoria = (st: PerfilSyntheticState, id?: string) => st.categorias.find(c => c.id === id)?.nome ?? "Sem categoria"
  const daFixa = (t: DividaResumo | TituloFinanceiroResumo, id: string, hoje: string) => t.contaFixa?.id === id && Boolean(t.podeCancelar) && t.vencimento >= hoje

  return {
    criar(st: PerfilSyntheticState, raw: unknown) {
      const { primeiroVencimento, dia, categoriaId, contraparte, fimEm, ...p } = validar(criarContaFixaInputSchema, raw)
      const fixa: ContaFixaResumo = { ...p, id: nextId("fixa"), contraparte: contraparte ?? "", categoriaId: categoriaId ?? null, categoriaNome: nomeCategoria(st, categoriaId),
        dia: dia ?? Number(primeiroVencimento.slice(8, 10)), proximoEm: primeiroVencimento, fimEm: fimEm ?? null, ativo: true }
      st.contasFixas.push(fixa)
      return feito(fixa.id, "CONTA_FIXA_CRIAR", `${fixa.descricao} vai se repetir sozinha.`)
    },
    editar(st: PerfilSyntheticState, raw: unknown) {
      const p = validar(editarContaFixaInputSchema, raw), fixa = achar(st, p.id), hoje = hojeSaoPaulo()
      const mudaDia = p.dia !== undefined && p.dia !== fixa.dia && fixa.frequencia !== "SEMANAL"
      const dados = { descricao: p.descricao, categoriaId: p.categoriaId ?? null, categoriaNome: nomeCategoria(st, p.categoriaId) }
      const vence = (atual: string) => { const novo = mudaDia ? trocarDia(atual, p.dia!) : atual; return novo < hoje ? atual : novo }
      for (const d of st.dividas) if (daFixa(d, fixa.id, hoje)) {
        const mantem = fixa.valorVaria && !d.contaFixa!.valorEstimado
        Object.assign(d, dados, { credor: p.contraparte || p.descricao, vencimento: vence(d.vencimento) },
          mantem ? {} : { valorOriginalCentavos: p.valorCentavos, saldoRestanteCentavos: p.valorCentavos, contaFixa: { id: fixa.id, valorEstimado: p.valorVaria } })
      }
      for (const t of st.receber) if (daFixa(t, fixa.id, hoje)) {
        const mantem = fixa.valorVaria && !t.contaFixa!.valorEstimado
        Object.assign(t, dados, { contraparte: p.contraparte || "Não informado", vencimento: vence(t.vencimento) },
          mantem ? {} : { valorCentavos: p.valorCentavos, restanteCentavos: p.valorCentavos, contaFixa: { id: fixa.id, valorEstimado: p.valorVaria } })
      }
      Object.assign(fixa, dados, { contraparte: p.contraparte ?? "", valorCentavos: p.valorCentavos, valorVaria: p.valorVaria, fimEm: p.fimEm ?? null },
        mudaDia ? { dia: p.dia, proximoEm: trocarDia(fixa.proximoEm, p.dia!) } : {})
      return feito(fixa.id, "CONTA_FIXA_EDITAR", "Conta fixa atualizada.")
    },
    alternar(st: PerfilSyntheticState, raw: unknown) {
      const p = validar(alternarContaFixaInputSchema, raw), fixa = achar(st, p.id), hoje = hojeSaoPaulo()
      if (p.ativo) fixa.proximoEm = fixa.ativo ? fixa.proximoEm : primeiroVencimentoDesde(fixa, hoje)
      else if (p.cancelarAbertas) {
        st.dividas = st.dividas.filter(d => !daFixa(d, fixa.id, hoje))
        st.receber = st.receber.filter(t => !daFixa(t, fixa.id, hoje))
      }
      fixa.ativo = p.ativo
      return feito(fixa.id, "CONTA_FIXA_ATIVAR", p.ativo ? `${fixa.descricao} voltou a se repetir.` : `${fixa.descricao} não vai mais se repetir.`)
    },
    informarValor(st: PerfilSyntheticState, raw: unknown) {
      const p = validar(informarValorContaInputSchema, raw)
      const divida = p.natureza === "PAGAR" ? st.dividas.find(d => d.id === p.tituloId) : undefined
      const titulo = p.natureza === "RECEBER" ? st.receber.find(t => t.id === p.tituloId) : undefined
      const alvo = divida ?? titulo
      if (!alvo?.contaFixa || !alvo.podeCancelar) throw recusar("conta_indisponivel", "Só contas fixas sem pagamento podem mudar de valor.")
      alvo.contaFixa = { id: alvo.contaFixa.id, valorEstimado: false }
      if (divida) Object.assign(divida, { valorOriginalCentavos: p.valorCentavos, saldoRestanteCentavos: p.valorCentavos })
      if (titulo) Object.assign(titulo, { valorCentavos: p.valorCentavos, restanteCentavos: p.valorCentavos })
      return feito(alvo.id, "CONTA_VALOR", "Valor da conta atualizado.")
    },
    cancelar(st: PerfilSyntheticState, raw: unknown) {
      const p = validar(cancelarContaInputSchema, raw)
      const lista: Array<DividaResumo | TituloFinanceiroResumo> = p.natureza === "PAGAR" ? [...st.dividas, ...st.pagar] : st.receber
      const alvo = lista.find(t => t.id === p.tituloId)
      const pago = alvo ? parseBigIntCentavos("credor" in alvo ? alvo.valorPagoCentavos : alvo.pagoCentavos) : BigInt(0)
      if (!alvo || pago > BigInt(0)) throw recusar("conta_indisponivel", "Esta conta já tem pagamento ou não está mais disponível.")
      st.dividas = st.dividas.filter(d => d !== alvo)
      st.pagar = st.pagar.filter(t => t !== alvo)
      st.receber = st.receber.filter(t => t !== alvo)
      return feito(alvo.id, "CONTA_CANCELAR", "Conta retirada da lista.")
    },
    receber(st: PerfilSyntheticState, raw: unknown) {
      const p = validar(receberContaInputSchema, raw)
      const titulo = st.receber.find(t => t.id === p.tituloId && t.status !== "pago"), conta = st.contas.find(c => c.id === p.carteiraId && c.ativo)
      if (!titulo || !conta) throw recusar("conta_indisponivel", "Conta a receber não encontrada.")
      const valor = p.quitar ? titulo.restanteCentavos : p.valorCentavos!
      if (parseBigIntCentavos(valor) > parseBigIntCentavos(titulo.restanteCentavos)) throw recusar("valor_acima", "O valor passa do que falta receber.")
      titulo.pagoCentavos = somarCentavos([titulo.pagoCentavos, valor])
      titulo.restanteCentavos = subtrairCentavos(titulo.restanteCentavos, valor)
      titulo.status = titulo.restanteCentavos === "0" ? "pago" : "parcial"
      titulo.podeCancelar = false
      conta.saldoCentavos = somarCentavos([conta.saldoCentavos, valor])
      conta.entradasCentavos = somarCentavos([conta.entradasCentavos, valor])
      conta.quantidadeMovimentos += 1
      const id = nextId("mov")
      st.eventos.unshift({ id, movimentoId: id, carteiraId: conta.id, carteiraNome: conta.nome, categoriaId: titulo.categoriaId, categoria: titulo.categoriaNome,
        descricao: titulo.descricao, contraparte: titulo.contraparte, origem: "RECEBER_TITULO", dia: p.dataPagamento, ocorridoEm: `${p.dataPagamento}T12:00:00.000Z`,
        tipo: "entrada", valorCentavos: valor, transferencia: false, despesaCentavos: "0", receitaCentavos: valor, formaPagamento: p.formaPagamento })
      return feito(id, "RECEBER_TITULO", "Recebimento registrado na conta escolhida.")
    },
  }
}
