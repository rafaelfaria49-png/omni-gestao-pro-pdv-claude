import { z } from "zod"
import { prisma } from "@/lib/prisma"
import {
  calcularPreviaVinculacaoPiloto,
  vincularPilotoComercial,
  vinculacaoPilotoPermitidaNoAmbiente,
} from "@/lib/saas/plataforma/acoes"
import { atestarBancoLaboratorio } from "@/lib/saas/cadastro/laboratorio"
import { calcularIpHashRequisicao, lerCorpoJson, schemaMotivoConfirmacao, tratarErroPlataforma, validarIdEntidade } from "@/lib/saas/plataforma/http"
import { exigirOperadorPlataforma, respostaJsonPlataforma } from "@/lib/saas/plataforma/rbac"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const schemaVincularPiloto = z
  .object({
    storeId: z.string().trim().min(2).max(64),
    contatoEmail: z.string().trim().email("Informe um e-mail de contato válido.").max(160),
    contatoWhatsapp: z
      .string()
      .trim()
      .regex(/^[\d\s()+-]{10,20}$/, "Informe um WhatsApp válido com DDD.")
      .refine((v) => v.replace(/\D/g, "").length >= 10, "Informe ao menos 10 dígitos no WhatsApp."),
    cortesiaAte: z.string().datetime({ offset: true }).optional().nullable(),
    confirmacaoImpacto: z.boolean().default(false),
    ...schemaMotivoConfirmacao,
  })
  .strict()

export async function GET(req: Request) {
  const gate = await exigirOperadorPlataforma(req, "admin_comercial")
  if (!gate.ok) return gate.resposta

  const url = new URL(req.url)
  const storeIdParam = url.searchParams.get("storeId")
  const permitidoNoAmbiente = vinculacaoPilotoPermitidaNoAmbiente() && (await atestarBancoLaboratorio(prisma))

  try {
    if (!storeIdParam) {
      // Lista apenas lojas elegíveis sem organização, excluindo lojas legadas protegidas (loja-1, loja-2).
      const lojas = await prisma.store.findMany({
        where: {
          organizationId: null,
          id: { notIn: ["loja-1", "loja-2"] },
        },
        select: { id: true, name: true, profile: true },
        orderBy: { name: "asc" },
        take: 50,
      })
      return respostaJsonPlataforma({
        ok: true,
        permitidoNoAmbiente,
        lojasElegiveis: lojas.map((l) => ({ storeId: l.id, nome: l.name, ramo: l.profile || "Comércio" })),
      })
    }

    const storeId = validarIdEntidade(storeIdParam)
    if (!storeId) {
      return respostaJsonPlataforma({ ok: false, codigo: "ID_INVALIDO", error: "Identificador de loja inválido." }, 400)
    }
    if (storeId === "loja-1" || storeId === "loja-2") {
      return respostaJsonPlataforma(
        {
          ok: false,
          codigo: "LOJA_LEGADA_PROTEGIDA",
          error: "Lojas legadas protegidas (RafaCell/loja-1/loja-2) não podem ser vinculadas automaticamente.",
        },
        403,
      )
    }
    const previa = await calcularPreviaVinculacaoPiloto(prisma, storeId)
    return respostaJsonPlataforma({ ok: true, permitidoNoAmbiente, previa })
  } catch (erro) {
    return tratarErroPlataforma(erro)
  }
}

export async function POST(req: Request) {
  const gate = await exigirOperadorPlataforma(req, "admin_comercial")
  if (!gate.ok) return gate.resposta

  const body = await lerCorpoJson(req, schemaVincularPiloto)
  if (!body.ok) return body.resposta

  const storeId = validarIdEntidade(body.data.storeId)
  if (!storeId) {
    return respostaJsonPlataforma({ ok: false, codigo: "ID_INVALIDO", error: "Identificador de loja inválido." }, 400)
  }

  try {
    const resultado = await vincularPilotoComercial(
      prisma,
      {
        storeId,
        contatoEmail: body.data.contatoEmail,
        contatoWhatsapp: body.data.contatoWhatsapp,
        cortesiaAte: body.data.cortesiaAte ? new Date(body.data.cortesiaAte) : null,
        confirmacaoImpacto: body.data.confirmacaoImpacto,
        motivo: body.data.motivo,
        ipHash: calcularIpHashRequisicao(req),
      },
      gate.operador,
    )
    return respostaJsonPlataforma({ ok: true, resultado }, 201)
  } catch (erro) {
    return tratarErroPlataforma(erro)
  }
}
