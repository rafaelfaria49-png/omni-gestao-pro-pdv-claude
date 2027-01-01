import type { PrismaClient } from "@/generated/prisma"
import { remetentePermitido, telefoneCanonico } from "@/lib/gestor-money-assistente/whatsapp/remetentes"

type Db = Pick<PrismaClient, "perfilMembro" | "gmAssistDesafio" | "gmAssistVinculo">
/** Quem pediu o código há pouco ainda recebe "código vencido" em vez de silêncio. */
const JANELA_PEDIDO_MS = 24 * 60 * 60_000

/** Alguma destas pessoas tem acesso ao perfil de uma loja com o assistente do WhatsApp liberado? */
export async function pessoaComWhatsAppLiberado(db: Pick<Db, "perfilMembro">, userIds: string[]): Promise<boolean> {
  if (!userIds.length) return false
  return Boolean(await db.perfilMembro.findFirst({ select: { id: true }, where: { adminUserId: { in: userIds }, revogadoEm: null,
    perfil: { ativo: true, store: { gmLiberacao: { ativo: true, whatsapp: true } } } } }))
}

/**
 * Telefone que pode falar com o assistente: o da lista do servidor, ou o de quem pediu o código na própria conta
 * (ou já está vinculado) e é de uma loja liberada. Qualquer outro é descartado antes de gravar.
 */
export async function telefoneLiberado(db: Db, env: Record<string, string | undefined>, telefone: string, agora = new Date()): Promise<boolean> {
  if (remetentePermitido(env, telefone)) return true
  const telefoneE164 = telefoneCanonico(telefone)
  const [vinculo, pedidos] = await Promise.all([
    db.gmAssistVinculo.findUnique({ where: { ativoTelefone: telefoneE164 }, select: { adminUserId: true } }),
    db.gmAssistDesafio.findMany({ where: { telefoneE164, criadoEm: { gt: new Date(agora.getTime() - JANELA_PEDIDO_MS) } }, select: { adminUserId: true }, take: 20 }),
  ])
  return pessoaComWhatsAppLiberado(db, [...new Set([...(vinculo ? [vinculo.adminUserId] : []), ...pedidos.map(p => p.adminUserId)])])
}
