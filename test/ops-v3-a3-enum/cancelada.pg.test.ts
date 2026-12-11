// @vitest-environment node
//
// OPS-V3-PRODUCT-CLOSURE-A3-001 · D-ENUM — `Cancelada` na coluna `ordens_servico.status`.
// PostgreSQL REAL, local e descartável (massa `qa-a3enum-*`). Só a SESSÃO (`@/auth`) e
// `next/cache` são simulados; writer de cancelamento, leitores (hidratação, KPI, relatório) e o
// backfill rodam de verdade. Ausência de banco = BLOQUEIO_EXPLICITO_PG (nunca skip).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const sessao = vi.hoisted(() => ({
  id: "qa-a3enum-admin",
  name: "Admin QA A3 Enum",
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
import { aplicarTransicaoStatusV3 } from "@/lib/operacoes-v3/status-actions";
import { prismaStatusToOperacaoStatus } from "@/components/operacoes/lovable/utils/os-status";
import { hydrateOSRows } from "@/lib/operacoes/services/hydration-service";
import { operationsReport } from "@/lib/relatorios/operations";
import type { ReportQuery } from "@/lib/relatorios/contracts";
import { executarBackfillCancelada, enumTemCancelada } from "@/scripts/ops/os-status-cancelada-core.mjs";

function exigirBancoLocal(): void {
  const urls = [process.env.OPS_V3_A3_ENUM_TEST_DATABASE_URL, process.env.DATABASE_URL, process.env.DIRECT_URL].map((v) => (v ?? "").trim());
  if (urls.some((v) => !v)) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: configure OPS_V3_A3_ENUM_TEST_DATABASE_URL + DATABASE_URL + DIRECT_URL para o PostgreSQL local descartável.");
  }
  const alvos = urls.map((v) => new URL(v));
  if (alvos.some((u) => !["127.0.0.1", "localhost", "::1", "[::1]"].includes(u.hostname.toLowerCase()))) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: integração só pode usar loopback.");
  }
  const chave = (u: URL) => `${u.hostname}:${u.port}${u.pathname}`;
  if (alvos.some((u) => chave(u) !== chave(alvos[0]!)) || !alvos[0]!.pathname.slice(1).startsWith("ops_v3_a3_enum_qa")) {
    throw new Error("BLOQUEIO_EXPLICITO_PG: as três URLs devem apontar ao MESMO banco descartável ops_v3_a3_enum_qa*.");
  }
}
exigirBancoLocal();

const MIGRATION = resolve(process.cwd(), "prisma/migrations/20261207120000_ops_v3_os_status_cancelada/migration.sql");
const SUFIXO = Date.now().toString(36);
const ENTRADA = "2026-11-10T12:00:00.000Z";
let seq = 0;
type Payload = Record<string, any>;

