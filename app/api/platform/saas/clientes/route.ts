import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { RAMOS_PROVISIONAMENTO } from "@/lib/auth/provision-core"
import type { AlertaConciliacao, FiltroClientesPlataforma, SituacaoComercial } from "@/components/platform/comercial/contratos"
import { criarClienteComercialManual } from "@/lib/saas/plataforma/acoes"
import { listarClientesComerciais } from "@/lib/saas/plataforma/consultas"
import { calcularIpHashRequisicao, lerCorpoJson, schemaMotivoConfirmacao, tratarErroPlataforma } from "@/lib/saas/plataforma/http"
import { exigirOperadorPlataforma, respostaJsonPlataforma } from "@/lib/saas/plataforma/rbac"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const SITUACOES = new Set<FiltroClientesPlataforma["situacao"]>([
  "todas",
  "trialing",
  "trial_expired",
  "pending_payment",
  "active",
  "past_due",
  "canceled",
  "suspended",
])
const ALERTAS = new Set<AlertaConciliacao | "todos">([
  "todos",
  "nenhum",
  "resultado_desconhecido",
  "divergencia_conciliacao",
])
const ORDENS = new Set<FiltroClientesPlataforma["ordenarPor"]>([
  "vencimento",
  "cadastradoEm",
  "empresa",
  "valorContratadoCentavos",
  "ultimaAtividadeEm",
])

const schemaCriarCliente = z
  .object({
    storeName: z.string().trim().min(2, "Informe o nome da empresa/loja.").max(120),
    name: z.string().trim().min(2, "Informe o nome do titular.").max(120),
    email: z.string().trim().email("Informe um e-mail válido.").max(160),
    whatsapp: z
      .string()
      .trim()
      .regex(/^[\d\s()+-]{10,20}$/, "Informe um WhatsApp válido com DDD.")
      .refine((v) => v.replace(/\D/g, "").length >= 10, "Informe ao menos 10 dígitos no WhatsApp."),
    documento: z.string().trim().max(24).optional().nullable(),
    branch: z.enum(RAMOS_PROVISIONAMENTO),
    ...schemaMotivoConfirmacao,
  })
  .strict()

export async function GET(req: Request) {
  const gate = await exigirOperadorPlataforma(req, "consulta")
  if (!gate.ok) return gate.resposta

  const url = new URL(req.url)
  const busca = (url.searchParams.get("busca") ?? "").slice(0, 120)
  const situacao = (url.searchParams.get("situacao") ?? "todas").trim() as SituacaoComercial | "todas"
  const alertaConciliacao = (url.searchParams.get("alertaConciliacao") ?? "todos").trim() as AlertaConciliacao | "todos"
  const ordenarPor = (url.searchParams.get("ordenarPor") ?? "vencimento").trim() as FiltroClientesPlataforma["ordenarPor"]
  const direcao = (url.searchParams.get("direcao") ?? "asc").trim() === "desc" ? "desc" : "asc"
  const pagina = Math.max(1, Math.min(10_000, Number.parseInt(url.searchParams.get("pagina") ?? "1", 10) || 1))
  const tamanhoRaw = url.searchParams.get("tamanhoPagina") ?? url.searchParams.get("porPagina") ?? "10"
  const tamanhoPagina = Math.max(1, Math.min(100, Number.parseInt(tamanhoRaw, 10) || 10))

  if (!SITUACOES.has(situacao)) {
    return respostaJsonPlataforma({ ok: false, codigo: "SITUACAO_INVALIDA", error: "Filtro de situação inválido." }, 422)
  }
  if (!ALERTAS.has(alertaConciliacao)) {
    return respostaJsonPlataforma({ ok: false, codigo: "ALERTA_INVALIDO", error: "Filtro de conciliação inválido." }, 422)
  }
  if (!ORDENS.has(ordenarPor)) {
    return respostaJsonPlataforma({ ok: false, codigo: "ORDENACAO_INVALIDA", error: "Campo de ordenação inválido." }, 422)
  }

  try {
    const resultado = await listarClientesComerciais(prisma, {
      busca,
      situacao,
      alertaConciliacao,
      ordenarPor,
      direcao,
      pagina,
      tamanhoPagina,
    })
    return respostaJsonPlataforma({ ok: true, ...resultado })
  } catch (erro) {
    return tratarErroPlataforma(erro)
  }
}

export async function POST(req: Request) {
  const gate = await exigirOperadorPlataforma(req, "admin_comercial")
  if (!gate.ok) return gate.resposta

  const body = await lerCorpoJson(req, schemaCriarCliente)
  if (!body.ok) return body.resposta

  try {
    const criado = await criarClienteComercialManual(
      prisma,
      { ...body.data, ipHash: calcularIpHashRequisicao(req) },
      gate.operador,
    )
    return respostaJsonPlataforma(
      {
        ok: true,
        cliente: {
          organizationId: criado.organizationId,
          storeId: criado.storeId,
          userId: criado.userId,
          status: criado.status,
          trialEndsAt: criado.trialEndsAt?.toISOString() ?? null,
          temporaryPassword: criado.temporaryPassword,
        },
      },
      201,
    )
  } catch (erro) {
    return tratarErroPlataforma(erro)
  }
}
