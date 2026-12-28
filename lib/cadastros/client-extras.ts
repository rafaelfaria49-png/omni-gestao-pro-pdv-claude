/**
 * Dados do cliente que a ficha mostra e a lista não: RG, nascimento, outros telefones, fiado,
 * origem. Moram em `Cliente.tags`, no mesmo formato que a tela antiga gravava. Saem do servidor
 * só pela leitura de UM cliente (`lerExtrasCliente`); `clientEditorTags` continua escondendo
 * tudo isto nas listagens.
 */
export const ETIQUETA_VIP = "VIP"
export const ETIQUETA_INADIMPLENTE = "Inadimplente"
export const GENEROS_CLIENTE = ["Feminino", "Masculino", "Outro"] as const
export const ORIGENS_CLIENTE = ["Indicação", "Instagram", "Google", "Panfletagem", "Outros"] as const
/** Contas fixas da tela antiga: só para mostrar o nome de quem já tem uma gravada. */
export const CARTEIRAS_ANTIGAS: Record<string, string> = {
  "caixa-principal": "Caixa Principal PDV", "banco-itau": "Banco Itaú PJ", "carteira-fiados": "Carteira Fiados/Crédito",
}

export type ClienteExtras = {
  rgIe: string
  /** aaaa-mm-dd, ou vazio. */
  nascimento: string
  genero: string
  whatsapp: string
  telefoneSecundario: string
  complemento: string
  referencia: string
  permiteFiado: boolean
  limiteCredito: number
  carteiraPadrao: string
  obsFinanceiras: string
  origem: string
  tecnicoResponsavel: string
}
export type CampoExtra = keyof ClienteExtras

export const EXTRAS_VAZIOS: ClienteExtras = {
  rgIe: "", nascimento: "", genero: "", whatsapp: "", telefoneSecundario: "", complemento: "", referencia: "",
  permiteFiado: false, limiteCredito: 0, carteiraPadrao: "", obsFinanceiras: "", origem: "", tecnicoResponsavel: "",
}
/** Tamanho máximo de cada texto; é também a lista fechada do que o servidor aceita. */
const LIMITES = {
  rgIe: 40, nascimento: 10, genero: 20, whatsapp: 30, telefoneSecundario: 30, complemento: 120, referencia: 200,
  carteiraPadrao: 80, obsFinanceiras: 1000, origem: 60, tecnicoResponsavel: 160,
} as const satisfies Partial<Record<CampoExtra, number>>
const LIMITE_CREDITO_MAX = 10_000_000

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {})
const texto = (...candidatos: unknown[]): string => {
  for (const c of candidatos) if (typeof c === "string" && c.trim()) return c.trim()
  return ""
}
const mesmaEtiqueta = (a: string, b: string) => a.trim().toLowerCase() === b.toLowerCase()

/** Etiquetas gravadas + as marcas que a tela antiga podia ter deixado só na caixinha. */
export function etiquetasComMarcas(tags: unknown, labels: readonly string[]): string[] {
  const t = obj(tags)
  const out = [...labels]
  if (obj(t.operational).vip === true && !temEtiqueta(out, ETIQUETA_VIP)) out.push(ETIQUETA_VIP)
  if (obj(t.financial).inadimplente === true && !temEtiqueta(out, ETIQUETA_INADIMPLENTE)) out.push(ETIQUETA_INADIMPLENTE)
  return out
}
export function temEtiqueta(labels: readonly string[], alvo: string): boolean {
  return labels.some((l) => mesmaEtiqueta(l, alvo))
}

/** Lê os dois formatos em uso: ficha antiga (agrupado) e importação do GestãoClick (solto). */
export function lerExtras(tags: unknown): ClienteExtras {
  const t = obj(tags)
  const endereco = obj(t.address), financeiro = obj(t.financial), atendimento = obj(t.operational)
  const limite = Number(financeiro.creditLimit)
  const nascimento = texto(t.birthDate)
  return {
    rgIe: texto(t.rg_ie, t.rg, t.inscricaoEstadual),
    nascimento: dataValida(nascimento) ? nascimento : "",
    genero: texto(t.gender),
    whatsapp: texto(t.whatsapp),
    telefoneSecundario: texto(t.phoneSecondary),
    complemento: texto(endereco.complement, t.complemento),
    referencia: texto(endereco.reference),
    permiteFiado: financeiro.permitsFiado === true,
    limiteCredito: Number.isFinite(limite) && limite > 0 ? limite : 0,
    carteiraPadrao: texto(financeiro.carteiraPadrao),
    obsFinanceiras: texto(financeiro.notes),
    origem: texto(atendimento.source),
    tecnicoResponsavel: texto(atendimento.tecnicoResponsavel),
  }
}

