import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto"
import { consumirLimite, type RateLimitDb } from "@/lib/saas/rate-limit"
import { ATIVACAO_COMERCIAL_LIBERADA } from "@/lib/saas/flags"

/**
 * Rollout gradual do cadastro público (SAAS-006A · §9).
 *
 * Modos suportados via `SAAS_CADASTRO_ROLLOUT_MODO`:
 *  - `fechado` (padrão): bloqueia abertura pública.
 *  - `convite`: exige código de convite assinado (HMAC-SHA256 via HKDF), revogável por lista
 *    `SAAS_CADASTRO_CONVITES_REVOGADOS`, com validade explícita, teto de usos por convite por dia
 *    (`SAAS_CADASTRO_CONVITE_USOS_DIA`, padrão 3, contado em `saas_rate_limits`) e registro
 *    estruturado de cada uso aceito/recusado (id + lote, sem PII).
 *    NUNCA contorna Turnstile (captcha) nem verificação de email!
 *  - `limite_diario`: aplica teto diário persistente em `saas_rate_limits` (`SAAS_CADASTRO_LIMITE_DIARIO`,
 *    padrão 20/dia, janela diária FIXA alinhada a 00:00 UTC pelo relógio do banco).
 *
 * O gate roda DENTRO de `registrarCadastro`, depois do captcha e do limite por origem: robô sem
 * captcha não consome a cota do dia nem testa convites.
 *  - `aberto`: cadastro público aberto (respeitando rate limits normais por IP/email/global).
 *
 * `ATIVACAO_COMERCIAL_LIBERADA` permanece `false as const` nesta etapa — nenhum modo abre
 * cadastro público sem aprovação explícita do Founder no SAAS-006C.
 */

export const MODOS_ROLLOUT_CADASTRO = ["fechado", "convite", "limite_diario", "aberto"] as const
export type ModoRolloutCadastro = (typeof MODOS_ROLLOUT_CADASTRO)[number]

const CONTEXTO_HKDF_CONVITE = "omni-saas-006-convite-rollout-v1"
export const LIMITE_DIARIO_PADRAO = 20
export const USOS_CONVITE_DIA_PADRAO = 3

type Env = Record<string, string | undefined>

export type ConfiguracaoRollout = {
  modo: ModoRolloutCadastro
  limiteDiario: number
  convitesRevogados: ReadonlySet<string>
  usosConviteDia: number
  ativacaoComercialLiberada: typeof ATIVACAO_COMERCIAL_LIBERADA
}

export function resolverConfiguracaoRollout(env: Env = process.env): ConfiguracaoRollout {
  const bruto = (env.SAAS_CADASTRO_ROLLOUT_MODO ?? "fechado").trim().toLowerCase()
  const modo: ModoRolloutCadastro = (MODOS_ROLLOUT_CADASTRO as readonly string[]).includes(bruto)
    ? (bruto as ModoRolloutCadastro)
    : "fechado"
  const limiteParsed = Number.parseInt((env.SAAS_CADASTRO_LIMITE_DIARIO ?? "").trim(), 10)
  const limiteDiario = Number.isInteger(limiteParsed) && limiteParsed >= 1 && limiteParsed <= 5_000
    ? limiteParsed
    : LIMITE_DIARIO_PADRAO
  const convitesRevogados = new Set(
    (env.SAAS_CADASTRO_CONVITES_REVOGADOS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
  )
  const usosParsed = Number.parseInt((env.SAAS_CADASTRO_CONVITE_USOS_DIA ?? "").trim(), 10)
  const usosConviteDia = Number.isInteger(usosParsed) && usosParsed >= 1 && usosParsed <= 50 ? usosParsed : USOS_CONVITE_DIA_PADRAO
  return { modo, limiteDiario, convitesRevogados, usosConviteDia, ativacaoComercialLiberada: ATIVACAO_COMERCIAL_LIBERADA }
}

function derivarChaveConvite(segredo: string): Buffer {
  return Buffer.from(
    hkdfSync("sha256", Buffer.from(segredo, "utf8"), Buffer.alloc(0), Buffer.from(CONTEXTO_HKDF_CONVITE, "utf8"), 32),
  )
}

export type PayloadConviteRollout = {
  v: 1
  id: string
  lote: string
  exp: number
}

export function gerarConviteRollout(
  dados: { id: string; lote: string; expiraEm: Date },
  segredo: string,
): string {
  if (!segredo || segredo.length < 16) throw new Error("SEGREDO_CONVITE_INVALIDO")
  const id = dados.id.trim()
  const lote = dados.lote.trim()
  if (!/^[a-zA-Z0-9_-]{4,40}$/.test(id)) throw new Error("CONVITE_ID_INVALIDO")
  if (!/^[a-zA-Z0-9_-]{2,40}$/.test(lote)) throw new Error("CONVITE_LOTE_INVALIDO")
  const payload: PayloadConviteRollout = {
    v: 1,
    id,
    lote,
    exp: Math.floor(dados.expiraEm.getTime() / 1000),
  }
  const corpo = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url")
  const mac = createHmac("sha256", derivarChaveConvite(segredo)).update(corpo).digest("base64url")
  return `${corpo}.${mac}`
}

export type ResultadoValidacaoConvite =
  | { ok: true; id: string; lote: string; expiraEm: Date }
  | { ok: false; motivo: "ausente" | "formato_invalido" | "assinatura_invalida" | "expirado" | "revogado" }

export function validarConviteRollout(
  codigo: string | undefined,
  segredo: string,
  opcoes: { agora?: Date; convitesRevogados?: ReadonlySet<string> } = {},
): ResultadoValidacaoConvite {
  const limpo = (codigo ?? "").trim()
  if (!limpo) return { ok: false, motivo: "ausente" }
  if (limpo.length > 512 || !segredo || segredo.length < 16) return { ok: false, motivo: "formato_invalido" }
  const partes = limpo.split(".")
  if (partes.length !== 2 || !partes[0] || !partes[1]) return { ok: false, motivo: "formato_invalido" }

  const [corpo, macRecebido] = partes
  const macEsperado = createHmac("sha256", derivarChaveConvite(segredo)).update(corpo).digest()
  let macBuf: Buffer
  try {
    macBuf = Buffer.from(macRecebido, "base64url")
  } catch {
    return { ok: false, motivo: "assinatura_invalida" }
  }
  if (macBuf.length !== macEsperado.length || !timingSafeEqual(macBuf, macEsperado)) {
    return { ok: false, motivo: "assinatura_invalida" }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(corpo, "base64url").toString("utf8"))
  } catch {
    return { ok: false, motivo: "formato_invalido" }
  }
  if (!parsed || typeof parsed !== "object") return { ok: false, motivo: "formato_invalido" }
  const obj = parsed as Record<string, unknown>
  if (
    obj.v !== 1 ||
    typeof obj.id !== "string" ||
    !/^[a-zA-Z0-9_-]{4,40}$/.test(obj.id) ||
    typeof obj.lote !== "string" ||
    !/^[a-zA-Z0-9_-]{2,40}$/.test(obj.lote) ||
    typeof obj.exp !== "number" ||
    !Number.isFinite(obj.exp)
  ) {
    return { ok: false, motivo: "formato_invalido" }
  }

  if (opcoes.convitesRevogados?.has(obj.id)) {
    return { ok: false, motivo: "revogado" }
  }
  const agoraSec = Math.floor((opcoes.agora ?? new Date()).getTime() / 1000)
  if (obj.exp < agoraSec) return { ok: false, motivo: "expirado" }
  return { ok: true, id: obj.id, lote: obj.lote, expiraEm: new Date(obj.exp * 1000) }
}

