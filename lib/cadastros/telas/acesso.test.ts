/** Tabela de telas — quem consulta, quem altera e quem vê custo, com a sessão real das actions. */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { legacyAccessFixture } from "@/lib/auth/test-access-fixture"
import { REGRA_SUGERIDA } from "./regra"

const h = vi.hoisted(() => ({
  auth: vi.fn(),
  config: vi.fn(), modelos: vi.fn(), transacao: vi.fn(),
  produto: vi.fn(), fotos: vi.fn(), enviar: vi.fn(),
}))
vi.mock("@/auth", () => ({ auth: h.auth }))
vi.mock("@/lib/auth/session-entitlement", () => ({ getSessionEntitlement: async () => ({ ok: true }) }))
vi.mock("@/lib/prisma", () => ({
  prisma: {
    adminUser: { findUnique: vi.fn() },
    telasConfigLoja: { findUnique: h.config }, telaPrecoModelo: { findMany: h.modelos }, $transaction: h.transacao,
    produto: { findFirst: h.produto }, productMedia: { findMany: h.fotos },
  },
}))
vi.mock("@/lib/whatsapp/whatsapp-service", () => ({
  sendCloudApiMediaAndRecord: h.enviar, sendCloudApiTemplateAndRecord: vi.fn(), sendCloudApiTextAndRecord: vi.fn(),
}))

import { listarTelas, removerTelaModelo, salvarRegraTelas, salvarTelaModelo } from "@/app/actions/telas-precos"
import { enviarFotoProdutoAction } from "@/app/actions/whatsapp"

const entrar = (role: string, loja = "loja-a") => h.auth.mockResolvedValue({
  user: { ...legacyAccessFixture({ role, storeAccess: "restricted", allowedStoreIds: [loja] }), id: "u1", name: "U", email: "u@x.com", role, storeAccess: "restricted", allowedStoreIds: [loja] },
  expires: new Date(Date.now() + 3_600_000).toISOString(),
})

beforeEach(() => {
  vi.clearAllMocks()
  h.config.mockResolvedValue({ regra: REGRA_SUGERIDA, version: 1 })
  h.modelos.mockResolvedValue([{ id: "m1", marca: "Samsung", modelo: "Galaxy A54", opcoes: { entrada: { custoCentavos: 11100 } }, version: 1, updatedAt: new Date() }])
  h.transacao.mockResolvedValue({ ok: true, value: { id: "m1" } })
})

describe("tabela de telas · acesso", () => {
  it.each(["VENDEDOR", "TECNICO"])("%s consulta o preço, sem custo, e não altera nada", async (role) => {
    entrar(role)
    const r = await listarTelas("loja-a")
    expect(r).toMatchObject({ ok: true, value: { podeEditar: false, regra: null, modelos: [{ custos: null, opcoes: [{ precoCentavos: 31100 }] }] } })
    expect(JSON.stringify(r)).not.toMatch(/11100|sobra|faixas/)
    expect((await salvarTelaModelo("loja-a", { marca: "", modelo: "X1", opcoes: { top: { custoCentavos: 100 } } })).ok).toBe(false)
    expect((await salvarRegraTelas("loja-a", { config: REGRA_SUGERIDA, version: 1 })).ok).toBe(false)
    expect((await removerTelaModelo("loja-a", { id: "m1", version: 1 })).ok).toBe(false)
    expect(h.transacao).not.toHaveBeenCalled()
  })
  it.each(["ADMIN", "GERENTE"])("%s vê o custo e altera", async (role) => {
    entrar(role)
    expect(await listarTelas("loja-a")).toMatchObject({ ok: true, value: { podeEditar: true, modelos: [{ custos: { entrada: { custoCentavos: 11100 } } }] } })
    expect((await salvarTelaModelo("loja-a", { marca: "", modelo: "X1", opcoes: { top: { custoCentavos: 100 } } })).ok).toBe(true)
  })
  it("sem sessão, sem loja ou em outra loja: nada é lido", async () => {
    h.auth.mockResolvedValue(null)
    expect((await listarTelas("loja-a")).ok).toBe(false)
    entrar("ADMIN")
    expect((await listarTelas("loja-b")).ok).toBe(false)
    expect((await listarTelas("")).ok).toBe(false)
    expect(h.config).not.toHaveBeenCalled()
  })
  it("banco sem a tabela responde com aviso claro, sem derrubar a tela", async () => {
    entrar("ADMIN")
    h.config.mockRejectedValue(Object.assign(new Error("x"), { code: "P2021" }))
    expect(await listarTelas("loja-a")).toEqual({ ok: false, message: "A tabela de telas ainda não foi instalada neste sistema." })
  })
})

describe("foto do produto no WhatsApp", () => {
  const pedido = { storeId: "loja-a", conversationId: "c1", productId: "p1" }
  it("foto e preço saem do cadastro da loja", async () => {
    entrar("VENDEDOR")
    h.produto.mockResolvedValue({ id: "p1", name: "Capinha A54", price: 39.9 })
    h.fotos.mockResolvedValue([{ id: "f", url: "https://fotos.exemplo/capa.jpg", isPrimary: true, type: "image", createdAt: new Date() }])
    h.enviar.mockResolvedValue({ message: { id: "msg" } })
    expect(await enviarFotoProdutoAction(pedido)).toEqual({ ok: true, messageId: "msg" })
    expect(h.produto.mock.calls[0][0].where).toEqual({ id: "p1", storeId: "loja-a", active: true })
    const [loja, conversa, envio] = h.enviar.mock.calls[0]
    expect([loja, conversa, envio.link]).toEqual(["loja-a", "c1", "https://fotos.exemplo/capa.jpg"])
    expect(envio.caption.replace(/\u00a0/g, " ")).toBe("Capinha A54\nR$ 39,90")
  })
  it("produto de outra loja, sem foto, ou pessoa sem WhatsApp: nada é enviado", async () => {
    entrar("VENDEDOR")
    h.produto.mockResolvedValue(null)
    expect((await enviarFotoProdutoAction(pedido)).ok).toBe(false)
    h.produto.mockResolvedValue({ id: "p1", name: "Capinha A54", price: 39.9 }); h.fotos.mockResolvedValue([])
    expect((await enviarFotoProdutoAction(pedido)).ok).toBe(false)
    entrar("TECNICO")
    expect((await enviarFotoProdutoAction(pedido)).ok).toBe(false)
    expect(h.enviar).not.toHaveBeenCalled()
  })
})