function dataValida(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const d = new Date(`${v}T12:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v && v >= "1900-01-01"
}
const telefoneValido = (v: string) => /^[+\d\s().-]+$/.test(v) && [10, 11].includes(v.replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "").length)

/** Confere só o que mudou: número antigo torto não impede de salvar o resto da ficha. */
export function validarExtras(novo: ClienteExtras, salvo: ClienteExtras = EXTRAS_VAZIOS, hoje = new Date().toISOString().slice(0, 10)): Partial<Record<CampoExtra, string>> {
  const erros: Partial<Record<CampoExtra, string>> = {}
  for (const f of ["whatsapp", "telefoneSecundario"] as const) if (novo[f] && novo[f] !== salvo[f] && !telefoneValido(novo[f])) erros[f] = "Informe DDD e número, com 10 ou 11 dígitos."
  if (novo.nascimento && novo.nascimento !== salvo.nascimento && (!dataValida(novo.nascimento) || novo.nascimento > hoje)) erros.nascimento = "Confira a data de nascimento."
  if (!Number.isFinite(novo.limiteCredito) || novo.limiteCredito < 0 || novo.limiteCredito > LIMITE_CREDITO_MAX) erros.limiteCredito = "Confira o limite de crédito."
  return erros
}

/** Entrada da rede → extras limpos, ou `null` quando o formato não é o da ficha. */
export function normalizarExtras(raw: unknown): ClienteExtras | null {
  const r = obj(raw)
  const out: ClienteExtras = { ...EXTRAS_VAZIOS }
  for (const [campo, limite] of Object.entries(LIMITES) as [keyof typeof LIMITES, number][]) {
    if (typeof r[campo] !== "string") return null
    out[campo] = (r[campo] as string).trim().slice(0, limite)
  }
  if (typeof r.permiteFiado !== "boolean" || typeof r.limiteCredito !== "number") return null
  out.permiteFiado = r.permiteFiado
  out.limiteCredito = Math.round(r.limiteCredito * 100) / 100
  return out
}

/** Grava por cima do que existe, sem tocar no que a ficha não mostra. As marcas seguem as etiquetas. */
export function mesclarExtras(tags: unknown, extras: ClienteExtras): Obj {
  const t = obj(tags)
  const labels = Array.isArray(t.labels) ? t.labels.filter((l): l is string => typeof l === "string") : []
  // Complemento e referência em branco não viram campo vazio no endereço de quem nunca teve.
  const endereco: Obj = { ...obj(t.address), complement: extras.complemento, reference: extras.referencia }
  for (const k of ["complement", "reference"]) if (!endereco[k]) delete endereco[k]
  const out: Obj = {
    ...t,
    rg_ie: extras.rgIe, birthDate: extras.nascimento, gender: extras.genero,
    whatsapp: extras.whatsapp, phoneSecondary: extras.telefoneSecundario,
    address: endereco,
    financial: {
      ...obj(t.financial), permitsFiado: extras.permiteFiado, creditLimit: extras.limiteCredito,
      carteiraPadrao: extras.carteiraPadrao, notes: extras.obsFinanceiras, inadimplente: temEtiqueta(labels, ETIQUETA_INADIMPLENTE),
    },
    operational: {
      ...obj(t.operational), source: extras.origem, tecnicoResponsavel: extras.tecnicoResponsavel, vip: temEtiqueta(labels, ETIQUETA_VIP),
    },
  }
  // O valor solto da importação mudou de lugar: sem tirar a cópia, apagar o RG na ficha faria o antigo reaparecer.
  if (!texto(t.rg_ie)) delete out[texto(t.rg) ? "rg" : "inscricaoEstadual"]
  if (!texto(obj(t.address).complement)) delete out.complemento
  return out
}
