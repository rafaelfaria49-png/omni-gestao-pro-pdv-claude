/**
 * Devolução/troca de aparelho por IMEI — caminhos LEGADOS seguem bloqueados.
 *
 * O caminho canônico (`POST /api/ops/trocas` → `registrarTroca`) já devolve o aparelho pela unidade
 * física exata (garantia `devolvida`, unidade `devolvido`, sem crédito de estoque). Os caminhos legados
 * — `registrarDevolucao` local-first do terminal e a rota `/api/ops/devolucao` — continuam recusando
 * linha de aparelho: `registrarDevolucao` grava estoque e crédito locais e só depois sincroniza, então
 * a recusa precisa vir ANTES de qualquer mutação local. No núcleo, linha de aparelho SEM unidade
 * identificada (`deviceSale` sem `aparelhoId`) segue fail-closed com o mesmo código.
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { APARELHO_REVERSAO_NAO_INTEGRADA } from "./sale-reversal"

const store = readFileSync(join(process.cwd(), "lib/operations-store.tsx"), "utf8")
const fn = (() => {
  const a = store.indexOf("const registrarDevolucao = useCallback")
  const b = store.indexOf("const devolucaoId = nextDevolucaoId", a)
  expect(a).toBeGreaterThan(0)
  expect(b).toBeGreaterThan(a)
  return store.slice(a, b)
})()

describe("devolução de aparelho nos caminhos legados (terminal local-first)", () => {
  it("o terminal legado recusa linha com deviceSale usando a mesma mensagem da rota legada", () => {
    expect(fn).toContain("if (saleLine.deviceSale) return { ok: false, reason: APARELHO_REVERSAO_NAO_INTEGRADA.message }")
    expect(store).toContain(`import { APARELHO_REVERSAO_NAO_INTEGRADA } from "@/lib/aparelhos/sale-reversal"`)
    expect(APARELHO_REVERSAO_NAO_INTEGRADA.message).toMatch(/Devolução e correção de itens de aparelho ainda não estão integradas/)
    // P3: a recusa continua (mesmo código) e diz o caminho canônico disponível.
    expect(APARELHO_REVERSAO_NAO_INTEGRADA.code).toBe("APARELHO_DEVOLUCAO_NAO_INTEGRADA")
    expect(APARELHO_REVERSAO_NAO_INTEGRADA.message).toContain("Próximo passo: para devolver ou trocar o aparelho, use PDV → Troca / Devolução (F8)")
  })
  it("a recusa vem antes de mexer no estoque e no crédito locais", () => {
    const guard = fn.indexOf("if (saleLine.deviceSale)")
    expect(guard).toBeGreaterThan(0)
    expect(guard).toBeLessThan(fn.indexOf("inv.stock += req.quantity"))
    expect(guard).toBeLessThan(fn.indexOf("creditIssued +="))
  })
  it("a tela de troca não faz efeito local: tudo vai ao caminho canônico do servidor; o núcleo recusa aparelho sem unidade identificada", () => {
    // OMNI-PDV-TROCAS-…-P1-001: troca e devolução usam o mesmo `POST /api/ops/trocas`
    // (uma recusa cobre todos os modos) e nunca o `registrarDevolucao` local-first.
    const ui = readFileSync(join(process.cwd(), "components/dashboard/vendas/trocas-devolucao.tsx"), "utf8")
    expect(ui).not.toMatch(/registrarDevolucao\(/)
    expect(ui).toContain("enviarTroca(")
    const nucleo = readFileSync(join(process.cwd(), "lib/pdv/trocas/troca-disponibilidade.ts"), "utf8")
    expect(nucleo).toContain('code: "APARELHO_REVERSAO_NAO_INTEGRADA"')
  })
})
