// @vitest-environment node
//
// OMNI-SUPERVISOR-PIN-STRUCTURAL-SECURITY-004 — supervisor INDIVIDUAL por PIN, PostgreSQL REAL, local e
// descartável. REAIS: schema + migration aditiva, hash do PIN (HMAC+bcrypt), emissor `POST /api/auth/admin`,
// token assinado, consumidor central, revalidação, gestão (definir/conceder/revogar/política), helper das
// rotas corrigir* e o consumidor da sessão de caixa compartilhada. Simulados: a SESSÃO (`@/auth`), o cookie
// (`next/headers`) e o gate de módulo da rota (fora do assunto). Ausência de banco = BLOQUEIO_EXPLICITO_PG.
// Massa sintética (`qa-sp4-*`), sem dado produtivo.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  process.env.PIN_AUTHORIZATION_SECRET = "qa-sp4-segredo-local-somente-teste-0123456789";
  process.env.PIN_HASH_PEPPER = "qa-sp4-pepper-local-somente-teste-0123456789";
  return {
    user: { id: "", role: "CAIXA", accessScope: "STORE" as string | null, platformAuthority: false, allowedStoreIds: [] as string[] },
    jar: new Map<string, string>(),
  };
});
vi.mock("@/auth", () => ({
  auth: vi.fn(async () =>
    h.user.id
      ? {
          user: {
            ...h.user,
            name: h.user.id,
            storeAccess: h.user.platformAuthority ? "all" : "restricted",
            allowedStoreIds: [...h.user.allowedStoreIds],
            storeModules: Object.fromEntries(h.user.allowedStoreIds.map((id) => [id, ["pdv", "cash", "sales", "service", "finance"]])),
          },
        }
      : null,
  ),
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (h.jar.has(n) ? { name: n, value: h.jar.get(n)! } : undefined) }),
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.9" }),
}));
vi.mock("@/lib/auth/module-access", () => ({ requireModuleApi: async () => null }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { ASSISTEC_LOJA_HEADER } from "@/lib/assistec-headers";
import { ADMIN_AUTHORIZATION_COOKIE, createPinAuthorizationToken, resolvePinAuthorizationSecret } from "@/lib/auth/pin-authorization";
import { hashSupervisorPin } from "@/lib/auth/pin-hash";
import { __resetContadorRateLimitForTests } from "@/lib/contador/auth/rate-limit";
import { POST as emitir } from "@/app/api/auth/admin/route";
import { ENV_SUPERVISOR_PIN_STORE_IDS, verifyGenericSupervisorAuthorization, verifyScopedSupervisorAuthorization } from "@/lib/auth/supervisor-authorization";
import { autenticarSupervisorNaLoja, exigirSupervisorNaEscrita, listarSupervisoresDaLoja, SUPERVISOR_MAX_FAILED_ATTEMPTS, supervisorIndividualInstalado } from "@/lib/auth/supervisor-credentials";
import {
  concederLoja,
  definirPinProprio,
  definirPoliticaPinGlobal,
  pendentesDeLiberacao,
  reativarCredencial,
  revogarCredencial,
  revogarLoja,
} from "@/lib/auth/supervisor-credentials-admin";
import { autenticarSupervisorPinInline } from "@/lib/auth/supervisor-pin-inline";
import { isAdminSession } from "@/lib/api-auth";
import { ACAO_CAIXA_SESSAO_COMPARTILHADA_V3, exigirSessaoCaixaAutorizadaV3 } from "@/lib/operacoes-v3/caixa-sessao-autorizacao";

function exigirBancoLocal(): void {
  const urls = [process.env.SUPERVISOR_PIN_004_TEST_DATABASE_URL, process.env.DATABASE_URL, process.env.DIRECT_URL].map((v) => (v ?? "").trim());
  if (urls.some((v) => !v)) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: configure SUPERVISOR_PIN_004_TEST_DATABASE_URL + DATABASE_URL + DIRECT_URL para o PostgreSQL local descartável.");
  }
  const alvos = urls.map((v) => new URL(v));
  if (alvos.some((u) => !["127.0.0.1", "localhost", "::1", "[::1]"].includes(u.hostname.toLowerCase()))) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: integração só pode usar loopback.");
  }
  const chave = (u: URL) => `${u.hostname}:${u.port}${u.pathname}`;
  if (alvos.some((u) => chave(u) !== chave(alvos[0]!)) || !alvos[0]!.pathname.slice(1).startsWith("supervisor_pin_004_qa")) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: as três URLs devem apontar ao MESMO banco descartável supervisor_pin_004_qa*.");
  }
}
exigirBancoLocal();

