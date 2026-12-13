import type { FinanceiroPerfilSeletor } from "./contracts"
import type { ConversaWebSnapshot, EntradaConversaWeb } from "./conversation"

export class FalhaConversa extends Error {
  constructor(public status: number, mensagem: string) {
    super(mensagem)
  }
}

export async function acessarConversa(
  seletor: FinanceiroPerfilSeletor,
  signal: AbortSignal,
  preview?: { id: string; multimodal: boolean },
  mensagem?: { id: string; entrada: EntradaConversaWeb }
): Promise<ConversaWebSnapshot> {
  const qs = new URLSearchParams({ tipo: seletor.tipo, perfilId: seletor.perfilId })
  if (seletor.tipo === "EMPRESA") qs.set("storeId", seletor.storeId)
  if (preview) {
    qs.set("previewId", preview.id)
    qs.set("multimodal", preview.multimodal ? "ativo" : "indisponivel")
  }
  const headers = new Headers({ "x-gestor-money-conversa": "1" })
  let body: BodyInit | undefined
  if (mensagem) {
    const { id, entrada } = mensagem
    if ("arquivo" in entrada) {
      const form = new FormData()
      form.set("id", id)
      form.set("tipo", entrada.tipo)
      form.set("arquivo", entrada.arquivo)
      body = form
    } else {
      headers.set("Content-Type", "application/json")
      body = JSON.stringify({ id, ...entrada })
    }
  }
  const res = await fetch(`/api/gestor-money/assistente/conversa${preview ? "/preview" : ""}?${qs}`, {
    method: body ? "POST" : "GET",
    credentials: "same-origin",
    cache: "no-store",
    headers,
    signal,
    body,
  })
  const payload = await res.json().catch(() => null) as { ok?: boolean; conversa?: ConversaWebSnapshot; error?: string } | null
  if (!res.ok || !payload?.conversa) {
    const mensagem = res.status === 401 || res.status === 403
      ? "Sua sessão ou seu acesso ao perfil expirou."
      : payload?.error ?? "A conversa está indisponível no momento. Tente novamente."
    throw new FalhaConversa(res.status, mensagem)
  }
  return payload.conversa
}
