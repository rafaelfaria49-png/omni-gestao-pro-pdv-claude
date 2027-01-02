/**
 * Armazenamento das fotos de produto (Cloudflare R2). SERVER-ONLY.
 *
 * Bucket PRÓPRIO, com leitura pública: a foto do anúncio precisa de endereço aberto. Nunca
 * é o bucket privado de documentos do Contador; por isso as credenciais também são outras.
 * Sem as variáveis, a ficha avisa que as fotos não estão ligadas e nada é simulado.
 */
import { createHash } from "node:crypto"
import { DeleteObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3"
import { lerStorageR2Config, type StorageR2Config } from "@/lib/contador/documentos/config"

type EnvLike = Record<string, string | undefined>
export type FotosConfig = Readonly<{ r2: StorageR2Config; publicBaseUrl: string }>

/** `null` = fotos não ligadas neste servidor (variável ausente ou inválida). */
export function lerFotosConfig(env: EnvLike = process.env): FotosConfig | null {
  const bucket = env.PRODUTO_FOTOS_R2_BUCKET?.trim()
  const base = env.PRODUTO_FOTOS_PUBLIC_BASE_URL?.trim().replace(/\/+$/, "")
  if (!bucket || !base || bucket === env.R2_BUCKET?.trim()) return null
  try {
    const url = new URL(base)
    if (url.protocol !== "https:" || url.search || url.hash || url.username) return null
    return Object.freeze({
      publicBaseUrl: base,
      r2: lerStorageR2Config({
        R2_ACCOUNT_ID: env.R2_ACCOUNT_ID,
        R2_ACCESS_KEY_ID: env.PRODUTO_FOTOS_R2_ACCESS_KEY_ID,
        R2_SECRET_ACCESS_KEY: env.PRODUTO_FOTOS_R2_SECRET_ACCESS_KEY,
        R2_BUCKET: bucket,
      }),
    })
  } catch { return null }
}

let memo: { chave: string; client: S3Client } | null = null
function cliente({ r2 }: FotosConfig): S3Client {
  const chave = createHash("sha256").update(`${r2.endpoint}|${r2.accessKeyId}|${r2.secretAccessKey}`).digest("hex")
  if (memo?.chave === chave) return memo.client
  memo?.client.destroy()
  const client = new S3Client({
    region: "auto",
    endpoint: r2.endpoint,
    credentials: { accessKeyId: r2.accessKeyId, secretAccessKey: r2.secretAccessKey },
    forcePathStyle: true,
  })
  memo = { chave, client }
  return client
}

const prefixoDaLoja = (storeId: string) => `produtos/${encodeURIComponent(storeId)}/`

export function chaveDaFoto(storeId: string, productId: string, arquivoId: string): string {
  return `${prefixoDaLoja(storeId)}${encodeURIComponent(productId)}/${arquivoId}.jpg`
}

/** A chave só é devolvida quando a foto é nossa e desta loja; link externo nunca é apagado. */
export function chaveDaUrl(url: string, storeId: string, config: FotosConfig): string | null {
  const prefixo = `${config.publicBaseUrl}/`
  if (!url.startsWith(prefixo)) return null
  const chave = url.slice(prefixo.length)
  return chave.startsWith(prefixoDaLoja(storeId)) && !chave.includes("..") ? chave : null
}

export async function gravarFoto(config: FotosConfig, chave: string, bytes: Uint8Array, tipo = "image/jpeg"): Promise<string> {
  await cliente(config).send(new PutObjectCommand({
    Bucket: config.r2.bucket,
    Key: chave,
    Body: bytes,
    ContentType: tipo,
    // Uma hora: a Cloudflare serve a cópia guardada mesmo depois de a foto ser apagada.
    CacheControl: "public, max-age=3600",
  }))
  return `${config.publicBaseUrl}/${chave}`
}

export async function apagarFoto(config: FotosConfig, chave: string): Promise<void> {
  await cliente(config).send(new DeleteObjectCommand({ Bucket: config.r2.bucket, Key: chave }))
}
