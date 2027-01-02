/**
 * Gestão do supervisor INDIVIDUAL — OMNI-SUPERVISOR-PIN-STRUCTURAL-SECURITY-004.
 *
 * Regras (todas no servidor, cada mudança + trilha em `logs_auditoria` NA MESMA transação):
 *  - PIN é pessoal: só a própria pessoa define/rotaciona, confirmando a SENHA da conta. Ninguém
 *    define o PIN de outra pessoa; o PIN nunca é devolvido, logado nem copiado do PIN global.
 *  - Rotação sobe `credentialVersion` (autorizações em curso morrem), zera bloqueio e renova validade.
 *    PIN novo igual ao atual, trivial ou legado bloqueado é recusado.
 *  - Vínculo com loja: concedido/revogado por ADMIN/SUPER_ADMIN com pertença à loja, ou por conta de
 *    plataforma. Quem recebe precisa ter credencial, papel de supervisor e pertença real à loja.
 *    A própria pessoa pode abrir mão do vínculo.
 *  - Revogar a credencial (todas as lojas): plataforma ou a própria pessoa. Reativar: só plataforma.
 *  - Política do PIN global por loja (cutover): ADMIN da loja ou plataforma. DESLIGAR o PIN global
 *    exige ao menos um supervisor individual válido na loja (nunca deixa a loja sem co-assinatura).
 */
import bcrypt from "bcryptjs"
import type { Prisma } from "@/generated/prisma"
import { prisma } from "@/lib/prisma"
import { isPlatformAuthority } from "@/lib/auth/access-policy"
import { isBlockedLegacySupervisorPin } from "@/lib/auth/pin-authorization"
import { hashSupervisorPin, verifySupervisorPin } from "@/lib/auth/pin-hash"
import {
  contaPertenceALoja,
  contaPodeSerSupervisor,
  globalSupervisorPinListedForStore,
  listarSupervisoresDaLoja,
  supervisorIndividualInstalado,
} from "@/lib/auth/supervisor-credentials"

/** Validade padrão do PIN individual (rotação obrigatória). */
export const SUPERVISOR_PIN_VALIDADE_DIAS = 180
export const PIN_INDIVIDUAL_REGEX = /^\d{6,12}$/

export class SupervisorGestaoErro extends Error {
  constructor(
    readonly code:
      | "nao_instalado"
      | "sem_sessao"
      | "senha_incorreta"
      | "pin_invalido"
      | "pin_repetido"
      | "papel_invalido"
      | "credencial_revogada"
      | "sem_credencial"
      | "sem_permissao"
      | "sem_pertenca"
      | "loja_sem_supervisor"
      | "acao_invalida"
      | "nao_encontrado",
    message: string,
  ) {
    super(message)
  }
}

/** PIN trivial: todos iguais ou sequência crescente/decrescente. */
export function pinIndividualTrivial(pin: string): boolean {
  if (/^(\d)\1+$/.test(pin)) return true
  const d = [...pin].map(Number)
  const passo = d[1]! - d[0]!
  return (passo === 1 || passo === -1) && d.every((v, i) => i === 0 || v - d[i - 1]! === passo)
}

type Ator = { id: string }

type ContaAtor = {
  id: string
  role: string
  accessScope: string | null
  lojaId: string | null
  active: boolean
  mustChangePassword: boolean
  adminUserStores: Array<{ storeId: string }>
  _count: { adminUserStores: number }
}

async function carregarConta(db: Prisma.TransactionClient, id: string, storeId = ""): Promise<ContaAtor & { name: string; password: string } | null> {
  return db.adminUser.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      password: true,
      role: true,
      accessScope: true,
      lojaId: true,
      active: true,
      mustChangePassword: true,
      adminUserStores: { where: { storeId }, select: { storeId: true } },
      _count: { select: { adminUserStores: true } },
    },
  })
}

function ehPlataforma(c: Pick<ContaAtor, "role" | "accessScope">): boolean {
  return isPlatformAuthority({ role: c.role, accessScope: c.accessScope })
}

