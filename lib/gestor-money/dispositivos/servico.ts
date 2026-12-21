/**
 * GM-CONEXOES-ANDROID-001 — Central de Conexões: pareamento de celular, sessões revogáveis e
 * capturas de notificações bancárias pendentes de confirmação.
 *
 * Fronteiras:
 * - Tudo é escopado por `adminUserId` vindo da sessão (web) ou do token do aparelho; nada vem do corpo.
 * - Uma captura NUNCA vira lançamento aqui. A confirmação acontece na UI, pelo lançamento rápido
 *   que já passa pela fronteira G001/G004 (perfil, conta, categoria); aqui só se registra o vínculo
 *   `operacaoRef` com a operação criada. Não existe segundo sistema financeiro.
 * - Revogação é definitiva: o token deixa de autenticar no mesmo instante.
 */
import { randomUUID } from "node:crypto"
import { Prisma, type PrismaClient } from "@/generated/prisma"
import { declararDonoPessoalRls } from "@/lib/gastos/rls-contexto"
import {
  formatarCodigo,
  gerarCodigoPareamento,
  gerarTokenDispositivo,
  hashAparelho,
  hashCodigoPareamento,
  hashTokenDispositivo,
  idAparelhoTemFormato,
  LIMITE_CODIGOS_HORA,
  normalizarCodigo,
  tokenTemFormato,
  VALIDADE_PAREAMENTO_MS,
} from "./codigo"
import {
  JANELA_DUPLICATA_MS,
  validarCaptura,
  type PermissoesDispositivo,
} from "./captura"

export type GmDispositivosDb = PrismaClient

export class DispositivoError extends Error {
  constructor(public readonly codigo: "LIMITE_CODIGOS" | "USUARIO_INATIVO" | "NAO_ENCONTRADO" | "JA_DECIDIDA" | "OPERACAO_INVALIDA" | "OPERACAO_JA_VINCULADA") {
    super(codigo)
    this.name = "DispositivoError"
  }
}

async function evento(
  db: Pick<GmDispositivosDb, "gmDispositivoEvento">,
  adminUserId: string,
  tipo: string,
  dispositivoId?: string | null,
  detalhe?: string | null,
) {
  await db.gmDispositivoEvento.create({
    data: { id: randomUUID(), adminUserId, tipo, dispositivoId: dispositivoId ?? null, detalhe: detalhe ?? null },
  })
}

// ───────────────────────────── Pareamento (web) ─────────────────────────────

export async function gerarPareamento(db: GmDispositivosDb, userId: string, agora = new Date()) {
  const user = await db.adminUser.findUnique({ where: { id: userId }, select: { active: true } })
  if (!user?.active) throw new DispositivoError("USUARIO_INATIVO")
  const recentes = await db.gmDispositivoPareamento.count({
    where: { adminUserId: userId, criadoEm: { gte: new Date(agora.getTime() - 3600_000) } },
  })
  if (recentes >= LIMITE_CODIGOS_HORA) throw new DispositivoError("LIMITE_CODIGOS")

  const codigo = gerarCodigoPareamento()
  const expiraEm = new Date(agora.getTime() + VALIDADE_PAREAMENTO_MS)
  await db.$transaction(async (tx) => {
    await tx.gmDispositivoPareamento.updateMany({
      where: { pendenteUsuario: userId },
      data: { estado: "CANCELADO", pendenteUsuario: null, decididoEm: agora },
    })
    await tx.gmDispositivoPareamento.create({
      data: { id: randomUUID(), adminUserId: userId, codigoHash: hashCodigoPareamento(codigo), pendenteUsuario: userId, expiraEm },
    })
    await evento(tx, userId, "PAREAMENTO_GERADO")
  })
  return { codigo, codigoFormatado: formatarCodigo(codigo), expiraEm }
}

export async function cancelarPareamentoPendente(db: GmDispositivosDb, userId: string, agora = new Date()) {
  const r = await db.gmDispositivoPareamento.updateMany({
    where: { pendenteUsuario: userId },
    data: { estado: "CANCELADO", pendenteUsuario: null, decididoEm: agora },
  })
  if (r.count) await evento(db, userId, "PAREAMENTO_CANCELADO")
  return { cancelado: r.count > 0 }
}

