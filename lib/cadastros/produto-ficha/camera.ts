/**
 * Câmera da ficha de produto: ler código de barras e tirar fotos. Só abre por clique.
 * Os quadros ficam na memória do navegador; a leitura do código é local. Fechar, trocar de
 * aba ou desmontar a tela encerra as tracks de verdade (a luz da câmera apaga).
 */
import { validarGtin } from "@/lib/cadastros/gtin"
import { lerCodigoDaImagem } from "./leitor-ean"
import { FOTO_LADO_MAX, FOTO_LADO_MIN, FOTO_ORIGINAL_MAX_BYTES, medidaReduzida } from "./foto-regras"

export type ErroCamera = "SEM_SUPORTE" | "NEGADA" | "NAO_ENCONTRADA" | "OCUPADA" | "FALHOU" | "TEMPO" | "OCULTA"
export const MENSAGEM_CAMERA: Record<ErroCamera, string> = {
  SEM_SUPORTE: "Este navegador não abre a câmera. Digite o código ou escolha as fotos na galeria.",
  NEGADA: "A câmera está bloqueada. Libere a câmera para este site no navegador e tente de novo.",
  NAO_ENCONTRADA: "Nenhuma câmera encontrada neste aparelho.",
  OCUPADA: "A câmera está em uso por outro programa. Feche-o e tente de novo.",
  FALHOU: "Não foi possível usar a câmera. Tente de novo.",
  TEMPO: "Nenhum código lido. Aproxime, ilumine melhor ou digite o número.",
  OCULTA: "A câmera foi desligada ao sair da tela. Abra de novo para continuar.",
}

function erroDe(error: unknown): ErroCamera {
  const nome = error && typeof error === "object" && "name" in error ? String((error as { name: unknown }).name) : ""
  if (["NotAllowedError", "SecurityError", "PermissionDeniedError"].includes(nome)) return "NEGADA"
  if (["NotFoundError", "OverconstrainedError", "DevicesNotFoundError"].includes(nome)) return "NAO_ENCONTRADA"
  if (["NotReadableError", "AbortError", "TrackStartError"].includes(nome)) return "OCUPADA"
  if (nome === "NotSupportedError") return "SEM_SUPORTE"
  return "FALHOU"
}

export type CameraAberta = { parar: () => void; readonly parada: boolean }

/** `parar()` vale até antes de a permissão responder: a track que chegar depois é encerrada. */
export function abrirCamera(opts: {
  video: HTMLVideoElement
  aoLigar: () => void
  aoFalhar: (erro: ErroCamera) => void
  win?: Window
}): CameraAberta {
  const win = opts.win ?? window
  const { video } = opts
  let parada = false
  let stream: MediaStream | null = null
  const aoOcultar = () => { if (win.document.visibilityState === "hidden") falhar("OCULTA") }
  const parar = () => {
    if (parada) return
    parada = true
    win.document.removeEventListener("visibilitychange", aoOcultar)
    stream?.getTracks().forEach((track) => track.stop())
    stream = null
    try { video.pause() } catch { /* elemento já desmontado */ }
    video.srcObject = null
  }
  const falhar = (erro: ErroCamera) => { if (parada) return; parar(); opts.aoFalhar(erro) }

  const media = win.navigator.mediaDevices
  if (!win.isSecureContext || typeof media?.getUserMedia !== "function") {
    queueMicrotask(() => falhar("SEM_SUPORTE"))
  } else {
    media.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } } }).then(async (liberado) => {
      if (parada) { liberado.getTracks().forEach((track) => track.stop()); return }
      stream = liberado
      win.document.addEventListener("visibilitychange", aoOcultar)
      for (const track of liberado.getVideoTracks()) track.addEventListener("ended", () => falhar("FALHOU"))
      video.muted = true
      video.playsInline = true
      video.srcObject = liberado
      try { await video.play() } catch { return falhar("FALHOU") }
      if (!parada) opts.aoLigar()
    }, (error) => falhar(erroDe(error)))
  }
  return { parar, get parada() { return parada } }
}

type DetectorNativo = { detect(fonte: CanvasImageSource): Promise<Array<{ rawValue?: unknown }>> }
type DetectorCtor = { new(opts: { formats: string[] }): DetectorNativo; getSupportedFormats?: () => Promise<string[]> }
const FORMATOS = ["ean_13", "ean_8", "upc_a", "code_128"]

