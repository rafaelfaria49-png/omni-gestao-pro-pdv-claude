import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { dismissFirstAccessWizardIfPresent } from "../helpers";

const SHOT_DIR = path.join(
  process.cwd(),
  "docs",
  "ai-execution",
  "_evidence",
  "OMNI-OPERACOES-ORCAMENTO-RAPIDO-PREMIUM-001",
);

test.describe("Operações V3 — Orçamento Rápido Premium", () => {
  test("fluxo completo: modal dedicado, garantia legal, alternativas sem somar, cópia sem confirmar envio, confirmação manual, PDF, edição com histórico, duplicação, aprovação sem entrada e conversão em OS", async ({
    page,
  }) => {
    mkdirSync(SHOT_DIR, { recursive: true });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/dashboard/operacoes-v3");
    await dismissFirstAccessWizardIfPresent(page);

    // 1. Verificar seletor: Nova OS abre wizard de 5 etapas; Orçamento abre modal enxuto dedicado.
    const btnNovaOS = page.getByRole("button", { name: /^Nova OS$/i }).first();
    await expect(btnNovaOS).toBeEnabled({ timeout: 25_000 });
    await btnNovaOS.click();
    await page.locator('[data-opcao="os"]').click();
    await expect(page.getByText(/Etapa 1 de 5/i)).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: /Fechar/i }).first().click();

    await btnNovaOS.click();
    await page.locator('[data-opcao="orcamento"]').click();

    const modal = page.getByRole("dialog", { name: /Novo orçamento/i });
    await expect(modal).toBeVisible({ timeout: 20_000 });
    // Garante que NÃO é o modal de 5 etapas da Nova OS
    await expect(modal.getByText(/Etapa 1 de 5/i)).toHaveCount(0);
    // Garante que NÃO existe opção "Sem garantia"
    await expect(modal.getByRole("button", { name: /sem garantia/i })).toHaveCount(0);

    // Preencher cliente novo rápido (Nome + WhatsApp apenas)
    await modal.getByRole("button", { name: /Novo rápido/i }).click();
    await modal.locator("#orc-cli-nome").fill("Cliente Orçamento E2E");
    await modal.locator("#orc-cli-tel").fill("(11) 99999-4321");

    // Aparelho
    await modal.locator("#orc-ap-marca").fill("Apple");
    await modal.locator("#orc-ap-modelo").fill("iPhone 13");
    await modal.locator("#orc-defeito").fill("Tela trincada após queda");

    // Serviço complementar (R$ 50)
    await modal.getByPlaceholder("Ex.: Troca de tela, Troca de bateria").first().fill("Limpeza conector");
    await modal.getByLabel("Valor do serviço 1").fill("50");
    await modal.getByRole("button", { name: "2 horas" }).first().click();

    // Grupo de alternativas (Incell R$ 250 vs Original R$ 550) — não somam entre si!
    await modal.getByRole("button", { name: /Oferecer opções/i }).click();
    await modal.getByPlaceholder("Ex.: Escolha a qualidade da tela").fill("Escolha a tela");
    await modal.getByPlaceholder(/Opção 1/i).fill("Tela Incell");
    await modal.getByLabel("Valor da opção 1").fill("250");
    await modal.getByPlaceholder(/Opção 2/i).fill("Tela Original");
    await modal.getByLabel("Valor da opção 2").fill("550");

    // Prévia ao vivo mostra faixa R$ 300,00 a R$ 600,00 (NUNCA R$ 850,00)
    await expect(modal.getByText(/300,00.*600,00/).first()).toBeVisible();
    await expect(modal.getByText(/850,00/)).toHaveCount(0);

    await page.screenshot({ path: path.join(SHOT_DIR, "01-modal-novo-orcamento-desktop.png"), fullPage: false });

    // Salvar → abre aba Orçamentos + Drawer dedicado (não o cockpit de 6 abas!)
    await modal.getByRole("button", { name: /Salvar e abrir envio/i }).click();
    const drawer = page.getByRole("dialog", { name: /Orçamento OS-/i });
    await expect(drawer).toBeVisible({ timeout: 30_000 });
    await expect(drawer.getByText("Rascunho", { exact: true }).first()).toBeVisible();

    await page.screenshot({ path: path.join(SHOT_DIR, "02-drawer-rascunho-desktop.png"), fullPage: false });

    // Copiar texto NÃO muda status automaticamente para Enviado
    await drawer.getByRole("button", { name: /Copiar texto/i }).click();
    await expect(drawer.getByText("Rascunho", { exact: true }).first()).toBeVisible();

    // Confirmação explícita muda status para Enviado
    await drawer.getByRole("button", { name: /Confirmar envio \(WhatsApp\)/i }).click();
    await expect(drawer.getByText("Enviado", { exact: true }).first()).toBeVisible({ timeout: 20_000 });

    // Baixar PDF retorna 200 application/pdf
    const pdfHref = await drawer.getByRole("link", { name: /Baixar PDF/i }).getAttribute("href");
    expect(pdfHref).toBeTruthy();
    const pdfRes = await page.request.get(pdfHref!);
    expect(pdfRes.status()).toBe(200);
    expect(pdfRes.headers()["content-type"]).toContain("application/pdf");

    // Editar orçamento enviado preserva versão anterior no Histórico
    await drawer.getByRole("button", { name: /^Editar$/i }).click();
    const editModal = page.getByRole("dialog", { name: /Editar orçamento/i });
    await expect(editModal.getByText(/versão anterior ficará preservada/i)).toBeVisible();
    await editModal.getByLabel("Valor do serviço 1").fill("70");
    await editModal.getByRole("button", { name: /Salvar nova versão/i }).click();

    await expect(drawer.getByRole("button", { name: /Histórico \(/i })).toBeVisible({ timeout: 20_000 });
    await drawer.getByRole("button", { name: /Histórico \(/i }).click();
    await expect(drawer.getByText("v2", { exact: true }).first()).toBeVisible();
    await page.screenshot({ path: path.join(SHOT_DIR, "03-drawer-historico-desktop.png"), fullPage: false });

    // Voltar para Proposta, escolher opção Original e aprovar SEM entrada física
    await drawer.getByRole("button", { name: /Proposta & Envio/i }).click();
    await drawer.getByRole("button", { name: /Escolher/i }).nth(1).click();
    await expect(drawer.getByText("Escolhida", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
    await drawer.getByRole("button", { name: /Registrar aprovação/i }).click();
    await expect(drawer.getByText("Aprovado", { exact: true }).first()).toBeVisible({ timeout: 20_000 });

    // Capturar tela principal da aba Orçamentos (com drawer fechado)
    await drawer.getByRole("button", { name: /Fechar detalhes do orçamento/i }).click();
    await page.screenshot({ path: path.join(SHOT_DIR, "04-central-orcamentos-desktop.png"), fullPage: false });

    // Duplicar orçamento (abre modal pré-preenchido como novo rascunho)
    await page.getByRole("button", { name: /Duplicar OS-/i }).first().click();
    const dupModal = page.getByRole("dialog", { name: /Duplicar orçamento/i });
    await expect(dupModal).toBeVisible({ timeout: 20_000 });
    await expect(dupModal.getByText(/novo rascunho/i)).toBeVisible();
    await dupModal.getByRole("button", { name: /Fechar/i }).first().click();

    // Converter em OS (ação separada, abre o mesmo registro na aba Entrada sem duplicar)
    await page.getByRole("button", { name: /Ver \/ Enviar/i }).first().click();
    await expect(drawer).toBeVisible({ timeout: 20_000 });
    await drawer.getByRole("button", { name: /Converter em OS/i }).click();
    const convModal = page.getByRole("dialog", { name: /Converter em Ordem de Serviço/i });
    await expect(convModal).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: path.join(SHOT_DIR, "07-modal-converter-os-desktop.png"), fullPage: false });
    await convModal.getByRole("button", { name: /Confirmar conversão em OS/i }).click();
    await expect(page.getByRole("button", { name: /Entrada/i }).first()).toBeVisible({ timeout: 25_000 });
    await page.screenshot({ path: path.join(SHOT_DIR, "08-os-convertida-entrada-desktop.png"), fullPage: false });

    // Voltar para Orçamentos para capturar mobile (390×844)
    await page.getByRole("button", { name: /Fila de O\.S\./i }).click();
    await page.locator('nav[aria-label="Operações"]').getByRole("button", { name: /^Orçamentos$/i }).click();
    await expect(page.getByRole("heading", { name: /^Orçamentos$/i })).toBeVisible({ timeout: 20_000 });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(SHOT_DIR, "05-central-orcamentos-mobile.png"), fullPage: false });
    await page.getByRole("button", { name: /^Novo orçamento$/i }).click();
    await expect(page.getByRole("dialog", { name: /Novo orçamento/i })).toBeVisible();
    await page.screenshot({ path: path.join(SHOT_DIR, "06-modal-novo-orcamento-mobile.png"), fullPage: false });
  });
});
