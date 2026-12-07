// @vitest-environment node
//
// OPS-V3-PRODUCT-CLOSURE-A3-001 · P-2 — leitura das rotas REST legadas de OS sem dados sensíveis.
// PostgreSQL REAL, local e descartável (massa `qa-a3rest-*`). Só a SESSÃO (`@/auth`) e
// `next/cache` são simulados; os Route Handlers, guardas e permissões rodam de verdade.
// Ausência de banco = BLOQUEIO_EXPLICITO_PG (nunca skip).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const sessao = vi.hoisted(() => ({
  id: "qa-a3rest-admin",
  name: "Admin QA A3 REST",
  role: "ADMIN",
  allowedStoreIds: [] as string[],
}));
vi.mock("@/auth", () => ({
  auth: vi.fn(async () => ({
    user: {
      ...sessao,
      storeAccess: "restricted",
      accessScope: "STORE",
      platformAuthority: false,
      allowedStoreIds: [...sessao.allowedStoreIds],
      storeModules: Object.fromEntries(sessao.allowedStoreIds.map((id) => [id, ["service", "finance", "pdv", "cash", "sales"]])),
    },
  })),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import type { Prisma } from "@/generated/prisma";
import { prisma } from "@/lib/prisma";
import { GET as getOpsOrdens, PUT as putOpsOrdens } from "@/app/api/ops/ordens/route";
import { GET as getOrdensServico } from "@/app/api/ordens-servico/route";

function exigirBancoLocal(): void {
  const urls = [process.env.OPS_V3_A3_REST_TEST_DATABASE_URL, process.env.DATABASE_URL, process.env.DIRECT_URL].map((v) => (v ?? "").trim());
  if (urls.some((v) => !v)) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: configure OPS_V3_A3_REST_TEST_DATABASE_URL + DATABASE_URL + DIRECT_URL para o PostgreSQL local descartável.");
  }
  const alvos = urls.map((v) => new URL(v));
  if (alvos.some((u) => !["127.0.0.1", "localhost", "::1", "[::1]"].includes(u.hostname.toLowerCase()))) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: integração só pode usar loopback.");
  }
  const chave = (u: URL) => `${u.hostname}:${u.port}${u.pathname}`;
  if (alvos.some((u) => chave(u) !== chave(alvos[0]!)) || !alvos[0]!.pathname.slice(1).startsWith("ops_v3_a3_rest_qa")) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: as três URLs devem apontar ao MESMO banco descartável ops_v3_a3_rest_qa*.");
  }
}
exigirBancoLocal();

const SUFIXO = Date.now().toString(36);
let seq = 0;
const SENHA = "SENHA-QA-3141";
const PIN = "PIN-QA-2718";
const SENHA_LEGADO = "LEGADO-QA-1618";
const GOOGLE = "conta.qa.secreta@example.test";
const FOTO = "data:image/png;base64,QUFBQUFBQUFBQUFBQUFBQUFB";

beforeAll(async () => {
  await prisma.adminUser.upsert({
    where: { id: sessao.id },
    update: { active: true, role: "ADMIN" },
    create: { id: sessao.id, email: `${sessao.id}@qa.test`, name: sessao.name, password: `nao-utilizavel-${SUFIXO}`, role: "ADMIN" },
  });
});
afterAll(async () => {
  await prisma.$disconnect();
});

async function novaLoja(acesso = true): Promise<string> {
  const id = `qa-a3rest-${SUFIXO}-${++seq}`;
  await prisma.store.create({ data: { id, name: `Loja QA A3 REST ${seq}` } });
  if (acesso) sessao.allowedStoreIds.push(id);
  return id;
}

async function novaOSComSegredos(storeId: string): Promise<string> {
  const n = ++seq;
  const id = `os-qa-a3rest-${SUFIXO}-${n}`;
  await prisma.ordemServico.create({
    data: {
      id, storeId, numero: `OS-QA-REST-${n}`, equipamento: "iPhone 12", defeito: "Tela", status: "EmAnalise", valorTotal: 300,
      payload: {
        id, codigo: `OS-QA-REST-${n}`, storeId, criadoEm: "2026-11-10T12:00:00.000Z",
        cliente: { nome: `Cliente REST ${n}` },
        equipamento: { tipo: "Smartphone", marca: "Apple", modelo: "iPhone 12", senha: SENHA },
        senhaEquipamento: SENHA,
        aparelho: { imei: "350000000000002", senha: SENHA_LEGADO, senhaTipo: "numerica" },
        senhaEquipamentoTipo: "numerica",
        provaEntradaV3: { credenciais: { tipo: "pin", pin: PIN, contaGoogle: GOOGLE }, fotos: [{ id: "f1", url: FOTO }] },
        status: "diagnostico", operacaoStatus: "diagnostico", operacaoStatusV3: "diagnostico",
        orcamento: { status: "pendente", servicos: [{ id: "s1", descricao: "Troca de tela", valor: 300 }], pecas: [], total: 300 },
        timeline: [],
      } as unknown as Prisma.InputJsonValue,
    },
  });
  return id;
}

