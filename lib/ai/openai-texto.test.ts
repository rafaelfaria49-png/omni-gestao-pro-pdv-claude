import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("@/lib/prisma", () => ({
  prisma: {
    whatsAppAiSetting: { findUnique: async () => null },
    whatsAppConversation: {
      findFirst: async () => ({ contact: { displayName: "Cliente", phoneDigits: "5514991110001" }, messages: [], clienteId: null, humanMode: false, status: "open", unreadCount: 0 }),
    },
  },
}))

import { AI_MODELS_MOSAIC } from "@/lib/ai-models-list"
import { mestreModelPolicy, pickMestreModel } from "@/lib/ai-model-policy"
import { processarTextoFinanceiro } from "@/lib/ai/processar-texto-financeiro"
import { interpretarTextoProduto } from "@/lib/cadastros/natural-text/interpretar"
import { escreverDescricao } from "@/lib/cadastros/produto-ficha/descricao-ia"
import { isPremiumMestreModel } from "@/lib/ia-mestre/credit-costs"
import { classifyProductFiscal, extractProductFormFromTranscript, suggestNcmFromProductName } from "@/lib/product-ncm-fiscal-ai"
import { extractProductMetadataFromTranscript } from "@/lib/product-voice-metadata-openai"
import { transcribeAudioBuffer } from "@/lib/transcribe-openai"
import { analyzeProductImageFromDataUrl } from "@/lib/vision-product-openai"
import { analyzeWhatsAppConversation } from "@/lib/whatsapp/ai-conversation-analysis"
import { composeMestreUserMessage } from "@/services/ai-mestre-reply"
import { IA_MESTRE_UI_MODEL_IDS } from "@/components/ia-mestre/ModelSelect"

type Corpo = {
  model: string
  reasoning_effort?: string
  reasoning?: { effort: string }
  temperature?: number
  max_tokens?: number
  max_completion_tokens?: number
  response_format?: { type: string; json_schema: { strict: boolean; schema: { required: string[]; properties: object; additionalProperties: boolean } } }
  messages: Array<{ role: string; content: unknown }>
}

const pedidos: Array<{ url: string; body: unknown }> = []
let resposta: unknown = {}

beforeEach(() => {
  pedidos.length = 0
  for (const nome of ["OPENROUTER_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY", "GEMINI_API_KEY", "GOOGLE_AI_API_KEY", "OPENAI_FINANCE_MODEL", "OPENAI_FALLBACK_MODEL"])
    vi.stubEnv(nome, "")
  vi.stubEnv("OPENAI_API_KEY", "sk-teste")
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    pedidos.push({ url, body: init.body })
    const conteudo = typeof resposta === "string" ? resposta : JSON.stringify(resposta)
    return new Response(JSON.stringify({ text: "capinha por trinta", choices: [{ message: { content: conteudo } }] }))
  }))
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

const corpo = () => JSON.parse(String(pedidos.at(-1)!.body)) as Corpo

