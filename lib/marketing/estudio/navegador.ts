/** Carregar, preparar e entregar imagens no navegador. Nada aqui usa IA. */
import { ASSISTEC_LOJA_HEADER } from "@/lib/assistec-headers"
import { FOTO_LADO_MAX, FOTO_ORIGINAL_MAX_BYTES, medidaReduzida } from "@/lib/cadastros/produto-ficha/foto-regras"
import type { Imagem } from "./desenho"
import { areaVisivel, coresDoLogo, recortarFundoLiso, temTransparencia } from "./pixels"
import type { ArteSalva, FotoDisponivel, ModoFotoIa, SituacaoFotoIa, TipoItem } from "./tipos"

const ERRO_FOTO = "Não foi possível abrir esta foto. Escolha outra."

async function decodificar(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob)
  try {
    const img = new Image()
    img.src = url
    await img.decode()
    return img
  } catch { throw new Error(ERRO_FOTO) } finally { URL.revokeObjectURL(url) }
}

function telaDe(largura: number, altura: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement("canvas")
  canvas.width = largura
  canvas.height = altura
  const ctx = canvas.getContext("2d", { willReadFrequently: true })
  if (!ctx) throw new Error("Este aparelho não conseguiu montar a imagem.")
  return { canvas, ctx }
}

async function reduzir(blob: Blob, lado: number) {
  const img = await decodificar(blob)
  const { width, height } = medidaReduzida(img.naturalWidth, img.naturalHeight, lado)
  const t = telaDe(width, height)
  t.ctx.drawImage(img, 0, 0, width, height)
  return t
}

/** `inteira` = a foto como foi tirada; `recorte` = só o produto, quando o fundo deixa. */
export type FotoPronta = { inteira: Imagem; recorte: Imagem | null; original: HTMLCanvasElement }

export async function prepararFoto(blob: Blob): Promise<FotoPronta> {
  if (blob.size > FOTO_ORIGINAL_MAX_BYTES) throw new Error("Foto grande demais. Escolha outra menor.")
  const { canvas, ctx } = await reduzir(blob, 1536)
  const dados = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const transparente = temTransparencia(dados.data)
  let recorte: Imagem | null = null
  if (transparente || recortarFundoLiso(dados.data, canvas.width, canvas.height)) {
    const area = areaVisivel(dados.data, canvas.width, canvas.height)
    if (area) {
      const limpa = telaDe(area.largura, area.altura)
      limpa.ctx.putImageData(dados, -area.x, -area.y)
      recorte = { fonte: limpa.canvas, largura: area.largura, altura: area.altura, recortada: true }
    }
  }
  const inteira: Imagem = transparente && recorte ? recorte : { fonte: canvas, largura: canvas.width, altura: canvas.height, recortada: false }
  return { inteira, recorte, original: canvas }
}

const cabecalhos = (storeId: string, tipo?: string) => ({ [ASSISTEC_LOJA_HEADER]: storeId, ...(tipo ? { "Content-Type": tipo } : {}) })

async function conferir(r: Response, reserva: string): Promise<Record<string, unknown>> {
  const corpo = (await r.json().catch(() => null)) as Record<string, unknown> | null
  if (!r.ok) throw new Error(typeof corpo?.error === "string" ? corpo.error : reserva)
  return corpo ?? {}
}

export const enderecoDaFoto = (storeId: string, f: { origem: FotoDisponivel["origem"] | "logo"; id: string }) =>
  `/api/marketing/estudio/imagem?${new URLSearchParams({ storeId, origem: f.origem, id: f.id })}`

async function baixarImagem(storeId: string, f: Parameters<typeof enderecoDaFoto>[1]): Promise<Blob> {
  const r = await fetch(enderecoDaFoto(storeId, f), { credentials: "include" })
  if (!r.ok) await conferir(r, ERRO_FOTO)
  return r.blob()
}

export const carregarFoto = async (storeId: string, f: FotoDisponivel): Promise<FotoPronta> => prepararFoto(await baixarImagem(storeId, f))

// ── logo ─────────────────────────────────────────────────────────────────────

export type LogoPronto = { imagem: Imagem; canvas: HTMLCanvasElement; cores: ReturnType<typeof coresDoLogo> }

export async function prepararLogo(blob: Blob): Promise<LogoPronto> {
  const { canvas, ctx } = await reduzir(blob, 512)
  const dados = ctx.getImageData(0, 0, canvas.width, canvas.height)
  return { imagem: { fonte: canvas, largura: canvas.width, altura: canvas.height, recortada: temTransparencia(dados.data) }, canvas, cores: coresDoLogo(dados.data) }
}