// ─────────────────────────── Pareamento (aparelho) ──────────────────────────

export type DadosAparelho = { nome: string; plataforma: string; modelo?: string | null; appVersao?: string | null; idAparelho?: string | null }

function limpar(s: unknown, max: number): string | null {
  if (typeof s !== "string") return null
  const t = s.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max)
  return t || null
}

/**
 * Troca o código digitado/lido no celular por um token de aparelho. Uso único garantido pelo
 * UPDATE condicional (PENDENTE → CONFIRMADO). Erro é sempre genérico para o aparelho.
 */
export async function concluirPareamento(
  db: GmDispositivosDb,
  input: { codigo: unknown } & Partial<Record<keyof DadosAparelho, unknown>>,
  agora = new Date(),
): Promise<{ ok: true; token: string; dispositivoId: string; adminUserId: string } | { ok: false; motivo: "INVALIDO" | "EXPIRADO" }> {
  const codigo = normalizarCodigo(input.codigo)
  if (!codigo) return { ok: false, motivo: "INVALIDO" }
  const p = await db.gmDispositivoPareamento.findUnique({
    where: { codigoHash: hashCodigoPareamento(codigo) },
    select: { id: true, adminUserId: true, estado: true, expiraEm: true },
  })
  if (!p || p.estado !== "PENDENTE") return { ok: false, motivo: "INVALIDO" }
  if (p.expiraEm.getTime() <= agora.getTime()) {
    await db.gmDispositivoPareamento.updateMany({
      where: { id: p.id, estado: "PENDENTE" },
      data: { estado: "EXPIRADO", pendenteUsuario: null, decididoEm: agora },
    })
    await evento(db, p.adminUserId, "PAREAMENTO_EXPIRADO")
    return { ok: false, motivo: "EXPIRADO" }
  }
  const user = await db.adminUser.findUnique({ where: { id: p.adminUserId }, select: { active: true } })
  if (!user?.active) return { ok: false, motivo: "INVALIDO" }

  const token = gerarTokenDispositivo()
  const dispositivoId = randomUUID()
  const nome = limpar(input.nome, 60) ?? "Celular"
  const plataforma = limpar(input.plataforma, 20)?.toUpperCase() === "ANDROID" ? "ANDROID" : "OUTRO"
  // Formato inválido = ignorado (pareia normalmente, só não substitui nada).
  const aparelhoHash = idAparelhoTemFormato(input.idAparelho) ? hashAparelho(p.adminUserId, input.idAparelho) : null
  const ok = await db.$transaction(async (tx) => {
    const r = await tx.gmDispositivoPareamento.updateMany({
      where: { id: p.id, estado: "PENDENTE", expiraEm: { gt: agora } },
      data: { estado: "CONFIRMADO", pendenteUsuario: null, decididoEm: agora },
    })
    if (r.count !== 1) return false
    // Reinstalação do app no mesmo celular: o registro antigo (token perdido junto com os dados do app)
    // é revogado. Só alcança aparelhos do MESMO usuário, e só com um código válido gerado na sessão dele.
    if (aparelhoHash) {
      const antigos = await tx.gmDispositivo.findMany({
        where: { adminUserId: p.adminUserId, aparelhoHash, estado: "ATIVO" },
        select: { id: true },
      })
      for (const a of antigos) {
        const rv = await tx.gmDispositivo.updateMany({
          where: { id: a.id, adminUserId: p.adminUserId, estado: "ATIVO" },
          data: { estado: "REVOGADO", revogadoEm: agora, revogacaoMotivo: "SUBSTITUIDO" },
        })
        if (rv.count) await evento(tx, p.adminUserId, "REVOGADO", a.id, "SUBSTITUIDO")
      }
    }
    await tx.gmDispositivo.create({
      data: {
        id: dispositivoId,
        adminUserId: p.adminUserId,
        pareamentoId: p.id,
        tokenHash: hashTokenDispositivo(token),
        nome,
        plataforma,
        modelo: limpar(input.modelo, 60),
        appVersao: limpar(input.appVersao, 20),
        aparelhoHash,
        ultimoAcessoEm: agora,
      },
    })
    await evento(tx, p.adminUserId, "PAREADO", dispositivoId, nome)
    return true
  })
  if (!ok) return { ok: false, motivo: "INVALIDO" }
  return { ok: true, token, dispositivoId, adminUserId: p.adminUserId }
}

