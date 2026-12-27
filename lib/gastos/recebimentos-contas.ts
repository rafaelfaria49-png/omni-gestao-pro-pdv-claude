/**
 * Vendas da loja nas contas do Gestor Money.
 *
 * O PDV grava UMA entrada por venda, pelo valor cheio e sem conta. Aqui essa entrada é LIDA
 * por forma de pagamento e distribuída nas contas que o dono escolheu, com a taxa e o prazo de
 * cada forma. Nada é gravado: cancelar, corrigir ou devolver uma venda reflete sozinho, porque
 * o cálculo parte sempre do que a venda é agora.
 *
 * PURO: sem Prisma e sem relógio. O que não dá para identificar fica sem conta, nunca é suposto.
 */
import { z } from "zod"

export const FORMAS_RECEBIMENTO = ["dinheiro", "pix", "cartaoDebito", "cartaoCredito"] as const
export type FormaRecebimento = (typeof FORMAS_RECEBIMENTO)[number]

export const MAX_PARCELAS_CARTAO = 18
/** Parcelas do crédito gravadas no recebimento (`parcelasCartao`); à vista e valor inválido dão `undefined`. */
export const parcelasDoCartao = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isInteger(v) && v > 1 && v <= MAX_PARCELAS_CARTAO ? v : undefined
export const PRAZOS_RECEBIMENTO = [0, 1, 14, 30] as const
/** Chave própria dentro de `StoreSettings.cardFees` ("taxas de cartão e regras financeiras por unidade"). */
export const CHAVE_RECEBIMENTOS = "recebimentosContas"
/** Origem do lançamento de taxa que só existe na leitura. */
export const ORIGEM_TAXA_RECEBIMENTO = "taxa_recebimento"
export const CATEGORIA_TAXA = "Taxas de cartão e Pix"
/** `transfer…` é a família neutra do Financeiro: o acerto muda o saldo e não vira gasto nem receita. */
export const ORIGEM_ACERTO_SALDO = "transferencia_ajuste"

const MAX_VERSOES = 120
const DIA_MS = 86_400_000
const ZERO = BigInt(0)

const regraSchema = z.object({
  contaId: z.string().min(1).max(191).nullable(),
  prazoDias: z.number().int().min(0).max(60),
  /** Em centésimos de por cento (1,99% = 199). Crédito: posição 0 = à vista, 1 = 2x… */
  taxas: z.array(z.number().int().min(0).max(5000)).min(1).max(MAX_PARCELAS_CARTAO),
}).strict()

const formasSchema = z.object({ dinheiro: regraSchema, pix: regraSchema, cartaoDebito: regraSchema, cartaoCredito: regraSchema }).strict()
const versaoSchema = z.object({ desde: z.string().datetime(), formas: formasSchema }).strict()

/** O que a tela envia. `corrigirTudo`: refaz também as vendas já contadas; sem ele, só as próximas mudam. */
export const salvarRecebimentosSchema = z.object({ formas: formasSchema, corrigirTudo: z.boolean() }).strict()
export type SalvarRecebimentosInput = z.infer<typeof salvarRecebimentosSchema>

/** Dinheiro vivo fica no caixa; Pix e cartão, em qualquer conta que não seja a de crédito. */
export const contaServeParaForma = (tipo: string, forma: FormaRecebimento) =>
  forma === "dinheiro" ? tipo === "dinheiro" || tipo === "caixa" : tipo !== "credito" && tipo !== "dinheiro"

const configSchema = z.object({
  v: z.literal(1),
  categoriaTaxaId: z.string().min(1).max(191).nullable(),
  /** Da mais antiga para a mais nova. Mudar a taxa cria uma versão: venda antiga mantém a taxa dela. */
  versoes: z.array(versaoSchema).min(1).max(MAX_VERSOES),
}).strict()

export type RegraRecebimento = z.infer<typeof regraSchema>
export type VersaoRecebimentos = z.infer<typeof versaoSchema>
export type ConfigRecebimentos = z.infer<typeof configSchema>

export class RecebimentosConfigError extends Error {}

