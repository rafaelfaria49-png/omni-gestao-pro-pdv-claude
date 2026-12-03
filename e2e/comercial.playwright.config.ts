import { defineConfig, devices } from "@playwright/test"
import type { ComercialOptions } from "./comercial/fixtures"

/**
 * E2E autenticado da Evolução Comercial Enterprise. Só pelo runner isolado
 * (`scripts/comercial/run-comercial-e2e.mjs`): build de produção + PG descartável.
 *
 * Projetos: desktop-light roda TODOS os fluxos (@full + @visual); os outros três (desktop-dark,
 * mobile-light, mobile-dark) rodam só a passada leve @visual (render, sem rolagem horizontal,
 * controles visíveis/contrastantes, sem erro de console) e dependem do desktop-light porque
 * leem os dados que ele criou pela aplicação.
 * Tema: chave `omni-studio-dual-theme` (classic = claro, black = escuro) via init script.
 */
const baseURL = process.env.COMERCIAL_E2E_BASE_URL
if (!baseURL) throw new Error("Execute pelo runner isolado (COMERCIAL_E2E_BASE_URL ausente).")

const common = { baseURL }
const phone = { ...devices["Pixel 7"], browserName: "chromium" as const }

export default defineConfig<ComercialOptions>({
  testDir: "comercial",
  fullyParallel: false,
  forbidOnly: true,
  retries: 0,
  workers: 1,
  timeout: 300_000,
  expect: { timeout: 30_000 },
  reporter: [["list"], ["json", { outputFile: "../test-results/comercial-e2e/report.json" }]],
  outputDir: "../test-results/comercial-e2e/artifacts",
  use: {
    ...common,
    serviceWorkers: "block",
    navigationTimeout: 60_000,
    actionTimeout: 30_000,
    screenshot: "only-on-failure",
    trace: "off",
    locale: "pt-BR",
    timezoneId: "America/Sao_Paulo",
  },
  projects: [
    {
      name: "desktop-light",
      grep: /@full|@visual/,
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 1000 }, colorScheme: "light", theme: "light", mobile: false },
    },
    {
      name: "desktop-dark",
      grep: /@visual/,
      dependencies: ["desktop-light"],
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 1000 }, colorScheme: "dark", theme: "dark", mobile: false },
    },
    {
      name: "mobile-light",
      grep: /@visual/,
      dependencies: ["desktop-light"],
      use: { ...phone, colorScheme: "light", theme: "light", mobile: true },
    },
    {
      name: "mobile-dark",
      grep: /@visual/,
      dependencies: ["desktop-light"],
      use: { ...phone, colorScheme: "dark", theme: "dark", mobile: true },
    },
  ],
})
