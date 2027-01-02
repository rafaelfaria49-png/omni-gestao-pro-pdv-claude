/** Marca da loja, usada em toda arte. Módulo PURO. Mora em `StoreSettings.printerConfig.marketing`. */

export const MARCA_CONFIG_KEY = "marketing"

export type Marca = {
  nome: string
  ramo: string
  corPrincipal: string
  corEscura: string
  corDestaque: string
  /** Endereço no bucket da loja; vazio = só o nome aparece. */
  logoUrl: string
  jeito: string
  naoUsar: string
  /** Última linha da legenda: telefone, @ ou endereço. */
  contato: string
  /** 0 ou 1 = não mostrar parcelas. */
  parcelas: number
  parcelaMinima: number
}

export const MARCA_PADRAO: Marca = {
  nome: "", ramo: "", corPrincipal: "#D9182D", corEscura: "#121418", corDestaque: "#FF9A4D",
  logoUrl: "", jeito: "Direto e simpático", naoUsar: "imperdível, corra", contato: "", parcelas: 0, parcelaMinima: 20,
}

const HEX = /^#[0-9a-f]{6}$/i
const texto = (v: unknown, max: number, padrao: string) =>
  typeof v === "string" ? v.replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : padrao
const cor = (v: unknown, padrao: string) => (typeof v === "string" && HEX.test(v.trim()) ? v.trim().toUpperCase() : padrao)
const numero = (v: unknown, min: number, max: number, padrao: number) => {
  const n = typeof v === "number" ? v : Number.NaN
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : padrao
}

/** Aceita qualquer coisa gravada ou enviada; campo inválido volta ao padrão. */
export function lerMarca(bruta: unknown, padrao: Partial<Marca> = {}): Marca {
  const p = { ...MARCA_PADRAO, ...padrao }
  const m = bruta && typeof bruta === "object" && !Array.isArray(bruta) ? (bruta as Record<string, unknown>) : {}
  return {
    nome: texto(m.nome, 40, p.nome) || p.nome,
    ramo: texto(m.ramo, 80, p.ramo),
    corPrincipal: cor(m.corPrincipal, p.corPrincipal),
    corEscura: cor(m.corEscura, p.corEscura),
    corDestaque: cor(m.corDestaque, p.corDestaque),
    logoUrl: typeof m.logoUrl === "string" && m.logoUrl.startsWith("https://") ? m.logoUrl.slice(0, 500) : "",
    jeito: texto(m.jeito, 120, p.jeito),
    naoUsar: texto(m.naoUsar, 200, p.naoUsar),
    contato: texto(m.contato, 120, p.contato),
    parcelas: Math.round(numero(m.parcelas, 0, 24, p.parcelas)),
    parcelaMinima: numero(m.parcelaMinima, 1, 10_000, p.parcelaMinima),
  }
}

// ── cores ────────────────────────────────────────────────────────────────────

const canais = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16))

function luminancia(hex: string): number {
  const [r, g, b] = canais(hex).map((c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contraste(a: string, b: string): number {
  const [x, y] = [luminancia(a), luminancia(b)].sort((m, n) => n - m)
  return (x + 0.05) / (y + 0.05)
}

export const BRANCO = "#FFFFFF"
export const TINTA = "#15171A"

/** Branco sempre que der leitura de letra grande (3:1); senão, tinta escura. */
export const textoSobre = (fundo: string): string => (contraste(fundo, BRANCO) >= 3 ? BRANCO : TINTA)

/** A primeira cor que se lê sobre o fundo; a última é a reserva. */
export const corLegivel = (fundo: string, ...opcoes: string[]): string =>
  opcoes.find((c) => contraste(fundo, c) >= 3) ?? textoSobre(fundo)

export function misturar(a: string, b: string, parte: number): string {
  const [x, y] = [canais(a), canais(b)]
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * parte).toString(16).padStart(2, "0")).join("")}`.toUpperCase()
}

export function comAlfa(hex: string, alfa: number): string {
  return `rgba(${canais(hex).join(", ")}, ${alfa})`
}

// ── preço ────────────────────────────────────────────────────────────────────

const reais = (centavos: number) => {
  const inteiro = centavos % 100 === 0
  return `R$ ${(centavos / 100).toLocaleString("pt-BR", { minimumFractionDigits: inteiro ? 0 : 2, maximumFractionDigits: 2 })}`
}

export type PrecoArte = { valor: string; parcelas: string | null }

/** O preço da arte vem SEMPRE daqui, calculado do cadastro. A IA nunca escreve valor. */
export function precoDaArte(preco: number, marca: Pick<Marca, "parcelas" | "parcelaMinima">): PrecoArte | null {
  const centavos = Math.round(preco * 100)
  if (!Number.isFinite(centavos) || centavos <= 0) return null
  const vezes = Math.min(marca.parcelas, Math.floor(centavos / Math.round(marca.parcelaMinima * 100)))
  // Para cima: a parcela anunciada nunca soma menos que o preço.
  const parcelas = vezes >= 2 ? `ou ${vezes}x de ${reais(Math.ceil(centavos / vezes))} sem juros` : null
  return { valor: reais(centavos), parcelas }
}