// ───────────────────────────── Sessão do aparelho ───────────────────────────

export type DispositivoAutenticado = { id: string; adminUserId: string; nome: string; permissoes: unknown }

/** Devolve o aparelho só se o token existir, estiver ATIVO e o usuário continuar ativo. */
export async function autenticarDispositivo(
  db: GmDispositivosDb,
  token: string | null,
  agora = new Date(),
): Promise<DispositivoAutenticado | null> {
  if (!token || !tokenTemFormato(token)) return null
  const d = await db.gmDispositivo.findUnique({
    where: { tokenHash: hashTokenDispositivo(token) },
    select: { id: true, adminUserId: true, nome: true, estado: true, permissoes: true, ultimoAcessoEm: true,
      usuario: { select: { active: true } } },
  })
  if (!d || d.estado !== "ATIVO") return null
  if (!d.usuario.active) {
    await revogarDispositivo(db, d.adminUserId, d.id, "CONTA_INATIVA", agora).catch(() => undefined)
    return null
  }
  if (!d.ultimoAcessoEm || agora.getTime() - d.ultimoAcessoEm.getTime() > 60_000) {
    await db.gmDispositivo.updateMany({ where: { id: d.id, estado: "ATIVO" }, data: { ultimoAcessoEm: agora } })
  }
  return { id: d.id, adminUserId: d.adminUserId, nome: d.nome, permissoes: d.permissoes }
}

export async function revogarDispositivo(
  db: GmDispositivosDb,
  userId: string,
  dispositivoId: string,
  motivo: "USUARIO" | "APARELHO" | "CONTA_INATIVA",
  agora = new Date(),
) {
  const r = await db.gmDispositivo.updateMany({
    where: { id: dispositivoId, adminUserId: userId, estado: "ATIVO" },
    data: { estado: "REVOGADO", revogadoEm: agora, revogacaoMotivo: motivo },
  })
  if (r.count) await evento(db, userId, "REVOGADO", dispositivoId, motivo)
  return { revogado: r.count > 0 }
}

export async function registrarPermissoes(db: GmDispositivosDb, d: DispositivoAutenticado, perms: PermissoesDispositivo) {
  const antes = JSON.stringify(d.permissoes ?? {})
  const depois = JSON.stringify({ notificacoes: perms.notificacoes, apps: [...new Set(perms.apps)].sort() })
  if (antes === depois) return { alterado: false }
  await db.gmDispositivo.updateMany({ where: { id: d.id, estado: "ATIVO" }, data: { permissoes: JSON.parse(depois) } })
  await evento(db, d.adminUserId, perms.notificacoes ? "CAPTURA_CONFIGURADA" : "CAPTURA_DESATIVADA", d.id,
    perms.notificacoes ? `${perms.apps.length} app(s)` : null)
  return { alterado: true }
}

// ───────────────────────────────── Capturas ─────────────────────────────────

export type ResultadoItemCaptura = { chave: string | null; estado: "CRIADA" | "JA_RECEBIDA" | "RECUSADA"; motivo?: string }

function ehViolacaoUnica(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { code?: unknown }).code === "P2002"
}

/**
 * Recebe um lote do aparelho. Idempotente por (usuário, chave): reenvio após queda de rede
 * devolve JA_RECEBIDA sem criar nada. Possível duplicata (mesmo valor e direção em ±15 min,
 * de outro app/notificação) é marcada para o usuário decidir — nunca descartada sozinha.
 */