/** ADMIN/SUPER_ADMIN ativo com pertença à loja, ou plataforma. */
function podeAdministrarLoja(c: ContaAtor | null, storeId: string): boolean {
  if (!c || !c.active || c.mustChangePassword) return false
  if (ehPlataforma(c)) return true
  return ["ADMIN", "SUPER_ADMIN"].includes(String(c.role).toUpperCase()) && contaPertenceALoja(c, storeId)
}

async function auditar(db: Prisma.TransactionClient, action: string, ator: string, detail: string, meta: Record<string, unknown>) {
  await db.logsAuditoria.create({
    data: { action, userLabel: ator, detail, metadata: JSON.stringify({ actorId: ator, ...meta }), source: "supervisor-credentials" },
  })
}

async function exigirInstalado(): Promise<void> {
  if (!(await supervisorIndividualInstalado())) {
    throw new SupervisorGestaoErro("nao_instalado", "Supervisor individual ainda não está instalado neste ambiente (migration pendente).")
  }
}

/** Define ou rotaciona o PRÓPRIO PIN, confirmando a senha da conta. */
export async function definirPinProprio(ator: Ator, input: { senhaAtual: string; novoPin: string; agora?: Date }): Promise<{ credentialId: string; credentialVersion: number; expiresAt: Date }> {
  await exigirInstalado()
  const pin = (input.novoPin ?? "").trim()
  if (!PIN_INDIVIDUAL_REGEX.test(pin) || pinIndividualTrivial(pin) || isBlockedLegacySupervisorPin(pin)) {
    throw new SupervisorGestaoErro("pin_invalido", "O PIN deve ter de 6 a 12 dígitos e não pode ser sequência nem repetição.")
  }
  const agora = input.agora ?? new Date()
  const pinHash = await hashSupervisorPin(pin)
  const expiresAt = new Date(agora.getTime() + SUPERVISOR_PIN_VALIDADE_DIAS * 86_400_000)
  return prisma.$transaction(async (tx) => {
    const conta = await carregarConta(tx, ator.id)
    if (!conta || !conta.active || conta.mustChangePassword) throw new SupervisorGestaoErro("sem_sessao", "Conta inativa.")
    if (!contaPodeSerSupervisor(conta)) throw new SupervisorGestaoErro("papel_invalido", "Só gerente ou administrador pode ter PIN de supervisor.")
    if (!(await bcrypt.compare(input.senhaAtual ?? "", conta.password))) throw new SupervisorGestaoErro("senha_incorreta", "Senha da conta incorreta.")
    // Serializa rotações concorrentes da mesma pessoa.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"supervisor-credential:" + ator.id}))`
    const atual = await tx.supervisorCredential.findUnique({ where: { adminUserId: ator.id } })
    if (atual?.revokedAt) throw new SupervisorGestaoErro("credencial_revogada", "Sua credencial de supervisor foi revogada. Peça a reativação à plataforma.")
    if (atual && (await verifySupervisorPin(pin, atual.pinHash))) throw new SupervisorGestaoErro("pin_repetido", "O novo PIN precisa ser diferente do atual.")
    const salvo = atual
      ? await tx.supervisorCredential.update({
          where: { id: atual.id, revokedAt: null, credentialVersion: atual.credentialVersion },
          data: { pinHash, credentialVersion: { increment: 1 }, pinRotatedAt: agora, expiresAt, failedAttempts: 0, lockedUntil: null, active: true },
        })
      : await tx.supervisorCredential.create({
          data: { adminUserId: ator.id, pinHash, pinRotatedAt: agora, expiresAt, createdById: ator.id },
        })
    await auditar(tx, atual ? "SUPERVISOR_PIN_ROTACIONADO" : "SUPERVISOR_PIN_DEFINIDO", ator.id, atual ? "PIN de supervisor rotacionado pela própria pessoa." : "PIN de supervisor definido pela própria pessoa.", {
      adminUserId: ator.id,
      credentialId: salvo.id,
      credentialVersion: salvo.credentialVersion,
    })
    return { credentialId: salvo.id, credentialVersion: salvo.credentialVersion, expiresAt }
  })
}