const objeto = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null

/** `null` = loja sem o vínculo. Cadastro ilegível é erro: ignorá-lo mostraria um saldo errado como certo. */
export function lerConfigRecebimentos(cardFees: unknown): ConfigRecebimentos | null {
  const bruto = objeto(cardFees)?.[CHAVE_RECEBIMENTOS]
  if (bruto === undefined || bruto === null) return null
  const lido = configSchema.safeParse(bruto)
  if (!lido.success) throw new RecebimentosConfigError("recebimentos_config_invalida")
  return lido.data
}

/**
 * O cadastro de maquininhas do navegador trata qualquer `cardFees` como cadastro completo: ver só
 * esta chave apagaria as maquininhas ativas e travaria o cartão no PDV. Ela nunca sai na rota de
 * configurações da loja, e gravar por lá não a apaga.
 */
export function semRecebimentos(cardFees: unknown): unknown {
  const o = objeto(cardFees)
  if (!o || !(CHAVE_RECEBIMENTOS in o)) return cardFees
  const { [CHAVE_RECEBIMENTOS]: _interno, ...resto } = o
  return Object.keys(resto).length ? resto : null
}
export function preservarRecebimentos(novo: unknown, atual: unknown): unknown {
  const guardado = objeto(atual)?.[CHAVE_RECEBIMENTOS]
  const base = semRecebimentos(novo)
  if (guardado === undefined) return base
  return { ...(objeto(base) ?? {}), [CHAVE_RECEBIMENTOS]: guardado }
}

/** "1,99" ou "1.99" → 199. `null` quando não é uma taxa de 0 a 50%. */
export function lerTaxa(texto: string): number | null {
  const t = texto.trim().replace(/\s*%$/, "").replace(",", ".")
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(t)) return null
  const taxa = Math.round(Number(t) * 100)
  return taxa <= 5000 ? taxa : null
}
export const textoTaxa = (taxa: number) => (taxa / 100).toLocaleString("pt-BR", { minimumFractionDigits: taxa % 100 ? 2 : 0 })

/** Taxa em centavos, arredondada como na maquininha (meio centavo para cima). */
export function taxaCentavos(bruto: bigint, taxa: number): bigint {
  return (bruto * BigInt(taxa) + BigInt(5000)) / BigInt(10000)
}

export type VendaRecebida = {
  at: Date
  formas: Record<FormaRecebimento, bigint>
  /** Carnê recebido no balcão: não diz em que conta caiu. */
  semDestino: bigint
  /** Só as linhas de crédito parceladas; o restante do crédito é à vista. */
  parcelasCredito: Array<{ valor: bigint; parcelas: number }>
}
export type MovimentoLido = {
  id: string
  tipo: string
  origem: string
  referenciaId: string | null
  receberTituloId: string | null
  carteiraId: string | null
  formaPagamento: string | null
  instante: Date
  valor: bigint
}
export type ReciboTitulo = { em: Date; formas: Array<{ forma: FormaRecebimento | null; valor: bigint; parcelas?: number }> }
export type DevolucaoLida = { vendaRef: string; forma: "dinheiro" | "pix" | "estorno_cartao" | null }

export type ParteConta = {
  forma: FormaRecebimento | null
  carteiraId: string | null
  valor: bigint
  taxa: bigint
  caiEm: Date
}

/** Reais do payload da venda em centavos exatos; `null` quando não é um valor de dinheiro. */
export function centavosDeReais(v: unknown): bigint | null {
  const n = typeof v === "number" ? v : 0
  if (!Number.isFinite(n) || n < 0) return null
  const c = Math.round(n * 100)
  return Number.isSafeInteger(c) ? BigInt(c) : null
}

/** O PDV aceita até 2 centavos de diferença entre a soma das formas e o total da venda. */
const FOLGA_CENTAVOS = BigInt(2)

