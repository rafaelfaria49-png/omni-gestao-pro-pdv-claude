import "server-only"

import { prisma } from "@/lib/prisma"

export { buildLocalSuggestReply, detectIntentFromPreview } from "@/lib/whatsapp/ai-local-suggestion-text"
import { buildLocalSuggestReply, detectIntentFromPreview } from "@/lib/whatsapp/ai-local-suggestion-text"

export async function buildLocalWhatsAppSuggestion(
  storeId: string,
  conversationId: string
): Promise<string> {
  const conv = await prisma.whatsAppConversation.findFirst({
    where: { id: conversationId, storeId },
    include: { contact: { select: { displayName: true } } },
  })
  if (!conv) throw new Error("Conversa não encontrada nesta loja")

  const preview = conv.lastMessagePreview ?? ""
  const intent = detectIntentFromPreview(preview)
  const nome = conv.contact.displayName?.trim()
  return buildLocalSuggestReply(intent, conv.humanMode, nome)
}