/** Concede (ou reativa/ajusta) o vínculo de um supervisor com uma loja. */
export async function concederLoja(
  ator: Ator,
  input: { adminUserId: string; storeId: string; actions?: string[]; expiresAt?: Date | null },
): Promise<{ grantId: string }> {
  await exigirInstalado()
  const storeId = (input.storeId ?? "").trim()
  const alvoId = (input.adminUserId ?? "").trim()
  const actions = [...new Set((input.actions ?? []).map((a) => a.trim()))]
  if (actions.some((a) => !/^[\w.:@/-]{1,128}$/.test(a))) {
    throw new SupervisorGestaoErro("acao_invalida", "Informe apenas ações de supervisor válidas.")
  }
  return prisma.$transaction(async (tx) => {
    const quem = await carregarConta(tx, ator.id, storeId)
    if (!podeAdministrarLoja(quem, storeId)) throw new SupervisorGestaoErro("sem_permissao", "Só o administrador da loja ou a plataforma concede vínculo de supervisor.")
    const alvo = await carregarConta(tx, alvoId, storeId)
    if (!alvo) throw new SupervisorGestaoErro("nao_encontrado", "Conta não encontrada.")
    if (!contaPodeSerSupervisor(alvo)) throw new SupervisorGestaoErro("papel_invalido", "A conta precisa estar ativa com papel de gerente ou administrador.")
    if (!contaPertenceALoja(alvo, storeId)) throw new SupervisorGestaoErro("sem_pertenca", "A conta não pertence a esta loja — vincule a conta à loja antes.")
    const cred = await tx.supervisorCredential.findUnique({ where: { adminUserId: alvoId } })
    if (!cred) throw new SupervisorGestaoErro("sem_credencial", "A pessoa ainda não definiu o próprio PIN de supervisor.")
    if (cred.revokedAt || !cred.active) throw new SupervisorGestaoErro("credencial_revogada", "Credencial de supervisor revogada.")
    const grant = await tx.supervisorStoreGrant.upsert({
      where: { credentialId_storeId: { credentialId: cred.id, storeId } },
      create: { credentialId: cred.id, storeId, actions, expiresAt: input.expiresAt ?? null, grantedById: ator.id },
      update: { actions, expiresAt: input.expiresAt ?? null, grantVersion: { increment: 1 }, active: true, revokedAt: null, revokedById: null, grantedById: ator.id, grantedAt: new Date() },
    })
    await auditar(tx, "SUPERVISOR_LOJA_CONCEDIDA", ator.id, `Vínculo de supervisor concedido a ${alvoId} na loja ${storeId}.`, {
      adminUserId: alvoId,
      storeId,
      credentialId: cred.id,
      actions,
      expiresAt: input.expiresAt ?? null,
    })
    return { grantId: grant.id }
  })
}

/** Revoga o vínculo com UMA loja (efeito imediato: o consumo revalida o vínculo). */
export async function revogarLoja(ator: Ator, input: { adminUserId: string; storeId: string; motivo: string }): Promise<void> {
  await exigirInstalado()
  const storeId = (input.storeId ?? "").trim()
  const alvoId = (input.adminUserId ?? "").trim()
  await prisma.$transaction(async (tx) => {
    const quem = await carregarConta(tx, ator.id, storeId)
    if (ator.id !== alvoId && !podeAdministrarLoja(quem, storeId)) throw new SupervisorGestaoErro("sem_permissao", "Sem permissão para revogar este vínculo.")
    const cred = await tx.supervisorCredential.findUnique({ where: { adminUserId: alvoId }, select: { id: true } })
    const grant = cred ? await tx.supervisorStoreGrant.findUnique({ where: { credentialId_storeId: { credentialId: cred.id, storeId } } }) : null
    if (!cred || !grant) throw new SupervisorGestaoErro("nao_encontrado", "Vínculo não encontrado.")
    await tx.supervisorStoreGrant.update({ where: { id: grant.id }, data: { active: false, revokedAt: new Date(), revokedById: ator.id, grantVersion: { increment: 1 } } })
    await auditar(tx, "SUPERVISOR_LOJA_REVOGADA", ator.id, `Vínculo de supervisor de ${alvoId} revogado na loja ${storeId}: ${(input.motivo ?? "").slice(0, 300)}`, {
      adminUserId: alvoId,
      storeId,
      credentialId: cred.id,
    })
  })
}