export function lerVendaRecebida(v: { at: Date; total: number; breakdown: unknown; parcelas: unknown }): VendaRecebida | null {
  const pb = objeto(v.breakdown)
  if (!pb) return null
  const formas = {} as Record<FormaRecebimento, bigint>
  for (const f of FORMAS_RECEBIMENTO) {
    const c = centavosDeReais(pb[f])
    if (c === null) return null
    formas[f] = c
  }
  const total = centavosDeReais(v.total), aPrazo = centavosDeReais(pb.aPrazo), vale = centavosDeReais(pb.creditoVale), carne = centavosDeReais(pb.carne)
  if (total === null || aPrazo === null || vale === null || carne === null) return null
  // Mesma regra da entrada gravada no Financeiro: total menos fiado e vale.
  const sobra = total - aPrazo - vale - carne - FORMAS_RECEBIMENTO.reduce((s, f) => s + formas[f], ZERO)
  if (sobra > FOLGA_CENTAVOS || sobra < -FOLGA_CENTAVOS) return null
  if (sobra !== ZERO) {
    const maior = FORMAS_RECEBIMENTO.reduce((a, b) => (formas[b] > formas[a] ? b : a))
    if (formas[maior] + sobra < ZERO) return null
    formas[maior] += sobra
  }
  const lidas: VendaRecebida["parcelasCredito"] = []
  for (const p of Array.isArray(v.parcelas) ? v.parcelas.slice(0, 20) : []) {
    const o = objeto(p), valor = centavosDeReais(o?.valor), n = parcelasDoCartao(o?.parcelas)
    if (valor && valor > ZERO && n) lidas.push({ valor, parcelas: n })
  }
  // Pagamento corrigido depois da venda: as parcelas antigas deixam de valer.
  const parcelado = lidas.reduce((s, p) => s + p.valor, ZERO)
  return { at: v.at, formas, semDestino: carne, parcelasCredito: parcelado <= formas.cartaoCredito ? lidas : [] }
}

type Entrada = {
  config: ConfigRecebimentos
  /** Contas do perfil. O saldo digitado no cadastro já inclui o que veio antes dele. */
  contas: ReadonlyMap<string, { criadaEm: Date }>
  movimentos: readonly MovimentoLido[]
  vendas: ReadonlyMap<string, VendaRecebida>
  devolucoes: ReadonlyMap<string, DevolucaoLida>
  recibos: ReadonlyMap<string, readonly ReciboTitulo[]>
}

const somaDe = (ps: readonly { valor: bigint }[]) => ps.reduce((s, p) => s + p.valor, ZERO)
/** Mesmo recebimento gravado em mais de uma tabela, na mesma transação. */
const MESMO_ATO_MS = 5 * 60_000

/**
 * Partes por movimento. Movimento ausente do mapa segue exatamente como hoje.
 * `valor` soma sempre o valor do movimento; `taxa` acompanha o sentido dele (estorno devolve a taxa).
 */
