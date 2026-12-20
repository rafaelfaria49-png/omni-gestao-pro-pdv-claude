import { Prisma, type PrismaClient } from "@/generated/prisma"
import { isPlatformAuthority } from "@/lib/auth/access-policy"
import { registrarAuditoriaPlataforma } from "@/lib/saas/platform-audit"

/**
 * Núcleo puro + persistência DB do RBAC D-12 da Plataforma Comercial — OMNI-SAAS-004B (§4 e §11).
 * Sem dependência de `next/server` ou `next-auth` para permitir testes diretos em Vitest e PostgreSQL.
 */

export type PapelPlataformaD12 = "PLATFORM_ADMIN" | "PLATFORM_SUPORTE"

export type PermissaoPlataforma =
  | "consulta"
  | "reenviar_comunicacao"
  | "estender_teste_suporte"
  | "admin_comercial"

export const MAX_DIAS_EXTENSAO_SUPORTE = 7

export const CABECALHOS_PLATAFORMA_NO_STORE: Readonly<Record<string, string>> = Object.freeze({
  "Cache-Control": "no-store, no-cache, must-revalidate, private",
  Pragma: "no-cache",
  Vary: "Cookie",
})

export type OperadorPlataforma = {
  adminUserId: string
  nome: string
  email: string
  papel: PapelPlataformaD12
  origemPapel: "tabela_d12" | "autoridade_plataforma_legada"
}

export type ResultadoAutorizacaoPlataforma =
  | { ok: true; operador: OperadorPlataforma }
  | { ok: false; status: 401 | 403 | 503; codigo: string; mensagem: string }

export type SessaoMinima = {
  user?: {
    id?: string | null
    mustChangePassword?: boolean | null
    platformAuthority?: boolean | null
  } | null
} | null | undefined

type DbRbac = Pick<PrismaClient, "adminUser" | "$queryRaw">

export function papelTemPermissao(papel: PapelPlataformaD12, permissao: PermissaoPlataforma): boolean {
  if (papel === "PLATFORM_ADMIN") return true
  return (
    permissao === "consulta" ||
    permissao === "reenviar_comunicacao" ||
    permissao === "estender_teste_suporte"
  )
}

function erroTabelaAusente(e: unknown): boolean {
  const err = e as { code?: string; meta?: { code?: string }; message?: string } | null
  return (
    err?.code === "P2021" ||
    err?.code === "P2022" ||
    err?.meta?.code === "42P01" ||
    /platform_operator_roles.*does not exist/i.test(String(err?.message ?? ""))
  )
}

