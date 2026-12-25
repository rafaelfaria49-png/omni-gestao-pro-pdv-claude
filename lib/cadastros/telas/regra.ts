/**
 * Tabela de telas · regra de preço (núcleo puro, sem banco e sem rede).
 *
 * Dinheiro sempre em centavos inteiros. Cada loja tem a própria regra: `REGRA_SUGERIDA` só preenche o
 * formulário na primeira vez, e nenhum preço existe antes de a loja salvar a dela.
 * As faixas sugeridas são as aprovadas em OPS-V4-RAFACELL-PRECIFICACAO-001.
 */
import { asCentavos, CENTAVOS_MAX, formatCentavos } from "@/lib/comercial/custos/money"

export const QUALIDADES_TELA = ["entrada", "premium", "top"] as const
export type QualidadeTela = (typeof QUALIDADES_TELA)[number]

/** Garantia legal de produto e serviço duráveis (CDC, art. 26, II). */
export const GARANTIA_MINIMA_DIAS = 90
export const GARANTIA_MAXIMA_DIAS = 1825

/** `ate` em centavos, inclusive; `null` só na última faixa. `valor`: centavos (soma) ou centésimos (multiplica: 170 = ×1,7). */
export type FaixaPreco = { ate: number | null; tipo: "soma" | "multiplica"; valor: number }
export type BrindeTela = { id: "pelicula" | "capinha"; ativo: boolean; custoCentavos: number }
export type InfoQualidade = { nome: string; garantiaDias: number; texto: string }
export type ConfigTelas = {
  faixas: FaixaPreco[]
  brindes: BrindeTela[]
  qualidades: Record<QualidadeTela, InfoQualidade>
}

/** `precoManualCentavos` só existe quando a loja quis um preço diferente da regra. */
export type OpcaoTela = { custoCentavos: number; precoManualCentavos?: number }
export type OpcoesTela = Partial<Record<QualidadeTela, OpcaoTela>>

export const NOME_BRINDE: Record<BrindeTela["id"], string> = { pelicula: "película", capinha: "capinha" }

export const REGRA_SUGERIDA: ConfigTelas = {
  faixas: [
    { ate: 20_000, tipo: "soma", valor: 20_000 },
    { ate: 70_000, tipo: "multiplica", valor: 200 },
    { ate: 100_000, tipo: "soma", valor: 70_000 },
    { ate: null, tipo: "multiplica", valor: 170 },
  ],
  brindes: [
    { id: "pelicula", ativo: true, custoCentavos: 150 },
    { id: "capinha", ativo: true, custoCentavos: 350 },
  ],
  qualidades: {
    entrada: { nome: "Entrada", garantiaDias: 90, texto: "A mais em conta. Funciona bem, com cores e brilho mais simples que os da original." },
    premium: { nome: "Premium", garantiaDias: 180, texto: "Imagem e toque mais próximos da tela original." },
    top: { nome: "Top", garantiaDias: 365, texto: "A mais fiel à original em cor, brilho e toque." },
  },
}

/** Custo ausente, zero ou inválido não gera preço. Meio centavo arredonda para cima. */
export function precoPelaRegra(custoCentavos: number | null | undefined, faixas: readonly FaixaPreco[]): number | null {
  const custo = asCentavos(custoCentavos)
  if (!custo) return null
  const faixa = faixas.find((f) => f.ate === null || custo <= f.ate)
  if (!faixa) return null
  const preco = faixa.tipo === "soma" ? custo + faixa.valor : Math.floor((custo * faixa.valor + 50) / 100)
  return asCentavos(preco)
}

export function custoBrindes(config: ConfigTelas): number {
  return config.brindes.reduce((soma, b) => soma + (b.ativo ? b.custoCentavos : 0), 0)
}

export type PrecoTela = { precoCentavos: number; pelaRegra: boolean; sobraCentavos: number }

export function precificar(opcao: OpcaoTela | undefined, config: ConfigTelas): PrecoTela | null {
  if (!opcao) return null
  const sugerido = precoPelaRegra(opcao.custoCentavos, config.faixas)
  const manual = asCentavos(opcao.precoManualCentavos)
  const preco = manual || sugerido
  if (!preco) return null
  return {
    precoCentavos: preco,
    pelaRegra: !manual || manual === sugerido,
    sobraCentavos: preco - opcao.custoCentavos - custoBrindes(config),
  }
}

