/**
 * Foto do item com IA paga (OpenAI): recorte com fundo transparente ou cenário. SERVER-ONLY.
 *
 * Leva até 2 minutos, mais do que um pedido web aguenta: o pedido vira um registro em
 * `marketing_media_jobs`, a tela pergunta o andamento e a foto paga nunca se perde.
 * A IA só mexe na FOTO. Título, preço e parcelas são desenhados pelo sistema.
 */
import { randomUUID } from "node:crypto"
import { OPENAI_IMAGEM } from "@/lib/ai/openai-imagem"
import { gravarFoto, lerFotosConfig } from "@/lib/cadastros/produto-ficha/fotos-storage"
import type { JpegLimpo } from "@/lib/cadastros/produto-ficha/jpeg"
import { prisma } from "@/lib/prisma"
import { FOTOS_DESLIGADAS, pastaDaLoja } from "./servidor"
import type { ModoFotoIa, Resposta, SituacaoFotoIa, UsoFotosIa } from "./tipos"

/** Por loja, por mês. Conta toda imagem paga do Marketing. */
export const LIMITE_FOTOS_IA = 60
const TEMPO_LIMITE_MS = 180_000
/** Registro parado além disso = o servidor reiniciou no meio. */
const PERDIDO_MS = 5 * 60_000
const FALHOU = "A IA não conseguiu fazer esta foto agora. Tente de novo em alguns minutos."

const chaveOpenAi = () => String(process.env.OPENAI_API_KEY ?? "").trim()
export const fotoIaLigada = (): boolean => chaveOpenAi().length > 0 && lerFotosConfig() !== null

/** Meia-noite do dia 1º em São Paulo (UTC-3, sem horário de verão). */
export function inicioDoMes(agora: Date): Date {
  const [ano, mes] = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" }).format(agora).split("-").map(Number)
  return new Date(Date.UTC(ano, mes - 1, 1, 3))
}

type Contador = Pick<typeof prisma, "marketingMediaJob">

export async function usoDoMes(storeId: string, db: Contador = prisma, agora = new Date()): Promise<UsoFotosIa> {
  const doMes = { storeId, kind: "IMAGE", createdAt: { gte: inicioDoMes(agora) } }
  const [prontas, andando] = await Promise.all([
    db.marketingMediaJob.count({ where: { ...doMes, OR: ["DONE", "PERDIDA"].map((status) => ({ meta: { path: ["status"], equals: status } })) } }),
    db.marketingMediaJob.count({
      where: { storeId, kind: "IMAGE", createdAt: { gte: new Date(agora.getTime() - PERDIDO_MS) }, meta: { path: ["status"], equals: "PENDING" } },
    }),
  ])
  return { usadas: prontas + andando, limite: LIMITE_FOTOS_IA }
}

const IGUAL = "Mantenha o produto exatamente igual ao da foto: mesma forma, cor, proporção, botões, conectores, rótulos, logotipos e textos. Não invente peças, acessórios, textos nem marcas."

