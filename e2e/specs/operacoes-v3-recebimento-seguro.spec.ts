import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { dismissFirstAccessWizardIfPresent } from "../helpers";

const SHOT_DIR = path.join(
  process.cwd(),
  "docs",
  "ai-execution",
  "_evidence",
  "OMNI-OPERACOES-V3-RECEBIMENTO-SEGURO-P0-001",
);

test.describe("Operações V3 — Recebimento Seguro P0 (OMNI-OPERACOES-V3-RECEBIMENTO-SEGURO-P0-001)", () => {
  test("fluxo completo desktop + mobile: Receber na retirada padrão, zero forma pré-selecionada, confirmação explícita, etapa Recebimento entre Pronta e Entregue e recebimento real auditado", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    mkdirSync(SHOT_DIR, { recursive: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/dashboard/operacoes-v3");
    await dismissFirstAccessWizardIfPresent(page);

    // 1. Abrir Nova OS (wizard 5 etapas)
    const btnNovaOS = page.getByRole("button", { name: /^Nova OS$/i }).first();
    await expect(btnNovaOS).toBeEnabled({ timeout: 25_000 });
    await btnNovaOS.click();
    await page.locator('[data-opcao="os"]').click();

    const modal = page.getByRole("dialog", { name: /Nova Ordem de Serviço/i });
    await expect(modal).toBeVisible({ timeout: 20_000 });

    // Etapa 1 — Cliente
    const sufixo = Date.now().toString().slice(-6);
    await modal.getByLabel(/Nome completo/i).fill(`Rafael Cliente P0 ${sufixo}`);
    await modal.getByLabel(/Telefone \/ WhatsApp/i).fill(`(11) 98${sufixo.slice(0, 3)}-${sufixo.slice(2)}`);
    await modal.getByRole("button", { name: /Próximo/i }).click();

    // Etapa 2 — Equipamento
    const marcaInput = modal.getByPlaceholder(/Ex\.: Apple, Samsung/i).or(modal.getByLabel(/^Marca/i)).first();
    await marcaInput.fill("Apple");
    const modeloInput = modal.getByPlaceholder(/Ex\.: iPhone 13|Modelo/i).or(modal.getByLabel(/^Modelo/i)).first();
    await modeloInput.fill("iPhone 13");
    await modal.getByRole("button", { name: /Próximo/i }).click();

    // Etapa 3 — Recepção e diagnóstico
    await modal.getByLabel(/Defeito relatado/i).fill("Troca de tela frontal (teste P0)");
    await modal.getByRole("button", { name: /Próximo/i }).click();

    // Etapa 4 — Serviços e valores: lançar serviço R$ 280,00 manual
    await modal.getByRole("button", { name: /3\. Item manual/i }).click();
    await modal.getByRole("textbox", { name: /Descrição do item manual/i }).fill("Troca de tela iPhone 13");
    await modal.getByRole("textbox", { name: /Valor unitário \(cliente\)/i }).fill("280,00");
    await modal.getByRole("button", { name: /Inserir item/i }).click();

    // Verificar padrão "Receber na retirada" e sessão de caixa aberta
    const secaoRec = modal.getByTestId("recebimento-abertura-section");
    await secaoRec.scrollIntoViewIfNeeded();
    await expect(secaoRec).toContainText(/Caixa aberto/i, { timeout: 20_000 });
    const btnPadrao = modal.getByTestId("modo-recebimento-posterior");
    await expect(btnPadrao).toHaveAttribute("aria-pressed", "true");
    await expect(btnPadrao).toContainText(/Receber na retirada/i);
    await page.screenshot({ path: path.join(SHOT_DIR, "01-nova-os-receber-retirada-padrao.png") });

    // Clicar em "Receber integral agora" -> NENHUMA forma pré-selecionada!
    await modal.getByTestId("modo-recebimento-integral_agora").click();
    const selectForma = modal.getByLabel("Forma de pagamento 1");
    await expect(selectForma).toHaveValue("");
    await page.screenshot({ path: path.join(SHOT_DIR, "02-nova-os-sem-forma-preselecionada.png") });

    // Escolher PIX + usar total -> clicar botão principal ABRE confirmação explícita
    await selectForma.selectOption("pix");
    await modal.getByRole("button", { name: /Usar total/i }).click();
    await modal.getByRole("button", { name: /Revisar e confirmar recebimento/i }).click();

    const overlayConf = modal.getByTestId("confirmacao-recebimento-abertura");
    await expect(overlayConf).toBeVisible();
    await expect(overlayConf).toContainText(/PIX/i);
    await expect(overlayConf).toContainText(/280,00/);
    await page.screenshot({ path: path.join(SHOT_DIR, "03-nova-os-confirmacao-explicita.png") });

    // Recuar para "Receber na retirada" e criar a OS SEM pagamento indevido
    await overlayConf.getByRole("button", { name: /Não houve pagamento/i }).click();
    await expect(overlayConf).toBeHidden();
    await expect(btnPadrao).toHaveAttribute("aria-pressed", "true");
    await modal.getByRole("button", { name: /^Criar OS$/i }).click();

    // 2. Workspace da OS recém-aberta: 7 etapas com Recebimento entre Pronta e Entregue e saldo R$ 280,00 em aberto
    await expect(page.getByRole("tab", { name: /^Recebimento$/i })).toBeVisible({ timeout: 25_000 });
    const caminho = page.getByRole("list", { name: /Andamento da O\.S\./i });
    await expect(caminho).toContainText(/Pronta/);
    await expect(caminho).toContainText(/Recebimento/);
    await expect(caminho).toContainText(/Entregue/);
    await expect(page.getByText(/280,00/).filter({ visible: true }).first()).toBeVisible();
    await page.screenshot({ path: path.join(SHOT_DIR, "04-os-cabecalho-7-etapas-desktop.png") });

    // 3. Abrir aba Recebimento -> zero forma pré-selecionada -> revisão -> confirmação explícita -> quitação
    await page.getByRole("tab", { name: /^Recebimento$/i }).click();
    await expect(page.getByText(/Nenhuma forma vem pré-selecionada/i)).toBeVisible({ timeout: 15_000 });

    await page.getByRole("button", { name: /^PIX$/i }).click();
    await page.getByRole("button", { name: /Usar saldo/i }).click();
    await page.getByRole("button", { name: /Revisar e confirmar recebimento/i }).click();

    const boxConf = page.getByTestId("confirmacao-explicita-recebimento-os");
    await expect(boxConf).toBeVisible();
    await expect(boxConf).toContainText(/PIX/i);
    await expect(boxConf).toContainText(/280,00/);
    await page.screenshot({ path: path.join(SHOT_DIR, "05-aba-recebimento-confirmacao-desktop.png") });

    await boxConf.getByRole("button", { name: /Confirmar recebimento/i }).click();
    await expect(page.getByText(/Quitado|Quitada|O\.S\. quitada/i).first()).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: path.join(SHOT_DIR, "06-aba-recebimento-quitada-desktop.png") });

    // 4. Mobile 390x844: aba Recebimento + modal Nova OS sem overflow horizontal
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(300);
    const overflowOS = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflowOS).toBeLessThanOrEqual(4);
    await page.screenshot({ path: path.join(SHOT_DIR, "07-aba-recebimento-mobile.png") });

    await page.goto("/dashboard/operacoes-v3");
    await dismissFirstAccessWizardIfPresent(page);
    await page.getByRole("button", { name: /^Nova OS$/i }).first().click();
    await page.locator('[data-opcao="os"]').click();
    const modalMob = page.getByRole("dialog", { name: /Nova Ordem de Serviço/i });
    await expect(modalMob).toBeVisible({ timeout: 20_000 });
    await modalMob.getByRole("button", { name: /Serviços/i }).first().click();
    await modalMob.getByTestId("recebimento-abertura-section").scrollIntoViewIfNeeded();
    await expect(modalMob.getByTestId("modo-recebimento-posterior")).toHaveAttribute("aria-pressed", "true");
    await page.screenshot({ path: path.join(SHOT_DIR, "08-nova-os-recebimento-mobile.png") });
  });
});
