import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "../../generated/prisma";
import { dismissFirstAccessWizardIfPresent } from "../helpers";

/**
 * OPS-V3-PREMIUM-FINAL-INTEGRATION-RELEASE-READINESS-001 — árvore integrada (#443 #438 #444 #440
 * #445 #446 #448) no app real (`next start` + NextAuth real + PostgreSQL LOCAL DESCARTÁVEL).
 * A prova é feita pelo BANCO, não pelo toast.
 *
 * R1: caixa ABERTO PELO OPERADOR LOGADO (rota real /api/ops/caixa/abrir grava a autoria) →
 *     recebimento da OS no PDV de Serviço V3 baixa no título, no caixa e no financeiro.
 * R2: caixa LEGADO (sem autoria `aberturaV3`) → recebimento recusado sem nenhuma escrita
 *     (A3 B-2: o servidor nunca escolhe "a sessão aberta mais recente da loja").
 * R3: Central de Correção com a escrita DESLIGADA por padrão: abre em leitura e mostra o bloqueio.
 */

function bancoDescartavel(): string {
  const urls = [process.env.DATABASE_URL, process.env.DIRECT_URL].map((v) => (v ?? "").trim());
  if (urls.some((v) => !v)) throw new Error("E2E exige DATABASE_URL e DIRECT_URL do banco local descartável.");
  const parsed = urls.map((v) => new URL(v));
  if (parsed.some((u) => !["127.0.0.1", "localhost", "::1", "[::1]"].includes(u.hostname))) throw new Error("E2E só aceita PostgreSQL em loopback.");
  if (parsed[0]!.href !== parsed[1]!.href) throw new Error("E2E exige DATABASE_URL e DIRECT_URL idênticas.");
  if (!parsed[0]!.pathname.replace(/^\//, "").startsWith("ops_v3_misto_qa")) throw new Error("E2E só roda no banco descartável ops_v3_misto_qa*.");
  return urls[0]!;
}

async function painelPronto(page: Page) {
  await page.goto("/dashboard/operacoes-v3");
  await dismissFirstAccessWizardIfPresent(page);
  await expect(page.getByRole("heading", { name: "Precisa de atenção", exact: true })).toBeVisible();
}

async function abrirReceber(page: Page) {
  await painelPronto(page);
  const aba = page.getByRole("navigation", { name: "Operações" }).getByRole("button", { name: "PDV de Serviços", exact: true });
  await aba.click();
  await expect(aba).toHaveAttribute("aria-current", "page");
}

async function lojaAtiva(page: Page): Promise<string> {
  await expect.poll(() => page.evaluate(() => localStorage.getItem("assistec-pro-loja-ativa-v1"))).toBeTruthy();
  return (await page.evaluate(() => localStorage.getItem("assistec-pro-loja-ativa-v1")))!;
}

async function criarOS(prisma: PrismaClient, storeId: string, codigo: string, status: "Pronto" | "Entregue" = "Pronto"): Promise<string> {
  const row = await prisma.ordemServico.create({
    data: {
      storeId, numero: codigo, equipamento: "Samsung A54", defeito: "Tela quebrada", valorTotal: 200, status,
      payload: {
        codigo, storeId, cliente: { nome: `Cliente ${codigo}` },
        equipamento: { tipo: "Smartphone", marca: "Samsung", modelo: "A54" },
        status: status === "Pronto" ? "pronta" : "entregue", operacaoStatusV3: status === "Pronto" ? "pronta" : "entregue",
        orcamento: { id: `orc-${codigo}`, status: "aprovado", pecas: [], servicos: [{ id: `s-${codigo}`, descricao: "Troca de tela", valor: 200 }], desconto: 0, total: 200, criadoEm: new Date().toISOString() },
        valorTotal: 200, timeline: [],
      },
    },
  });
  return row.id;
}

async function efeitos(prisma: PrismaClient, storeId: string, osId: string) {
  const titulos = await prisma.contaReceberTitulo.findMany({ where: { storeId, localKey: `os-faturamento:${storeId}:${osId}` } });
  const caixa = await prisma.caixaOperacao.findMany({ where: { storeId, payload: { path: ["ordemServicoId"], equals: osId } } });
  const movs = titulos[0] ? await prisma.movimentacaoFinanceira.findMany({ where: { storeId, referenciaId: titulos[0].id } }) : [];
  return { titulos: titulos.length, caixa: caixa.map((c) => ({ valor: c.valor, sessaoId: c.sessaoId })), movs: movs.map((m) => m.valor) };
}

async function fecharCaixasAbertos(prisma: PrismaClient, storeId: string) {
  await prisma.sessaoCaixa.updateMany({ where: { storeId, status: "ABERTA" }, data: { status: "FECHADA", fechadaEm: new Date() } });
}

async function receberPix(page: Page, osId: string, codigo: string) {
  await abrirReceber(page);
  await page.getByRole("combobox").filter({ has: page.locator(`option[value="${osId}"]`) }).selectOption(osId);
  await expect(page.getByRole("heading", { name: new RegExp(`^${codigo} · `) })).toBeVisible();
  await page.getByRole("button", { name: "PIX", exact: true }).click();
  await page.getByLabel(/Valor a receber/).fill("200");
  // Valor integral: a tela oferece "Quitar OS" (parcial seria "Receber").
  await page.getByRole("button", { name: /^Quitar OS · R\$\s200,00/ }).click();
}

test.beforeEach(async ({ page }) => {
  await page.addLocatorHandler(page.getByRole("dialog", { name: /Boas-vindas/i }), async (dlg) => {
    await dlg.getByRole("button", { name: /^Voltar depois$/i }).click();
  });
});

test("R1 · caixa aberto pelo próprio operador (rota real) → recebimento V3 baixa título, caixa e financeiro na sessão PRÓPRIA", async ({ page }) => {
  const prisma = new PrismaClient({ datasourceUrl: bancoDescartavel() });
  const codigo = `OS-REL-R1-${Date.now().toString(36)}`;
  try {
    await painelPronto(page);
    const storeId = await lojaAtiva(page);
    await fecharCaixasAbertos(prisma, storeId);
    const abriu = await page.request.post("/api/ops/caixa/abrir", { headers: { "x-assistec-loja-id": storeId }, data: { saldoInicial: 0 } });
    expect(abriu.ok(), await abriu.text()).toBe(true);
    const sessao = await prisma.sessaoCaixa.findFirstOrThrow({ where: { storeId, status: "ABERTA" } });
    expect((sessao.payload as { aberturaV3?: { usuarioId?: string } } | null)?.aberturaV3?.usuarioId).toBeTruthy();

    const osId = await criarOS(prisma, storeId, codigo);
    await receberPix(page, osId, codigo);
    await expect.poll(() => efeitos(prisma, storeId, osId)).toEqual({ titulos: 1, caixa: [{ valor: 200, sessaoId: sessao.id }], movs: [200] });
    console.log(`[R1] loja=${storeId} os=${osId} sessao=${sessao.id}`);
  } finally {
    await prisma.$disconnect();
  }
});

test("R2 · caixa LEGADO (sem autoria) → recebimento bloqueado na tela, sem título, caixa ou financeiro", async ({ page }) => {
  const prisma = new PrismaClient({ datasourceUrl: bancoDescartavel() });
  const codigo = `OS-REL-R2-${Date.now().toString(36)}`;
  let storeId = "";
  try {
    await painelPronto(page);
    storeId = await lojaAtiva(page);
    await fecharCaixasAbertos(prisma, storeId);
    await prisma.sessaoCaixa.create({ data: { storeId, operador: "Caixa legado QA", status: "ABERTA" } });
    const osId = await criarOS(prisma, storeId, codigo);
    await abrirReceber(page);
    await page.getByRole("combobox").filter({ has: page.locator(`option[value="${osId}"]`) }).selectOption(osId);
    await expect(page.getByRole("heading", { name: new RegExp(`^${codigo} · `) })).toBeVisible();
    await page.getByRole("button", { name: "PIX", exact: true }).click();
    await page.getByLabel(/Valor a receber/).fill("200");
    // A sessão legada não é o caixa do operador: o servidor não a oferece e a tela não libera o envio.
    await expect(page.getByRole("button", { name: /^Quitar OS · R\$\s200,00/ })).toBeDisabled();
    await expect(page.getByText("Abra o caixa para liberar o recebimento.", { exact: true })).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("caixa-legado-recusado-1440.png") });
    expect(await efeitos(prisma, storeId, osId)).toEqual({ titulos: 0, caixa: [], movs: [] });
  } finally {
    if (storeId) await fecharCaixasAbertos(prisma, storeId);
    await prisma.$disconnect();
  }
});