async function detectorNativo(win: Window): Promise<DetectorNativo | null> {
  const Ctor = (win as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector
  if (typeof Ctor !== "function") return null
  try {
    const aceitos = (await Ctor.getSupportedFormats?.()) ?? FORMATOS
    const formatos = FORMATOS.filter((f) => aceitos.includes(f))
    return formatos.includes("ean_13") ? new Ctor({ formats: formatos }) : null
  } catch { return null }
}

const INTERVALO_LEITURA_MS = 120
const TEMPO_LEITURA_MS = 60_000
const LADO_LEITURA = 1280

/** Lê até reconhecer o mesmo código duas vezes seguidas; encerra a câmera sozinha. */
export function lerCodigoComCamera(opts: {
  video: HTMLVideoElement
  aoLigar: () => void
  aoLer: (codigo: string) => void
  aoFalhar: (erro: ErroCamera) => void
  win?: Window
}): CameraAberta {
  const win = opts.win ?? window
  let timer: ReturnType<typeof setTimeout> | undefined
  let prazo: ReturnType<typeof setTimeout> | undefined
  let anterior = ""
  const canvas = win.document.createElement("canvas")
  const limpar = () => { clearTimeout(timer); clearTimeout(prazo); canvas.width = 0; canvas.height = 0 }
  const camera = abrirCamera({
    win,
    video: opts.video,
    aoFalhar: (erro) => { limpar(); opts.aoFalhar(erro) },
    aoLigar: () => {
      opts.aoLigar()
      prazo = setTimeout(() => { if (camera.parada) return; parar(); opts.aoFalhar("TEMPO") }, TEMPO_LEITURA_MS)
      const nativo = detectorNativo(win)
      const quadro = async () => {
        if (camera.parada) return
        const codigo = await lerQuadro(opts.video, canvas, await nativo).catch(() => null)
        if (camera.parada) return
        if (codigo && codigo === anterior) { parar(); opts.aoLer(codigo); return }
        if (codigo) anterior = codigo
        timer = setTimeout(quadro, INTERVALO_LEITURA_MS)
      }
      void quadro()
    },
  })
  const parar = () => { limpar(); camera.parar() }
  return { parar, get parada() { return camera.parada } }
}

async function lerQuadro(video: HTMLVideoElement, canvas: HTMLCanvasElement, nativo: DetectorNativo | null): Promise<string | null> {
  if (!video.videoWidth || !video.videoHeight) return null
  const { width, height } = medidaReduzida(video.videoWidth, video.videoHeight, LADO_LEITURA)
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height }
  const ctx = canvas.getContext("2d", { willReadFrequently: true })
  if (!ctx) return null
  ctx.drawImage(video, 0, 0, width, height)
  if (nativo) {
    const lidos = (await nativo.detect(canvas)).map((c) => c.rawValue).filter((v): v is string => typeof v === "string" && v.length > 0)
    return lidos.find((v) => validarGtin(v).valid) ?? lidos[0] ?? null
  }
  return lerCodigoDaImagem(ctx.getImageData(0, 0, width, height))
}

export type FotoNova = { blob: Blob; previa: string }

async function paraJpeg(canvas: HTMLCanvasElement): Promise<FotoNova> {
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", 0.86))
  canvas.width = 0
  canvas.height = 0
  if (!blob) throw new Error("Não foi possível preparar a foto.")
  return { blob, previa: URL.createObjectURL(blob) }
}

function desenhar(largura: number, altura: number, pintar: (ctx: CanvasRenderingContext2D) => void): HTMLCanvasElement {
  const canvas = document.createElement("canvas")
  canvas.width = largura
  canvas.height = altura
  const ctx = canvas.getContext("2d")
  if (!ctx) throw new Error("Não foi possível preparar a foto.")
  ctx.fillStyle = "white" // fundo transparente vira branco no JPEG
  ctx.fillRect(0, 0, largura, altura)
  pintar(ctx)
  return canvas
}

/** Foto da câmera: o quadrado central, igual ao que aparece no enquadramento. */
export function fotografarQuadrado(video: HTMLVideoElement): Promise<FotoNova> {
  const lado = Math.min(video.videoWidth, video.videoHeight)
  if (!lado) return Promise.reject(new Error("A câmera ainda está abrindo."))
  const saida = Math.min(lado, FOTO_LADO_MAX)
  return paraJpeg(desenhar(saida, saida, (ctx) =>
    ctx.drawImage(video, (video.videoWidth - lado) / 2, (video.videoHeight - lado) / 2, lado, lado, 0, 0, saida, saida)))
}

/** Foto da galeria: mantém a proporção original e reduz para o tamanho do anúncio. */
export async function prepararArquivo(arquivo: File): Promise<FotoNova> {
  if (arquivo.size > FOTO_ORIGINAL_MAX_BYTES) throw new Error(`"${arquivo.name}" é grande demais. Use uma foto de até 30 MB.`)
  let bitmap: ImageBitmap
  try { bitmap = await createImageBitmap(arquivo, { imageOrientation: "from-image" }) } catch { throw new Error(`"${arquivo.name}" não é uma foto que este navegador consiga abrir. Use JPG, PNG ou WebP.`) }
  try {
    if (Math.max(bitmap.width, bitmap.height) < FOTO_LADO_MIN) throw new Error(`"${arquivo.name}" é pequena demais para o anúncio.`)
    const { width, height } = medidaReduzida(bitmap.width, bitmap.height)
    return await paraJpeg(desenhar(width, height, (ctx) => ctx.drawImage(bitmap, 0, 0, width, height)))
  } finally { bitmap.close() }
}