export async function registrarCapturas(
  db: GmDispositivosDb,
  d: DispositivoAutenticado,
  itens: unknown[],
  agora = new Date(),
): Promise<{ resultados: ResultadoItemCaptura[]; criadas: number }> {
  const resultados: ResultadoItemCaptura[] = []
  let criadas = 0
  for (const raw of itens) {
    const chaveBruta = typeof (raw as { chave?: unknown })?.chave === "string" ? String((raw as { chave: string }).chave) : null
    const v = validarCaptura(raw, agora)
    if (!v.ok) {
      resultados.push({ chave: chaveBruta && /^[a-f0-9]{64}$/.test(chaveBruta) ? chaveBruta : null, estado: "RECUSADA", motivo: v.motivo })
      continue
    }
    const c = v.captura
    const existente = await db.gmCapturaNotificacao.findUnique({
      where: { adminUserId_chaveIdempotencia: { adminUserId: d.adminUserId, chaveIdempotencia: c.chave } },
      select: { id: true },
    })
    if (existente) {
      resultados.push({ chave: c.chave, estado: "JA_RECEBIDA" })
      continue
    }
    const parecida = await db.gmCapturaNotificacao.findFirst({
      where: {
        adminUserId: d.adminUserId,
        direcao: c.direcao,
        valorCentavos: c.valorCentavos,
        estado: { not: "REJEITADA" },
        ocorridoEm: {
          gte: new Date(c.ocorridoEm.getTime() - JANELA_DUPLICATA_MS),
          lte: new Date(c.ocorridoEm.getTime() + JANELA_DUPLICATA_MS),
        },
      },
      orderBy: { ocorridoEm: "asc" },
      select: { id: true },
    })
    try {
      await db.gmCapturaNotificacao.create({
        data: {
          id: randomUUID(),
          adminUserId: d.adminUserId,
          dispositivoId: d.id,
          chaveIdempotencia: c.chave,
          appPacote: c.appPacote,
          instituicao: c.instituicao,
          tipo: c.tipo,
          direcao: c.direcao,
          valorCentavos: c.valorCentavos,
          ocorridoEm: c.ocorridoEm,
          descricao: c.descricao,
          possivelDuplicataDe: parecida?.id ?? null,
        },
      })
      criadas++
      resultados.push({ chave: c.chave, estado: "CRIADA" })
    } catch (e) {
      if (!ehViolacaoUnica(e)) throw e
      resultados.push({ chave: c.chave, estado: "JA_RECEBIDA" })
    }
  }
  await db.gmDispositivo.updateMany({ where: { id: d.id, estado: "ATIVO" }, data: { ultimaSincronizacaoEm: agora } })
  if (criadas > 0) await evento(db, d.adminUserId, "SINCRONIZADO", d.id, `${criadas} nova(s)`)
  return { resultados, criadas }
}

// ──────────────────────────────── Leitura (web) ─────────────────────────────

export async function listarConexoes(db: GmDispositivosDb, userId: string, agora = new Date()) {
  const [dispositivos, pendente, eventos, capturasPendentes] = await Promise.all([
    db.gmDispositivo.findMany({
      where: { adminUserId: userId },
      orderBy: [{ estado: "asc" }, { criadoEm: "desc" }],
      take: 20,
      select: { id: true, nome: true, plataforma: true, modelo: true, appVersao: true, estado: true, permissoes: true,
        criadoEm: true, ultimoAcessoEm: true, ultimaSincronizacaoEm: true, revogadoEm: true, revogacaoMotivo: true },
    }),
    db.gmDispositivoPareamento.findUnique({ where: { pendenteUsuario: userId }, select: { expiraEm: true } }),
    db.gmDispositivoEvento.findMany({
      where: { adminUserId: userId },
      orderBy: { criadoEm: "desc" },
      take: 30,
      select: { id: true, tipo: true, dispositivoId: true, detalhe: true, criadoEm: true },
    }),
    db.gmCapturaNotificacao.count({ where: { adminUserId: userId, estado: "PENDENTE" } }),
  ])
  return {
    dispositivos,
    pareamentoPendente: pendente && pendente.expiraEm.getTime() > agora.getTime() ? { expiraEm: pendente.expiraEm } : null,
    eventos,
    capturasPendentes,
  }
}