export type ResultadoGateRollout =
  | { permitido: true; modo: ModoRolloutCadastro; conviteId: string | null }
  | { permitido: false; status: 403 | 429 | 503; codigo: string; mensagem: string }

/**
 * Gate de rollout gradual aplicado SOMENTE no modo público (nunca contorna captcha nem verificação).
 */
export async function validarGateRolloutPublico(
  db: RateLimitDb,
  entrada: { codigoConvite?: string; segredo: string; env?: Env; agora?: Date },
): Promise<ResultadoGateRollout> {
  const cfg = resolverConfiguracaoRollout(entrada.env)
  if (cfg.modo === "fechado") {
    return {
      permitido: false,
      status: 503,
      codigo: "ROLLOUT_FECHADO",
      mensagem: "O cadastro automático ainda está fechado nesta etapa.",
    }
  }
  if (cfg.modo === "convite") {
    const val = validarConviteRollout(entrada.codigoConvite, entrada.segredo, {
      agora: entrada.agora,
      convitesRevogados: cfg.convitesRevogados,
    })
    if (!val.ok) {
      registrarEventoConvite({ resultado: "recusado", motivo: val.motivo })
      return {
        permitido: false,
        status: 403,
        codigo: "CONVITE_OBRIGATORIO_OU_INVALIDO",
        mensagem: "O acesso nesta fase exige um convite válido e ativo.",
      }
    }
    const usos = await consumirLimite(db, {
      escopo: "cadastro_rollout_convite",
      chave: `convite:${val.id}`,
      limite: cfg.usosConviteDia,
      janelaSegundos: 86_400,
    })
    if (!usos.permitido) {
      registrarEventoConvite({ resultado: "recusado", motivo: "usos_esgotados", id: val.id, lote: val.lote })
      return {
        permitido: false,
        status: 403,
        codigo: "CONVITE_OBRIGATORIO_OU_INVALIDO",
        mensagem: "O acesso nesta fase exige um convite válido e ativo.",
      }
    }
    registrarEventoConvite({ resultado: "aceito", id: val.id, lote: val.lote, uso: usos.contagem })
    return { permitido: true, modo: "convite", conviteId: val.id }
  }
  if (cfg.modo === "limite_diario") {
    const cota = await consumirLimite(db, {
      escopo: "cadastro_rollout_diario",
      chave: "global_diario",
      limite: cfg.limiteDiario,
      janelaSegundos: 86_400,
    })
    if (!cota.permitido) {
      return {
        permitido: false,
        status: 429,
        codigo: "LIMITE_DIARIO_ATINGIDO",
        mensagem: "O limite diário de novos cadastros desta fase foi atingido. Tente novamente amanhã.",
      }
    }
    return { permitido: true, modo: "limite_diario", conviteId: null }
  }
  return { permitido: true, modo: "aberto", conviteId: null }
}

/** Trilha de auditoria do convite (log estruturado, sem email/IP). Nunca lança. */
function registrarEventoConvite(e: { resultado: "aceito" | "recusado"; motivo?: string; id?: string; lote?: string; uso?: number }): void {
  try {
    console.info(JSON.stringify({ evento: "saas.cadastro.rollout_convite", ...e }))
  } catch {
    /* log nunca derruba o cadastro */
  }
}
