// C6 · FASE 3 — as 19 propostas de garantia (pendentes de revisão jurídica) não podem chegar à
// emissão real. Guarda estática: só a vitrine de Configurações (leitura) pode importá-las.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { GARANTIA_PROPOSTAS_CDC_19_V3 } from "./garantia-propostas-cdc";

const RAIZ = process.cwd();
const PASTAS = ["app", "lib", "components"];
const PERMITIDOS = new Set([
  "components/configuracoes-v3/features/settings/sections/OrdensServicoSection.tsx",
  "lib/operacoes-v3/garantia-propostas-cdc.ts",
]);

function arquivos(dir: string, out: string[] = []): string[] {
  for (const nome of readdirSync(dir)) {
    if (nome === "node_modules" || nome.startsWith(".")) continue;
    const p = join(dir, nome);
    if (statSync(p).isDirectory()) arquivos(p, out);
    else if (/\.(ts|tsx)$/.test(nome) && !/\.test\.tsx?$/.test(nome)) out.push(p);
  }
  return out;
}

describe("propostas de garantia CDC — isolamento da emissão real", () => {
  it("nenhum módulo de produção, além da vitrine de Configurações, importa as propostas", () => {
    const importadores = PASTAS.flatMap((d) => arquivos(join(RAIZ, d)))
      .filter((f) => /garantia-propostas-cdc/.test(readFileSync(f, "utf8")))
      .map((f) => relative(RAIZ, f).split(sep).join("/"))
      .filter((f) => !PERMITIDOS.has(f));
    expect(importadores).toEqual([]);
  }, 120_000); // varre app/lib/components: lento sob a suíte completa

  it("todas seguem marcadas como pendentes de revisão jurídica", () => {
    expect(GARANTIA_PROPOSTAS_CDC_19_V3.every((p) => p.pendenteRevisaoJuridica === true)).toBe(true);
  });
});
