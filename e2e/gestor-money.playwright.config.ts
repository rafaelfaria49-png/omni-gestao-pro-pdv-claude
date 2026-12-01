import path from "node:path"
import { defineConfig, devices } from "@playwright/test"

const destino = new URL(process.env.GESTOR_MONEY_E2E_BASE_URL ?? "http://127.0.0.1:3015")
if (destino.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(destino.hostname)) {
  throw new Error("Playwright do Gestor Money exige um preview sintético em loopback.")
}

export default defineConfig({
  testDir: "./gestor-money",
  outputDir: path.join(__dirname, "..", "test-results", "gestor-money"),
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 30_000 },
  reporter: [["list"]],
  use: { baseURL: destino.origin, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 5"] } },
  ],
})