export async function listarCapturas(db: GmDispositivosDb, userId: string, estado: "PENDENTE" | "CONFIRMADA" | "REJEITADA") {
  const itens = await db.gmCapturaNotificacao.findMany({
    where: { adminUserId: userId, estado },
    orderBy: { ocorridoEm: "desc" },
    take: 100,
    select: { id: true, instituicao: true, tipo: true, direcao: true, valorCentavos: true, ocorridoEm: true, descricao: true,
      estado: true, possivelDuplicataDe: true, operacaoRef: true, dispositivo: { select: { nome: true } } },
  })
  return itens.map((i) => ({ ...i, valorCentavos: i.valorCentavos.toString(), dispositivoNome: i.dispositivo.nome, dispositivo: undefined }))
}

/**
 * A referência confirmada precisa ser um lançamento REAL e deste usuário: operação G004 aplicada de
 * que ele é autor, ou título a receber ativo; e em ambos o perfil precisa ser dele (Pessoal) ou de uma
 * loja em que ele é membro ativo. Lê sob o contexto RLS do dono (perfil Pessoal).
 */
async function operacaoDoUsuario(tx: Prisma.TransactionClient, userId: string, ref: string): Promise<boolean> {
  await declararDonoPessoalRls(tx, userId)
  const op = await tx.financeiroOperacao.findFirst({ where: { id: ref, autorAdminUserId: userId, estado: "APLICADA" }, select: { perfilId: true } })
  const perfilId = op?.perfilId
    ?? (await tx.contaReceberTitulo.findFirst({ where: { id: ref, ativo: true }, select: { perfilId: true } }))?.perfilId
  if (!perfilId) return false
  const perfil = await tx.financeiroPerfil.findFirst({ where: { id: perfilId, ativo: true }, select: { tipo: true, ownerAdminUserId: true } })
  if (!perfil) return false
  if (perfil.tipo === "PESSOAL") return perfil.ownerAdminUserId === userId
  return (await tx.perfilMembro.count({ where: { perfilId, adminUserId: userId, revogadoEm: null } })) === 1
}

export async function decidirCaptura(
  db: GmDispositivosDb,
  userId: string,
  capturaId: string,
  decisao: { acao: "CONFIRMAR"; operacaoRef: string } | { acao: "REJEITAR" },
  agora = new Date(),
) {
  if (decisao.acao === "CONFIRMAR") {
    try {
      return await db.$transaction(async (tx) => {
        if (!await operacaoDoUsuario(tx, userId, decisao.operacaoRef)) throw new DispositivoError("OPERACAO_INVALIDA")
        // Índice único em operacaoRef: um lançamento confirma no máximo uma captura (também sob corrida).
        const r = await tx.gmCapturaNotificacao.updateMany({
          where: { id: capturaId, adminUserId: userId, estado: "PENDENTE" },
          data: { estado: "CONFIRMADA", operacaoRef: decisao.operacaoRef, decididoEm: agora },
        })
        if (r.count !== 1) {
          const existe = await tx.gmCapturaNotificacao.findFirst({ where: { id: capturaId, adminUserId: userId }, select: { id: true } })
          throw new DispositivoError(existe ? "JA_DECIDIDA" : "NAO_ENCONTRADO")
        }
        return { estado: "CONFIRMADA" as const }
      })
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw new DispositivoError("OPERACAO_JA_VINCULADA")
      throw e
    }
  }
  const r = await db.gmCapturaNotificacao.updateMany({
    where: { id: capturaId, adminUserId: userId, estado: "PENDENTE" },
    data: { estado: "REJEITADA", decididoEm: agora },
  })
  if (r.count !== 1) {
    const existe = await db.gmCapturaNotificacao.findFirst({ where: { id: capturaId, adminUserId: userId }, select: { id: true } })
    throw new DispositivoError(existe ? "JA_DECIDIDA" : "NAO_ENCONTRADO")
  }
  return { estado: "REJEITADA" as const }
}