const SUF = Date.now().toString(36);
const SENHA = "Senha-QA-sp4-forte!";
let seq = 0;
let senhaHash = "";

async function loja(): Promise<string> {
  const id = `qa-sp4-${SUF}-l${++seq}`;
  await prisma.store.create({ data: { id, name: `Loja QA SP4 ${seq}` } });
  return id;
}
async function conta(role: string, lojas: string[], opts: { plataforma?: boolean } = {}): Promise<string> {
  const id = `qa-sp4-${SUF}-u${++seq}`;
  await prisma.adminUser.create({
    data: {
      id, email: `${id}@qa.test`, name: `Conta ${role} ${seq}`, password: senhaHash, role: role as never,
      accessScope: opts.plataforma ? "PLATFORM" : "STORE",
      adminUserStores: { create: lojas.map((storeId) => ({ storeId })) },
    },
  });
  return id;
}
/** Sessão simulada da conta (o resto — papel no banco, pertença — é real). */
function logar(id: string, lojas: string[], role = "CAIXA", plataforma = false): void {
  h.user.id = id;
  h.user.role = role;
  h.user.accessScope = plataforma ? "PLATFORM" : "STORE";
  h.user.platformAuthority = plataforma;
  h.user.allowedStoreIds = [...lojas];
}
async function pedirToken(storeId: string, pin: string, extra: Record<string, unknown> = {}): Promise<{ status: number; body: any; token?: string }> {
  const res = await emitir(
    new Request("http://localhost/api/auth/admin", {
      method: "POST",
      headers: { "content-type": "application/json", [ASSISTEC_LOJA_HEADER]: storeId },
      body: JSON.stringify({ pin, ...extra }),
    }),
  );
  const token = res.cookies.get(ADMIN_AUTHORIZATION_COOKIE)?.value;
  if (token) h.jar.set(ADMIN_AUTHORIZATION_COOKIE, token);
  return { status: res.status, body: await res.json(), token };
}
const ACAO = "estornar_venda";
const RECURSO = "venda-qa-1";
const consumir = (storeId: string, extra: { exigirLojaListada?: boolean; action?: string } = {}) =>
  verifyScopedSupervisorAuthorization({ session: { user: { id: h.user.id } }, storeId, action: extra.action ?? ACAO, resource: RECURSO, exigirLojaListada: extra.exigirLojaListada });

/** Gerente com PIN próprio e vínculo na loja, concedido pelo ADMIN da loja. */
async function provisionar(storeId: string, pin: string, opts: { actions?: string[]; role?: string } = {}): Promise<string> {
  const gerente = await conta(opts.role ?? "GERENTE", [storeId]);
  await definirPinProprio({ id: gerente }, { senhaAtual: SENHA, novoPin: pin });
  const admin = await conta("ADMIN", [storeId]);
  await concederLoja({ id: admin }, { adminUserId: gerente, storeId, actions: opts.actions });
  return gerente;
}

let pinLegado = "";
beforeAll(async () => {
  senhaHash = await bcrypt.hash(SENHA, 4);
  pinLegado = `7${Date.now().toString().slice(-6)}`;
  await prisma.user.create({ data: { name: "PIN global QA", role: "ADMIN", pin: `x:qa-sp4-${SUF}`, pinHash: await hashSupervisorPin(pinLegado) } });
  expect(await supervisorIndividualInstalado()).toBe(true);
}, 120_000);
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(() => {
  h.jar.clear();
  h.user.id = "";
  __resetContadorRateLimitForTests();
  delete process.env[ENV_SUPERVISOR_PIN_STORE_IDS];
});

