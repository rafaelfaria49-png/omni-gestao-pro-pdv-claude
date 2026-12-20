"use client"

import { useEffect, useState } from "react"

/**
 * Painel de descadastro seguro de comunicações opcionais (SAAS-005 · §7).
 *
 * - Ativa-se SOMENTE quando a URL chega com `#descadastrar=<token>` no fragmento (o token
 *   nunca trafega na query string nem nos logs HTTP).
 * - Limpa o fragmento imediatamente da barra de endereço (`history.replaceState`).
 * - Não exige login e nunca expõe se a organização existe, qual o nome ou qual o email.
 */
export function DescadastroEmailPanel() {
  const [token, setToken] = useState<string | null>(null)
  const [estado, setEstado] = useState<"aguardando" | "enviando" | "concluido" | "erro">("aguardando")
  const [mensagem, setMensagem] = useState<string | null>(null)

  useEffect(() => {
    try {
      const hash = window.location.hash ?? ""
      if (!hash.startsWith("#descadastrar=")) return
      const extraido = decodeURIComponent(hash.slice("#descadastrar=".length)).trim()
      // Remove o token da URL imediatamente para não ficar no histórico do navegador.
      window.history.replaceState(null, "", window.location.pathname + window.location.search)
      if (extraido.length >= 10 && extraido.length <= 512) {
        setToken(extraido)
      }
    } catch {
      /* ignora fragmento malformado */
    }
  }, [])

  if (!token && estado === "aguardando") return null

  async function confirmarDescadastro() {
    if (!token) return
    setEstado("enviando")
    setMensagem(null)
    try {
      const res = await fetch("/api/saas/comunicacao/descadastrar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
        cache: "no-store",
      })
      const body = (await res.json()) as { ok?: boolean; mensagem?: string; error?: string }
      if (!res.ok) {
        setEstado("erro")
        setMensagem(body.error ?? "Não foi possível processar a solicitação agora.")
        return
      }
      setToken(null)
      setEstado("concluido")
      setMensagem(
        body.mensagem ??
          "Se o link for válido, sua preferência para comunicações opcionais foi atualizada.",
      )
    } catch {
      setEstado("erro")
      setMensagem("Falha de conexão ao atualizar sua preferência. Tente novamente.")
    }
  }

  return (
    <section
      aria-label="Preferências de comunicação opcional"
      data-testid="saas-descadastro-panel"
      className="rounded-xl border border-border bg-card p-6 space-y-3"
    >
      <h2 className="text-lg font-semibold text-foreground">Gerenciar mensagens opcionais</h2>
      {estado === "concluido" ? (
        <p className="text-sm text-foreground" data-testid="saas-descadastro-confirmacao">
          {mensagem}
        </p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            Ao confirmar abaixo, você deixará de receber comunicações opcionais (dicas de uso ou
            convites comerciais) desta categoria. Avisos essenciais de segurança, recuperação de
            senha e da sua assinatura continuam ativos.
          </p>
          {estado === "erro" && mensagem ? (
            <p className="text-sm text-destructive" role="alert">
              {mensagem}
            </p>
          ) : null}
          <button
            type="button"
            disabled={estado === "enviando" || !token}
            onClick={() => void confirmarDescadastro()}
            data-testid="saas-descadastro-confirmar"
            className="rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
          >
            {estado === "enviando" ? "Atualizando preferência..." : "Confirmar descadastro de mensagens opcionais"}
          </button>
        </>
      )}
    </section>
  )
}
