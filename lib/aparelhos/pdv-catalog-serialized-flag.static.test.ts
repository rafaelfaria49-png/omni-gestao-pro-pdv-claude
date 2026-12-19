/**
 * HOTFIX PDV-APARELHO-IMEI-VENDA-001 — o marcador `serializedDevice` precisa chegar ao catálogo
 * de TODA superfície de PDV.
 *
 * Incidente (2026-12-19, loja-1): os dois primeiros aparelhos por IMEI entraram no carrinho como
 * item genérico na Venda Completa e no PDV Assistência, porque o catálogo de cada tela é montado à
 * mão a partir do inventário e descartava `serializedDevice`. Sem o marcador, a Venda Completa não
 * abre a escolha da unidade e os layouts sem venda de aparelho não bloqueiam — o servidor recusava
 * só na finalização (APARELHO_IMEI_OBRIGATORIO → LINHAS_VENDA_INVALIDAS), com nada gravado.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { mergePdvCatalogWithInventory } from "@/lib/pdv-catalog"

const MARCADOR = "...(inv.serializedDevice ? { serializedDevice: true } : {}),"

const SUPERFICIES = [
  // Vende aparelho: o marcador abre o diálogo da unidade pelo IMEI.
  "components/dashboard/vendas/venda-completa-enterprise.tsx",
  // Assistência: o marcador faz a linha entrar como aparelho sem IMEI (pendência + aviso).
  "components/dashboard/vendas/pdv-assistencia-enterprise.tsx",
  // Não vendem aparelho: o marcador aciona o bloqueio explícito (APARELHO_FORA_DO_FLUXO).
  "components/dashboard/vendas/pdv-supermercado.tsx",
  "components/dashboard/vendas/pdv-venda-completa-enterprise.tsx",
]

describe("catálogo do PDV preserva o modelo serializado (aparelho por IMEI)", () => {
  it.each(SUPERFICIES)("%s projeta serializedDevice do inventário", (file) => {
    const src = readFileSync(join(process.cwd(), file), "utf8")
    expect(src).toContain(MARCADOR)
  })

  it("o merge compartilhado (PDV Clássico/Black) mantém o marcador", () => {
    const [p] = mergePdvCatalogWithInventory([], [
      { id: "m1", name: "SAMSUNG A07 128 GB — Seminovo/Usado", stock: 1, cost: 0, price: 550, category: "Celulares", serializedDevice: true },
    ])
    expect(p?.serializedDevice).toBe(true)
  })
})
