import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { readFileSync } from "node:fs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const tsPaths = (JSON.parse(readFileSync(resolve(root, "tsconfig.json"), "utf8")).compilerOptions?.paths ?? {}) as Record<string, string[]>;
const aliasesExatos = Object.fromEntries(
  Object.entries(tsPaths)
    .filter(([k, v]) => !k.includes("*") && v[0])
    .map(([k, v]) => [k, resolve(root, v[0]!)]),
);

export default defineConfig({
  resolve: {
    alias: {
      ...aliasesExatos,
      "@": root,
      "server-only": resolve(root, "test/server-only.ts"),
    },
  },
  test: {
    environment: "jsdom",
    include: ["test/ops-v3-recebimento-seguro-p0/*.test.tsx"],
    exclude: ["node_modules/**", ".next/**", "generated/**", "e2e/**"],
    testTimeout: 15_000,
    css: false,
  },
});
