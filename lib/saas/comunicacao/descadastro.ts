import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto"
import { Prisma, type PrismaClient } from "@/generated/prisma"
import {
  CATEGORIAS_OPCIONAIS,
  ehCategoriaOpcional,
  type CanalComunicacao,
  type CategoriaComunicacaoOpcional,
} from "@/lib/saas/comunicacao/politica"

/**
 * Descadastro seguro sem login e preferências de comunicação opcional — OMNI-SAAS-005 (§7).
 *
 * Segurança:
 * - Token compacto assinado com HMAC-SHA256 com chave derivada via HKDF-SHA256 do segredo de
 *   servidor (contexto isolado `omni-saas-005-descadastro-v1` — nunca reutiliza a chave crua).
 * - Escopo mínimo no token: `{ o: organizationId, c: categoria, e: expEpochSec, v: 1 }`.
 *   Não carrega email, CPF, nome da empresa ou escopo administrativo.
 * - Validade padrão: 90 dias (suficiente para um email lido semanas depois, com rotação limpa).
 * - Nenhuma superfície pública revela se a organização existe ou qual email pertence a ela.
 * - Categorias aceitas são EXCLUSIVAMENTE opcionais (`dicas_onboarding`, `retencao_conversao`,
 *   `novidades_comerciais`). Comunicações essenciais (segurança, senha, cobrança) são imunes.
 * - Toda alteração grava `CommunicationPreference` + trilha append-only em `CommunicationPreferenceLog`.
 */

const CONTEXTO_HKDF = "omni-saas-005-descadastro-v1"
const VALIDADE_PADRAO_SEGUNDOS = 90 * 24 * 60 * 60

export type PayloadTokenDescadastro = {
  v: 1
  o: string
  c: CategoriaComunicacaoOpcional
  e: number
}

function derivarChaveHmac(segredo: string): Buffer {
  return Buffer.from(hkdfSync("sha256", Buffer.from(segredo, "utf8"), Buffer.alloc(0), Buffer.from(CONTEXTO_HKDF, "utf8"), 32))
}

export function obterSegredoDescadastro(env: Record<string, string | undefined> = process.env): string {
  const s = (env.SAAS_COMUNICACAO_DESCADASTRO_SECRET || env.AUTH_SECRET || env.NEXTAUTH_SECRET || "").trim()
  if (s.length < 16) throw new Error("SEGREDO_DESCADASTRO_INDISPONIVEL")
  return s
}

export function gerarTokenDescadastro(
  dados: { organizationId: string; categoria: CategoriaComunicacaoOpcional; agora?: Date; validadeSegundos?: number },
  segredo: string,
): string {
  if (!segredo || segredo.length < 16) throw new Error("SEGREDO_DESCADASTRO_INVALIDO")
  if (!dados.organizationId?.trim() || dados.organizationId.length > 80) throw new Error("ORG_INVALIDA")
  if (!ehCategoriaOpcional(dados.categoria)) throw new Error("CATEGORIA_NAO_OPCIONAL")

  const agoraSec = Math.floor((dados.agora ?? new Date()).getTime() / 1000)
  const ttl = Math.max(300, Math.min(dados.validadeSegundos ?? VALIDADE_PADRAO_SEGUNDOS, 365 * 24 * 60 * 60))
  const payload: PayloadTokenDescadastro = {
    v: 1,
    o: dados.organizationId.trim(),
    c: dados.categoria,
    e: agoraSec + ttl,
  }
  const corpo = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url")
  const mac = createHmac("sha256", derivarChaveHmac(segredo)).update(corpo).digest("base64url")
  return `${corpo}.${mac}`
}

export type ResultadoValidacaoToken =
  | { ok: true; organizationId: string; categoria: CategoriaComunicacaoOpcional; expiraEm: Date }
  | { ok: false; motivo: "formato_invalido" | "assinatura_invalida" | "expirado" | "payload_invalido" }

export function validarTokenDescadastro(
  token: string,
  segredo: string,
  agora: Date = new Date(),
): ResultadoValidacaoToken {
  if (!token || typeof token !== "string" || token.length > 512 || !segredo || segredo.length < 16) {
    return { ok: false, motivo: "formato_invalido" }
  }
  const partes = token.trim().split(".")
  if (partes.length !== 2 || !partes[0] || !partes[1]) {
    return { ok: false, motivo: "formato_invalido" }
  }
  const [corpo, macRecebido] = partes
  const macEsperado = createHmac("sha256", derivarChaveHmac(segredo)).update(corpo).digest()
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
    return { ok: false, motivo: "payload_invalido" }
  }
  if (!parsed || typeof parsed !== "object") return { ok: false, motivo: "payload_invalido" }
  const obj = parsed as Record<string, unknown>
  if (obj.v !== 1 || typeof obj.o !== "string" || !obj.o.trim() || typeof obj.c !== "string" || !ehCategoriaOpcional(obj.c) || typeof obj.e !== "number" || !Number.isFinite(obj.e)) {
    return { ok: false, motivo: "payload_invalido" }
  }
  const agoraSec = Math.floor(agora.getTime() / 1000)
  if (obj.e < agoraSec) return { ok: false, motivo: "expirado" }
  return {
    ok: true,
    organizationId: obj.o.trim(),
    categoria: obj.c,
    expiraEm: new Date(obj.e * 1000),
  }
}

export function montarLinkDescadastroSeguro(urlBase: string, token: string): string {
  const base = urlBase.replace(/\/+$/, "")
  return `${base}/suporte#descadastrar=${encodeURIComponent(token)}`
}

export type PreferenciaComunicacaoDTO = {
  canal: Extract<CanalComunicacao, "email" | "whatsapp">
  categoria: CategoriaComunicacaoOpcional
  habilitado: boolean
  origemAlteracao: string
  atualizadoEm: string | null
}

