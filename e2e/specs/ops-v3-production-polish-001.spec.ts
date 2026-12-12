import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { PrismaClient } from "../../generated/prisma";
import { dismissFirstAccessWizardIfPresent } from "../helpers";

/**
 * OPS-V3-PREMIUM-PRODUCTION-POLISH-001 — app real (`next start` + NextAuth real + PostgreSQL LOCAL
 * DESCARTÁVEL). Prova pelo DOM e pelo BANCO:
 *  P1 navegação interna única (sem mini-rail; largura recuperada);
 *  P2 "Precisa de atenção" compacto, 2 colunas no desktop, concordância "1 OS parada";
 *  P3 garantia geral: inicialização coerente, troca, volta a "Sem garantia" e restauração de rascunho;
 *  P4 stepper sem vermelho; P5 OS com serviço manual é aceita (antes: `padrao_90` recusado no servidor);
 *  P6 evidência visual por resolução × tema (opcional: POLISH_SHOTS_DIR).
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

const TEMA_KEY = "omni-studio-dual-theme";

async function painel(page: Page, tema: "classic" | "black" = "classic") {
  await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [TEMA_KEY, tema] as const);
  await page.goto("/dashboard/operacoes-v3");
  await dismissFirstAccessWizardIfPresent(page);
  await expect(page.getByRole("heading", { name: "Precisa de atenção", exact: true })).toBeVisible();
}

async function lojaAtiva(page: Page): Promise<string> {
  await expect.poll(() => page.evaluate(() => localStorage.getItem("assistec-pro-loja-ativa-v1"))).toBeTruthy();
  return (await page.evaluate(() => localStorage.getItem("assistec-pro-loja-ativa-v1")))!;
}

async function abrirNovaOS(page: Page) {
  await page.getByRole("button", { name: "Nova OS", exact: true }).first().click();
  const seletor = page.getByRole("dialog", { name: "Novo atendimento" });
  const dlg = page.getByRole("dialog", { name: "Nova Ordem de Serviço" });
  await expect(seletor.or(dlg)).toBeVisible();
  if (await seletor.isVisible()) await seletor.getByRole("button", { name: /Nova OS Cliente já vai deixar/ }).click();
  await expect(dlg).toBeVisible();
  return dlg;
}

/** Controle dentro de `<label><span>Rótulo</span>…</label>` (Campo da Nova OS). */
function campo(escopo: Locator, rotulo: string) {
  const re = new RegExp(`^${rotulo.replace(/[()*]/g, (c) => `\\${c}`)}$`);
  return escopo.locator("label").filter({ has: escopo.page().locator("span", { hasText: re }) }).locator("select, input, textarea").first();
}

async function irEtapa(page: Page, nome: RegExp) {
  await page.getByRole("navigation", { name: "Etapas da abertura" }).getByRole("button", { name: nome }).click();
}

test.describe.configure({ mode: "serial" });