test("R3 · Central de Correção desligada não é oferecida; itens se corrigem em Editar O.S.", async ({ page }) => {
  const prisma = new PrismaClient({ datasourceUrl: bancoDescartavel() });
  const codigo = `OS-REL-R3-${Date.now().toString(36)}`;
  try {
    await painelPronto(page);
    const storeId = await lojaAtiva(page);
    await criarOS(prisma, storeId, codigo, "Entregue");
    const antes = await prisma.caixaOperacao.count({ where: { storeId } });
    await painelPronto(page);
    await page.getByRole("button", { name: "Abrir fila de OS", exact: true }).click();
    await page.getByRole("tablist", { name: "Visão da fila" }).getByRole("tab", { name: /Lista/ }).click();
    await page.getByRole("textbox", { name: "Buscar ordens" }).fill(codigo);
    await page.getByRole("row").filter({ hasText: codigo }).click();
    await page.getByRole("button", { name: "Mais", exact: true }).click();
    await expect(page.getByRole("menuitem", { name: /Editar O\.S\./ })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: /Corrigir itens ou pagamento/ })).toHaveCount(0);
    await page.getByRole("menuitem", { name: /Editar O\.S\./ }).click();
    const dlg = page.getByRole("dialog", { name: /Editar OS/ });
    await expect(dlg).toBeVisible();
    await expect(dlg.getByRole("button", { name: /Central de Correção/ })).toHaveCount(0);
    expect(await prisma.caixaOperacao.count({ where: { storeId } })).toBe(antes);
  } finally {
    await prisma.$disconnect();
  }
});