/** Revoga a credencial inteira (todas as lojas). Plataforma ou a própria pessoa. */
export async function revogarCredencial(ator: Ator, input: { adminUserId: string; motivo: string }): Promise<void> {
  await exigirInstalado()
  const alvoId = (input.adminUserId ?? "").trim()
  await prisma.$transaction(async (tx) => {
    const quem = await carregarConta(tx, ator.id)
    if (ator.id !== alvoId && !(quem && quem.active && ehPlataforma(quem))) throw new SupervisorGestaoErro("sem_permissao", "Só a plataforma ou a própria pessoa revoga a credencial.")
    const cred = await tx.supervisorCredential.findUnique({ where: { adminUserId: alvoId }, select: { id: true } })
    if (!cred) throw new SupervisorGestaoErro("nao_encontrado", "Credencial não encontrada.")
    await tx.supervisorCredential.update({
      where: { id: cred.id },
      data: { active: false, revokedAt: new Date(), revokedById: ator.id, credentialVersion: { increment: 1 } },
    })
    await tx.supervisorStoreGrant.updateMany({ where: { credentialId: cred.id }, data: { grantVersion: { increment: 1 } } })
    await auditar(tx, "SUPERVISOR_CREDENCIAL_REVOGADA", ator.id, `Credencial de supervisor de ${alvoId} revogada: ${(input.motivo ?? "").slice(0, 300)}`, {
      adminUserId: alvoId,
      credentialId: cred.id,
    })
  })
}

/** A plataforma autoriza a redefinição. A credencial só volta a valer após a pessoa escolher outro PIN. */
export async function reativarCredencial(ator: Ator, input: { adminUserId: string; motivo: string }): Promise<void> {
  await exigirInstalado()
  const alvoId = (input.adminUserId ?? "").trim()
  await prisma.$transaction(async (tx) => {
    const quem = await carregarConta(tx, ator.id)
    if (!(quem && quem.active && ehPlataforma(quem))) throw new SupervisorGestaoErro("sem_permissao", "Só a plataforma reativa credencial de supervisor.")
    const cred = await tx.supervisorCredential.findUnique({ where: { adminUserId: alvoId }, select: { id: true } })
    if (!cred) throw new SupervisorGestaoErro("nao_encontrado", "Credencial não encontrada.")
    const atualizada = await tx.supervisorCredential.updateMany({
      where: { id: cred.id, revokedAt: { not: null } },
      data: { active: false, revokedAt: null, revokedById: null, credentialVersion: { increment: 1 }, failedAttempts: 0, lockedUntil: null },
    })
    if (!atualizada.count) return
    await auditar(tx, "SUPERVISOR_CREDENCIAL_REATIVADA", ator.id, `Redefinição de PIN de ${alvoId} autorizada pela plataforma: ${(input.motivo ?? "").slice(0, 300)}`, {
      adminUserId: alvoId,
      credentialId: cred.id,
    })
  })
}

