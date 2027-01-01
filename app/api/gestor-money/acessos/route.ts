import { z } from "zod"
import { type AcessoPerfilError, concederAcessoPerfil, equipeDoPerfil, revogarAcessoPerfil } from "@/lib/gastos/membros"
import { exigirGestorMoneyHabilitado, respostaPrivadaJson } from "@/lib/gestor-money/server/auth-boundary"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const MENSAGENS: Record<string, string> = {
  nao_autenticado: "Entre de novo para continuar.",
  acesso_negado: "Só um administrador com acesso a este perfil pode mudar quem entra.",
  vinculo_loja_ausente: "Só um administrador desta loja pode mudar quem entra.",
  destinatario_sem_permissao: "O cargo desta pessoa não tem acesso ao Financeiro. Mude o cargo em Administração, Equipe.",
  destinatario_sem_vinculo_loja: "Esta pessoa não faz parte desta loja.",
  ultimo_membro: "É a última pessoa com acesso. Dê acesso a outra antes de tirar esta.",
}

function falha(e: unknown) {
  const { code = "", status = 503 } = e as Partial<AcessoPerfilError>
  return respostaPrivadaJson({ ok: false, code, error: MENSAGENS[code] ?? "Não foi possível concluir agora. Tente de novo." }, MENSAGENS[code] ? status : 503)
}

/** Equipe da loja e quem vê o perfil da empresa. */
export async function GET(req: Request) {
  const desligado = exigirGestorMoneyHabilitado()
  if (desligado) return desligado
  try { return respostaPrivadaJson({ ok: true, pessoas: await equipeDoPerfil(new URL(req.url).searchParams.get("storeId")) }) } catch (e) { return falha(e) }
}

const mudarSchema = z.object({ storeId: z.string().min(1).max(191), adminUserId: z.string().min(1).max(191), acesso: z.boolean() }).strict()

export async function POST(req: Request) {
  const desligado = exigirGestorMoneyHabilitado()
  if (desligado) return desligado
  const parsed = mudarSchema.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return respostaPrivadaJson({ ok: false, error: "Escolha uma pessoa da lista." }, 422)
  const { storeId, adminUserId, acesso } = parsed.data
  try {
    await (acesso ? concederAcessoPerfil : revogarAcessoPerfil)({ storeId, adminUserId })
    return respostaPrivadaJson({ ok: true, pessoas: await equipeDoPerfil(storeId).catch(() => []) })
  } catch (e) { return falha(e) }
}
