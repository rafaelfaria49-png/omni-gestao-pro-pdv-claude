/**
 * Lado navegador do motor de automação (sem Prisma, sem I/O de servidor).
 *
 * Separado de `automation-engine.ts` (server) para que `lib/operations-store.tsx`
 * não leve o Prisma Client ao bundle público (INFRA-OMNI-LINUX-RELEASE-004).
 * Comportamento idêntico ao anterior.
 */
import { subscribeAllEvents } from "@/lib/events/event-bus"
import { ASSISTEC_LOJA_HEADER } from "@/lib/assistec-headers"

let clientStarted = false

/**
 * Inicializa o motor no runtime do navegador (PDV, etc.).
 *
 * IMPORTANTE: `handleEvent` usa Prisma (Node.js-only) e NÃO pode rodar no browser.
 * Os demais eventos seguem via POST para a API route `/api/automation/handle-event`
 * que executa o processamento server-side.
 *
 * CORREÇÃO-01: `venda_finalizada` NÃO é postado daqui. A automação definitiva
 * desse evento nasce server-side no ponto create-vs-replay de `venda-persist`
 * (V1/V2) — um POST por aba causaria N automações reais para a MESMA
 * confirmação (duas abas, retry, reload). O `emitEvent("venda_finalizada")`
 * continua existindo como NOTIFICAÇÃO LOCAL DE UI (ex.: refresh do arquivo de
 * vendas) — só não dispara mais POST/automação.
 */
export function initAutomationEngineClient(): void {
  if (clientStarted) return
  clientStarted = true
  subscribeAllEvents((event, payload) => {
    if (event === "venda_finalizada") return
    const storeId = (payload.storeId || "").trim()
    if (!storeId) {
      console.warn("[automation-engine] evento ignorado: payload.storeId ausente", event)
      return
    }
    void fetch("/api/automation/handle-event", {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        [ASSISTEC_LOJA_HEADER]: storeId,
      },
      body: JSON.stringify({ event, payload: { ...payload, storeId } }),
    }).catch((e) => console.error("[automation-engine] fetch failed:", e))
  })
}

