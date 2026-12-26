/** Limites das fotos de produto, iguais no navegador e no servidor. */
export const FOTOS_MAX = 8
/** Lado final: boa para o anúncio e leve para o celular. */
export const FOTO_LADO_MAX = 1200
/** Arquivo já reduzido que o navegador envia (abaixo do teto de 4,5 MB da Vercel). */
export const FOTO_ENVIO_MAX_BYTES = 4 * 1024 * 1024
/** Arquivo original escolhido na galeria, antes de reduzir. */
export const FOTO_ORIGINAL_MAX_BYTES = 30 * 1024 * 1024
export const FOTO_LADO_MIN = 200

export type FotoSalva = { id: string; url: string; capa: boolean }

export const FOTOS_NAO_LIGADAS = "As fotos ainda não estão ligadas neste servidor. O produto pode ser salvo sem elas."

/** Mantém a proporção e nunca amplia. */
export function medidaReduzida(largura: number, altura: number, lado = FOTO_LADO_MAX): { width: number; height: number } {
  const escala = Math.min(1, lado / Math.max(largura, altura))
  return { width: Math.max(1, Math.round(largura * escala)), height: Math.max(1, Math.round(altura * escala)) }
}
