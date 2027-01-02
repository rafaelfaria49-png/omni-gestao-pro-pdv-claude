/**
 * Revalida no servidor a foto que o navegador preparou. Módulo PURO.
 *
 * Só JPEG completo passa. Blocos de metadados (EXIF com localização, comentários, perfis)
 * são removidos: o arquivo fica público no anúncio e não pode levar onde foi tirado.
 */
import { FOTO_LADO_MAX, FOTO_LADO_MIN } from "./foto-regras"

export type JpegLimpo = { bytes: Uint8Array; largura: number; altura: number }

/** Início de quadro (SOF): traz as medidas. C4, C8 e CC são tabelas, não quadros. */
const ehQuadro = (marca: number) => marca >= 0xc0 && marca <= 0xcf && marca !== 0xc4 && marca !== 0xc8 && marca !== 0xcc
/** APP1 a APP15 e COM. APP0 (JFIF) fica: só diz a densidade. */
const ehMetadado = (marca: number) => (marca >= 0xe1 && marca <= 0xef) || marca === 0xfe

export function limparJpeg(entrada: Uint8Array, ladoMax = FOTO_LADO_MAX): JpegLimpo | null {
  const n = entrada.length
  if (n < 128 || entrada[0] !== 0xff || entrada[1] !== 0xd8 || entrada[n - 2] !== 0xff || entrada[n - 1] !== 0xd9) return null
  const partes: Uint8Array[] = [entrada.subarray(0, 2)]
  let largura = 0
  let altura = 0
  let i = 2
  for (;;) {
    if (i + 4 > n || entrada[i] !== 0xff) return null
    const marca = entrada[i + 1]
    const tamanho = (entrada[i + 2] << 8) | entrada[i + 3]
    const fim = i + 2 + tamanho
    if (marca < 0xc0 || tamanho < 2 || fim > n) return null
    if (ehQuadro(marca)) {
      if (tamanho < 8 || largura) return null
      altura = (entrada[i + 5] << 8) | entrada[i + 6]
      largura = (entrada[i + 7] << 8) | entrada[i + 8]
    }
    if (marca === 0xda) { partes.push(entrada.subarray(i)); break } // daqui em diante é a imagem
    if (!ehMetadado(marca)) partes.push(entrada.subarray(i, fim))
    i = fim
  }
  const maior = Math.max(largura, altura)
  if (Math.min(largura, altura) < 1 || maior < FOTO_LADO_MIN || maior > ladoMax) return null
  const bytes = new Uint8Array(partes.reduce((total, p) => total + p.length, 0))
  let posicao = 0
  for (const parte of partes) { bytes.set(parte, posicao); posicao += parte.length }
  return { bytes, largura, altura }
}
