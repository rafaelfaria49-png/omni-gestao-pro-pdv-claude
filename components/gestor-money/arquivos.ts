import { bytesParaBase64 } from "./shared"

/** Fotos da câmera passam de 4 MB: reduz mantendo o texto legível (a orientação da foto é respeitada). */
export async function reduzirImagem(arquivo: File): Promise<File> {
  if (!arquivo.type.startsWith("image/") || arquivo.size <= 2 * 1024 * 1024) return arquivo
  try {
    const imagem = await createImageBitmap(arquivo)
    const escala = Math.min(1, 2400 / Math.max(imagem.width, imagem.height))
    const canvas = document.createElement("canvas")
    canvas.width = Math.round(imagem.width * escala)
    canvas.height = Math.round(imagem.height * escala)
    canvas.getContext("2d")?.drawImage(imagem, 0, 0, canvas.width, canvas.height)
    imagem.close()
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.88))
    return blob ? new File([blob], "comprovante.jpg", { type: "image/jpeg" }) : arquivo
  } catch {
    return arquivo
  }
}

/** Versão do app Android que abriu a página; nula no navegador. */
export function versaoDoApp(): number | null {
  const [, maior, menor] = navigator.userAgent.match(/GestorMoneyAndroid\/(\d+)\.(\d+)/) ?? []
  return maior ? Number(maior) * 100 + Number(menor) : null
}

/** O app Android recebe a planilha dentro do próprio endereço, porque não lê arquivos criados na página. */
export function baixarPlanilha(nome: string, csv: string) {
  const texto = csv.startsWith("\ufeff") ? csv : `\ufeff${csv}`
  const noApp = versaoDoApp() !== null
  const url = noApp
    ? `data:text/csv;name=${encodeURIComponent(nome)};base64,${bytesParaBase64(new TextEncoder().encode(texto))}`
    : URL.createObjectURL(new Blob([texto], { type: "text/csv;charset=utf-8" }))
  const link = document.createElement("a")
  link.href = url
  link.download = nome
  link.click()
  if (!noApp) window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