type DbPref = Pick<PrismaClient, "communicationPreference" | "communicationPreferenceLog" | "organization" | "$transaction">

/** Lê as preferências opcionais da organização (ausência = habilitado por padrão em email; desligado em WhatsApp). */
export async function listarPreferenciasComunicacao(
  db: Pick<PrismaClient, "communicationPreference">,
  organizationId: string,
  canal: "email" | "whatsapp" = "email",
): Promise<PreferenciaComunicacaoDTO[]> {
  const salvas = await db.communicationPreference.findMany({
    where: { organizationId, canal },
    select: { canal: true, categoria: true, habilitado: true, origemAlteracao: true, updatedAt: true },
  })
  const porCategoria = new Map(salvas.map((s) => [s.categoria, s]))
  const padraoHabilitado = canal === "email"
  return CATEGORIAS_OPCIONAIS.map((categoria) => {
    const s = porCategoria.get(categoria)
    return {
      canal,
      categoria,
      habilitado: s ? s.habilitado : padraoHabilitado,
      origemAlteracao: s?.origemAlteracao ?? "padrao",
      atualizadoEm: s?.updatedAt.toISOString() ?? null,
    }
  })
}

export async function categoriaOpcionalHabilitada(
  db: Pick<PrismaClient, "communicationPreference">,
  organizationId: string,
  categoria: CategoriaComunicacaoOpcional,
  canal: "email" | "whatsapp" = "email",
): Promise<boolean> {
  const row = await db.communicationPreference.findUnique({
    where: { organizationId_canal_categoria: { organizationId, canal, categoria } },
    select: { habilitado: true },
  })
  if (!row) return canal === "email"
  return row.habilitado
}

export async function atualizarPreferenciaComunicacao(
  db: DbPref,
  entrada: {
    organizationId: string
    canal: "email" | "whatsapp"
    categoria: CategoriaComunicacaoOpcional
    habilitado: boolean
    origemAlteracao: "painel_loja" | "link_descadastro" | "plataforma"
    atorId?: string | null
    consentimentoVersao?: string | null
    ipHash?: string | null
  },
): Promise<{ atualizado: boolean; antes: boolean | null; depois: boolean }> {
  if (!ehCategoriaOpcional(entrada.categoria)) {
    throw new Error("CATEGORIA_COMUNICACAO_INVALIDA")
  }
  return db.$transaction(async (tx) => {
    const org = await tx.organization.findUnique({
      where: { id: entrada.organizationId },
      select: { id: true },
    })
    if (!org) return { atualizado: false, antes: null, depois: entrada.habilitado }

    const existente = await tx.communicationPreference.findUnique({
      where: {
        organizationId_canal_categoria: {
          organizationId: entrada.organizationId,
          canal: entrada.canal,
          categoria: entrada.categoria,
        },
      },
      select: { habilitado: true },
    })

    const antes = existente ? existente.habilitado : null
    await tx.communicationPreference.upsert({
      where: {
        organizationId_canal_categoria: {
          organizationId: entrada.organizationId,
          canal: entrada.canal,
          categoria: entrada.categoria,
        },
      },
      create: {
        organizationId: entrada.organizationId,
        canal: entrada.canal,
        categoria: entrada.categoria,
        habilitado: entrada.habilitado,
        origemAlteracao: entrada.origemAlteracao,
        atualizadoPorId: entrada.atorId ?? null,
        consentimentoVersao: entrada.consentimentoVersao ?? null,
      },
      update: {
        habilitado: entrada.habilitado,
        origemAlteracao: entrada.origemAlteracao,
        atualizadoPorId: entrada.atorId ?? null,
        consentimentoVersao: entrada.consentimentoVersao ?? null,
      },
    })

    await tx.communicationPreferenceLog.create({
      data: {
        organizationId: entrada.organizationId,
        canal: entrada.canal,
        categoria: entrada.categoria,
        antesHabilitado: antes,
        depoisHabilitado: entrada.habilitado,
        origemAlteracao: entrada.origemAlteracao,
        atorId: entrada.atorId ?? null,
        consentimentoVersao: entrada.consentimentoVersao ?? null,
        ipHash: entrada.ipHash ?? null,
      },
    })

    return { atualizado: true, antes, depois: entrada.habilitado }
  })
}

/**
 * Processa um pedido público de descadastro (sem login).
 * Aplica o descadastro de forma silenciosa e idempotente; o chamador HTTP deve SEMPRE devolver
 * resposta genérica para impedir enumeração de organizações/contas.
 */
export async function processarDescadastroPorToken(
  db: DbPref,
  token: string,
  segredo: string,
  opcoes: { ipHash?: string | null; agora?: Date } = {},
): Promise<{ processado: boolean; motivo?: string }> {
  // Usa relógio do banco quando não houver override explícito de teste.
  const agora = opcoes.agora ?? await (async () => {
    const rows = await (db as unknown as Pick<PrismaClient, "$queryRaw">).$queryRaw<{ agora: Date }[]>(
      Prisma.sql`SELECT now() AS "agora"`,
    ).catch(() => null)
    return rows?.[0]?.agora ?? new Date()
  })()

  const validacao = validarTokenDescadastro(token, segredo, agora)
  if (!validacao.ok) {
    return { processado: false, motivo: validacao.motivo }
  }

  const res = await atualizarPreferenciaComunicacao(db, {
    organizationId: validacao.organizationId,
    canal: "email",
    categoria: validacao.categoria,
    habilitado: false,
    origemAlteracao: "link_descadastro",
    atorId: null,
    ipHash: opcoes.ipHash ?? null,
  })

  return { processado: res.atualizado }
}