/** Cutover por loja: liga/desliga o PIN GLOBAL legado nesta loja. */
export async function definirPoliticaPinGlobal(ator: Ator, input: { storeId: string; legacyGlobalPinAllowed: boolean }): Promise<void> {
  await exigirInstalado()
  const storeId = (input.storeId ?? "").trim()
  if (!input.legacyGlobalPinAllowed && (await listarSupervisoresDaLoja(storeId)).length === 0) {
    throw new SupervisorGestaoErro("loja_sem_supervisor", "Provisione e homologue ao menos um supervisor individual nesta loja antes de desligar o PIN global.")
  }
  await prisma.$transaction(async (tx) => {
    const quem = await carregarConta(tx, ator.id, storeId)
    if (!podeAdministrarLoja(quem, storeId)) throw new SupervisorGestaoErro("sem_permissao", "Só o administrador da loja ou a plataforma muda a política do PIN global.")
    if (input.legacyGlobalPinAllowed && (!quem || !ehPlataforma(quem) || !globalSupervisorPinListedForStore(storeId))) {
      throw new SupervisorGestaoErro("sem_permissao", "Só a plataforma pode religar o PIN global em uma loja expressamente listada.")
    }
    await tx.$queryRaw`SELECT "id" FROM "stores" WHERE "id" = ${storeId} FOR NO KEY UPDATE`
    await tx.supervisorStorePolicy.upsert({
      where: { storeId },
      create: { storeId, legacyGlobalPinAllowed: input.legacyGlobalPinAllowed, updatedById: ator.id },
      update: { legacyGlobalPinAllowed: input.legacyGlobalPinAllowed, updatedById: ator.id },
    })
    await auditar(tx, input.legacyGlobalPinAllowed ? "SUPERVISOR_PIN_GLOBAL_LIGADO" : "SUPERVISOR_PIN_GLOBAL_DESLIGADO", ator.id, `PIN global ${input.legacyGlobalPinAllowed ? "ligado" : "desligado"} na loja ${storeId}.`, { storeId })
  })
}

/**
 * Para a tela da loja: a pessoa pode liberar supervisores aqui? E quem da equipe já criou a própria
 * senha mas ainda não vale nesta loja? Só id e nome, e só para quem administra a loja.
 */
export async function pendentesDeLiberacao(atorId: string, storeId: string): Promise<{ podeLiberar: boolean; aguardando: Array<{ id: string; nome: string }> }> {
  const fechado = { podeLiberar: false, aguardando: [] }
  if (!storeId || !(await supervisorIndividualInstalado())) return fechado
  const quem = await carregarConta(prisma, atorId, storeId)
  if (!podeAdministrarLoja(quem, storeId)) return fechado
  const [validos, credenciais] = await Promise.all([
    listarSupervisoresDaLoja(storeId),
    prisma.supervisorCredential.findMany({
      where: {
        active: true,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        adminUser: { active: true, OR: [{ lojaId: storeId }, { adminUserStores: { some: { storeId } } }] },
      },
      select: {
        adminUser: {
          select: {
            id: true, name: true, role: true, accessScope: true, lojaId: true, active: true, mustChangePassword: true,
            adminUserStores: { where: { storeId }, select: { storeId: true } },
            _count: { select: { adminUserStores: true } },
          },
        },
      },
      orderBy: { createdAt: "asc" },
    }),
  ])
  const jaValem = new Set(validos.map((v) => v.id))
  return {
    podeLiberar: true,
    aguardando: credenciais
      .map((c) => c.adminUser)
      .filter((a) => !jaValem.has(a.id) && contaPodeSerSupervisor(a) && contaPertenceALoja(a, storeId) && (a.id === atorId || !ehPlataforma(a)))
      .map((a) => ({ id: a.id, nome: a.name.trim() || "Supervisor" })),
  }
}

/** Situação do PRÓPRIO supervisor (sem hash). */
export async function minhaCredencial(atorId: string): Promise<{ temPin: boolean; ativa: boolean; expiraEm: Date | null; bloqueadoAte: Date | null; lojas: string[] } | null> {
  if (!(await supervisorIndividualInstalado())) return null
  const c = await prisma.supervisorCredential.findUnique({
    where: { adminUserId: atorId },
    select: { active: true, revokedAt: true, expiresAt: true, lockedUntil: true, grants: { where: { active: true, revokedAt: null }, select: { storeId: true } } },
  })
  if (!c) return { temPin: false, ativa: false, expiraEm: null, bloqueadoAte: null, lojas: [] }
  return { temPin: true, ativa: c.active && !c.revokedAt, expiraEm: c.expiresAt, bloqueadoAte: c.lockedUntil, lojas: c.grants.map((g) => g.storeId) }
}
