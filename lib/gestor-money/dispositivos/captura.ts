/**
 * GM-CONEXOES-ANDROID-001 — contrato de captura de notificação bancária (funções puras).
 *
 * O celular interpreta a notificação LOCALMENTE e envia só dados mínimos estruturados
 * (instituição, tipo, valor, horário, descrição curta). O texto bruto nunca é enviado.
 * O servidor revalida tudo: a direção vem do tipo (não do aparelho), a descrição passa
 * por um filtro que descarta qualquer coisa parecida com código, senha, token, documento
 * ou número de conta, e valores/horários absurdos são recusados.
 */
import { createHash } from "node:crypto"
import { z } from "zod"

export const TIPOS_CAPTURA = [
  "PIX_RECEBIDO",
  "PIX_ENVIADO",
  "COMPRA_CARTAO",
  "PAGAMENTO",
  "TRANSFERENCIA_ENVIADA",
  "TRANSFERENCIA_RECEBIDA",
  "RECEBIMENTO",
] as const
export type TipoCaptura = (typeof TIPOS_CAPTURA)[number]

const ENTRADAS = new Set<TipoCaptura>(["PIX_RECEBIDO", "TRANSFERENCIA_RECEBIDA", "RECEBIMENTO"])

export function direcaoDoTipo(tipo: TipoCaptura): "ENTRADA" | "SAIDA" {
  return ENTRADAS.has(tipo) ? "ENTRADA" : "SAIDA"
}

export const ROTULO_TIPO_CAPTURA: Record<TipoCaptura, string> = {
  PIX_RECEBIDO: "Pix recebido",
  PIX_ENVIADO: "Pix enviado",
  COMPRA_CARTAO: "Compra no cartão",
  PAGAMENTO: "Pagamento",
  TRANSFERENCIA_ENVIADA: "Transferência enviada",
  TRANSFERENCIA_RECEBIDA: "Transferência recebida",
  RECEBIMENTO: "Recebimento",
}

/** R$ 1 bilhão em centavos — teto defensivo (o banco tem CHECK igual). */
export const VALOR_MAXIMO_CENTAVOS = 100_000_000_000
export const MAX_ITENS_LOTE = 50
/** Notificação antiga demais não é “nova movimentação” (aparelho ficou dias offline: aceita até 30 dias). */
export const JANELA_PASSADO_MS = 30 * 24 * 3600_000
export const TOLERANCIA_FUTURO_MS = 10 * 60_000

const PACOTE_RE = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+$/

/**
 * Palavras que indicam conteúdo que NUNCA deve sair do aparelho. Se aparecerem na descrição,
 * a descrição inteira é descartada (o lançamento sugerido continua, só sem descrição).
 */
const SENSIVEL_RE =
  /(c[oó]digo|codigo|senha|token|otp|verifica[cç][aã]o|autentica[cç][aã]o|seguran[cç]a|cpf|cnpj|chave|ag[eê]ncia|conta\s*\d|cart[aã]o\s*final|final\s*\d{4}|\bpin\b)/i

/**
 * Limpa a descrição vinda do aparelho: remove qualquer sequência de 4+ dígitos (conta, cartão,
 * documento, código), e-mails, espaços extras; corta em 80; devolve null se ficar vazia
 * ou se o texto tiver qualquer termo sensível.
 */
export function sanitizarDescricao(raw: unknown): string | null {
  if (typeof raw !== "string") return null
  if (SENSIVEL_RE.test(raw)) return null
  const s = raw
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\S+@\S+/g, " ")
    .replace(/\d[\d.\-/ ]{2,}\d/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80)
    .trim()
  return s.length >= 2 ? s : null
}

export const capturaEntradaSchema = z
  .object({
    /** Gerada no aparelho: sha256 hex de (pacote|postTime|tipo|valor). Garante idempotência na reentrega. */
    chave: z.string().regex(/^[a-f0-9]{64}$/),
    appPacote: z.string().min(3).max(150).regex(PACOTE_RE),
    instituicao: z.string().trim().min(2).max(40),
    tipo: z.enum(TIPOS_CAPTURA),
    valorCentavos: z.number().int().positive().max(VALOR_MAXIMO_CENTAVOS),
    ocorridoEm: z.string().datetime({ offset: true }),
    descricao: z.string().max(200).optional().nullable(),
  })
  .strict()

export type CapturaEntrada = z.infer<typeof capturaEntradaSchema>

export const loteCapturasSchema = z.object({ itens: z.array(z.unknown()).min(1).max(MAX_ITENS_LOTE) }).strict()

export type CapturaNormalizada = {
  chave: string
  appPacote: string
  instituicao: string
  tipo: TipoCaptura
  direcao: "ENTRADA" | "SAIDA"
  valorCentavos: bigint
  ocorridoEm: Date
  descricao: string | null
}

export type ResultadoValidacaoCaptura =
  | { ok: true; captura: CapturaNormalizada }
  | { ok: false; motivo: "FORMATO_INVALIDO" | "FORA_DA_JANELA" }

export function validarCaptura(raw: unknown, agora: Date): ResultadoValidacaoCaptura {
  const p = capturaEntradaSchema.safeParse(raw)
  if (!p.success) return { ok: false, motivo: "FORMATO_INVALIDO" }
  const ocorridoEm = new Date(p.data.ocorridoEm)
  const delta = agora.getTime() - ocorridoEm.getTime()
  if (delta > JANELA_PASSADO_MS || delta < -TOLERANCIA_FUTURO_MS) return { ok: false, motivo: "FORA_DA_JANELA" }
  const instituicao = sanitizarDescricao(p.data.instituicao) ?? "Banco"
  return {
    ok: true,
    captura: {
      chave: p.data.chave,
      appPacote: p.data.appPacote,
      instituicao: instituicao.slice(0, 40),
      tipo: p.data.tipo,
      direcao: direcaoDoTipo(p.data.tipo),
      valorCentavos: BigInt(p.data.valorCentavos),
      ocorridoEm,
      descricao: sanitizarDescricao(p.data.descricao),
    },
  }
}

/** Mesma fórmula que o app Android usa (documentada em android/gestor-money). Exposta para testes. */
export function chaveIdempotenciaCaptura(input: {
  appPacote: string
  postTimeMs: number
  tipo: TipoCaptura
  valorCentavos: number
}): string {
  return createHash("sha256")
    .update(`${input.appPacote}|${input.postTimeMs}|${input.tipo}|${input.valorCentavos}`)
    .digest("hex")
}

/** Janela em que duas capturas de mesmo valor e direção são tratadas como possível duplicata. */
export const JANELA_DUPLICATA_MS = 15 * 60_000

export const permissoesDispositivoSchema = z
  .object({
    notificacoes: z.boolean(),
    apps: z.array(z.string().min(3).max(150).regex(PACOTE_RE)).max(40),
  })
  .strict()
export type PermissoesDispositivo = z.infer<typeof permissoesDispositivoSchema>
