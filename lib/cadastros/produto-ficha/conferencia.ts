/**
 * Conferência imediata de código e SKU na ficha de produto.
 *
 * Módulo PURO (sem banco e sem React): define o que perguntar à loja e como mostrar a
 * resposta. A garantia final contra duplicidade continua no ProductWriteService, dentro da
 * transação de gravação; aqui o operador só fica sabendo ANTES de preencher o resto.
 */
import { validarGtin } from "@/lib/cadastros/gtin"

export type ProdutoExistenteResumo = {
  id: string
  nome: string
  sku: string | null
  barras: string | null
  estoque: number
  preco: number
  ativo: boolean
  foto: string | null
}

export type ConferenciaProduto =
  | { ok: true; porCodigo: ProdutoExistenteResumo | null; porSku: ProdutoExistenteResumo | null }
  | { ok: false; message: string }

export const CODIGO_MAX = 64
/** Pausa na digitação antes de perguntar à loja (leitor USB termina em Enter e não espera). */
export const ESPERA_CONFERENCIA_MS = 350
const CODIGO_MIN = 4

/** Código aceito como a loja usa: GTIN ou código próprio, sem espaços nas pontas. */
export function normalizarCodigoDigitado(raw: string): string {
  return (raw ?? "").trim().slice(0, CODIGO_MAX)
}

/** Vale perguntar? Evita consultar a cada dígito de um EAN pela metade. */
export function codigoProntoParaConferir(raw: string, finalizado: boolean): boolean {
  const codigo = normalizarCodigoDigitado(raw)
  if (!codigo) return false
  if (finalizado) return true
  if (/^\d+$/.test(codigo)) return validarGtin(codigo).valid
  return codigo.length >= CODIGO_MIN
}

/** Formas equivalentes gravadas no cadastro (UPC-A com e sem o zero à esquerda). */
export function candidatosDoCodigo(raw: string): string[] {
  const codigo = normalizarCodigoDigitado(raw)
  if (!codigo) return []
  const gtin = validarGtin(codigo)
  const candidatos = new Set<string>([codigo])
  if (gtin.valid) {
    for (const candidato of gtin.lookupCandidates) candidatos.add(candidato)
    if (gtin.gtin.length === 13 && gtin.gtin.startsWith("0")) candidatos.add(gtin.gtin.slice(1))
  }
  return [...candidatos]
}

/** Leitor USB com o foco no Nome: um GTIN válido nunca é nome de produto. */
export function nomeEhCodigoBipado(valor: string): boolean {
  return validarGtin((valor ?? "").trim()).valid
}