export async function resolverOperadorPlataforma(
  db: DbRbac,
  session: SessaoMinima,
  opcoes: { falharSeTabelaAusente?: boolean } = {},
): Promise<ResultadoAutorizacaoPlataforma> {
  const userId = session?.user?.id?.trim()
  if (!userId) {
    return { ok: false, status: 401, codigo: "NAO_AUTENTICADO", mensagem: "Autenticação obrigatória." }
  }
  if (session?.user?.mustChangePassword) {
    return { ok: false, status: 403, codigo: "SENHA_PENDENTE", mensagem: "Altere sua senha antes de continuar." }
  }

  let usuario: {
    id: string
    name: string
    email: string
    role: string
    accessScope: string | null
    active: boolean
    mustChangePassword: boolean
  } | null
  try {
    usuario = await db.adminUser.findUnique({
      where: { id: userId },
      select: { id: true, name: true, email: true, role: true, accessScope: true, active: true, mustChangePassword: true },
    })
  } catch {
    return { ok: false, status: 503, codigo: "SERVICO_INDISPONIVEL", mensagem: "Não foi possível verificar a autorização agora." }
  }

  if (!usuario || !usuario.active) {
    return { ok: false, status: 401, codigo: "SESSAO_INVALIDA", mensagem: "Sessão inativa ou usuário desativado." }
  }
  if (usuario.mustChangePassword) {
    return { ok: false, status: 403, codigo: "SENHA_PENDENTE", mensagem: "Altere sua senha antes de continuar." }
  }
  // Usuário de loja NUNCA pode ser operador comercial da plataforma (nem ADMIN de loja).
  if (usuario.accessScope === "STORE") {
    return { ok: false, status: 403, codigo: "SEM_PERMISSAO_PLATAFORMA", mensagem: "Acesso restrito à equipe da plataforma." }
  }

  let registroPapel: { papel: string; revogadoEm: Date | null } | null = null
  try {
    const linhas = await db.$queryRaw<{ papel: string; revogadoEm: Date | null }[]>(Prisma.sql`
      SELECT "papel", "revogadoEm" FROM "platform_operator_roles" WHERE "adminUserId" = ${usuario.id} LIMIT 1`)
    registroPapel = linhas[0] ?? null
  } catch (e) {
    if (erroTabelaAusente(e) && !opcoes.falharSeTabelaAusente) {
      registroPapel = null
    } else {
      return { ok: false, status: 503, codigo: "SERVICO_INDISPONIVEL", mensagem: "Serviço de autorização indisponível." }
    }
  }

  if (registroPapel) {
    if (registroPapel.revogadoEm !== null) {
      return { ok: false, status: 403, codigo: "PAPEL_REVOGADO", mensagem: "Seu acesso operacional da plataforma foi revogado." }
    }
    if (registroPapel.papel === "PLATFORM_SUPORTE") {
      return {
        ok: true,
        operador: { adminUserId: usuario.id, nome: usuario.name, email: usuario.email, papel: "PLATFORM_SUPORTE", origemPapel: "tabela_d12" },
      }
    }
    if (registroPapel.papel === "PLATFORM_ADMIN" && isPlatformAuthority(usuario)) {
      return {
        ok: true,
        operador: { adminUserId: usuario.id, nome: usuario.name, email: usuario.email, papel: "PLATFORM_ADMIN", origemPapel: "tabela_d12" },
      }
    }
    return { ok: false, status: 403, codigo: "SEM_PERMISSAO_PLATAFORMA", mensagem: "Autoridade de plataforma insuficiente." }
  }

  if (isPlatformAuthority(usuario)) {
    return {
      ok: true,
      operador: { adminUserId: usuario.id, nome: usuario.name, email: usuario.email, papel: "PLATFORM_ADMIN", origemPapel: "autoridade_plataforma_legada" },
    }
  }

  return { ok: false, status: 403, codigo: "SEM_PERMISSAO_PLATAFORMA", mensagem: "Acesso restrito à equipe da plataforma." }
}

export function validarOrigemMutacao(req: Request): { ok: true } | { ok: false; motivo: string } {
  const secFetchSite = (req.headers.get("sec-fetch-site") ?? "").trim().toLowerCase()
  if (secFetchSite === "cross-site") {
    return { ok: false, motivo: "origem_cross_site" }
  }
  const reqUrl = (() => {
    try {
      return new URL(req.url)
    } catch {
      return null
    }
  })()
  const proto = (req.headers.get("x-forwarded-proto") ?? reqUrl?.protocol.replace(/:$/, "") ?? "https")
    .split(",")[0]
    .trim()
    .toLowerCase()
  const host = (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? reqUrl?.host ?? "")
    .split(",")[0]
    .trim()
    .toLowerCase()
  const origemEsperada = host ? `${proto}://${host}` : reqUrl?.origin.toLowerCase() ?? ""

  const origin = req.headers.get("origin")?.trim()
  if (origin) {
    try {
      const originUrl = new URL(origin)
      const oNorm = originUrl.origin.toLowerCase()
      if (oNorm !== origemEsperada && (!reqUrl || oNorm !== reqUrl.origin.toLowerCase())) {
        return { ok: false, motivo: "origem_divergente" }
      }
      return { ok: true }
    } catch {
      return { ok: false, motivo: "origem_invalida" }
    }
  }

  // Sem `Origin`: se `sec-fetch-site` for `same-site` (subdomínio irmão), exige `Referer` da mesma origem exata.
  const referer = req.headers.get("referer")?.trim()
  if (referer) {
    try {
      const refUrl = new URL(referer)
      const rNorm = refUrl.origin.toLowerCase()
      if (rNorm !== origemEsperada && (!reqUrl || rNorm !== reqUrl.origin.toLowerCase())) {
        return { ok: false, motivo: "referer_divergente" }
      }
      return { ok: true }
    } catch {
      return { ok: false, motivo: "referer_invalido" }
    }
  }

  if (secFetchSite === "same-site") {
    return { ok: false, motivo: "same_site_sem_origem" }
  }
  return { ok: true }
}

