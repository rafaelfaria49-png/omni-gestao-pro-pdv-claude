import { api, capabilitiesOf, closeDb, expect, login, RECURSOS_COMERCIAIS, setRecursos, STORE, STORE_OFF, test } from "./fixtures"

test.afterAll(closeDb)

// Ativa os recursos comerciais SÓ na loja de teste do banco descartável, pela mesma API do cartão
// "Ramo e recursos". A loja sem recursos (STORE_OFF) permanece como veio.
test("00 Ativação dos recursos comerciais pela API real de configurações @full", async ({ page }) => {
  await login(page, "dono")
  // Banco novo por execução: a loja começa SEM nenhum recurso comercial ligado (MANUAL_ONLY).
  expect(process.env.COMERCIAL_E2E_REUSE_DB === "1" || Object.keys((await capabilitiesOf(STORE))?.overrides ?? {}).length === 0).toBe(true)
  await setRecursos(page, Object.fromEntries(RECURSOS_COMERCIAIS.map((k) => [k, k === "sales.retroactive" ? { enabled: true, limiteDias: 30 } : true])))
  const depois = await capabilitiesOf(STORE)
  for (const k of RECURSOS_COMERCIAIS) expect(depois?.overrides?.[k], k).toBeTruthy()
  expect((await capabilitiesOf(STORE_OFF))?.overrides ?? {}).toEqual({})
  // Leitura de volta pela API pública de configurações (o que o cartão usa).
  const lido = await api(page, "GET", `/api/stores/${STORE}/settings`)
  expect(lido.status).toBe(200)
  expect(JSON.stringify(lido.json)).toContain("sales.tradeIn")
})