export function distribuirRecebimentos(e: Entrada): Map<string, ParteConta[]> {
  const versoes = e.config.versoes
  const inicio = new Date(versoes[0].desde)
  const versaoEm = (t: Date) => versoes.reduce((atual, v) => (new Date(v.desde) <= t ? v : atual), versoes[0])
  const saida = new Map<string, ParteConta[]>()

  const parte = (forma: FormaRecebimento, valor: bigint, em: Date, parcelas = 1): ParteConta => {
    const regra = versaoEm(em).formas[forma]
    const caiEm = new Date(em.getTime() + regra.prazoDias * DIA_MS)
    const conta = regra.contaId ? e.contas.get(regra.contaId) : undefined
    if (!conta || caiEm < inicio || caiEm < conta.criadaEm) return { forma, carteiraId: null, valor, taxa: ZERO, caiEm }
    const taxa = regra.taxas[Math.min(parcelas, regra.taxas.length) - 1]
    return { forma, carteiraId: regra.contaId, valor, taxa: taxaCentavos(valor, taxa), caiEm }
  }
  const partesDaVenda = (v: VendaRecebida): ParteConta[] => [...FORMAS_RECEBIMENTO.flatMap(forma => {
    if (forma !== "cartaoCredito") return v.formas[forma] > ZERO ? [parte(forma, v.formas[forma], v.at)] : []
    const parcelado = v.parcelasCredito.map(p => parte(forma, p.valor, v.at, p.parcelas))
    const aVista = v.formas.cartaoCredito - somaDe(v.parcelasCredito)
    return aVista > ZERO ? [parte(forma, aVista, v.at), ...parcelado] : parcelado
  }), ...(v.semDestino > ZERO ? [{ forma: null, carteiraId: null, valor: v.semDestino, taxa: ZERO, caiEm: v.at }] : [])]
  /** Dinheiro que volta ao cliente sai das mesmas contas, na mesma proporção, com a taxa devolvida. */
  const devolver = (originais: ParteConta[], valor: bigint, em: Date): ParteConta[] | null => {
    const total = somaDe(originais)
    if (total <= ZERO || valor > total) return null
    let falta = valor
    return originais.map((p, i) => {
      const v = i === originais.length - 1 ? falta : (p.valor * valor) / total
      falta -= v
      return { forma: p.forma, carteiraId: p.carteiraId ?? contaDe(p.forma, em), valor: v,
        taxa: p.valor > ZERO ? (p.taxa * v) / p.valor : ZERO,
        // Cancelada antes de cair: a volta espera a entrada, e as duas se anulam no mesmo dia.
        caiEm: p.caiEm > em ? p.caiEm : em }
    })
  }
  /** Venda anterior ao vínculo, devolvida depois dele: o dinheiro sai da conta de agora. */
  const contaDe = (forma: FormaRecebimento | null, em: Date): string | null => {
    const id = forma ? versaoEm(em).formas[forma].contaId : null
    const conta = id ? e.contas.get(id) : undefined
    return conta && em >= inicio && em >= conta.criadaEm ? id : null
  }
  const guardar = (m: MovimentoLido, partes: ParteConta[] | null) => {
    if (partes?.some(p => p.carteiraId) && somaDe(partes) === m.valor) saida.set(m.id, partes)
  }

  const ordenados = e.movimentos.filter(m => !m.carteiraId).sort((a, b) => a.instante.getTime() - b.instante.getTime())
  const recibosUsados = new Set<ReciboTitulo>()
  const recebidos = new Map<string, Array<{ valor: bigint; partes: ParteConta[] }>>()

  for (const m of ordenados) {
    const origem = m.origem.trim().toLowerCase()
    if (origem === "venda" && m.tipo === "entrada" && m.referenciaId) {
      const v = e.vendas.get(m.referenciaId)
      guardar(m, v ? partesDaVenda(v) : null)
    } else if (origem === "cancelamento_pdv" && m.tipo === "saida" && m.referenciaId) {
      const v = e.vendas.get(m.referenciaId)
      guardar(m, v ? devolver(partesDaVenda(v), m.valor, m.instante) : null)
    } else if (origem === "devolucao_pdv" && m.tipo === "saida" && m.referenciaId) {
      const d = e.devolucoes.get(m.referenciaId)
      if (!d?.forma) continue
      if (d.forma === "estorno_cartao") {
        const v = e.vendas.get(d.vendaRef)
        const cartao = v ? partesDaVenda(v).filter(p => p.forma === "cartaoCredito" || p.forma === "cartaoDebito") : []
        guardar(m, devolver(cartao, m.valor, m.instante))
      } else {
        guardar(m, [{ forma: d.forma, carteiraId: contaDe(d.forma, m.instante), valor: m.valor, taxa: ZERO, caiEm: m.instante }])
      }
    } else if ((origem === "receber" || origem === "receber_parcial") && m.tipo === "entrada") {
      const titulo = m.receberTituloId ?? m.referenciaId
      const direta = formaRecebimento(m.formaPagamento)
      let partes: ParteConta[] | null = direta ? [parte(direta, m.valor, m.instante)] : null
      if (!partes && titulo) {
        const perto = (e.recibos.get(titulo) ?? [])
          .filter(r => !recibosUsados.has(r) && somaDe(r.formas) === m.valor && Math.abs(r.em.getTime() - m.instante.getTime()) <= MESMO_ATO_MS)
          // O que sabe todas as formas vale mais que o que diz só "misto".
          .sort((a, b) => Number(a.formas.some(f => !f.forma)) - Number(b.formas.some(f => !f.forma))
            || Math.abs(a.em.getTime() - m.instante.getTime()) - Math.abs(b.em.getTime() - m.instante.getTime()))[0]
        if (perto) {
          recibosUsados.add(perto)
          partes = perto.formas.map(f => f.forma ? parte(f.forma, f.valor, m.instante, f.parcelas)
            : { forma: null, carteiraId: null, valor: f.valor, taxa: ZERO, caiEm: m.instante })
        }
      }
      if (titulo && partes) recebidos.set(titulo, [...(recebidos.get(titulo) ?? []), { valor: m.valor, partes }])
      guardar(m, partes)
    } else if (origem.startsWith("estorno_receber") && m.tipo === "saida") {
      const titulo = m.receberTituloId ?? m.referenciaId
      const lista = titulo ? recebidos.get(titulo) ?? [] : []
      // O último recebimento de mesmo valor; senão, todos os que ainda não voltaram.
      const ultimo = lista.findLastIndex(r => r.valor === m.valor)
      const alvo = ultimo >= 0 ? lista.splice(ultimo, 1) : somaDe(lista) === m.valor ? lista.splice(0) : []
      guardar(m, alvo.length ? devolver(alvo.flatMap(r => r.partes), m.valor, m.instante) : null)
    }
  }
  return saida
}