describe("supervisor individual: PIN próprio + vínculo real com a loja", () => {
  it("emite token INDIVIDUAL na loja vinculada; o consumidor revalida e identifica a pessoa", async () => {
    const A = await loja();
    const g = await provisionar(A, "482913");
    const op = await conta("CAIXA", [A]);
    logar(op, [A]);
    const r = await pedirToken(A, "482913", { action: ACAO, resource: RECURSO });
    expect(r.status).toBe(200);
    expect(r.body.admin.id).toBe(g);
    const c = await consumir(A);
    expect(c).toMatchObject({ ok: true, supervisorId: g, ref: { kind: "store", supervisorId: g } });
    // Supervisor aparece na lista da tela (só id + nome).
    expect(await listarSupervisoresDaLoja(A)).toEqual([{ id: g, nome: expect.any(String) }]);
    // Trilha: emissão registra o tipo individual e a credencial.
    const log = await prisma.logsAuditoria.findFirst({ where: { action: "PIN_SUPERVISOR_AUTORIZADO", userLabel: op }, orderBy: { createdAt: "desc" } });
    expect(log?.detail).toMatch(/individual, credencial/);
    expect(JSON.stringify(log)).not.toContain("482913");
  });

  it("isolamento: o PIN de um supervisor da loja A NÃO autoriza na loja B (com ou sem PIN global na B)", async () => {
    const A = await loja();
    const B = await loja();
    await provisionar(A, "593104");
    const op = await conta("CAIXA", [A, B]);
    logar(op, [A, B]);
    // B sem supervisor individual e fora da lista do PIN global ⇒ loja sem quem co-assine.
    process.env[ENV_SUPERVISOR_PIN_STORE_IDS] = A;
    expect((await pedirToken(B, "593104")).status).toBe(403);
    // B aceitando o PIN global: o PIN individual de A continua sem valer em B.
    delete process.env[ENV_SUPERVISOR_PIN_STORE_IDS];
    expect((await pedirToken(B, "593104")).status).toBe(401);
    expect(await autenticarSupervisorNaLoja({ pin: "593104", storeId: B })).toMatchObject({ ok: false });
    // Token individual emitido em A, apresentado em B: recusado.
    await pedirToken(A, "593104", { action: ACAO, resource: RECURSO });
    expect(await consumir(B)).toMatchObject({ ok: false, reason: "store_mismatch" });
    // Token FORJADO (assinatura válida) dizendo loja B com a credencial de A: o vínculo barra.
    const cred = await prisma.supervisorCredential.findFirstOrThrow({ where: { grants: { some: { storeId: A } } }, orderBy: { createdAt: "desc" } });
    h.jar.set(ADMIN_AUTHORIZATION_COOKIE, await createPinAuthorizationToken({ userId: op, storeId: B, supervisorId: cred.adminUserId, action: ACAO, resource: RECURSO, supervisorKind: "store", credentialId: cred.id, credentialVersion: cred.credentialVersion, grantVersion: 1 }, resolvePinAuthorizationSecret()!));
    expect(await consumir(B)).toMatchObject({ ok: false, reason: "supervisor_revoked" });
  });

  it("revogação IMEDIATA: vínculo, credencial, pertença, papel e conta — token já emitido para de valer", async () => {
    const A = await loja();
    const casos: Array<[string, (g: string, admin: string) => Promise<unknown>]> = [
      ["vínculo revogado", (g, admin) => revogarLoja({ id: admin }, { adminUserId: g, storeId: A, motivo: "QA revoga vínculo" })],
      ["credencial revogada pela própria pessoa", (g) => revogarCredencial({ id: g }, { adminUserId: g, motivo: "QA revoga credencial" })],
      ["pertença à loja removida", (g) => prisma.adminUserStore.deleteMany({ where: { adminUserId: g, storeId: A } })],
      ["rebaixado para CAIXA", (g) => prisma.adminUser.update({ where: { id: g }, data: { role: "CAIXA" } })],
      ["conta desativada", (g) => prisma.adminUser.update({ where: { id: g }, data: { active: false } })],
    ];
    for (const [nome, revogar] of casos) {
      const g = await conta("GERENTE", [A]);
      await definirPinProprio({ id: g }, { senhaAtual: SENHA, novoPin: "640219" });
      const admin = await conta("ADMIN", [A]);
      await concederLoja({ id: admin }, { adminUserId: g, storeId: A });
      const op = await conta("CAIXA", [A]);
      logar(op, [A]);
      expect((await pedirToken(A, "640219", { supervisorId: g, action: ACAO, resource: RECURSO })).status, nome).toBe(200);
      expect((await consumir(A)).ok, nome).toBe(true);
      await revogar(g, admin);
      expect(await consumir(A), nome).toMatchObject({ ok: false, reason: "supervisor_revoked" });
      expect((await pedirToken(A, "640219", { supervisorId: g })).status, nome).not.toBe(200);
    }
  });

  it("reconceder o vínculo permite nova autorização e mantém o token anterior revogado", async () => {
    const A = await loja();
    const supervisor = await provisionar(A, "628407");
    const admin = await conta("ADMIN", [A]);
    logar(await conta("CAIXA", [A]), [A]);
    const escopo = { supervisorId: supervisor, action: ACAO, resource: RECURSO };
    expect((await pedirToken(A, "628407", escopo)).status).toBe(200);
    await revogarLoja({ id: admin }, { adminUserId: supervisor, storeId: A, motivo: "revogação QA" });
    await concederLoja({ id: admin }, { adminUserId: supervisor, storeId: A });
    expect(await consumir(A)).toMatchObject({ ok: false, reason: "supervisor_revoked" });
    expect((await pedirToken(A, "628407", escopo)).status).toBe(200);
    expect((await consumir(A)).ok).toBe(true);
  });

  it("revogação após validar o PIN impede a gravação na transação", async () => {
    const A = await loja();
    const g = await provisionar(A, "640528");
    const auth = await autenticarSupervisorNaLoja({ pin: "640528", storeId: A, supervisorId: g, action: "venda_corrigir_itens" });
    expect(auth.ok).toBe(true);
    if (!auth.ok) throw new Error("Credencial sintética inválida");
    await revogarLoja({ id: g }, { adminUserId: g, storeId: A, motivo: "revogação entre o PIN e a escrita" });
    const sentinela = "QA_ESCRITA_COM_SUPERVISOR_REVOGADO";
    await expect(prisma.$transaction(async (tx) => {
      await exigirSupervisorNaEscrita(tx, auth.ref, { storeId: A, action: "venda_corrigir_itens" });
      await tx.logsAuditoria.create({ data: { action: sentinela, userLabel: g, detail: "escrita de teste" } });
    })).rejects.toThrow("Supervisor não está mais autorizado");
    expect(await prisma.logsAuditoria.count({ where: { action: sentinela, userLabel: g } })).toBe(0);
  });

  it("rotação segura: senha da conta obrigatória; versão nova invalida tokens; PIN antigo deixa de valer", async () => {
    const A = await loja();
    const g = await provisionar(A, "715382");
    const op = await conta("CAIXA", [A]);
    logar(op, [A]);
    await pedirToken(A, "715382", { action: ACAO, resource: RECURSO });
    expect((await consumir(A)).ok).toBe(true);
    await expect(definirPinProprio({ id: g }, { senhaAtual: "errada", novoPin: "826401" })).rejects.toMatchObject({ code: "senha_incorreta" });
    await expect(definirPinProprio({ id: g }, { senhaAtual: SENHA, novoPin: "715382" })).rejects.toMatchObject({ code: "pin_repetido" });
    for (const trivial of ["111111", "123456", "987654", "12345"]) {
      await expect(definirPinProprio({ id: g }, { senhaAtual: SENHA, novoPin: trivial })).rejects.toMatchObject({ code: "pin_invalido" });
    }
    await definirPinProprio({ id: g }, { senhaAtual: SENHA, novoPin: "826401" });
    expect(await consumir(A)).toMatchObject({ ok: false, reason: "supervisor_revoked" });
    expect((await pedirToken(A, "715382")).status).toBe(401);
    expect((await pedirToken(A, "826401", { action: ACAO, resource: RECURSO })).status).toBe(200);
    expect((await consumir(A)).ok).toBe(true);
    const trilha = await prisma.logsAuditoria.findMany({ where: { source: "supervisor-credentials", userLabel: g }, select: { action: true } });
    expect(trilha.map((t) => t.action)).toEqual(expect.arrayContaining(["SUPERVISOR_PIN_DEFINIDO", "SUPERVISOR_PIN_ROTACIONADO"]));
  });

  it("expiração: PIN vencido não emite e token já emitido deixa de valer; vínculo vencido idem", async () => {
    const A = await loja();
    const g = await provisionar(A, "902615");
    const op = await conta("CAIXA", [A]);
    logar(op, [A]);
    await pedirToken(A, "902615", { action: ACAO, resource: RECURSO });
    await prisma.supervisorCredential.update({ where: { adminUserId: g }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await consumir(A)).toMatchObject({ ok: false, reason: "supervisor_revoked" });
    expect((await pedirToken(A, "902615")).status).toBe(401);
    await prisma.supervisorCredential.update({ where: { adminUserId: g }, data: { expiresAt: null } });
    await prisma.supervisorStoreGrant.updateMany({ where: { credential: { adminUserId: g } }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await pedirToken(A, "902615")).status).toBe(401);
  });

  it("escopo por AÇÃO: vínculo restrito não vale para outra ação nem como autorização genérica", async () => {
    const A = await loja();
    await provisionar(A, "318507", { actions: [ACAO] });
    const op = await conta("CAIXA", [A]);
    logar(op, [A]);
    expect((await pedirToken(A, "318507", { action: ACAO, resource: RECURSO })).status).toBe(200);
    expect((await consumir(A)).ok).toBe(true);
    expect((await pedirToken(A, "318507", { action: "edicao_os_v3", resource: RECURSO })).status).toBe(401);
    expect((await pedirToken(A, "318507")).status).toBe(401);
  });

  it("supervisor em DUAS lojas: cada vínculo vale só na sua loja (escopo e revogação não vazam entre lojas)", async () => {
    const A = await loja();
    const B = await loja();
    const g = await conta("GERENTE", [A, B]);
    await definirPinProprio({ id: g }, { senhaAtual: SENHA, novoPin: "629304" });
    const admin = await conta("ADMIN", [A, B]);
    await concederLoja({ id: admin }, { adminUserId: g, storeId: A });
    await concederLoja({ id: admin }, { adminUserId: g, storeId: B, actions: [ACAO] });
    const op = await conta("CAIXA", [A, B]);
    logar(op, [A, B]);
    expect((await pedirToken(A, "629304", { action: "edicao_os_v3", resource: RECURSO })).status).toBe(200);
    // Em B o vínculo é restrito: outra ação não passa, mesmo com o vínculo amplo de A.
    expect((await pedirToken(B, "629304", { action: "edicao_os_v3", resource: RECURSO })).status).toBe(401);
    await pedirToken(B, "629304", { action: ACAO, resource: RECURSO });
    expect((await consumir(B)).ok).toBe(true);
    // Revogar B não afeta A, e o token de B morre na hora.
    await revogarLoja({ id: admin }, { adminUserId: g, storeId: B, motivo: "QA revoga só B" });
    expect(await consumir(B)).toMatchObject({ ok: false, reason: "supervisor_revoked" });
    expect((await pedirToken(A, "629304", { action: ACAO, resource: RECURSO })).status).toBe(200);
  });
});

describe("rate limit persistente, colisão e concorrência", () => {
  it(`${SUPERVISOR_MAX_FAILED_ATTEMPTS} erros dirigidos bloqueiam o supervisor no BANCO (vale entre instâncias); nem o PIN certo passa`, async () => {
    const A = await loja();
    const g = await provisionar(A, "450918");
    for (let i = 0; i < SUPERVISOR_MAX_FAILED_ATTEMPTS; i++) {
      // Operadores diferentes: o limite em memória por usuário não interfere — o bloqueio é do supervisor.
      expect(await autenticarSupervisorNaLoja({ pin: "000017", storeId: A, supervisorId: g })).toMatchObject({ ok: false, reason: "no_match" });
    }
    const c = await prisma.supervisorCredential.findUniqueOrThrow({ where: { adminUserId: g } });
    expect(c.failedAttempts).toBe(SUPERVISOR_MAX_FAILED_ATTEMPTS);
    expect(c.lockedUntil!.getTime()).toBeGreaterThan(Date.now());
    __resetContadorRateLimitForTests(); // "outra instância"
    expect(await autenticarSupervisorNaLoja({ pin: "450918", storeId: A, supervisorId: g })).toMatchObject({ ok: false, reason: "locked" });
    const op = await conta("CAIXA", [A]);
    logar(op, [A]);
    expect((await pedirToken(A, "450918", { supervisorId: g })).status).toBe(423);
  });

  it("concorrência: 8 erros simultâneos contam 8 (incremento atômico, nenhum se perde)", async () => {
    const A = await loja();
    const g = await provisionar(A, "561029");
    await Promise.all(Array.from({ length: 8 }, () => autenticarSupervisorNaLoja({ pin: "000029", storeId: A, supervisorId: g })));
    expect((await prisma.supervisorCredential.findUniqueOrThrow({ where: { adminUserId: g } })).failedAttempts).toBe(8);
  });

  it("colisão de PIN entre dois supervisores da loja: sem escolha ninguém é autorizado; com escolha, cada um", async () => {
    const A = await loja();
    const g1 = await provisionar(A, "673140");
    const g2 = await provisionar(A, "673140");
    const op = await conta("CAIXA", [A]);
    logar(op, [A]);
    const amb = await pedirToken(A, "673140");
    expect(amb.status).toBe(409);
    expect(amb.body.error).toBe("supervisor_required");
    expect(amb.token).toBeUndefined();
    expect((await pedirToken(A, "673140", { supervisorId: g1 })).body.admin.id).toBe(g1);
    expect((await pedirToken(A, "673140", { supervisorId: g2 })).body.admin.id).toBe(g2);
  });

  it("rotas de correção (PIN no corpo): escopo por loja + o MESMO orçamento de tentativas da emissão", async () => {
    const A = await loja();
    const B = await loja();
    const g = await provisionar(A, "784251");
    const op = await conta("CAIXA", [A, B]);
    expect(await autenticarSupervisorPinInline({ userId: op, storeId: A, pin: "784251", acao: "venda_corrigir" })).toMatchObject({ ok: true, id: g, ref: { kind: "store" } });
    expect(await autenticarSupervisorPinInline({ userId: op, storeId: B, pin: "784251", acao: "venda_corrigir" })).toMatchObject({ ok: false, status: 401 });
    for (let i = 0; i < 4; i++) await autenticarSupervisorPinInline({ userId: op, storeId: A, pin: "000033", acao: "venda_corrigir" });
    // 5 falhas no total (1 em B + 4 em A) ⇒ bloqueado — inclusive na emissão (orçamento compartilhado).
    expect(await autenticarSupervisorPinInline({ userId: op, storeId: A, pin: "784251", acao: "venda_corrigir" })).toMatchObject({ ok: false, status: 429 });
    logar(op, [A, B]);
    expect((await pedirToken(A, "784251")).status).toBe(429);
  });
});

describe("administrador global e PIN operacional", () => {
  it("conta de plataforma não co-assina em loja nenhuma sem vínculo explícito; com vínculo, só ali", async () => {
    const A = await loja();
    const B = await loja();
    const plat = await conta("SUPER_ADMIN", [], { plataforma: true });
    await definirPinProprio({ id: plat }, { senhaAtual: SENHA, novoPin: "805362" });
    const op = await conta("CAIXA", [A, B]);
    process.env[ENV_SUPERVISOR_PIN_STORE_IDS] = "loja-que-nao-e-nenhuma";
    logar(op, [A, B]);
    expect((await pedirToken(A, "805362")).status).toBe(403);
    await concederLoja({ id: plat }, { adminUserId: plat, storeId: A });
    expect((await pedirToken(A, "805362")).body.admin.id).toBe(plat);
    expect((await pedirToken(B, "805362")).status).toBe(403);
  });

  it("token GENÉRICO de supervisor individual nunca abre a trilha global (isAdminSession)", async () => {
    const A = await loja();
    await provisionar(A, "916473");
    const plat = await conta("SUPER_ADMIN", [], { plataforma: true });
    logar(plat, [A], "SUPER_ADMIN", true);
    expect((await pedirToken(A, "916473")).status).toBe(200);
    expect((await verifyGenericSupervisorAuthorization({ session: { user: { id: plat } }, storeId: A })).ok).toBe(true);
    expect(await isAdminSession()).toBe(false);
  });

  it("gestão: GERENTE não concede vínculo; ADMIN de outra loja também não; sem pertença ou sem PIN, recusa", async () => {
    const A = await loja();
    const B = await loja();
    const gerente = await conta("GERENTE", [A]);
    await definirPinProprio({ id: gerente }, { senhaAtual: SENHA, novoPin: "137584" });
    const outroGerente = await conta("GERENTE", [A]);
    await expect(concederLoja({ id: outroGerente }, { adminUserId: gerente, storeId: A })).rejects.toMatchObject({ code: "sem_permissao" });
    const adminB = await conta("ADMIN", [B]);
    await expect(concederLoja({ id: adminB }, { adminUserId: gerente, storeId: A })).rejects.toMatchObject({ code: "sem_permissao" });
    await expect(concederLoja({ id: adminB }, { adminUserId: gerente, storeId: B })).rejects.toMatchObject({ code: "sem_pertenca" });
    const semPin = await conta("GERENTE", [A]);
    const adminA = await conta("ADMIN", [A]);
    await expect(concederLoja({ id: adminA }, { adminUserId: semPin, storeId: A })).rejects.toMatchObject({ code: "sem_credencial" });
    const caixa = await conta("CAIXA", [A]);
    await expect(definirPinProprio({ id: caixa }, { senhaAtual: SENHA, novoPin: "248695" })).rejects.toMatchObject({ code: "papel_invalido" });
    // Credencial revogada: a pessoa não se "auto-reativa" trocando o PIN; só a plataforma reativa.
    await expect(concederLoja({ id: adminA }, { adminUserId: gerente, storeId: A, actions: ["inválida !"] })).rejects.toMatchObject({ code: "acao_invalida" });
    await concederLoja({ id: adminA }, { adminUserId: gerente, storeId: A });
    await revogarCredencial({ id: gerente }, { adminUserId: gerente, motivo: "QA saída" });
    await expect(definirPinProprio({ id: gerente }, { senhaAtual: SENHA, novoPin: "359706" })).rejects.toMatchObject({ code: "credencial_revogada" });
    await expect(reativarCredencial({ id: adminA }, { adminUserId: gerente, motivo: "QA" })).rejects.toMatchObject({ code: "sem_permissao" });
    const plat = await conta("SUPER_ADMIN", [], { plataforma: true });
    await reativarCredencial({ id: plat }, { adminUserId: gerente, motivo: "QA volta" });
    expect((await autenticarSupervisorNaLoja({ pin: "137584", storeId: A, supervisorId: gerente })).ok).toBe(false);
    await expect(definirPinProprio({ id: gerente }, { senhaAtual: SENHA, novoPin: "137584" })).rejects.toMatchObject({ code: "pin_repetido" });
    await definirPinProprio({ id: gerente }, { senhaAtual: SENHA, novoPin: "359706" });
    expect((await autenticarSupervisorNaLoja({ pin: "359706", storeId: A, supervisorId: gerente })).ok).toBe(true);
  });
});

describe("transição do PIN GLOBAL (legado) — por loja, sem copiar o PIN para ninguém", () => {
  it("a migration não cria credencial para ninguém: o PIN global não vira PIN individual", async () => {
    const A = await loja();
    const g = await conta("GERENTE", [A]);
    expect(await prisma.supervisorCredential.findUnique({ where: { adminUserId: g } })).toBeNull();
    expect(await autenticarSupervisorNaLoja({ pin: pinLegado, storeId: A, supervisorId: g })).toMatchObject({ ok: false });
  });

  it("cutover: sem supervisor individual não desliga; depois de provisionar, desliga — PIN global e token legado param na loja", async () => {
    const A = await loja();
    const B = await loja();
    const op = await conta("CAIXA", [A, B]);
    const adminA = await conta("ADMIN", [A]);
    logar(op, [A, B]);
    // PIN global segue valendo (contrato anterior) enquanto a loja não for migrada.
    expect((await pedirToken(A, pinLegado, { action: ACAO, resource: RECURSO })).status).toBe(200);
    expect(await consumir(A)).toMatchObject({ ok: true, ref: { kind: "legacy_global" } });
    await expect(definirPoliticaPinGlobal({ id: adminA }, { storeId: A, legacyGlobalPinAllowed: false })).rejects.toMatchObject({ code: "loja_sem_supervisor" });
    const g = await conta("GERENTE", [A]);
    await definirPinProprio({ id: g }, { senhaAtual: SENHA, novoPin: "460817" });
    await concederLoja({ id: adminA }, { adminUserId: g, storeId: A });
    const adminB = await conta("ADMIN", [B]);
    await expect(definirPoliticaPinGlobal({ id: adminB }, { storeId: A, legacyGlobalPinAllowed: false })).rejects.toMatchObject({ code: "sem_permissao" });
    await definirPoliticaPinGlobal({ id: adminA }, { storeId: A, legacyGlobalPinAllowed: false });
    // Token legado emitido ANTES do cutover: recusado no consumo.
    expect(await consumir(A)).toMatchObject({ ok: false, reason: "store_not_eligible" });
    expect((await pedirToken(A, pinLegado)).status).toBe(401);
    expect((await pedirToken(A, "460817")).status).toBe(200);
    // Outra loja não migrada: PIN global continua.
    expect((await pedirToken(B, pinLegado)).status).toBe(200);
    // Rollback do cutover: apenas plataforma e loja própria explicitamente listada.
    const plataforma = await conta("SUPER_ADMIN", [], { plataforma: true });
    await expect(definirPoliticaPinGlobal({ id: plataforma }, { storeId: A, legacyGlobalPinAllowed: true })).rejects.toMatchObject({ code: "sem_permissao" });
    process.env[ENV_SUPERVISOR_PIN_STORE_IDS] = A;
    await expect(definirPoliticaPinGlobal({ id: adminA }, { storeId: A, legacyGlobalPinAllowed: true })).rejects.toMatchObject({ code: "sem_permissao" });
    await definirPoliticaPinGlobal({ id: plataforma }, { storeId: A, legacyGlobalPinAllowed: true });
    expect((await pedirToken(A, pinLegado)).status).toBe(200);
  });

  it("ação NOVA que move dinheiro (sessão de caixa de outro operador): individual vale SEM a env; PIN global continua exigindo loja listada", async () => {
    const A = await loja();
    const g = await provisionar(A, "571928");
    const dono = await conta("CAIXA", [A]);
    const op = await conta("CAIXA", [A]);
    const sessaoId = (await prisma.sessaoCaixa.create({ data: { storeId: A, operador: "Dono QA", status: "ABERTA", payload: { aberturaV3: { usuarioId: dono, em: new Date().toISOString() } } } })).id;
    const cred = await prisma.supervisorCredential.findUniqueOrThrow({ where: { adminUserId: g } });
    const individual = { kind: "store" as const, supervisorId: g, credentialId: cred.id, credentialVersion: cred.credentialVersion, grantVersion: 1 };
    const r = await prisma.$transaction((tx) => exigirSessaoCaixaAutorizadaV3(tx, { storeId: A, sessaoId, usuarioId: op, supervisorDoToken: individual }));
    expect(r).toMatchObject({ tipo: "compartilhada", supervisorId: g, supervisorKind: "store" });
    const legado = await prisma.user.findFirstOrThrow({ where: { name: "PIN global QA" } });
    await expect(
      prisma.$transaction((tx) => exigirSessaoCaixaAutorizadaV3(tx, { storeId: A, sessaoId, usuarioId: op, supervisorDoToken: { kind: "legacy_global", supervisorId: legado.id } })),
    ).rejects.toThrow(/outro operador/);
    process.env[ENV_SUPERVISOR_PIN_STORE_IDS] = A;
    const r2 = await prisma.$transaction((tx) => exigirSessaoCaixaAutorizadaV3(tx, { storeId: A, sessaoId, usuarioId: op, supervisorDoToken: { kind: "legacy_global", supervisorId: legado.id } }));
    expect(r2).toMatchObject({ tipo: "compartilhada", supervisorKind: "legacy_global" });
    // Vínculo restrito a outra ação não serve para a sessão compartilhada.
    await prisma.supervisorStoreGrant.updateMany({ where: { credentialId: cred.id }, data: { actions: ["estornar_venda"] } });
    await expect(prisma.$transaction((tx) => exigirSessaoCaixaAutorizadaV3(tx, { storeId: A, sessaoId, usuarioId: op, supervisorDoToken: individual }))).rejects.toThrow(/outro operador/);
    expect(ACAO_CAIXA_SESSAO_COMPARTILHADA_V3).toBe("caixa_os_sessao_compartilhada");
  });
});

describe("tela da loja: quem aguarda liberação", () => {
  it("só quem administra a loja vê, só a equipe desta loja aparece e some ao liberar", async () => {
    const l = await loja();
    const outra = await loja();
    const admin = await conta("ADMIN", [l]);
    const gerente = await conta("GERENTE", [l]);
    const semSenha = await conta("GERENTE", [l]);
    const deFora = await conta("GERENTE", [outra]);
    const plataforma = await conta("SUPER_ADMIN", [l], { plataforma: true });
    for (const [id, pin] of [[admin, "482913"], [gerente, "593024"], [deFora, "604135"], [plataforma, "715246"]] as const) {
      await definirPinProprio({ id }, { senhaAtual: SENHA, novoPin: pin });
    }
    const antes = await pendentesDeLiberacao(admin, l);
    expect(antes.podeLiberar).toBe(true);
    expect(antes.aguardando.map((a) => a.id).sort()).toEqual([admin, gerente].sort());
    expect(antes.aguardando.map((a) => a.id)).not.toContain(semSenha);
    expect(JSON.stringify(antes)).not.toMatch(/pin|hash|password|@/i);

    // Gerente, administrador de outra loja e conta inexistente não recebem a lista.
    for (const id of [gerente, deFora, "nao-existe"]) expect(await pendentesDeLiberacao(id, l)).toEqual({ podeLiberar: false, aguardando: [] });

    // O dono da loja se libera e a senha passa a valer só nela.
    await concederLoja({ id: admin }, { adminUserId: admin, storeId: l });
    expect((await pendentesDeLiberacao(admin, l)).aguardando.map((a) => a.id)).toEqual([gerente]);
    expect((await autenticarSupervisorNaLoja({ pin: "482913", storeId: l })).ok).toBe(true);
    expect((await autenticarSupervisorNaLoja({ pin: "482913", storeId: outra })).ok).toBe(false);

    // Senha vencida não aguarda liberação: precisa ser refeita.
    await prisma.supervisorCredential.update({ where: { adminUserId: gerente }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await pendentesDeLiberacao(admin, l)).aguardando).toEqual([]);
  });
});