/** `versao` muda quando o logo muda: evita a cópia antiga guardada pelo navegador. */
export const carregarLogo = async (storeId: string, versao: string): Promise<LogoPronto> => prepararLogo(await baixarImagem(storeId, { origem: "logo", id: versao.slice(-60) }))

const arquivo = (canvas: HTMLCanvasElement, tipo: string, qualidade?: number) => new Promise<Blob>((ok, erro) =>
  canvas.toBlob((b) => (b ? ok(b) : erro(new Error("Este aparelho não conseguiu montar a imagem."))), tipo, qualidade))

export async function enviarLogo(storeId: string, canvas: HTMLCanvasElement): Promise<string> {
  const r = await fetch("/api/marketing/estudio/logo", { method: "POST", credentials: "include", headers: cabecalhos(storeId, "image/png"), body: await arquivo(canvas, "image/png") })
  return String((await conferir(r, "Não foi possível guardar o logo agora.")).logoUrl ?? "")
}

// ── foto com IA ──────────────────────────────────────────────────────────────

const esperar = (ms: number) => new Promise((ok) => setTimeout(ok, ms))

export async function pedirFotoIa(
  storeId: string, original: HTMLCanvasElement,
  p: { modo: ModoFotoIa; tipo: TipoItem; id: string; nome: string; cenario: string }, desistir: () => boolean,
): Promise<FotoDisponivel | null> {
  const { width, height } = medidaReduzida(original.width, original.height, FOTO_LADO_MAX)
  const t = telaDe(width, height)
  t.ctx.fillStyle = "#FFFFFF"
  t.ctx.fillRect(0, 0, width, height)
  t.ctx.drawImage(original, 0, 0, width, height)
  const r = await fetch(`/api/marketing/estudio/foto-ia?${new URLSearchParams(p)}`, {
    method: "POST", credentials: "include", headers: cabecalhos(storeId, "image/jpeg"), body: await arquivo(t.canvas, "image/jpeg", 0.92),
  })
  const pedido = String((await conferir(r, "Não foi possível pedir a foto agora.")).pedido ?? "")
  // Até 5 minutos; uma falha de rede no meio não perde o pedido, que segue no servidor.
  for (let i = 0; i < 75; i++) {
    await esperar(4000)
    if (desistir()) return null
    const s = await fetch(`/api/marketing/estudio/foto-ia?pedido=${encodeURIComponent(pedido)}`, { credentials: "include", headers: cabecalhos(storeId), cache: "no-store" })
      .then((x) => (x.ok ? (x.json() as Promise<SituacaoFotoIa>) : null)).catch(() => null)
    if (s?.estado === "pronta") return s.foto
    if (s?.estado === "falhou") throw new Error(s.message)
  }
  throw new Error("A foto está demorando mais que o normal. Abra este item de novo daqui a pouco.")
}

// ── entregar a arte ──────────────────────────────────────────────────────────

export const arteEmJpg = (canvas: HTMLCanvasElement) => arquivo(canvas, "image/jpeg", 0.93)

export function nomeDoArquivo(titulo: string, formato: string): string {
  const base = titulo.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50)
  return `${base || "arte"}-${formato}.jpg`
}

export function baixar(blob: Blob, nome: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = nome
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

/** Celular: abre a lista do aparelho (Instagram, WhatsApp, Facebook). No computador quase nunca existe. */
export function podeCompartilhar(): boolean {
  if (typeof navigator === "undefined" || typeof navigator.canShare !== "function") return false
  try { return navigator.canShare({ files: [new File([new Uint8Array(1)], "arte.jpg", { type: "image/jpeg" })] }) } catch { return false }
}

/** `false` = a pessoa fechou a lista sem escolher. */
export async function compartilhar(blob: Blob, nome: string): Promise<boolean> {
  try {
    await navigator.share({ files: [new File([blob], nome, { type: "image/jpeg" })] })
    return true
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") return false
    throw new Error("O celular não abriu a lista de aplicativos. Use Baixar.")
  }
}

export async function guardarArte(
  storeId: string, blob: Blob, ficha: { titulo: string; legenda: string; formato: string; modelo: string; itemTipo: string; itemId: string },
): Promise<ArteSalva> {
  const form = new FormData()
  form.set("arte", blob, "arte.jpg")
  form.set("ficha", JSON.stringify(ficha))
  const r = await fetch("/api/marketing/estudio/artes", { method: "POST", credentials: "include", headers: cabecalhos(storeId), body: form })
  return (await conferir(r, "Não foi possível guardar a arte agora.")).arte as ArteSalva
}