const req = (path: string, storeId: string, init?: RequestInit) =>
  new Request(`http://localhost${path}?lojaId=${encodeURIComponent(storeId)}`, {
    ...init,
    headers: { "x-assistec-loja-id": storeId, "content-type": "application/json", ...(init?.headers ?? {}) },
  });

function semSegredos(texto: string): void {
  expect(texto).not.toContain(SENHA);
  expect(texto).not.toContain(PIN);
  expect(texto).not.toContain(SENHA_LEGADO);
  expect(texto).not.toContain(GOOGLE);
  expect(texto).not.toContain("data:image/png;base64");
}

describe("P-2 · GET /api/ops/ordens", () => {
  it("lista sem senha, credenciais nem imagem embarcada; o resto da OS segue igual; o banco não muda", async () => {
    const sid = await novaLoja();
    const osId = await novaOSComSegredos(sid);
    const antes = await prisma.ordemServico.findUniqueOrThrow({ where: { id: osId }, select: { payload: true } });
    const res = await getOpsOrdens(req("/api/ops/ordens", sid));
    expect(res.status).toBe(200);
    const texto = await res.text();
    semSegredos(texto);
    const { ordens } = JSON.parse(texto) as { ordens: Array<Record<string, any>> };
    expect(ordens).toHaveLength(1);
    expect(ordens[0]).toMatchObject({
      id: osId,
      cliente: { nome: expect.stringContaining("Cliente REST") },
      equipamento: { modelo: "iPhone 12" },
      senhaEquipamentoTipo: "numerica",
      provaEntradaV3: { credenciais: { tipo: "pin" } },
      listagemSemDadosSensiveis: true,
    });
    expect(ordens[0]!.orcamento?.total).toBe(300);
    const depois = await prisma.ordemServico.findUniqueOrThrow({ where: { id: osId }, select: { payload: true } });
    expect(depois.payload).toEqual(antes.payload);
  });

  it("loja sem acesso → 403; PUT com OS existentes continua recusado (409) e nada é regravado", async () => {
    const sid = await novaLoja();
    const outra = await novaLoja(false);
    await novaOSComSegredos(outra);
    expect((await getOpsOrdens(req("/api/ops/ordens", outra))).status).toBe(403);

    const osId = await novaOSComSegredos(sid);
    const listada = (await (await getOpsOrdens(req("/api/ops/ordens", sid))).json()) as { ordens: unknown[] };
    const put = await putOpsOrdens(req("/api/ops/ordens", sid, { method: "PUT", body: JSON.stringify({ ordens: listada.ordens }) }));
    expect(put.status).toBe(409);
    const p = (await prisma.ordemServico.findUniqueOrThrow({ where: { id: osId }, select: { payload: true } })).payload as Record<string, any>;
    expect(p.senhaEquipamento).toBe(SENHA);
    expect(p.provaEntradaV3.credenciais.pin).toBe(PIN);
  });
});

describe("P-2 · GET /api/ordens-servico (legado)", () => {
  it("colunas e relações iguais; `payload` sai projetado (sem senha/credenciais/imagens)", async () => {
    const sid = await novaLoja();
    const osId = await novaOSComSegredos(sid);
    const res = await getOrdensServico(req("/api/ordens-servico", sid));
    expect(res.status).toBe(200);
    const texto = await res.text();
    semSegredos(texto);
    const body = JSON.parse(texto) as { ordens: Array<Record<string, any>>; deprecated: boolean };
    expect(body.deprecated).toBe(true);
    expect(body.ordens).toHaveLength(1);
    expect(body.ordens[0]).toMatchObject({ id: osId, storeId: sid, numero: expect.any(String), equipamento: "iPhone 12", defeito: "Tela", status: "EmAnalise" });
    expect(body.ordens[0]!.payload).toMatchObject({ listagemSemDadosSensiveis: true, equipamento: { modelo: "iPhone 12" } });
    expect(body.ordens[0]!).toHaveProperty("itens");
  });
});
