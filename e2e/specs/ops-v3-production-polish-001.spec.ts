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
 *  P3 garantia geral: inicialização coerente ("a definir"), troca, volta e restauração de rascunho;
 *  P4 stepper sem vermelho;
 *  P5 regra canônica: catálogo com 0 dias ⇒ prazo LEGAL (não "sem garantia"), tampa traseira ≠ câmera,
 *     software com natureza declarada, garantia legal irredutível, contratual maior
 *     preservado, item sem classificação ⇒ "a definir" sem bloquear a recepção; cadastro intocado;
 *  P6 evidência visual por resolução × tema (opcional: POLISH_SHOTS_DIR);
 *  P7 Edição completa, Central de Correção e editor de garantias no skin da V3 (claro/escuro), Central em leitura.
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
    // Atalho de navegação continua funcionando e o mini-rail não existe em NENHUMA superfície.
    for (const nome of abas) {
      await nav.getByRole("button", { name: nome, exact: true }).click();
      await expect(nav.getByRole("button", { name: nome, exact: true })).toHaveAttribute("aria-current", "page");
      await expect(page.getByRole("navigation", { name: "Módulos principais" })).toHaveCount(0);
    }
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

  test("P3/P4 — garantia geral coerente (inicial a definir, troca, volta, rascunho) e stepper sem vermelho", async ({ page }) => {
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
    // Sem reparo executado: "a definir" — nada presumido, e 0 dias NÃO é apresentado como "sem garantia".
    await expect(modelo).toHaveValue("nao_definida");
    expect(await modelo.evaluate((s: HTMLSelectElement) => s.selectedOptions[0]?.textContent)).toBe("A definir pelos serviços");
    await expect(modelo.locator('option[value="sem_garantia"]')).toHaveCount(0);
    await expect(prazo).toHaveValue("0");
    await expect(prazo).toBeDisabled();
    await expect(termo).toHaveValue("");

    await modelo.selectOption("tela");
    await expect(prazo).toHaveValue("90");
    await expect(termo).toHaveValue(/GARANTIA LEGAL DE 90 DIAS/);

    await modelo.selectOption("nao_definida");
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

  test("P5 — regra canônica: 0 dias no cadastro ⇒ legal; contratual preservado; sem classificação ⇒ a definir", async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto("/dashboard");
    const storeId = await lojaAtiva(page);
    const telaCat = await prisma.servico.create({ data: { storeId, name: "Troca de tela polish", category: "Display", price: 350, cost: 120, warrantyDays: 0 } });
    const batCat = await prisma.servico.create({ data: { storeId, name: "Troca de bateria polish", category: "Bateria", price: 220, cost: 80, warrantyDays: 180 } });
    const tampaCat = await prisma.servico.create({ data: { storeId, name: "Troca de tampa traseira polish", category: "Carcaça", price: 150, cost: 40, warrantyDays: 0 } });
    const softCat = await prisma.servico.create({ data: { storeId, name: "Formatação polish", category: "Software", price: 90, cost: 0, warrantyDays: 0 } });
    await painel(page);
    await page.evaluate(() => Object.keys(localStorage).filter((k) => k.includes("nova-os")).forEach((k) => localStorage.removeItem(k)));
    const dlg = await abrirNovaOS(page);
    await campo(dlg, "Nome completo *").fill("Cliente Garantia Polish");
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
    const busca = dlg.getByPlaceholder(/Buscar serviço no catálogo da loja/);
    await busca.fill("polish");
    await dlg.getByRole("button", { name: /Troca de tela polish/ }).click();
    await dlg.getByRole("button", { name: /Troca de bateria polish/ }).click();
    await dlg.getByRole("button", { name: /Troca de tampa traseira polish/ }).click();
    await dlg.getByRole("button", { name: /Formatação polish/ }).click();
    await dlg.getByRole("button", { name: /Item manual/ }).click();
    await dlg.getByLabel("Descrição do item manual").fill("Serviço avulso polish");
    await dlg.getByRole("button", { name: /Inserir item/ }).click();

    await irEtapa(page, /Garantia/);
    const cartao = (nome: string) => dlg.locator("div.space-y-2.rounded-lg").filter({ has: page.getByText(nome, { exact: true }) });
    // Catálogo com 0 dias: piso legal de 90 dias (não "sem garantia"), com aviso, sem motivo exigido.
    await expect(campo(cartao("Troca de tela polish"), "Modelo de cobertura")).toHaveValue("tela");
    await expect(campo(cartao("Troca de tela polish"), "Prazo (dias)")).toHaveValue("90");
    await expect(cartao("Troca de tela polish").getByText(/não configurada no cadastro do serviço: aplicado o prazo legal de 90 dias/)).toBeVisible();
    await expect(cartao("Troca de tela polish").getByText(/Motivo da alteração/)).toHaveCount(0);
    // Contratual maior que o legal: preservado e identificado.
    await expect(campo(cartao("Troca de bateria polish"), "Prazo (dias)")).toHaveValue("180");
    await expect(cartao("Troca de bateria polish").getByText("Legal 90 dias + contratual 90 dias")).toBeVisible();
    // Sem classificação confiável: a definir, aviso, nada presumido — e a recepção NÃO é bloqueada.
    await expect(campo(cartao("Serviço avulso polish"), "Modelo de cobertura")).toHaveValue("nao_definida");
    await expect(campo(cartao("Serviço avulso polish"), "Prazo (dias)")).toHaveValue("0");
    await expect(cartao("Serviço avulso polish").getByText(/Classificação da garantia não identificada/)).toBeVisible();
    // Tampa traseira é reparo físico durável (não câmera): legal 90 dias.
    await expect(campo(cartao("Troca de tampa traseira polish"), "Modelo de cobertura")).toHaveValue("personalizado");
    await expect(campo(cartao("Troca de tampa traseira polish"), "Prazo (dias)")).toHaveValue("90");
    // Software NÃO é presumido não durável: a definir até o operador declarar a natureza.
    await expect(campo(cartao("Formatação polish"), "Modelo de cobertura")).toHaveValue("nao_definida");
    await expect(cartao("Formatação polish").getByText(/Confirme a natureza do serviço/)).toBeVisible();
    await campo(cartao("Formatação polish"), "Natureza do serviço (garantia legal)").selectOption("nao_duravel");
    await expect(campo(cartao("Formatação polish"), "Modelo de cobertura")).toHaveValue("software");
    await expect(campo(cartao("Formatação polish"), "Prazo (dias)")).toHaveValue("30");
    // Garantia legal irredutível: abaixo do piso é bloqueado (sem campo de motivo que o contorne).
    await campo(cartao("Troca de tela polish"), "Prazo (dias)").fill("30");
    await expect(cartao("Troca de tela polish").getByRole("alert")).toContainText("prazo legal de 90 dias");
    await expect(cartao("Troca de tela polish").getByText(/Motivo da alteração/)).toHaveCount(0);
    await expect(dlg.getByText(/Faltam:.*Garantia legal dos serviços/)).toBeVisible();
    await expect(campo(cartao("Troca de tela polish"), "Modelo de cobertura").locator("option[value='sem_garantia']")).toHaveCount(0);
    await campo(cartao("Troca de tela polish"), "Prazo (dias)").fill("90");
    await expect(cartao("Troca de tela polish").getByRole("alert")).toHaveCount(0);
    const shots = (process.env.POLISH_SHOTS_DIR ?? "").trim();
    if (shots) { mkdirSync(shots, { recursive: true }); await page.screenshot({ path: path.join(shots, "nova-os-garantia-regra-canonica-classic-1366x768.png") }); }

    await dlg.getByRole("button", { name: /^Criar OS$/ }).click();
    await expect(dlg).toBeHidden({ timeout: 30_000 });

    const os = await prisma.ordemServico.findFirst({ where: { storeId, payload: { path: ["cliente", "nome"], equals: "Cliente Garantia Polish" } } });
    expect(os).not.toBeNull();
    const p = os!.payload as { servicosCatalogo?: { descricao?: string; garantiaModeloId?: string; prazoGarantiaDias?: number; garantiaNaturezaV3?: string }[]; aberturaV3?: { recepcao?: { recebidoPor?: string }; garantiaPrevista?: unknown; garantiasAuditoriaV3?: unknown[] } };
    const linha = (d: string) => p.servicosCatalogo?.find((l) => l.descricao === d);
    expect(linha("Troca de tela polish")).toMatchObject({ garantiaModeloId: "tela", prazoGarantiaDias: 90 });
    expect(linha("Troca de bateria polish")).toMatchObject({ garantiaModeloId: "bateria", prazoGarantiaDias: 180 });
    expect(linha("Serviço avulso polish")).toMatchObject({ garantiaModeloId: "nao_definida", prazoGarantiaDias: 0 });
    expect(linha("Troca de tampa traseira polish")).toMatchObject({ garantiaModeloId: "personalizado", prazoGarantiaDias: 90, garantiaNaturezaV3: "duravel" });
    expect(linha("Formatação polish")).toMatchObject({ garantiaModeloId: "software", prazoGarantiaDias: 30, garantiaNaturezaV3: "nao_duravel" });
    // Nenhuma alteração de padrão ⇒ nenhuma auditoria de override; garantia geral "a definir" não vira "sem garantia".
    expect(p.aberturaV3?.garantiasAuditoriaV3 ?? []).toHaveLength(0);
    expect(p.aberturaV3?.garantiaPrevista).toBeUndefined();
    // "Recebido por" em branco ⇒ servidor grava o usuário autenticado (autoria preservada).
    expect((p.aberturaV3?.recepcao?.recebidoPor ?? "").trim().length).toBeGreaterThan(0);
    // Cadastro da loja NÃO é alterado automaticamente.
    expect((await prisma.servico.findUnique({ where: { id: telaCat.id } }))?.warrantyDays).toBe(0);
    expect((await prisma.servico.findUnique({ where: { id: batCat.id } }))?.warrantyDays).toBe(180);
    expect((await prisma.servico.findUnique({ where: { id: tampaCat.id } }))?.warrantyDays).toBe(0);
    expect((await prisma.servico.findUnique({ where: { id: softCat.id } }))?.warrantyDays).toBe(0);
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

  test("P7 — Edição completa no skin da V3 (claro/escuro); Central desligada não aparece", async ({ page }) => {
    const dir = (process.env.POLISH_SHOTS_DIR ?? "").trim();
    for (const tema of ["classic", "black"] as const) {
      for (const [nome, w, h] of [["1366x768", 1366, 768], ["mobile-375x812", 375, 812]] as [string, number, number][]) {
        await page.setViewportSize({ width: w, height: h });
        await painel(page, tema);
        const nav = page.getByRole("navigation", { name: "Operações" });
        await nav.getByRole("button", { name: "Fila de OS", exact: true }).click();
        await page.getByText("POL-0001").first().click();
        await expect(page.getByRole("navigation", { name: "Módulos principais" })).toHaveCount(0);
        for (const [botao, dialogo, arquivo] of [[/Editar O\.S\./, /Editar OS/, "edicao-completa"]] as const) {
          // No computador é um menu; no celular, a folha "Mais opções".
          await page.getByRole("button", { name: w < 640 ? "Mais opções" : "Mais", exact: true }).click();
          await expect(page.getByRole(w < 640 ? "button" : "menuitem", { name: /Corrigir itens ou pagamento/ })).toHaveCount(0);
          await page.getByRole(w < 640 ? "button" : "menuitem", { name: botao }).click();
          const dlg = page.getByRole("dialog", { name: dialogo });
          await expect(dlg).toBeVisible();
          await expect(dlg.getByText(/^Carregando/)).toHaveCount(0, { timeout: 15_000 });
          // Portal fora do Shell recebe os tokens da V3 (antes herdava a primária vermelha global).
          const tokens = await dlg.evaluate((el) => ({ ink: getComputedStyle(el).getPropertyValue("--ops-v3-action").trim(), bg: getComputedStyle(el).backgroundColor, surface: getComputedStyle(el).getPropertyValue("--ops-v3-surface").trim() }));
          expect(tokens.ink.length).toBeGreaterThan(0);
          expect(tokens.surface.length).toBeGreaterThan(0);
          if (tema === "black") expect(tokens.bg).not.toBe("rgb(255, 255, 255)");
          if (dir) { mkdirSync(dir, { recursive: true }); await page.screenshot({ path: path.join(dir, `${arquivo}-${tema}-${nome}.png`) }); }
          await page.keyboard.press("Escape");
          await expect(dlg).toBeHidden();
        }
        await page.getByRole("tab", { name: /^Entrega e garantia/ }).click();
        await page.getByRole("region", { name: "Garantia" }).getByRole("button", { name: /^(Escolher garantia|Alterar)$/ }).click();
        // Editor de garantias (na aba Entrega e garantia): ação no padrão V3, nunca a primária vermelha global.
        const salvarGarantia = page.getByRole("button", { name: "Salvar garantia" }).first();
        await salvarGarantia.scrollIntoViewIfNeeded();
        await expect(salvarGarantia).toBeVisible();
        expect(await salvarGarantia.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe("rgb(235, 20, 20)");
        if (dir) await salvarGarantia.locator("xpath=..").screenshot({ path: path.join(dir, `editor-garantia-${tema}-${nome}.png`) });
      }
    }
  });
});