export async function concederPapelPlataforma(
  tx: Prisma.TransactionClient,
  alvoAdminUserId: string,
  papel: PapelPlataformaD12,
  ator: { adminUserId: string; motivo: string },
) {
  if (!ator.motivo?.trim() || ator.motivo.trim().length < 10) {
    throw new Error("MOTIVO_OBRIGATORIO")
  }
  const alvo = await tx.adminUser.findUnique({
    where: { id: alvoAdminUserId },
    select: { id: true, accessScope: true, active: true, role: true },
  })
  if (!alvo || !alvo.active) throw new Error("USUARIO_INDISPONIVEL")
  if (alvo.accessScope === "STORE") throw new Error("USUARIO_DE_LOJA_PROIBIDO")
  if (papel === "PLATFORM_ADMIN" && !isPlatformAuthority(alvo)) {
    throw new Error("AUTORIDADE_PLATAFORMA_OBRIGATORIA")
  }
  const anterior = await tx.platformOperatorRole.findUnique({
    where: { adminUserId: alvoAdminUserId },
    select: { papel: true, revogadoEm: true },
  })
  const novo = await tx.platformOperatorRole.upsert({
    where: { adminUserId: alvoAdminUserId },
    create: {
      adminUserId: alvoAdminUserId,
      papel,
      revogadoEm: null,
      concedidoPorId: ator.adminUserId,
      motivo: ator.motivo.trim().slice(0, 500),
    },
    update: {
      papel,
      revogadoEm: null,
      revogadoPorId: null,
      concedidoPorId: ator.adminUserId,
      motivo: ator.motivo.trim().slice(0, 500),
    },
    select: { id: true, papel: true },
  })
  await registrarAuditoriaPlataforma(tx, {
    atorId: ator.adminUserId,
    acao: "plataforma.papel_conceder",
    motivo: ator.motivo.trim(),
    antes: anterior ? { papel: anterior.papel, revogadoEm: anterior.revogadoEm } : null,
    depois: { alvoAdminUserId, papel: novo.papel },
  })
  return novo
}

export async function revogarPapelPlataforma(
  tx: Prisma.TransactionClient,
  alvoAdminUserId: string,
  ator: { adminUserId: string; motivo: string },
) {
  if (!ator.motivo?.trim() || ator.motivo.trim().length < 10) {
    throw new Error("MOTIVO_OBRIGATORIO")
  }
  const alvo = await tx.adminUser.findUnique({
    where: { id: alvoAdminUserId },
    select: { id: true, sessionVersion: true },
  })
  if (!alvo) throw new Error("USUARIO_INDISPONIVEL")
  const anterior = await tx.platformOperatorRole.findUnique({
    where: { adminUserId: alvoAdminUserId },
    select: { papel: true, revogadoEm: true },
  })
  const papelAnterior = anterior?.papel ?? "PLATFORM_ADMIN"
  await tx.platformOperatorRole.upsert({
    where: { adminUserId: alvoAdminUserId },
    create: {
      adminUserId: alvoAdminUserId,
      papel: papelAnterior,
      revogadoEm: new Date(),
      revogadoPorId: ator.adminUserId,
      motivo: ator.motivo.trim().slice(0, 500),
    },
    update: {
      revogadoEm: new Date(),
      revogadoPorId: ator.adminUserId,
      motivo: ator.motivo.trim().slice(0, 500),
    },
  })
  await tx.adminUser.update({
    where: { id: alvoAdminUserId },
    data: { sessionVersion: { increment: 1 } },
  })
  await registrarAuditoriaPlataforma(tx, {
    atorId: ator.adminUserId,
    acao: "plataforma.papel_revogar",
    motivo: ator.motivo.trim(),
    antes: anterior ? { papel: anterior.papel, revogadoEm: anterior.revogadoEm } : { papel: papelAnterior, revogadoEm: null },
    depois: { alvoAdminUserId, revogado: true, sessionVersionIncrementado: true },
  })
}
