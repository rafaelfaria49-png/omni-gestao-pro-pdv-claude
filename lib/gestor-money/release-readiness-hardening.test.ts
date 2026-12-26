import { afterEach, describe, expect, it, vi } from "vitest"
import { processarMensagem } from "@/lib/gestor-money-assistente/motor"
import { LOJA_CENTRO, montarCenario, USUARIO_A } from "@/lib/gestor-money-assistente/cenario-teste"

vi.mock("server-only", () => ({}))
vi.mock("@/lib/auth/guard-enterprise", () => ({
  requireEnterpriseSession: vi.fn(async () => ({ ok: false, status: 401, error: "Não autenticado" })),
}))
vi.mock("@/lib/prisma", () => ({ prisma: {} }))

describe("Release readiness hardening — P1/P2 regressões", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it("P1-2/P2-1: rotas de escrita e multimodal respondem 404 antes de parsear body quando desligadas", async () => {
    vi.stubEnv("GESTOR_MONEY_ENABLED", "")
    vi.stubEnv("GESTOR_MONEY_WHATSAPP_GESTAO", "")

    const [
      multimodal,
      documentos,
      vinculo,
      operacoes,
      movimentacoes,
      contas,
      categorias,
      cartoes,
      webhook,
    ] = await Promise.all([
      import("@/app/api/gestor-money/assistente/multimodal/route"),
      import("@/app/api/gestor-money/documentos/route"),
      import("@/app/api/gestor-money/documentos/[documentoId]/vinculo/route"),
      import("@/app/api/gestor-money/operacoes/route"),
      import("@/app/api/gestor-money/movimentacoes/route"),
      import("@/app/api/gestor-money/contas/route"),
      import("@/app/api/gestor-money/categorias/route"),
      import("@/app/api/gestor-money/cartoes/route"),
      import("@/app/api/gestor-money/whatsapp/webhook/route"),
    ])

    const invalido = () =>
      new Request("http://localhost/test", {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: "not-valid-body",
      })

    expect((await multimodal.POST(invalido())).status).toBe(404)
    expect((await documentos.POST(invalido())).status).toBe(404)
    expect((await vinculo.POST(invalido(), { params: Promise.resolve({ documentoId: "doc-1" }) })).status).toBe(404)
    expect((await operacoes.POST(invalido())).status).toBe(404)
    expect((await movimentacoes.POST(invalido())).status).toBe(404)
    expect((await contas.POST(invalido())).status).toBe(404)
    expect((await contas.PATCH(invalido())).status).toBe(404)
    expect((await categorias.POST(invalido())).status).toBe(404)
    expect((await categorias.PATCH(invalido())).status).toBe(404)
    expect((await cartoes.POST(invalido())).status).toBe(404)
    expect((await cartoes.PATCH(invalido())).status).toBe(404)
    expect((await webhook.POST(invalido())).status).toBe(404)
  })

  it("P2-4: conversa web com perfil único EMPRESA recusa transferência para conta pessoal com mensagem explícita", async () => {
    const c = montarCenario({ perfisA: [LOJA_CENTRO] })
    const r = await processarMensagem(
      USUARIO_A,
      {
        mensagemId: "web-xdom-1",
        conversaId: LOJA_CENTRO.ref.perfilId,
        canal: "WEB_MULTIMODAL",
        recebidaEm: "2026-11-28T12:00:00.000Z",
        conteudo: { tipo: "TEXTO", texto: "Transferi 500 do PagBank para a minha conta pessoal" },
      },
      { ...c.deps, exigirTokenConfirmacao: true }
    )
    expect(r.codigo).toBe("transferencia_entre_dominios_nao_suportada")
    expect(r.mensagens.join(" ")).toContain("mesmo perfil")
  })
})
