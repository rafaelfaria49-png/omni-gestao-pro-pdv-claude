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

test.describe("Operações V3 — Orçamento Rápido Premium (SERVIÇO → OPÇÕES)", () => {
  test("fluxo completo: preço único → alternativas sem duplicidade, Troca de tela (350/420/500) + Troca de bateria (200) → 550/620/700, lucro por opção, bloqueio de incompletos, PDF, histórico, aprovação sem entrada e conversão em OS", async ({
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
    await expect(modal.getByText(/Etapa 1 de 5/i)).toHaveCount(0);
    await expect(modal.getByRole("button", { name: /sem garantia/i })).toHaveCount(0);

    // 2. Cliente novo rápido + Aparelho
    await modal.getByRole("button", { name: /Novo rápido/i }).click();
    await modal.locator("#orc-cli-nome").fill("Cliente Orçamento E2E");
    await modal.locator("#orc-cli-tel").fill("(11) 99999-4321");
    await modal.locator("#orc-ap-marca").fill("Apple");
    await modal.locator("#orc-ap-modelo").fill("iPhone 15");
    await modal.locator("#orc-defeito").fill("Tela trincada e bateria fraca");

    // 3. Serviço 1 começa em Preço único → preencher e alternar para Oferecer alternativas (reaproveita sem duplicar!)
    const bloco0 = modal.getByTestId("servico-bloco-0");
    await bloco0.getByLabel(/Nome do serviço/i).fill("Troca de tela");
    await bloco0.getByLabel(/Qualidade \/ especificação/i).fill("Incell");
    await bloco0.getByLabel(/Preço final de Troca de tela/i).fill("350");

    // Trocar para Oferecer alternativas: reaproveita "Incell" + R$ 350 na Opção 1 sem cobrança fixa duplicada
    await bloco0.getByRole("button", { name: /Oferecer alternativas/i }).click();
    const op0 = modal.getByTestId("servico-bloco-0-opcao-0");
    const op1 = modal.getByTestId("servico-bloco-0-opcao-1");
    await expect(op0.getByLabel(/Nome da opção/i)).toHaveValue("Incell");

    // Com Opção 2 vazia, prévia NÃO mostra "*Opção*" nem R$ 0,00, e salvar bloqueia proposta incompleta
    await expect(modal.getByText(/\*Opção\*/)).toHaveCount(0);
    await modal.getByRole("button", { name: /Salvar e abrir envio/i }).click();
    await expect(modal.getByRole("alert")).toContainText(/nome da opção 2/i);

    // Preencher Opção 2 (Premium R$ 420) e adicionar Opção 3 (Original R$ 500, garantia 180d)
    await op1.getByLabel(/Nome da opção/i).fill("Premium");
    await op1.getByLabel(/Preço final da opção 2/i).fill("420");
    page.once("dialog", async (dialog) => {
      expect(dialog.message()).toContain("Incell");
      await dialog.dismiss();
    });
    await bloco0.getByRole("button", { name: /^Preço único$/i }).click();
    await expect(op1.getByLabel(/Nome da opção/i)).toHaveValue("Premium");
    page.once("dialog", async (dialog) => { await dialog.accept(); });
    await bloco0.getByRole("button", { name: /^Preço único$/i }).click();
    await expect(op1).toHaveCount(0);
    await expect(bloco0.getByLabel(/Qualidade \/ especificação/i)).toHaveValue("Incell");
    await bloco0.getByRole("button", { name: /Oferecer alternativas/i }).click();
    await op1.getByLabel(/Nome da opção/i).fill("Premium");
    await op1.getByLabel(/Preço final da opção 2/i).fill("420");
    await bloco0.getByRole("button", { name: /Adicionar opção \(2\/4\)/i }).click();
    const op2 = modal.getByTestId("servico-bloco-0-opcao-2");
    await op2.getByLabel(/Nome da opção/i).fill("Original");
    await op2.getByLabel(/Preço final da opção 3/i).fill("500");
    await op2.getByRole("button", { name: "180d", exact: true }).click();

    // Expandir custos internos (recolhidos por padrão) e validar lucro bruto por opção + aviso de custo faltante
    await bloco0.getByRole("button", { name: /Custos internos e lucro/i }).click();
    await bloco0.getByLabel("Custo interno de Incell").fill("150");
    await bloco0.getByLabel("Custo interno de Original").fill("250");
    await expect(op0.getByText(/Lucro bruto est\.:\s*R\$\s*200,00/)).toBeVisible();
    await expect(op1.getByText(/Custo não preenchido/)).toBeVisible();
    await expect(op2.getByText(/Lucro bruto est\.:\s*R\$\s*250,00/)).toBeVisible();

    // 4. Adicionar 2º serviço independente: Troca de bateria (Preço único, Premium R$ 200)
    await modal.getByRole("button", { name: /Adicionar serviço/i }).click();
    const bloco1 = modal.getByTestId("servico-bloco-1");
    await bloco1.getByLabel(/Nome do serviço/i).fill("Troca de bateria");
    await bloco1.getByLabel(/Qualidade \/ especificação/i).fill("Premium");
    await bloco1.getByLabel(/Preço final de Troca de bateria/i).fill("200");
    await bloco1.getByRole("button", { name: "2 horas", exact: true }).click();

    // 5. Validar combinações exatas na prévia (550 / 620 / 700 — ZERO cobrança duplicada!)
    const previaAside = modal.locator("aside");
    await expect(previaAside).toContainText("Incell + Troca de bateria (Premium): *R$ 550,00*");
    await expect(previaAside).toContainText("Premium + Troca de bateria (Premium): *R$ 620,00*");
    await expect(previaAside).toContainText("Original + Troca de bateria (Premium): *R$ 700,00*");
    await expect(previaAside).toContainText(/550,00.*700,00/);
    await expect(previaAside).not.toContainText("*Opção*");
    await expect(previaAside).not.toContainText("1.470");

    // 6. Testar desconto geral (recolhido por padrão) e restaurar para 0
    await modal.getByRole("button", { name: /Desconto geral/i }).click();
    await modal.getByLabel(/Desconto geral em reais/i).fill("50");
    await expect(previaAside).toContainText(/500,00.*650,00/);
    await modal.getByLabel(/Desconto geral em reais/i).fill("0");
    await expect(previaAside).toContainText(/550,00.*700,00/);

    await page.screenshot({ path: path.join(SHOT_DIR, "01-modal-novo-orcamento-desktop.png"), fullPage: false });

    // 7. Salvar → abre aba Orçamentos + Drawer dedicado
    await modal.getByRole("button", { name: /Salvar e abrir envio/i }).click();
    const drawer = page.getByRole("dialog", { name: /Orçamento OS-/i });
    await expect(drawer).toBeVisible({ timeout: 30_000 });
    await expect(drawer.getByText("Rascunho", { exact: true }).first()).toBeVisible();
    await expect(drawer).toContainText(/550,00.*700,00/);

    await page.screenshot({ path: path.join(SHOT_DIR, "02-drawer-rascunho-desktop.png"), fullPage: false });

    // 8. Copiar texto NÃO muda status para Enviado
    await drawer.getByRole("button", { name: /Copiar texto/i }).click();
    await expect(drawer.getByText("Rascunho", { exact: true }).first()).toBeVisible();

    // 9. Confirmação explícita muda status para Enviado
    await drawer.getByRole("button", { name: /Confirmar envio \(WhatsApp\)/i }).click();
    await expect(drawer.getByText("Enviado", { exact: true }).first()).toBeVisible({ timeout: 20_000 });

    // 10. Baixar PDF retorna 200 application/pdf
    const pdfHref = await drawer.getByRole("link", { name: /Baixar PDF/i }).getAttribute("href");
    expect(pdfHref).toBeTruthy();
    const pdfRes = await page.request.get(pdfHref!);
    expect(pdfRes.status()).toBe(200);
    expect(pdfRes.headers()["content-type"]).toContain("application/pdf");

    // 11. Editar orçamento enviado preserva versão anterior no Histórico
    await drawer.getByRole("button", { name: /^Editar$/i }).click();
    const editModal = page.getByRole("dialog", { name: /Editar orçamento/i });
    await expect(editModal.getByText(/versão anterior ficará preservada/i)).toBeVisible();
    await editModal.getByLabel(/Preço final de Troca de bateria/i).fill("220");
    await editModal.getByRole("button", { name: /Salvar nova versão/i }).click();

    await expect(drawer.getByRole("button", { name: /Histórico \(/i })).toBeVisible({ timeout: 20_000 });
    await drawer.getByRole("button", { name: /Histórico \(/i }).click();
    await expect(drawer.getByText("v2", { exact: true }).first()).toBeVisible();
    await page.screenshot({ path: path.join(SHOT_DIR, "03-drawer-historico-desktop.png"), fullPage: false });

    // 12. Voltar para Proposta, escolher opção Original (500 + 220 = 720) e aprovar SEM entrada física
    await drawer.getByRole("button", { name: /Proposta & Envio/i }).click();
    await drawer.getByRole("button", { name: /Escolher/i }).nth(2).click();
    await expect(drawer.getByText("Escolhida", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
    await expect(drawer).toContainText("720,00");
    await drawer.getByRole("button", { name: /Registrar aprovação/i }).click();
    await expect(drawer.getByText("Aprovado", { exact: true }).first()).toBeVisible({ timeout: 20_000 });

    // 13. Capturar Central de Orçamentos desktop
    await drawer.getByRole("button", { name: /Fechar detalhes do orçamento/i }).click();
    await page.screenshot({ path: path.join(SHOT_DIR, "04-central-orcamentos-desktop.png"), fullPage: false });

    // 14. Duplicar orçamento (abre modal pré-preenchido com os 2 cartões de serviço)
    await page.getByRole("button", { name: /Duplicar OS-/i }).first().click();
    const dupModal = page.getByRole("dialog", { name: /Duplicar orçamento/i });
    await expect(dupModal).toBeVisible({ timeout: 20_000 });
    await expect(dupModal.getByText(/novo rascunho/i)).toBeVisible();
    await expect(dupModal.getByTestId("servico-bloco-0").getByLabel(/Nome do serviço/i)).toHaveValue("Troca de tela");
    await expect(dupModal.getByTestId("servico-bloco-1").getByLabel(/Nome do serviço/i)).toHaveValue("Troca de bateria");
    await dupModal.getByRole("button", { name: /Fechar/i }).first().click();

    // 15. Converter em OS (ação separada, abre o mesmo registro na aba Entrada sem duplicar)
    await page.getByRole("button", { name: /Ver \/ Enviar/i }).first().click();
    await expect(drawer).toBeVisible({ timeout: 20_000 });
    await drawer.getByRole("button", { name: /Converter em OS/i }).click();
    const convModal = page.getByRole("dialog", { name: /Converter em Ordem de Serviço/i });
    await expect(convModal).toBeVisible({ timeout: 20_000 });
    await page.screenshot({ path: path.join(SHOT_DIR, "07-modal-converter-os-desktop.png"), fullPage: false });
    await convModal.getByRole("button", { name: /Confirmar conversão em OS/i }).click();
    await expect(page.getByRole("button", { name: /Entrada/i }).first()).toBeVisible({ timeout: 25_000 });
    await page.screenshot({ path: path.join(SHOT_DIR, "08-os-convertida-entrada-desktop.png"), fullPage: false });

    // 16. Mobile (390×844): Central + Modal Formulário + Modal Prévia do cliente
    await page.getByRole("button", { name: /Fila de O\.S\./i }).click();
    await page.locator('nav[aria-label="Operações"]').getByRole("button", { name: /^Orçamentos$/i }).click();
    await expect(page.getByRole("heading", { name: /^Orçamentos$/i })).toBeVisible({ timeout: 20_000 });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(SHOT_DIR, "05-central-orcamentos-mobile.png"), fullPage: false });
    await page.getByRole("button", { name: /^Novo orçamento$/i }).click();
    const mobileModal = page.getByRole("dialog", { name: /Novo orçamento/i });
    await expect(mobileModal).toBeVisible();
    await mobileModal.getByTestId("servico-bloco-0").getByLabel(/Nome do serviço/i).fill("Troca de tela");
    await mobileModal.getByTestId("servico-bloco-0").getByLabel(/Preço final de Troca de tela/i).fill("450");
    await page.screenshot({ path: path.join(SHOT_DIR, "06-modal-novo-orcamento-mobile.png"), fullPage: false });
    await mobileModal.getByRole("button", { name: /Prévia do cliente/i }).click();
    await expect(mobileModal.locator("aside")).toContainText("Troca de tela");
    await page.screenshot({ path: path.join(SHOT_DIR, "06b-modal-previa-mobile.png"), fullPage: false });
  });
});
