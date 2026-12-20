import { laboratorioPermitidoPorAmbiente } from "@/lib/saas/cadastro/disponibilidade"
import { ambienteDeploySaas } from "@/lib/saas/ambiente-deploy"
import { flagLigada } from "@/lib/saas/flags"

/**
 * Ambiente de cobrança da mensalidade — SAAS-003. Três ambientes ESTRITAMENTE separados:
 *
 *  · `laboratorio` — adaptador SINTÉTICO (nada sai da máquina). Exige o mesmo isolamento do
 *    laboratório do 001B: `SAAS_LABORATORIO_ID`, processo fora da Vercel, DATABASE_URL/DIRECT_URL
 *    loopback `saas_*` (itens 1–3) e, nas rotas que gravam, a atestação do banco (`laboratorio.ts`).
 *  · `sandbox` — Asaas Sandbox OFICIAL. Origem fixa `https://api-sandbox.asaas.com` (allowlist no
 *    código, sem override por variável ou por requisição); só chave de homologação (`$aact_hmlg_`);
 *    recusado em produção (`VERCEL_ENV=production` ou self-host AWS de produção/conflito).
 *  · `producao` — DESLIGADO PERMANENTEMENTE nesta etapa: `COBRANCA_PRODUCAO_LIBERADA` é um literal
 *    `false`. Nenhuma variável liga produção; isso exige mudança de código revisada (SAAS-006).
 *
 * Flags (valor ausente = desligado): `SAAS_COBRANCA=on` liga a cobrança; `SAAS_COBRANCA_AMBIENTE`
 * escolhe `laboratorio` | `sandbox`. O token do webhook (`ASAAS_WEBHOOK_TOKEN`, ≥ 32 caracteres) é
 * obrigatório em qualquer ambiente — sem ele o webhook falha fechado.
 */

type Env = Record<string, string | undefined>

export const COBRANCA_PRODUCAO_LIBERADA = false as const
/** Pix Automático só depois de homologado no Sandbox pelo Founder (R-P1-04). */
export const PIX_AUTOMATICO_HOMOLOGADO = false as const
/**
 * Checkout de cartão recorrente do Asaas: a documentação oficial NÃO diz se o cartão é cobrado na
 * conclusão do checkout ou só em `nextDueDate`. Até a homologação no Sandbox provar, o cartão no
 * Sandbox fica indisponível (o laboratório implementa o contrato para os testes).
 */
export const CARTAO_SANDBOX_HOMOLOGADO = false as const

export const ASAAS_SANDBOX_ORIGEM = "https://api-sandbox.asaas.com" as const
export const ASAAS_API_PREFIXO = "/v3" as const
export const TOKEN_WEBHOOK_MIN = 32

export type AmbienteCobranca =
  | { modo: "laboratorio"; webhookToken: string }
  | { modo: "sandbox"; webhookToken: string; apiKey: string }

export type MotivoCobrancaDesligada =
  | "flag_desligada"
  | "ambiente_ausente"
  | "producao_desligada"
  | "laboratorio_fora_de_ambiente_isolado"
  | "sandbox_em_producao"
  | "chave_sandbox_invalida"
  | "token_webhook_ausente"

export type ResolucaoAmbienteCobranca = { ok: true; ambiente: AmbienteCobranca } | { ok: false; motivo: MotivoCobrancaDesligada }

export function tokenWebhookValido(t: string | undefined): t is string {
  const v = (t ?? "").trim()
  return v.length >= TOKEN_WEBHOOK_MIN && v.length <= 256 && !/\s/.test(v)
}

export function resolverAmbienteCobranca(env: Env = process.env): ResolucaoAmbienteCobranca {
  if (!flagLigada(env.SAAS_COBRANCA)) return { ok: false, motivo: "flag_desligada" }
  const pedido = (env.SAAS_COBRANCA_AMBIENTE ?? "").trim().toLowerCase()
  if (pedido === "producao" || pedido === "production") {
    // Literal false: o ramo abaixo só existe para documentar onde a liberação entraria.
    if (!COBRANCA_PRODUCAO_LIBERADA) return { ok: false, motivo: "producao_desligada" }
  }
  const webhookToken = (env.ASAAS_WEBHOOK_TOKEN ?? "").trim()
  if (pedido === "laboratorio") {
    if (!laboratorioPermitidoPorAmbiente(env)) return { ok: false, motivo: "laboratorio_fora_de_ambiente_isolado" }
    if (!tokenWebhookValido(webhookToken)) return { ok: false, motivo: "token_webhook_ausente" }
    return { ok: true, ambiente: { modo: "laboratorio", webhookToken } }
  }
  if (pedido === "sandbox") {
    if (ambienteDeploySaas(env).producao) return { ok: false, motivo: "sandbox_em_producao" }
    const apiKey = (env.ASAAS_API_KEY ?? "").trim()
    if (!/^\$aact_hmlg_[A-Za-z0-9_+/=:.-]{10,400}$/.test(apiKey)) return { ok: false, motivo: "chave_sandbox_invalida" }
    if (!tokenWebhookValido(webhookToken)) return { ok: false, motivo: "token_webhook_ausente" }
    return { ok: true, ambiente: { modo: "sandbox", webhookToken, apiKey } }
  }
  return { ok: false, motivo: "ambiente_ausente" }
}

/** Rótulo honesto para a tela: nunca apresentar cobrança sintética/sandbox como real. */
export function rotuloAmbiente(modo: AmbienteCobranca["modo"]): { titulo: string; detalhe: string } {
  return modo === "laboratorio"
    ? { titulo: "Laboratório — cobrança sintética", detalhe: "Nenhum valor real é cobrado. Pagamentos aqui são simulados para teste." }
    : { titulo: "Sandbox Asaas — ambiente de testes", detalhe: "Nenhum valor real é cobrado. Use apenas dados e pagamentos de teste do Asaas." }
}
