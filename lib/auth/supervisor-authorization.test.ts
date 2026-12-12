/**
 * OPS-V3-A3-SECURITY-CLOSURE-003 — consumo central da autorização de supervisor.
 *
 * Token produzido pelo emissor REAL (`createPinAuthorizationToken`) e verificado pelo
 * verificador REAL; mockados só `next/headers` (cookie) e a consulta do supervisor.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  ADMIN_AUTHORIZATION_COOKIE,
  PIN_AUTHORIZATION_MAX_AGE_SECONDS,
  createPinAuthorizationToken,
} from "@/lib/auth/pin-authorization"

const h = vi.hoisted(() => ({
  jar: new Map<string, string>(),
  findFirst: vi.fn(async (_a: unknown): Promise<{ id: string; name: string } | null> => ({ id: "sup-1", name: "Supervisora" })),
}))
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (h.jar.has(n) ? { value: h.jar.get(n) } : undefined) }),
}))
vi.mock("@/lib/prisma", () => ({ prisma: { user: { findFirst: h.findFirst } } }))

import {
  ENV_SUPERVISOR_PIN_STORE_IDS,
  globalSupervisorPinAllowedForStore,
  globalSupervisorPinListedForStore,
  verifyGenericSupervisorAuthorization,
  verifyScopedSupervisorAuthorization,
} from "./supervisor-authorization"
import { __setSupervisorIndividualInstaladoForTests } from "./supervisor-credentials"

const SECRET = "segredo-de-teste-security-closure-003"
const USER = "op-1"
const LOJA = "loja-A"
const ACAO = "caixa_os_sessao_compartilhada"
const RECURSO = "sessao:loja-A:s1"
const sessao = (id = USER) => ({ user: { id } })

async function armar(over: { userId?: string; storeId?: string; action?: string | null; resource?: string | null; nowMs?: number; supervisorId?: string } = {}) {
  const tk = await createPinAuthorizationToken(
    {
      userId: over.userId ?? USER,
      storeId: over.storeId ?? LOJA,
      supervisorId: over.supervisorId ?? "sup-1",
      ...(over.action === null ? {} : { action: over.action ?? ACAO }),
      ...(over.resource === null ? {} : { resource: over.resource ?? RECURSO }),
    },
    SECRET,
    over.nowMs ?? Date.now(),
  )
  h.jar.set(ADMIN_AUTHORIZATION_COOKIE, tk)
}

const escopada = (session = sessao()) =>
  verifyScopedSupervisorAuthorization({ session, storeId: LOJA, action: ACAO, resource: RECURSO })

beforeEach(() => {
  // Esquema individual ausente: contrato legado puro (o comportamento individual é coberto no PG).
  __setSupervisorIndividualInstaladoForTests(false)
  h.jar.clear()
  h.findFirst.mockReset()
  h.findFirst.mockResolvedValue({ id: "sup-1", name: "Supervisora" })
  process.env.AUTH_SECRET = SECRET
  delete process.env[ENV_SUPERVISOR_PIN_STORE_IDS]
})
afterEach(() => {
  delete process.env[ENV_SUPERVISOR_PIN_STORE_IDS]
})

describe("consumidor ESCOPADO", () => {
  it("token certo (usuário, loja, ação, recurso) + supervisor válido: autoriza", async () => {
    await armar()
    const r = await escopada()
    expect(r).toMatchObject({ ok: true, supervisorId: "sup-1", supervisorNome: "Supervisora" })
  })

  it.each([
    ["outra ação", { action: "estornar_venda" }, "action_mismatch"],
    ["outro recurso", { resource: "sessao:loja-A:s2" }, "resource_mismatch"],
    ["outro usuário", { userId: "op-2" }, "user_mismatch"],
    ["outra loja", { storeId: "loja-B" }, "store_mismatch"],
    ["token genérico (sem ação)", { action: null, resource: null }, "action_mismatch"],
    ["expirado", { nowMs: Date.now() - (PIN_AUTHORIZATION_MAX_AGE_SECONDS + 1) * 1000 }, "expired"],
  ] as const)("%s: recusa (%s)", async (_n, over, motivo) => {
    await armar(over as Parameters<typeof armar>[0])
    expect(await escopada()).toEqual({ ok: false, reason: motivo })
  })

  it("supervisor rebaixado/removido: recusa, consultando o supervisor DO TOKEN com o filtro de papel", async () => {
    await armar({ supervisorId: "sup-rebaixado" })
    h.findFirst.mockResolvedValueOnce(null)
    expect(await escopada()).toEqual({ ok: false, reason: "supervisor_revoked" })
    expect(h.findFirst).toHaveBeenCalledWith({
      where: { id: "sup-rebaixado", OR: [{ role: "ADMIN" }, { role: "admin" }] },
      select: { id: true, name: true },
    })
  })

  it("sem sessão, ou sem ação/recurso pedidos pelo consumidor: recusa sem ler token", async () => {
    await armar()
    expect(await escopada(null as never)).toEqual({ ok: false, reason: "no_session" })
    expect(await verifyScopedSupervisorAuthorization({ session: sessao(), storeId: LOJA, action: "", resource: RECURSO })).toEqual({ ok: false, reason: "scope_required" })
    expect(await verifyScopedSupervisorAuthorization({ session: sessao(), storeId: LOJA, action: ACAO, resource: " " })).toEqual({ ok: false, reason: "scope_required" })
    expect(h.findFirst).not.toHaveBeenCalled()
  })

  it("transação informada: a revalidação usa o cliente da transação", async () => {
    await armar()
    const tx = { user: { findFirst: vi.fn(async () => ({ id: "sup-1", name: "S" })) } }
    const r = await verifyScopedSupervisorAuthorization({ session: sessao(), storeId: LOJA, action: ACAO, resource: RECURSO, db: tx as never })
    expect(r.ok).toBe(true)
    expect(tx.user.findFirst).toHaveBeenCalledTimes(1)
    expect(h.findFirst).not.toHaveBeenCalled()
  })
})

describe("consumidor GENÉRICO", () => {
  it("token genérico do próprio usuário na loja: autoriza", async () => {
    await armar({ action: null, resource: null })
    expect((await verifyGenericSupervisorAuthorization({ session: sessao(), storeId: LOJA })).ok).toBe(true)
  })

  it("token ESCOPADO não vira autorização genérica", async () => {
    await armar()
    expect(await verifyGenericSupervisorAuthorization({ session: sessao(), storeId: LOJA })).toEqual({ ok: false, reason: "scope_not_allowed" })
    await armar({ resource: null, action: "estornar_venda" })
    expect(await verifyGenericSupervisorAuthorization({ session: sessao() })).toEqual({ ok: false, reason: "scope_not_allowed" })
  })

  it("supervisor rebaixado: recusa", async () => {
    await armar({ action: null, resource: null })
    h.findFirst.mockResolvedValueOnce(null)
    expect(await verifyGenericSupervisorAuthorization({ session: sessao(), storeId: LOJA })).toEqual({ ok: false, reason: "supervisor_revoked" })
  })
})

describe("lojas do PIN global (SUPERVISOR_PIN_STORE_IDS)", () => {
  it("sem a lista: contrato anterior (qualquer loja); loja vazia nunca", () => {
    expect(globalSupervisorPinAllowedForStore("qualquer", {})).toBe(true)
    expect(globalSupervisorPinAllowedForStore("", {})).toBe(false)
    expect(globalSupervisorPinAllowedForStore("x", { [ENV_SUPERVISOR_PIN_STORE_IDS]: " , " })).toBe(true)
  })

  it("com a lista: só as lojas listadas (com espaços tolerados)", () => {
    const env = { [ENV_SUPERVISOR_PIN_STORE_IDS]: " loja-1 ,loja-2" }
    expect(globalSupervisorPinAllowedForStore("loja-1", env)).toBe(true)
    expect(globalSupervisorPinAllowedForStore("loja-2", env)).toBe(true)
    expect(globalSupervisorPinAllowedForStore("loja-cliente", env)).toBe(false)
  })

  it("loja fora da lista: escopado e genérico recusam, mesmo com token perfeito", async () => {
    process.env[ENV_SUPERVISOR_PIN_STORE_IDS] = "loja-propria"
    await armar()
    expect(await escopada()).toEqual({ ok: false, reason: "store_not_eligible" })
    await armar({ action: null, resource: null })
    expect(await verifyGenericSupervisorAuthorization({ session: sessao(), storeId: LOJA })).toEqual({ ok: false, reason: "store_not_eligible" })
    // consumidor global (sem loja): vale a loja DO TOKEN
    expect(await verifyGenericSupervisorAuthorization({ session: sessao() })).toEqual({ ok: false, reason: "store_not_eligible" })
    expect(h.findFirst).not.toHaveBeenCalled()
  })
})

describe("ações novas que movem dinheiro (exigirLojaListada) — revisão B-1", () => {
  it("sem a lista: o contrato aberto NÃO vale para elas (nega), mesmo com token perfeito", async () => {
    await armar()
    expect(await verifyScopedSupervisorAuthorization({ session: sessao(), storeId: LOJA, action: ACAO, resource: RECURSO, exigirLojaListada: true })).toEqual({ ok: false, reason: "store_not_eligible" })
    expect(globalSupervisorPinListedForStore(LOJA, {})).toBe(false)
    expect(h.findFirst).not.toHaveBeenCalled()
  })

  it("com a loja listada: autoriza; loja fora da lista: nega", async () => {
    await armar()
    process.env[ENV_SUPERVISOR_PIN_STORE_IDS] = `outra, ${LOJA}`
    expect((await verifyScopedSupervisorAuthorization({ session: sessao(), storeId: LOJA, action: ACAO, resource: RECURSO, exigirLojaListada: true })).ok).toBe(true)
    process.env[ENV_SUPERVISOR_PIN_STORE_IDS] = "outra"
    expect(await verifyScopedSupervisorAuthorization({ session: sessao(), storeId: LOJA, action: ACAO, resource: RECURSO, exigirLojaListada: true })).toEqual({ ok: false, reason: "store_not_eligible" })
    expect(globalSupervisorPinListedForStore("", { [ENV_SUPERVISOR_PIN_STORE_IDS]: "x" })).toBe(false)
  })
})