test.describe("OPS-V3-PREMIUM-PRODUCTION-POLISH-001", () => {
  let prisma: PrismaClient;
  test.beforeAll(() => {
    prisma = new PrismaClient({ datasourceUrl: bancoDescartavel() });
  });
  test.afterAll(async () => {
    await prisma?.$disconnect();
  });

  test("P1 — só a navegação horizontal interna; mini-rail e sua coluna não existem", async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await painel(page);
    await expect(page.getByRole("navigation", { name: "Módulos principais" })).toHaveCount(0);
    const nav = page.getByRole("navigation", { name: "Operações" });
    await expect(nav).toHaveAttribute("data-ops-v3-nav", "consolidated-7");
    const abas = ["Visão geral", "Fila de OS", "Bancada", "Orçamentos", "PDV de Serviços", "Histórico", "Pós-venda"];
    for (const nome of abas) await expect(nav.getByRole("button", { name: nome, exact: true })).toBeVisible();
    await expect(nav.getByRole("button", { name: "Visão geral", exact: true })).toHaveAttribute("aria-current", "page");
    // O <main> da V3 começa colado à borda do cockpit (sem coluna de 64 px antes dele).
    const offset = await page.evaluate(() => {
      const nav = document.querySelector('nav[data-ops-v3-nav]');
      const main = nav?.parentElement?.querySelector("main");
      if (!nav || !main) return null;
      return Math.round(main.getBoundingClientRect().left - nav.getBoundingClientRect().left);
    });
    expect(offset).toBe(0);
    // Atalho de navegação continua funcionando.
    await nav.getByRole("button", { name: "Fila de OS", exact: true }).click();
    await expect(nav.getByRole("button", { name: "Fila de OS", exact: true })).toHaveAttribute("aria-current", "page");
  });

  test("P2 — atenção compacta em 2 colunas e concordância '1 OS parada sem responsável'", async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto("/dashboard");
    const storeId = await lojaAtiva(page);
    await prisma.ordemServico.create({
      data: {
        storeId, numero: "POL-0001", equipamento: "Moto G54", defeito: "Não liga", valorTotal: 0, status: "EmAnalise",
        payload: {
          codigo: "POL-0001", storeId, cliente: { nome: "Cliente Sintético Polish" },
          equipamento: { tipo: "Smartphone", marca: "Motorola", modelo: "Moto G54" },
          status: "em_execucao", operacaoStatusV3: "em_execucao", valorTotal: 0, timeline: [],
        },
      },
    });
    await painel(page);
    const atencao = page.getByRole("region", { name: "Precisa de atenção" });
    await expect(atencao.getByRole("button", { name: /Sem técnico: 1 OS parada sem responsável/ })).toBeVisible();
    await expect(atencao.getByText(/OS paradas/)).toHaveCount(0);
    const colunas = await atencao.locator("div.grid").first().evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(" ").length);
    expect(colunas).toBe(2);
  });

  test("P3/P4 — garantia geral coerente (inicial, troca, sem garantia, rascunho) e stepper sem vermelho", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await painel(page);
    await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes("nova-os")).forEach((k) => localStorage.removeItem(k)));
    const dlg = await abrirNovaOS(page);

    // P4 — etapa atual em ink/neutro, nunca no vermelho do tema global.
    const ativa = dlg.getByRole("navigation", { name: "Etapas da abertura" }).locator('[aria-current="step"]');
    const cor = await ativa.evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(cor).not.toMatch(/rgb\(2(1[0-9]|2[0-9]|3[0-9]), (2[0-9]|3[0-9]|4[0-9]), (2[0-9]|3[0-9]|4[0-9])\)/);

    await irEtapa(page, /Garantia/);
    const modelo = campo(dlg, "Modelo");
    const prazo = campo(dlg, "Prazo geral (dias)");
    const termo = campo(dlg, "Termo de garantia");
    // Inicial: o que está SELECIONADO é o que está no estado (antes exibia "Troca de Tela" com 0 dias).
    await expect(modelo).toHaveValue("sem_garantia");
    expect(await modelo.evaluate((s: HTMLSelectElement) => s.selectedOptions[0]?.textContent)).toBe("Sem garantia");
    await expect(prazo).toHaveValue("0");
    await expect(termo).toHaveValue("");

    await modelo.selectOption("tela");
    await expect(prazo).toHaveValue("90");
    await expect(termo).toHaveValue(/GARANTIA LEGAL DE 90 DIAS/);

    await modelo.selectOption("sem_garantia");
    await expect(prazo).toHaveValue("0");
    await expect(termo).toHaveValue("");

    // Rascunho: escolhe Tela, recarrega, restaura e troca de modelo — termo acompanha o novo modelo.
    await irEtapa(page, /Cliente/);
    await campo(dlg, "Nome completo *").fill("Cliente Rascunho Polish");
    await irEtapa(page, /Garantia/);
    await modelo.selectOption("tela");
    await expect(termo).toHaveValue(/GARANTIA LEGAL DE 90 DIAS/);
    await page.waitForTimeout(900); // auto-save (600 ms)
    await page.reload();
    await dismissFirstAccessWizardIfPresent(page);
    const dlg2 = await abrirNovaOS(page);
    await dlg2.getByRole("button", { name: "Continuar rascunho" }).click();
    await irEtapa(page, /Garantia/);
    await expect(campo(dlg2, "Modelo")).toHaveValue("tela");
    await expect(campo(dlg2, "Prazo geral (dias)")).toHaveValue("90");
    await campo(dlg2, "Modelo").selectOption("bateria");
    await expect(campo(dlg2, "Termo de garantia")).not.toHaveValue(/GARANTIA LEGAL DE 90 DIAS\n\nA garantia cobre exclusivamente defeitos de fabricação da peça instalada/);
    const termoBateria = await campo(dlg2, "Termo de garantia").inputValue();
    expect(termoBateria.trim().length).toBeGreaterThan(0);
  });

  test("P5 — OS com serviço manual é criada com modelo de garantia válido do catálogo", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await painel(page);
    const storeId = await lojaAtiva(page);
    await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes("nova-os")).forEach((k) => localStorage.removeItem(k)));
    const dlg = await abrirNovaOS(page);
    await campo(dlg, "Nome completo *").fill("Cliente Manual Polish");
    await irEtapa(page, /Aparelho|Equipamento/);
    const marca = dlg.getByPlaceholder("Apple, Samsung, Motorola…");
    await marca.fill("Samsung");
    await marca.press("Escape");
    const modeloDev = dlg.getByPlaceholder("A03, A54, G84, iPhone 13…");
    await modeloDev.fill("Galaxy A54");
    await modeloDev.press("Escape");
    await irEtapa(page, /Recep/);
    await campo(dlg, "Defeito relatado pelo cliente *").fill("Tela sem imagem");
    await expect(dlg.getByText("Data de entrada do aparelho *", { exact: false })).toHaveCount(1); // um asterisco só
    await expect(dlg.getByText("**")).toHaveCount(0);
    await irEtapa(page, /Itens|Serviços/);
    await dlg.getByRole("button", { name: /Item manual/ }).click();
    await dlg.getByLabel("Descrição do item manual").fill("Serviço avulso polish");
    await dlg.getByRole("button", { name: /Inserir item/ }).click();
    await irEtapa(page, /Garantia/);
    const porServico = campo(dlg, "Modelo de cobertura");
    await expect(porServico).toHaveValue("personalizado");
    await expect(campo(dlg, "Prazo (dias)")).toHaveValue("90");
    await dlg.getByRole("button", { name: /^Criar OS$/ }).click();
    await expect(dlg).toBeHidden({ timeout: 30_000 });

    const os = await prisma.ordemServico.findFirst({ where: { storeId, payload: { path: ["cliente", "nome"], equals: "Cliente Manual Polish" } } });
    expect(os).not.toBeNull();
    const p = os!.payload as { servicosCatalogo?: { descricao?: string; garantiaModeloId?: string; prazoGarantiaDias?: number }[]; aberturaV3?: { recepcao?: { recebidoPor?: string } } };
    const srv = p.servicosCatalogo?.find((l) => l.descricao === "Serviço avulso polish");
    expect(srv?.garantiaModeloId).toBe("personalizado");
    expect(srv?.prazoGarantiaDias).toBe(90);
    // "Recebido por" em branco ⇒ servidor grava o usuário autenticado (autoria preservada).
    expect((p.aberturaV3?.recepcao?.recebidoPor ?? "").trim().length).toBeGreaterThan(0);
  });

  test("P6 — evidência visual por resolução × tema", async ({ page }) => {
    const dir = (process.env.POLISH_SHOTS_DIR ?? "").trim();
    test.skip(!dir, "POLISH_SHOTS_DIR não definido");
    mkdirSync(dir, { recursive: true });
    const tamanhos: [string, number, number][] = [
      ["1920x1080", 1920, 1080], ["1536x864", 1536, 864], ["1366x768", 1366, 768], ["1280x720", 1280, 720],
      ["tablet-768x1024", 768, 1024], ["mobile-375x812", 375, 812],
    ];
    for (const tema of ["classic", "black"] as const) {
      for (const [nome, w, h] of tamanhos) {
        await page.setViewportSize({ width: w, height: h });
        await painel(page, tema);
        await page.screenshot({ path: path.join(dir, `dashboard-${tema}-${nome}.png`) });
        if (w >= 1280 || nome.startsWith("mobile")) {
          await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes("nova-os")).forEach((k) => localStorage.removeItem(k)));
          const dlg = await abrirNovaOS(page);
          await page.screenshot({ path: path.join(dir, `nova-os-cliente-${tema}-${nome}.png`) });
          await irEtapa(page, /Garantia/);
          await page.screenshot({ path: path.join(dir, `nova-os-garantia-${tema}-${nome}.png`) });
          await dlg.getByRole("button", { name: "Fechar" }).click();
        }
      }
    }
  });
});
