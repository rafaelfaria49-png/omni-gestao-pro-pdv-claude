import "server-only"
import { z } from "zod"
import { OperacaoAssinaturaRecusada } from "@/lib/saas/assinatura-admin"
import { ORIGEM_SEM_PROXY_CONFIAVEL, ipDaRequisicao } from "@/lib/saas/cadastro/http"
import { AcaoPlataformaRecusada, MOTIVO_MAX, MOTIVO_MIN } from "@/lib/saas/plataforma/acoes"
import { respostaJsonPlataforma } from "@/lib/saas/plataforma/rbac"
import { hmacIdentificador, segredoAplicacao } from "@/lib/saas/tokens"

/**
 * Helpers HTTP compartilhados pelas rotas `/api/platform/saas/*` (OMNI-SAAS-004B §3, §8, §11).
 *
 * Garantias:
 * - Validação estrita (`.strict()`) impede mass assignment e descarta tentativas de enviar `role`/`papel`.
 * - IDs de rota validados com allowlist curta.
 * - Mapeamento explícito de erros sem vazamento de stack, SQL ou dados sensíveis.
 * - Toda resposta sai com `Cache-Control: no-store, no-cache, must-revalidate, private` e `Vary: Cookie`.
 */

const ID_SEGURO = /^[A-Za-z0-9_-]{2,64}$/

export function validarIdEntidade(id: string | undefined | null): string | null {
  const limpo = (id ?? "").trim()
  return ID_SEGURO.test(limpo) ? limpo : null
}

export const schemaMotivoConfirmacao = {
  motivo: z
    .string()
    .trim()
    .min(MOTIVO_MIN, `Informe um motivo com pelo menos ${MOTIVO_MIN} caracteres.`)
    .max(MOTIVO_MAX, `O motivo deve ter no máximo ${MOTIVO_MAX} caracteres.`),
  confirmacao: z.literal(true, {
    errorMap: () => ({ message: "Confirmação explícita obrigatória para executar esta ação." }),
  }),
}

export const schemaVersaoEsperada = z
  .number()
  .int("Versão esperada inválida.")
  .min(0, "Versão esperada inválida.")

export function calcularIpHashRequisicao(req: Request): string | null {
  // Mesma regra do limite por origem: sem proxy confiável (ou X-Forwarded-For forjável no
  // self-host) não há IP para registrar.
  const ip = ipDaRequisicao(req.headers)
  if (ip === ORIGEM_SEM_PROXY_CONFIAVEL || ip === "desconhecido") return null
  const segredo = segredoAplicacao()
  if (!segredo) return null
  return hmacIdentificador(segredo, "platform-audit-ip", ip)
}

export async function lerCorpoJson<T extends z.ZodTypeAny>(
  req: Request,
  schema: T,
): Promise<{ ok: true; data: z.infer<T> } | { ok: false; resposta: ReturnType<typeof respostaJsonPlataforma> }> {
  const ct = (req.headers.get("content-type") ?? "").toLowerCase()
  if (ct && !ct.includes("application/json")) {
    return {
      ok: false,
      resposta: respostaJsonPlataforma(
        { ok: false, codigo: "CONTENT_TYPE_INVALIDO", error: "Envie o corpo com Content-Type: application/json." },
        415,
      ),
    }
  }
  let bruto: unknown
  try {
    bruto = await req.json()
  } catch {
    return {
      ok: false,
      resposta: respostaJsonPlataforma(
        { ok: false, codigo: "JSON_INVALIDO", error: "Corpo JSON malformado." },
        400,
      ),
    }
  }

  const parsed = schema.safeParse(bruto)
  if (!parsed.success) {
    const primeira = parsed.error.issues[0]
    return {
      ok: false,
      resposta: respostaJsonPlataforma(
        {
          ok: false,
          codigo: "DADOS_INVALIDOS",
          error: primeira?.message ?? "Parâmetros inválidos.",
          detalhes: parsed.error.issues.slice(0, 6).map((i) => ({
            campo: i.path.join(".") || "corpo",
            mensagem: i.message,
          })),
        },
        422,
      ),
    }
  }
  return { ok: true, data: parsed.data }
}

const CODIGO_ASSINATURA_PARA_STATUS: Record<string, 404 | 409 | 422> = {
  ASSINATURA_INEXISTENTE: 404,
  ATOR_OBRIGATORIO: 422,
  MOTIVO_OBRIGATORIO: 422,
  DATA_INVALIDA: 422,
  DIAS_INVALIDOS: 422,
  PRECO_INVALIDO: 422,
  DESCONTO_INVALIDO: 422,
  DESCONTO_EXCEDE_MINIMO: 422,
  CONFLITO_VERSAO: 409,
  JA_SUSPENSA: 409,
  NAO_SUSPENSA: 409,
  SUSPENSA: 409,
  SEM_CORTESIA: 409,
  FORA_DO_TESTE: 409,
  SEM_TESTE: 409,
  TESTE_JA_CONTRATADO: 409,
  TETO_TESTE: 409,
  RECORRENCIA_ATIVA_NO_PROVEDOR: 409,
  OPERACAO_COBRANCA_EM_ANDAMENTO: 409,
  PLANO_INDISPONIVEL: 409,
}

export function tratarErroPlataforma(erro: unknown) {
  if (erro instanceof AcaoPlataformaRecusada) {
    return respostaJsonPlataforma({ ok: false, codigo: erro.codigo, error: erro.message }, erro.status)
  }
  if (erro instanceof OperacaoAssinaturaRecusada) {
    const status = CODIGO_ASSINATURA_PARA_STATUS[erro.codigo] ?? 409
    return respostaJsonPlataforma({ ok: false, codigo: erro.codigo, error: erro.message }, status)
  }
  const e = erro as { code?: string; message?: string } | null
  if (e?.code === "P1001" || e?.code === "P1002" || e?.code === "P2021" || e?.code === "P2022" || e?.code === "P2024") {
    return respostaJsonPlataforma(
      { ok: false, codigo: "BANCO_INDISPONIVEL", error: "Serviço de dados temporariamente indisponível." },
      503,
    )
  }
  if (e?.code === "P2002") {
    return respostaJsonPlataforma(
      { ok: false, codigo: "REGISTRO_DUPLICADO", error: "Registro conflitante já existente." },
      409,
    )
  }
  return respostaJsonPlataforma(
    { ok: false, codigo: "ERRO_INTERNO", error: "Não foi possível concluir a operação comercial." },
    500,
  )
}
