/**
 * WhatsApp HUB · de quem é a mensagem que chegou (com ou sem telefone). Sempre dentro de uma loja.
 */
import { prisma } from "@/lib/prisma"
import { chaveSemTelefone, contatoSemTelefone } from "@/lib/whatsapp/contato-id"

export type Remetente = {
  /** Só dígitos; "" quando a Meta não mandou. */
  telefone: string
  /** Código da pessoa na Meta; "" quando não veio. */
  bsuid: string
  nome?: string
  /** O nome do perfil troca o que está gravado. Sem isso, só preenche quem ainda não tem nome. */
  trocarNome?: boolean
}

const NOME_SEM_TELEFONE = "Cliente do WhatsApp"
const nomeProvisorio = (telefone: string) => (telefone ? `WhatsApp ${telefone}` : NOME_SEM_TELEFONE)

/**
 * Acha ou cria o contato. Quem já era conhecido pelo código e agora mostrou o telefone continua sendo a mesma
 * pessoa: as conversas vão para o contato com telefone. `null` = a Meta não disse quem é.
 */
export async function contatoDoRemetente(storeId: string, r: Remetente): Promise<{ id: string } | null> {
  if (!r.telefone && !r.bsuid) return null
  const chave = r.telefone || chaveSemTelefone(r.bsuid)
  const campos = { id: true, phoneDigits: true, displayName: true, waExternalId: true } as const
  const conhecidos = await prisma.whatsAppContact.findMany({
    where: { storeId, OR: [{ phoneDigits: chave }, ...(r.bsuid ? [{ waExternalId: r.bsuid }] : [])] },
    select: campos,
    orderBy: { createdAt: "asc" },
  })
  const pelaChave = conhecidos.find((c) => c.phoneDigits === chave)
  const soCodigo = conhecidos.find((c) => contatoSemTelefone(c.phoneDigits))
  const contato = r.telefone ? pelaChave ?? soCodigo : conhecidos.find((c) => !contatoSemTelefone(c.phoneDigits)) ?? pelaChave

  if (!contato) {
    return prisma.whatsAppContact.upsert({
      where: { whatsapp_contact_store_phone: { storeId, phoneDigits: chave } },
      create: { storeId, phoneDigits: chave, displayName: r.nome || nomeProvisorio(r.telefone), waExternalId: r.bsuid || r.telefone },
      update: {},
      select: { id: true },
    })
  }

  const provisorio = !contato.displayName || contato.displayName === nomeProvisorio(contato.phoneDigits) || contato.displayName === NOME_SEM_TELEFONE
  const mudou = {
    ...(r.telefone && contato.phoneDigits !== r.telefone ? { phoneDigits: r.telefone } : {}),
    ...(r.bsuid && contato.waExternalId !== r.bsuid ? { waExternalId: r.bsuid } : {}),
    ...(r.nome && r.nome !== contato.displayName && (r.trocarNome || provisorio) ? { displayName: r.nome } : {}),
  }
  const repetido = r.telefone && soCodigo && soCodigo.id !== contato.id ? soCodigo : null
  await prisma.$transaction(async (tx) => {
    if (repetido) {
      await tx.whatsAppConversation.updateMany({ where: { storeId, contactId: repetido.id }, data: { contactId: contato.id } })
      await tx.whatsAppContact.delete({ where: { id: repetido.id } })
    }
    if (Object.keys(mudou).length) await tx.whatsAppContact.update({ where: { id: contato.id }, data: mudou })
  })
  return { id: contato.id }
}
