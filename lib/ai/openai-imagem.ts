/**
 * Imagem pela OpenAI (Marketing e teste local da IA Mestre). SERVER-ONLY.
 *
 * A família `gpt-image` devolve o arquivo em base64, nunca um link. O arquivo vai para o bucket
 * público das fotos e quem chama recebe só o endereço: base64 não entra no banco.
 */
import { randomUUID } from "node:crypto"
import { gravarFoto, lerFotosConfig } from "@/lib/cadastros/produto-ficha/fotos-storage"

/**
 * `flare` e `sunburst` custam o mesmo; o `flare` responde mais rápido. `xhigh` é a qualidade de
 * preço mais próximo do antigo `dall-e-3` HD (US$ 0,094 contra US$ 0,080 no quadrado).
 * JPEG: a OpenAI entrega mais rápido que PNG e é o formato que o bucket de fotos já serve.
 */
export const OPENAI_IMAGEM = { model: "gpt-image-2.6-flare", quality: "xhigh", n: 1, output_format: "jpeg" } as const

export type TamanhoImagem = "1024x1024" | "1024x1792" | "1792x1024"

export const IMAGEM_SEM_ARMAZENAMENTO =
  "As imagens ainda não podem ser geradas neste servidor: falta ligar as fotos na nuvem."

/** A OpenAI avisa que um pedido complexo pode levar até 2 minutos. */
const TEMPO_LIMITE_MS = 180_000

/** Conferir antes de gerar: sem lugar para guardar, a imagem seria paga e perdida. */
export const podeGuardarImagem = (): boolean => lerFotosConfig() !== null

const ehJpeg = (b: Uint8Array) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff

/** Gera, guarda e devolve o endereço `https` da imagem. */
export async function gerarImagemOpenAI(opts: {
  prompt: string
  size: TamanhoImagem
  storeId: string
  key: string
  baseUrl?: string
}): Promise<string> {
  const config = lerFotosConfig()
  if (!config) throw new Error(IMAGEM_SEM_ARMAZENAMENTO)

  const r = await fetch(`${opts.baseUrl ?? "https://api.openai.com/v1"}/images/generations`, {
    method: "POST",
    headers: { Authorization: `Bearer ${opts.key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ ...OPENAI_IMAGEM, prompt: opts.prompt, size: opts.size }),
    signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
  })
  const j = (await r.json().catch(() => null)) as {
    data?: Array<{ b64_json?: unknown }>
    error?: { message?: unknown }
  } | null
  if (!r.ok) throw new Error(String(j?.error?.message || `OpenAI HTTP ${r.status}`))

  const b64 = j?.data?.[0]?.b64_json
  const bytes = typeof b64 === "string" ? Buffer.from(b64, "base64") : null
  if (!bytes || !ehJpeg(bytes)) throw new Error("openai_no_image")

  return gravarFoto(config, `marketing/${encodeURIComponent(opts.storeId)}/${randomUUID()}.jpg`, bytes)
}
