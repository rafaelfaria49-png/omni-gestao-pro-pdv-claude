import { defineConfig, devices } from "@playwright/test"
if (!process.env.SAAS_E2E_BASE_URL) throw new Error("Use scripts/saas/run-cadastro-e2e.mjs")
export default defineConfig({
  testDir: "saas-cadastro", fullyParallel: false, workers: 1, retries: 0, forbidOnly: true,
  timeout: 180_000, expect: { timeout: 25_000 },
  reporter: [["list"], ["json", { outputFile: "../test-results/saas-cadastro/report.json" }]],
  outputDir: "../test-results/saas-cadastro/artifacts",
  use: { baseURL: process.env.SAAS_E2E_BASE_URL, serviceWorkers: "block", trace: "off", screenshot: "off", video: "off", locale: "pt-BR", navigationTimeout: 60_000 },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1280, height: 900 } } }],
})
