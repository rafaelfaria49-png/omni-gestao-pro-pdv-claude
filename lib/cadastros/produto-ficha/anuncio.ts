/**
 * Dados do anúncio guardados com o produto (`metadata.anuncio`) e lista do que falta para
 * o Mercado Livre. Módulo PURO: não publica nada e não conversa com marketplace.
 *
 * O merge de metadata é de dois níveis, então cada campo é gravado solto no namespace:
 * mudar o peso não apaga a condição. Campo limpo vai como `null`.
 */
import { validarGtin } from "@/lib/cadastros/gtin"

export const CONDICOES_ANUNCIO = [
  { valor: "novo", rotulo: "Novo" },
  { valor: "usado", rotulo: "Usado" },
  { valor: "recondicionado", rotulo: "Recondicionado" },
] as const
export type CondicaoAnuncio = (typeof CONDICOES_ANUNCIO)[number]["valor"]

/** Valores como estão nos campos da tela (texto). */
export type AnuncioFormulario = {
  modelo: string
  condicao: CondicaoAnuncio | ""
  pesoG: string
  alturaCm: string
  larguraCm: string
  comprimentoCm: string
}

export const ANUNCIO_VAZIO: AnuncioFormulario = { modelo: "", condicao: "", pesoG: "", alturaCm: "", larguraCm: "", comprimentoCm: "" }

const MEDIDAS = [
  { campo: "pesoG", rotulo: "Peso", max: 100_000, inteiro: true },
  { campo: "alturaCm", rotulo: "Altura", max: 300, inteiro: false },
  { campo: "larguraCm", rotulo: "Largura", max: 300, inteiro: false },
  { campo: "comprimentoCm", rotulo: "Comprimento", max: 300, inteiro: false },
] as const
const MODELO_MAX = 80

function registro(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function textoDaMedida(value: unknown): string {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? String(value).replace(".", ",") : ""
}

export function anuncioDoMetadata(metadata: unknown): AnuncioFormulario {
  const anuncio = registro(registro(metadata).anuncio)
  const condicao = CONDICOES_ANUNCIO.find((c) => c.valor === anuncio.condicao)?.valor ?? ""
  return {
    modelo: typeof anuncio.modelo === "string" ? anuncio.modelo : "",
    condicao,
    pesoG: textoDaMedida(anuncio.pesoG),
    alturaCm: textoDaMedida(anuncio.alturaCm),
    larguraCm: textoDaMedida(anuncio.larguraCm),
    comprimentoCm: textoDaMedida(anuncio.comprimentoCm),
  }
}

/** `null` = vazio; `undefined` = texto que não é uma medida válida. */
function lerMedida(raw: string, max: number, inteiro: boolean): number | null | undefined {
  const texto = raw.trim()
  if (!texto) return null
  if (!(inteiro ? /^\d{1,6}$/ : /^\d{1,3}(?:[.,]\d{1,2})?$/).test(texto)) return undefined
  const valor = Number(texto.replace(",", "."))
  return valor > 0 && valor <= max ? valor : undefined
}

export type AnuncioPatch = { ok: true; patch: Record<string, string | number | null> } | { ok: false; campo: string; message: string }

/** Só o que mudou em relação ao que estava salvo; nada mudou = patch vazio. */
export function montarPatchAnuncio(atual: AnuncioFormulario, salvo: AnuncioFormulario): AnuncioPatch {
  const patch: Record<string, string | number | null> = {}
  const modelo = atual.modelo.trim().slice(0, MODELO_MAX)
  if (modelo !== salvo.modelo.trim()) patch.modelo = modelo || null
  if (atual.condicao !== salvo.condicao) patch.condicao = atual.condicao || null
  for (const { campo, rotulo, max, inteiro } of MEDIDAS) {
    if (atual[campo].trim() === salvo[campo].trim()) continue
    const valor = lerMedida(atual[campo], max, inteiro)
    if (valor === undefined) {
      return { ok: false, campo, message: `${rotulo} da embalagem inválido. Use ${inteiro ? "gramas, sem casas decimais" : `centímetros, até ${max}`}.` }
    }
    patch[campo] = valor
  }
  return { ok: true, patch }
}

export type ItemProntidao = { chave: "fotos" | "nome" | "marca" | "preco" | "codigo" | "modelo" | "condicao" | "embalagem"; rotulo: string; pronto: boolean }

export function prontidaoMercadoLivre(dados: {
  nome: string
  fotos: number
  preco: number | null
  codigo: string
  marca: string
  anuncio: AnuncioFormulario
}): ItemProntidao[] {
  const { anuncio } = dados
  const embalagem = MEDIDAS.every(({ campo, max, inteiro }) => typeof lerMedida(anuncio[campo], max, inteiro) === "number")
  const codigo = validarGtin(dados.codigo)
  // Mesmos nomes e mesma ordem dos campos da ficha.
  return [
    { chave: "fotos", rotulo: "Fotos", pronto: dados.fotos > 0 },
    { chave: "nome", rotulo: "Nome", pronto: dados.nome.trim().length >= 5 },
    { chave: "marca", rotulo: "Marca", pronto: dados.marca.trim().length > 0 },
    { chave: "preco", rotulo: "Preço", pronto: (dados.preco ?? 0) > 0 },
    // Código próprio da loja (prefixo 20 a 29) não identifica o produto fora dela.
    { chave: "codigo", rotulo: "Código de barras", pronto: codigo.valid && !codigo.interno },
    { chave: "modelo", rotulo: "Modelo", pronto: anuncio.modelo.trim().length > 0 },
    { chave: "condicao", rotulo: "Condição", pronto: anuncio.condicao !== "" },
    { chave: "embalagem", rotulo: "Embalagem", pronto: embalagem },
  ]
}

/** "Faltam marca e embalagem" / "Tudo pronto". */
export function resumoFaltantes(itens: ItemProntidao[]): string {
  const faltam = itens.filter((i) => !i.pronto).map((i) => i.rotulo.toLocaleLowerCase("pt-BR"))
  if (faltam.length === 0) return "Tudo pronto para anunciar"
  if (faltam.length === 1) return `Falta ${faltam[0]}`
  return `Faltam ${faltam.slice(0, -1).join(", ")} e ${faltam.at(-1)}`
}

export function resumoAnuncio(anuncio: AnuncioFormulario): string {
  const partes: string[] = []
  const condicao = CONDICOES_ANUNCIO.find((c) => c.valor === anuncio.condicao)
  if (condicao) partes.push(condicao.rotulo)
  if (anuncio.modelo.trim()) partes.push(`modelo ${anuncio.modelo.trim()}`)
  if (anuncio.pesoG.trim()) partes.push(`${anuncio.pesoG.trim()} g`)
  return partes.length ? partes.join(" · ") : "Modelo, condição, peso e medidas da embalagem"
}