describe("chamadas de texto e foto à OpenAI", () => {
  const casos: Array<[string, () => Promise<unknown>, unknown]> = [
    ["NCM pelo nome", () => suggestNcmFromProductName("Película"), { ncm: "39199090", descricao: "Película" }],
    ["classificação fiscal", () => classifyProductFiscal({ nome: "Película", categoria: "acessorio" }), { ncm: "39199090", cest: "", cfop: "5102", origemMercadoria: "0", observacao: "" }],
    ["cadastro falado", () => extractProductFormFromTranscript("película por trinta"), { nome: "Película", categoria: "acessorio", preco_custo: null, preco_venda: 30, quantidade_estoque: null, ncm: null }],
    ["preço falado", () => extractProductMetadataFromTranscript("vender por trinta"), { preco_custo: null, preco_venda: 30, quantidade_estoque: null }],
    ["descrição do produto", () => escreverDescricao({ nome: "Película" }), { descricao: "Película para celular." }],
    ["texto livre do cadastro", () => interpretarTextoProduto("película 3D por 39,90"), { nome: "Película 3D", marca: null, categoria: null, descricao: null, preco: 39.9, custo: null, estoque: null, fornecedor: null, sku: null, ean: null, garantia_dias: null }],
    ["foto do produto", () => analyzeProductImageFromDataUrl("data:image/png;base64,AAAA"), { nome: "Película", categoria: "acessorio", ncm: "39199090", descricaoVenda: "Película." }],
    ["análise da conversa do WhatsApp", () => analyzeWhatsAppConversation("loja-teste", "conversa-teste", { force: true }), { resumoOperacional: "Quer preço.", intencao: "preço", tomEmocional: "neutro", prioridade: "media", risco: "nenhum relevante", oportunidade: "orçamento", proximaMelhorAcao: "Responder", sugestaoResposta: "Olá!", confianca: 80, motivo: "Pergunta clara" }],
  ]

  it.each(casos)("%s: modelo novo, formato fechado e sem os ajustes que ele recusa", async (_nome, chamar, devolve) => {
    resposta = devolve
    await chamar()
    const c = corpo()
    expect(pedidos.at(-1)!.url).toBe("https://api.openai.com/v1/chat/completions")
    expect(c).toMatchObject({ model: "gpt-6-luna", reasoning_effort: "none", response_format: { type: "json_schema", json_schema: { strict: true } } })
    expect(c).not.toHaveProperty("temperature")
    expect(c).not.toHaveProperty("max_tokens")
    const esquema = c.response_format!.json_schema.schema
    expect(esquema.additionalProperties).toBe(false)
    expect(esquema.required).toEqual(Object.keys(esquema.properties))
    expect(esquema.required.toSorted()).toEqual(Object.keys(devolve as object).toSorted())
    // Todo campo do formato é explicado à IA na instrução.
    for (const campo of esquema.required) expect(String(c.messages[0].content)).toContain(`"${campo}"`)
  })

  it("lê o retorno de cada uso", async () => {
    resposta = casos[2][2]
    expect(await extractProductFormFromTranscript("película por trinta")).toMatchObject({ nome: "Película", categoria: "acessorio", preco_venda: 30 })
    resposta = casos[6][2]
    expect(await analyzeProductImageFromDataUrl("data:image/png;base64,AAAA")).toMatchObject({ nome: "Película", ncm: "39199090" })
  })

  it("texto financeiro continua aceitando o modelo da variável do servidor", async () => {
    resposta = { valor: 50, categoria: "Combustível", fornecedor: "Posto", formaPagamento: "pix", tipo: "SAIDA" }
    expect(await processarTextoFinanceiro("gastei 50 no posto")).toMatchObject({ valor: 50, tipo: "SAIDA" })
    expect(corpo()).toMatchObject({ model: "gpt-6-luna", reasoning_effort: "none", max_completion_tokens: 220 })
    expect(corpo()).not.toHaveProperty("temperature")
    vi.stubEnv("OPENAI_FINANCE_MODEL", "outro-modelo")
    await processarTextoFinanceiro("gastei 50 no posto")
    expect(corpo().model).toBe("outro-modelo")
  })
})

it("voz usa o modelo novo de transcrição", async () => {
  expect(await transcribeAudioBuffer(Buffer.from("audio"), "audio.webm", "audio/webm")).toBe("capinha por trinta")
  expect(pedidos.at(-1)!.url).toBe("https://api.openai.com/v1/audio/transcriptions")
  expect((pedidos.at(-1)!.body as FormData).get("model")).toBe("gpt-transcribe")
})

describe("IA Mestre: só o modelo muda", () => {
  const responder = (model: string) => composeMestreUserMessage("oi", { kind: "general" } as never, "bronze", [], model)

  it("sem OpenRouter, responde pela OpenAI com o modelo novo", async () => {
    resposta = "Olá!"
    expect(await responder("openrouter/auto")).toMatchObject({ message: "Olá!", meta: { backend: "openai" } })
    expect(corpo()).toMatchObject({ model: "gpt-6-luna", reasoning_effort: "none", max_completion_tokens: 800 })
    expect(corpo()).not.toHaveProperty("temperature")
  })

  it("pelo OpenRouter, só a família GPT-6 recebe o aviso de não gastar o limite pensando", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "sk-or-teste")
    resposta = "Olá!"
    await responder("openai/gpt-6-luna")
    expect(corpo()).toMatchObject({ model: "openai/gpt-6-luna", reasoning: { effort: "none" }, max_tokens: 800 })
    await responder("openrouter/auto")
    expect(corpo()).not.toHaveProperty("reasoning")
  })

  it("listas: o plano básico cai no modelo novo, o custo em créditos é o mesmo e a tela só oferece o que o servidor aceita", () => {
    expect(pickMestreModel({ plano: "bronze" })).toBe("openai/gpt-6-luna")
    expect(mestreModelPolicy("bronze").model).toBe("openai/gpt-6-luna")
    expect(isPremiumMestreModel("openai/gpt-6-luna")).toBe(false)
    expect(isPremiumMestreModel("openai/gpt-6-sol")).toBe(true)
    const aceitos = AI_MODELS_MOSAIC.map((m) => m.id)
    for (const id of IA_MESTRE_UI_MODEL_IDS) expect(aceitos).toContain(id)
    // Conversa antiga guardada com um modelo desligado volta para o automático.
    expect(pickMestreModel({ plano: "ouro", storedModel: "openai/gpt-4o" })).toBe("openrouter/auto")
  })
})