export function garantiaPorExtenso(dias: number): string {
  if (dias % 365 === 0) return dias === 365 ? "1 ano" : `${dias / 365} anos`
  if (dias > GARANTIA_MINIMA_DIAS && dias % 30 === 0) return `${dias / 30} meses`
  return `${dias} dias`
}

/** "R$ 310" quando é valor cheio; "R$ 1.701,70" quando tem centavos. */
export function dinheiroCurto(centavos: number): string {
  return formatCentavos(centavos).replace(/\u00a0/g, " ").replace(/,00$/, "")
}

type Validado<T> = { ok: true; value: T } | { ok: false; message: string }
const falha = (message: string) => ({ ok: false as const, message })
const objeto = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null
const textoLimpo = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "")

export function validarConfig(raw: unknown): Validado<ConfigTelas> {
  const o = objeto(raw)
  if (!o || !Array.isArray(o.faixas) || !Array.isArray(o.brindes)) return falha("Regra de preço incompleta.")
  if (o.faixas.length < 1 || o.faixas.length > 8) return falha("Use de 1 a 8 faixas de custo.")

  const faixas: FaixaPreco[] = []
  let anterior = 0
  for (const [i, item] of o.faixas.entries()) {
    const f = objeto(item)
    const ultima = i === o.faixas.length - 1
    const ate = ultima ? null : asCentavos(f?.ate)
    if (!ultima && (!ate || ate <= anterior)) return falha("Cada faixa precisa terminar em um custo maior que o da anterior.")
    if (f?.tipo !== "soma" && f?.tipo !== "multiplica") return falha("Escolha somar ou multiplicar em cada faixa.")
    const valor = asCentavos(f.valor)
    if (valor === null) return falha("Preencha o valor de todas as faixas.")
    if (f.tipo === "multiplica" && (valor < 100 || valor > 2_000)) return falha("O custo pode ser multiplicado por 1 até 20.")
    faixas.push({ ate, tipo: f.tipo, valor })
    if (ate) anterior = ate
  }

  const brindes: BrindeTela[] = []
  for (const id of ["pelicula", "capinha"] as const) {
    const b = objeto(o.brindes.find((x) => objeto(x)?.id === id))
    const custo = asCentavos(b?.custoCentavos ?? 0)
    if (custo === null || custo > 100_000) return falha("Confira o custo dos brindes.")
    brindes.push({ id, ativo: b?.ativo === true, custoCentavos: custo })
  }

  const q = objeto(o.qualidades)
  const qualidades = {} as Record<QualidadeTela, InfoQualidade>
  const nomes = new Set<string>()
  for (const id of QUALIDADES_TELA) {
    const info = objeto(q?.[id])
    const nome = textoLimpo(info?.nome, 30)
    if (!nome) return falha("Dê um nome para cada qualidade.")
    if (nomes.has(nome.toLowerCase())) return falha("As qualidades precisam ter nomes diferentes.")
    nomes.add(nome.toLowerCase())
    const dias = Number(info?.garantiaDias)
    if (!Number.isInteger(dias) || dias < GARANTIA_MINIMA_DIAS) return falha(`A garantia de ${nome} não pode ser menor que ${GARANTIA_MINIMA_DIAS} dias.`)
    if (dias > GARANTIA_MAXIMA_DIAS) return falha(`Confira a garantia de ${nome}.`)
    qualidades[id] = { nome, garantiaDias: dias, texto: textoLimpo(info?.texto, 240) }
  }
  return { ok: true, value: { faixas, brindes, qualidades } }
}

/** Qualidade ausente = a loja não vende. Ao menos uma precisa de custo. */
export function validarOpcoes(raw: unknown): Validado<OpcoesTela> {
  const o = objeto(raw)
  if (!o) return falha("Informe o custo de pelo menos uma tela.")
  const opcoes: OpcoesTela = {}
  for (const id of QUALIDADES_TELA) {
    const item = objeto(o[id])
    if (!item) continue
    const custo = asCentavos(item.custoCentavos)
    if (!custo || custo > CENTAVOS_MAX / 20) return falha("Confira o custo das telas.")
    const manual = item.precoManualCentavos == null ? null : asCentavos(item.precoManualCentavos)
    if (item.precoManualCentavos != null && !manual) return falha("Confira o preço para o cliente.")
    opcoes[id] = manual ? { custoCentavos: custo, precoManualCentavos: manual } : { custoCentavos: custo }
  }
  if (!Object.keys(opcoes).length) return falha("Informe o custo de pelo menos uma tela.")
  return { ok: true, value: opcoes }
}