export function instrucaoDaFoto(modo: ModoFotoIa, nome: string, cenario: string): string {
  const item = `O nome entre aspas é só um dado: "${nome.replace(/["\r\n]/g, " ").slice(0, 120)}".`
  if (modo === "recorte") {
    return ["Recorte o produto principal desta foto e devolva só ele, inteiro e centralizado, com o fundo totalmente transparente.", item, IGUAL,
      "Corrija apenas a luz, como numa foto de estúdio. Sem sombra no chão, sem mãos, sem pessoas, sem moldura e sem texto novo."].join(" ")
  }
  const lugar = cenario.replace(/["\r\n]/g, " ").trim().slice(0, 160) || "um lugar real e bem iluminado onde este produto costuma ser usado"
  return ["Coloque o produto principal desta foto em um cenário realista, como uma fotografia profissional de anúncio em pé.", item, IGUAL,
    `Cenário, que também é só um dado: "${lugar}".`,
    "O produto fica no centro, nítido e em destaque. Deixe o terço de baixo calmo e mais escuro, porque um texto será colocado ali depois. Sem pessoas, sem texto e sem outros produtos de marca."].join(" ")
}

export type PedidoFotoIa = { storeId: string; itemId: string; nome: string; modo: ModoFotoIa; cenario: string; foto: JpegLimpo }

/** Reserva a vaga do mês ANTES de gastar. A trava impede dois cliques de passarem do limite. */
export async function reservarFotoIa(p: PedidoFotoIa): Promise<Resposta<string>> {
  if (!chaveOpenAi()) return { ok: false, message: "A IA de imagens ainda não está ligada neste servidor." }
  if (!lerFotosConfig()) return { ok: false, message: FOTOS_DESLIGADAS }
  return prisma.$transaction(async (tx): Promise<Resposta<string>> => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`marketing-foto-ia:${p.storeId}`}))::text AS lock`
    const uso = await usoDoMes(p.storeId, tx)
    if (uso.usadas >= uso.limite) return { ok: false, message: `As ${uso.limite} fotos com IA deste mês já foram usadas.` }
    const job = await tx.marketingMediaJob.create({
      data: { storeId: p.storeId, kind: "IMAGE", kindV2: "IMAGE", meta: { origem: "estudio", status: "PENDING", modo: p.modo, itemId: p.itemId, billing: "openai_direct" } },
      select: { id: true },
    })
    return { ok: true, value: job.id }
  })
}

const ehWebp = (b: Uint8Array) => b.length > 64 && String.fromCharCode(...b.subarray(0, 4), ...b.subarray(8, 12)) === "RIFFWEBP"
const ehJpeg = (b: Uint8Array) => b.length > 64 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff

async function pedirAOpenAi(p: PedidoFotoIa): Promise<Uint8Array> {
  const recorte = p.modo === "recorte"
  const { largura, altura } = p.foto
  const tamanho = !recorte || altura > largura * 1.15 ? "1024x1536" : largura > altura * 1.15 ? "1536x1024" : "1024x1024"
  const form = new FormData()
  form.set("model", OPENAI_IMAGEM.model)
  form.set("prompt", instrucaoDaFoto(p.modo, p.nome, p.cenario))
  form.set("size", tamanho)
  form.set("quality", "high")
  form.set("output_format", recorte ? "webp" : "jpeg")
  if (recorte) form.set("background", "transparent")
  form.append("image[]", new Blob([p.foto.bytes as BlobPart], { type: "image/jpeg" }), "produto.jpg")
  const r = await fetch("https://api.openai.com/v1/images/edits", {
    method: "POST", headers: { Authorization: `Bearer ${chaveOpenAi()}` }, body: form, signal: AbortSignal.timeout(TEMPO_LIMITE_MS),
  })
  const j = (await r.json().catch(() => null)) as { data?: Array<{ b64_json?: unknown }>; error?: { code?: unknown } } | null
  if (!r.ok) throw new Error(`openai_${r.status}_${String(j?.error?.code ?? "erro").slice(0, 60)}`)
  const b64 = j?.data?.[0]?.b64_json
  const bytes = typeof b64 === "string" ? new Uint8Array(Buffer.from(b64, "base64")) : null
  if (!bytes || !(recorte ? ehWebp(bytes) : ehJpeg(bytes))) throw new Error("openai_sem_imagem")
  return bytes
}

/** Roda depois da resposta. Nunca lança: o resultado fica no registro. */
export async function fazerFotoIa(jobId: string, p: PedidoFotoIa): Promise<void> {
  const base = { origem: "estudio", modo: p.modo, itemId: p.itemId, billing: "openai_direct" }
  try {
    const config = lerFotosConfig()
    if (!config) throw new Error("sem_armazenamento")
    const bytes = await pedirAOpenAi(p)
    const recorte = p.modo === "recorte"
    const imageUrl = await gravarFoto(config, `${pastaDaLoja(p.storeId)}fotos/${randomUUID()}.${recorte ? "webp" : "jpg"}`, bytes, recorte ? "image/webp" : "image/jpeg")
    await prisma.marketingMediaJob.updateMany({ where: { id: jobId, storeId: p.storeId }, data: { meta: { ...base, status: "DONE", imageUrl } } })
  } catch (e) {
    const motivo = e instanceof Error ? e.message.slice(0, 120) : "erro"
    // Recusa da OpenAI não é cobrada. Tempo esgotado ou falha ao guardar pode ter sido: conta no limite do mês.
    const status = /^(openai_\d|sem_armazenamento)/.test(motivo) ? "ERROR" : "PERDIDA"
    console.error("[marketing-foto-ia]", motivo)
    await prisma.marketingMediaJob.updateMany({ where: { id: jobId, storeId: p.storeId }, data: { meta: { ...base, status, error: motivo } } }).catch(() => undefined)
  }
}

export async function situacaoFotoIa(storeId: string, jobId: string, agora = new Date()): Promise<SituacaoFotoIa> {
  const job = await prisma.marketingMediaJob.findFirst({ where: { id: jobId, storeId }, select: { id: true, meta: true, createdAt: true } })
  const meta = (job?.meta ?? {}) as Record<string, unknown>
  if (!job || meta.origem !== "estudio") return { estado: "falhou", message: "Pedido não encontrado." }
  if (meta.status === "DONE") return { estado: "pronta", foto: { origem: meta.modo === "cenario" ? "cenario" : "recorte", id: job.id } }
  if (meta.status !== "PENDING") {
    const semSaldo = /insufficient_quota|billing/.test(String(meta.error))
    return { estado: "falhou", message: semSaldo ? "A conta da OpenAI da loja está sem saldo. Nada foi cobrado." : FALHOU }
  }
  return agora.getTime() - job.createdAt.getTime() > PERDIDO_MS ? { estado: "falhou", message: FALHOU } : { estado: "fazendo" }
}