const APELIDOS: Record<string, FormaRecebimento> = {
  dinheiro: "dinheiro", especie: "dinheiro", pix: "pix",
  cartaodebito: "cartaoDebito", cartaodedebito: "cartaoDebito", debito: "cartaoDebito",
  cartaocredito: "cartaoCredito", cartaodecredito: "cartaoCredito", credito: "cartaoCredito",
}
/** Só as formas que chegam a uma conta. Vale, fiado, carnê e "misto" devolvem `null`. */
export function formaRecebimento(raw: unknown): FormaRecebimento | null {
  if (typeof raw !== "string") return null
  return APELIDOS[raw.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z]/g, "")] ?? null
}

/**
 * Mantém a história: o que já entrou segue a regra da época, salvo quando o dono pede para corrigir tudo.
 * O começo é o cadastro da conta, quando o saldo de partida foi informado: vale também para a forma que
 * só agora ganhou uma conta.
 */
export function proximaConfig(atual: ConfigRecebimentos | null, p: {
  formas: VersaoRecebimentos["formas"]; categoriaTaxaId: string | null; agora: Date
  contas: ReadonlyMap<string, { criadaEm: Date }>; corrigirTudo: boolean
}): ConfigRecebimentos {
  const base = { v: 1 as const, categoriaTaxaId: p.categoriaTaxaId }
  const cadastros = FORMAS_RECEBIMENTO.flatMap(f => p.contas.get(p.formas[f].contaId ?? "")?.criadaEm.getTime() ?? [])
  const inicio = new Date(Math.min(...cadastros, atual ? new Date(atual.versoes[0].desde).getTime() : p.agora.getTime())).toISOString()
  if (!atual || p.corrigirTudo) return { ...base, versoes: [{ desde: inicio, formas: p.formas }] }
  if (atual.versoes.length >= MAX_VERSOES) throw new RecebimentosConfigError("recebimentos_versoes_excedidas")
  const novas = FORMAS_RECEBIMENTO.filter(f => p.formas[f].contaId && atual.versoes.every(v => !v.formas[f].contaId))
  const anteriores = atual.versoes.map((v, i) => ({
    desde: i ? v.desde : inicio, formas: { ...v.formas, ...Object.fromEntries(novas.map(f => [f, p.formas[f]])) },
  }))
  return { ...base, versoes: [...anteriores, { desde: p.agora.toISOString(), formas: p.formas }] }
}
export const vinculoLigado = (c: ConfigRecebimentos | null) =>
  Boolean(c && FORMAS_RECEBIMENTO.some(f => c.versoes[c.versoes.length - 1].formas[f].contaId))