beforeAll(async () => {
  // A migration é idempotente (ADD VALUE IF NOT EXISTS): aplicá-la de novo sobre o datamodel é no-op.
  const sql = readFileSync(MIGRATION, "utf8");
  await prisma.$executeRawUnsafe(sql);
  await prisma.$executeRawUnsafe(sql);
  await prisma.adminUser.upsert({
    where: { id: sessao.id },
    update: { active: true, role: "ADMIN" },
    create: { id: sessao.id, email: `${sessao.id}@qa.test`, name: sessao.name, password: `nao-utilizavel-${SUFIXO}`, role: "ADMIN" },
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
});
afterAll(async () => {
  await prisma.$disconnect();
});

async function novaLoja(): Promise<string> {
  const id = `qa-a3enum-${SUFIXO}-${++seq}`;
  await prisma.store.create({ data: { id, name: `Loja QA A3 Enum ${seq}` } });
  sessao.allowedStoreIds.push(id);
  return id;
}

/** OS em diagnóstico (sem orçamento, sem dinheiro) — pode ser cancelada pelo writer oficial. */
async function novaOS(storeId: string, payloadExtra: Payload = {}, coluna: "Aberto" | "EmAnalise" | "Entregue" = "EmAnalise"): Promise<string> {
  const n = ++seq;
  const id = `os-qa-a3enum-${SUFIXO}-${n}`;
  await prisma.ordemServico.create({
    data: {
      id, storeId, numero: `OS-QA-A3E-${n}`, equipamento: "Moto G", defeito: "Não liga", status: coluna, valorTotal: 0, createdAt: new Date(ENTRADA),
      payload: {
        id, codigo: `OS-QA-A3E-${n}`, storeId, criadoEm: ENTRADA,
        cliente: { nome: `Cliente QA ${n}` },
        status: "diagnostico", operacaoStatus: "diagnostico", operacaoStatusV3: "diagnostico",
        timeline: [], ...payloadExtra,
      } as unknown as Prisma.InputJsonValue,
    },
  });
  return id;
}
const coluna = async (id: string) => (await prisma.ordemServico.findUniqueOrThrow({ where: { id }, select: { status: true } })).status;

describe("D-ENUM · migration aditiva", () => {
  it("o enum passa a ter `Cancelada` e reaplicar a migration não falha", async () => {
    expect(await enumTemCancelada(prisma)).toBe(true);
  });
});

describe("D-ENUM · writer oficial atrás da flag", () => {
  it("flag DESLIGADA: cancelar mantém o comportamento histórico (coluna `Aberto`)", async () => {
    const sid = await novaLoja();
    const osId = await novaOS(sid);
    await aplicarTransicaoStatusV3(sid, osId, "cancelada", { motivo: "QA flag off" } as never);
    expect(await coluna(osId)).toBe("Aberto");
  });

  it("flag LIGADA: cancelar grava `Cancelada`; leitores (hidratação, KPI de abertas, relatório) a tratam como cancelada", async () => {
    vi.stubEnv("OS_STATUS_CANCELADA_COLUNA", "1");
    const sid = await novaLoja();
    const osId = await novaOS(sid);
    const aberta = await novaOS(sid);
    await aplicarTransicaoStatusV3(sid, osId, "cancelada", { motivo: "QA flag on" } as never);
    expect(await coluna(osId)).toBe("Cancelada");

    // Leitor do enum: Cancelada → cancelada (antes caía em "aberta").
    expect(prismaStatusToOperacaoStatus("Cancelada")).toBe("cancelada");
    const row = await prisma.ordemServico.findUniqueOrThrow({ where: { id: osId } });
    const [os] = hydrateOSRows([{ ...row, payload: null, cliente: null } as never]) as Array<{ status?: unknown }>;
    expect(os.status).toBe("cancelada");

    // KPI "OS abertas" (dashboard elite / WhatsApp IA): a cancelada sai da contagem.
    expect(await prisma.ordemServico.count({ where: { storeId: sid, status: { in: ["Aberto", "EmAnalise"] } } })).toBe(1);
    expect(await coluna(aberta)).toBe("EmAnalise");
  });
});

describe("D-ENUM · relatório de OS lê a coluna quando o payload não é confiável", () => {
  it("linha `Cancelada` sem payload canônico conta como cancelada (antes: aberta)", async () => {
    const sid = await novaLoja();
    const n = ++seq;
    await prisma.ordemServico.create({
      data: { id: `os-qa-a3enum-${SUFIXO}-${n}`, storeId: sid, equipamento: "X", defeito: "Y", status: "Cancelada", valorTotal: 0, createdAt: new Date(ENTRADA), payload: {} as Prisma.InputJsonValue },
    });
    const q = { from: "2026-11-01", to: "2026-11-30", start: new Date("2026-11-01T03:00:00.000Z"), end: new Date("2026-12-01T03:00:00.000Z"), page: 1, pageSize: 50, search: "", category: "", brand: "", status: "", technician: "", wallet: "", entity: "", source: "", origin: "", record: "", sort: "value", grain: "day", compare: "previous" } as ReportQuery;
    const r = await operationsReport(prisma as never, sid, q);
    const m = Object.fromEntries(r.metrics.map((x) => [x.key, x.value]));
    expect(m).toMatchObject({ orders: 1, cancelled: 1, open: 0 });
  });
});

describe("D-ENUM · backfill idempotente + rollback", () => {
  it("dry-run só conta; apply converte SÓ as canceladas em coluna não-final (V3 decide antes do legado), por loja e em lotes; reexecutar = 0; rollback devolve", async () => {
    const sid = await novaLoja();
    const outra = await novaLoja();
    const cancV3 = await novaOS(sid, { operacaoStatusV3: "cancelada", status: "cancelada" }, "Aberto");
    const cancLegado = await novaOS(sid, { operacaoStatusV3: undefined, operacaoStatus: undefined, status: "cancelada" }, "Aberto");
    const v3Aberta = await novaOS(sid, { operacaoStatusV3: "aberta", status: "cancelada" }, "Aberto"); // V3 válido decide: NÃO cancelada
    const realmenteAberta = await novaOS(sid, { operacaoStatusV3: "aberta", status: "aberta" }, "Aberto");
    const entregue = await novaOS(sid, { operacaoStatusV3: "cancelada" }, "Entregue"); // final/contraditória: revisão humana
    const colapsoAntigo = await novaOS(sid, { operacaoStatusV3: "cancelada" }, "EmAnalise"); // colapso antigo (antes da F01)
    const comEspaco = await novaOS(sid, { operacaoStatusV3: undefined, operacaoStatus: " cancelada ", status: "aberta" }, "Aberto"); // servidor faz trim
    const deOutraLoja = await novaOS(outra, { operacaoStatusV3: "cancelada" }, "Aberto");
    const antes = await prisma.ordemServico.findUniqueOrThrow({ where: { id: cancV3 }, select: { payload: true, updatedAt: true } });

    expect(await executarBackfillCancelada(prisma, { modo: "dry-run", storeId: sid })).toMatchObject({ candidatas: 4, alteradas: 0 });
    expect(await coluna(cancV3)).toBe("Aberto");

    expect(await executarBackfillCancelada(prisma, { modo: "apply", storeId: sid, lote: 1 })).toMatchObject({ candidatas: 4, alteradas: 4, lotes: 4 });
    expect(await coluna(cancV3)).toBe("Cancelada");
    expect(await coluna(cancLegado)).toBe("Cancelada");
    expect(await coluna(v3Aberta)).toBe("Aberto");
    expect(await coluna(realmenteAberta)).toBe("Aberto");
    expect(await coluna(entregue)).toBe("Entregue");
    expect(await coluna(colapsoAntigo)).toBe("Cancelada");
    expect(await coluna(comEspaco)).toBe("Cancelada");
    expect(await coluna(deOutraLoja)).toBe("Aberto");
    const depois = await prisma.ordemServico.findUniqueOrThrow({ where: { id: cancV3 }, select: { payload: true, updatedAt: true } });
    expect(depois.payload).toEqual(antes.payload);
    expect(depois.updatedAt.toISOString()).toBe(antes.updatedAt.toISOString());

    expect(await executarBackfillCancelada(prisma, { modo: "apply", storeId: sid })).toMatchObject({ candidatas: 0, alteradas: 0 });

    expect(await executarBackfillCancelada(prisma, { modo: "rollback", storeId: sid })).toMatchObject({ alteradas: 4 });
    expect(await coluna(cancV3)).toBe("Aberto");
    expect(await coluna(cancLegado)).toBe("Aberto");
    expect(await coluna(colapsoAntigo)).toBe("Aberto"); // valor do writer com a flag desligada
    expect(await executarBackfillCancelada(prisma, { modo: "rollback", storeId: sid })).toMatchObject({ alteradas: 0 });
  });
});

describe("D-ENUM · rollback sob escrita concorrente (OPS-V3-A3-FINAL-RECONCILIATION-002)", () => {
  it("linha travada por outra transação é pulada e acusada em `restantes`; escrita tardia também; reexecutar zera", async () => {
    const sid = await novaLoja();
    const a = await novaOS(sid, { operacaoStatusV3: "cancelada" }, "Aberto");
    const b = await novaOS(sid, { operacaoStatusV3: "cancelada" }, "Aberto");
    expect(await executarBackfillCancelada(prisma, { modo: "apply", storeId: sid })).toMatchObject({ alteradas: 2, restantes: 0 });

    // Um writer concorrente segura a linha `a` (FOR UPDATE) enquanto o rollback roda.
    let liberar!: () => void;
    const segurando = new Promise<void>((r) => (liberar = r));
    let travou!: () => void;
    const travada = new Promise<void>((r) => (travou = r));
    const concorrente = prisma.$transaction(
      async (t) => {
        await t.$queryRawUnsafe(`SELECT id FROM ordens_servico WHERE id = $1 FOR UPDATE`, a);
        travou();
        await segurando;
      },
      { timeout: 30_000 },
    );
    await travada;
    const r1 = await executarBackfillCancelada(prisma, { modo: "rollback", storeId: sid });
    expect(r1).toMatchObject({ alteradas: 1, restantes: 1 });
    expect(await coluna(a)).toBe("Cancelada");
    expect(await coluna(b)).toBe("Aberto");
    liberar();
    await concorrente;

    // Instância ainda com a flag ligada grava `Cancelada` DEPOIS do rollback: a recontagem acusa.
    await prisma.$executeRawUnsafe(`UPDATE ordens_servico SET status = 'Cancelada'::"StatusOrdemServico" WHERE id = $1`, b);
    expect(await executarBackfillCancelada(prisma, { modo: "dry-run", storeId: sid })).toMatchObject({ candidatas: 0 });
    const r2 = await executarBackfillCancelada(prisma, { modo: "rollback", storeId: sid });
    expect(r2).toMatchObject({ alteradas: 2, restantes: 0 });
    expect(await coluna(a)).toBe("Aberto");
    expect(await coluna(b)).toBe("Aberto");
  });
});
