import { MODELO_TEXTO_E_FOTO } from "@/lib/gestor-money-assistente/modelos-ia"

/**
 * Ajustes comuns das chamadas de texto e foto à OpenAI fora do Gestor Money.
 * Este modelo não usa `temperature` nem `max_tokens` (use `max_completion_tokens`), e sem
 * `reasoning_effort: "none"` ele gasta o limite de resposta "pensando".
 */
export const OPENAI_TEXTO = { model: MODELO_TEXTO_E_FOTO, reasoning_effort: "none" } as const

/** Tipo de cada campo da resposta, em JSON Schema. */
export type CamposJson = Record<string, object>

export const TEXTO = { type: "string" }
export const TEXTO_OU_NULO = { type: ["string", "null"] }
export const NUMERO_OU_NULO = { type: ["number", "null"] }

/** Resposta em JSON com exatamente estes campos. Todos vêm sempre; o que pode faltar vem `null`. */
export function respostaEmJson(campos: CamposJson) {
  return {
    type: "json_schema",
    json_schema: {
      name: "resposta",
      strict: true,
      schema: { type: "object", additionalProperties: false, required: Object.keys(campos), properties: campos },
    },
  } as const
}
