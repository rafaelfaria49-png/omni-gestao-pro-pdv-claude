/**
 * Canal Microsoft Store do programa Windows — puro e testável.
 *
 * A Store assina o pacote MSIX e entrega as atualizações sem custo de certificado. O botão
 * só aparece quando o Founder configura `DESKTOP_MSSTORE_PRODUCT_ID` DEPOIS de o app estar
 * aprovado e publicado na Store e homologado em Windows 10 e 11 (ver
 * docs/desktop/MICROSOFT_STORE_PUBLICACAO.md). Sem a variável, ou com valor malformado,
 * o canal fica desligado (falha fechado).
 */

/** ID de produto da Store: 12 caracteres alfanuméricos maiúsculos, começando por 9 (ex.: 9NBLGGH4NNS1). */
const PRODUCT_ID = /^9[A-Z0-9]{11}$/

export interface StoreListing {
  productId: string
  /** Página pública da Store — abre o app Microsoft Store no Windows. */
  url: string
}

export function parseStoreListing(raw: string | undefined | null): StoreListing | null {
  const id = raw?.trim().toUpperCase() ?? ""
  if (!PRODUCT_ID.test(id)) return null
  return { productId: id, url: `https://apps.microsoft.com/detail/${id}` }
}

export function getStoreListing(env: Record<string, string | undefined> = process.env): StoreListing | null {
  return parseStoreListing(env.DESKTOP_MSSTORE_PRODUCT_ID)
}
