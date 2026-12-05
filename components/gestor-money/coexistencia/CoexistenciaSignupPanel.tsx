"use client"
/**
 * Painel administrativo do Embedded Signup v5 (Coexistence) do número financeiro do Gestor Money.
 *
 * - Carrega o SDK JS da Meta só ao clicar; nenhum token passa pelo navegador (só o authorization code, de uso único,
 *   enviado direto à Server Action).
 * - Aceita `postMessage` apenas de origens Meta e só durante uma sessão iniciada aqui.
 * - Não inscreve app, não registra número, não sincroniza histórico e não envia mensagens.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { interpretarEventoSignup, origemPermitida } from "@/lib/gestor-money-assistente/whatsapp/coexistencia/evento-signup"

type Iniciar = () => Promise<{ ok: true; dados: { estado: string; expiraEm: string; appId: string; configId: string; graphVersion: string } }
  | { ok: false; erro: string; codigo?: string }>
type Concluir = (input: { estado: string; origem: string; evento: unknown; code: string }) => Promise<
  { ok: true; dados: { phoneNumberId: string; wabaId: string; telefoneMascarado: string; isolamentoInscricao: "EXCLUSIVO" | "REVISAR";
    outrosAppsInscritos: string[] } } | { ok: false; erro: string; codigo?: string }>
type Desfecho = (input: { estado: string; origem: string; evento: unknown }) => Promise<unknown>

type FbLoginResposta = { authResponse?: { code?: string } | null; status?: string }
type FbSdk = {
  init(opts: { appId: string; autoLogAppEvents: boolean; xfbml: boolean; version: string }): void
  login(cb: (r: FbLoginResposta) => void, opts: Record<string, unknown>): void
}
declare global { interface Window { FB?: FbSdk; fbAsyncInit?: () => void } }

type Estado =
  | { fase: "pronto" } | { fase: "aguardando" } | { fase: "validando" }
  | { fase: "concluido"; dados: { phoneNumberId: string; wabaId: string; telefoneMascarado: string; isolamentoInscricao: string; outrosAppsInscritos: string[] } }
  | { fase: "falha"; mensagem: string }

const SDK_URL = "https://connect.facebook.net/en_US/sdk.js"

function carregarSdk(appId: string, version: string): Promise<FbSdk> {
  return new Promise((resolve, reject) => {
    if (window.FB) { window.FB.init({ appId, autoLogAppEvents: true, xfbml: false, version }); resolve(window.FB); return }
    window.fbAsyncInit = () => {
      if (!window.FB) { reject(new Error("sdk")); return }
      window.FB.init({ appId, autoLogAppEvents: true, xfbml: false, version })
      resolve(window.FB)
    }
    const s = document.createElement("script")
    s.src = SDK_URL; s.async = true; s.defer = true; s.crossOrigin = "anonymous"
    s.onerror = () => reject(new Error("sdk"))
    document.body.appendChild(s)
  })
}

export function CoexistenciaSignupPanel({ iniciar, concluir, desfecho }: { iniciar: Iniciar; concluir: Concluir; desfecho: Desfecho }) {
  const [estado, setEstado] = useState<Estado>({ fase: "pronto" })
  const sessao = useRef<string | null>(null)
  const evento = useRef<{ origem: string; data: unknown } | null>(null)
  const code = useRef<string | null>(null)
  const enviado = useRef(false)

  const tentarConcluir = useCallback(async () => {
    if (enviado.current || !sessao.current || !evento.current || !code.current) return
    enviado.current = true
    setEstado({ fase: "validando" })
    const r = await concluir({ estado: sessao.current, origem: evento.current.origem, evento: evento.current.data, code: code.current })
    code.current = null; sessao.current = null
    setEstado(r.ok ? { fase: "concluido", dados: r.dados } : { fase: "falha", mensagem: r.erro })
  }, [concluir])

  useEffect(() => {
    function ouvir(e: MessageEvent) {
      if (!sessao.current || !origemPermitida(e.origin)) return
      const r = interpretarEventoSignup(e.origin, e.data)
      if (r.tipo === "IGNORADO") return
      if (r.tipo === "CONCLUIDO") { evento.current = { origem: e.origin, data: e.data }; void tentarConcluir(); return }
      const estadoAtual = sessao.current
      sessao.current = null
      void desfecho({ estado: estadoAtual, origem: e.origin, evento: e.data })
      setEstado({ fase: "falha", mensagem: r.tipo === "CANCELADO" ? "Conexão cancelada na Meta. Nada foi alterado."
        : r.tipo === "NUMERO_FORA_DO_APP" ? "O número escolhido não está no WhatsApp Business App; Coexistence exige o app ativo."
        : r.tipo === "MULTIPLAS_CONTAS" ? "Selecione uma única conta WhatsApp exclusiva para o número financeiro."
        : "A Meta informou um erro no fluxo. Nada foi alterado." })
    }
    window.addEventListener("message", ouvir)
    return () => window.removeEventListener("message", ouvir)
  }, [desfecho, tentarConcluir])

  async function conectar() {
    enviado.current = false; evento.current = null; code.current = null
    setEstado({ fase: "aguardando" })
    const r = await iniciar()
    if (!r.ok) { setEstado({ fase: "falha", mensagem: r.erro }); return }
    sessao.current = r.dados.estado
    let fb: FbSdk
    try { fb = await carregarSdk(r.dados.appId, r.dados.graphVersion) } catch {
      sessao.current = null
      setEstado({ fase: "falha", mensagem: "Não foi possível carregar o SDK da Meta neste navegador." }); return
    }
    fb.login((resposta) => {
      const c = resposta?.authResponse?.code
      if (typeof c !== "string" || !c) {
        if (!enviado.current && sessao.current) { sessao.current = null; setEstado({ fase: "falha", mensagem: "A Meta não devolveu autorização. Nada foi alterado." }) }
        return
      }
      code.current = c
      void tentarConcluir()
    }, { config_id: r.dados.configId, response_type: "code", override_default_response_type: true, extras: { version: "v5" } })
  }

  const ocupado = estado.fase === "aguardando" || estado.fase === "validando"
  return (
    <div className="min-w-0 space-y-4 rounded-lg border border-border bg-card p-4 text-card-foreground">
      <div className="min-w-0 space-y-1">
        <h2 className="text-base font-semibold">Conectar o número financeiro (Coexistence)</h2>
        <p className="text-sm text-muted-foreground">
          Conecta o WhatsApp Business App do número financeiro à Cloud API mantendo o app funcionando no celular.
          O histórico NÃO é importado e o número comercial de atendimento não pode ser escolhido aqui.
        </p>
      </div>
      <ul className="min-w-0 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
        <li>Na Meta, escolha uma conta WhatsApp exclusiva para o número financeiro e não compartilhe o histórico.</li>
        <li>O celular pedirá confirmação no WhatsApp Business App (versão 2.24.17 ou superior).</li>
        <li>Aparelhos vinculados são desconectados; listas de transmissão ficam somente leitura.</li>
        <li>Concluir aqui só valida. Cadastro do canal e inscrição do webhook são passos do operador.</li>
      </ul>
      <Button type="button" onClick={conectar} disabled={ocupado}>
        {estado.fase === "validando" ? "Validando com a Meta…" : estado.fase === "aguardando" ? "Aguardando a Meta…" : "Conectar com a Meta"}
      </Button>
      <div aria-live="polite" className="min-w-0 text-sm">
        {estado.fase === "falha" && <p className="text-destructive">{estado.mensagem}</p>}
        {estado.fase === "concluido" && (
          <div className="min-w-0 space-y-1">
            <p className="font-medium text-primary">Número {estado.dados.telefoneMascarado} validado em Coexistence.</p>
            <p className="break-all text-muted-foreground">Phone Number ID: {estado.dados.phoneNumberId} · WABA: {estado.dados.wabaId}</p>
            <p className="text-muted-foreground">
              {estado.dados.isolamentoInscricao === "EXCLUSIVO"
                ? "Nenhum outro aplicativo inscrito na conta."
                : `Revisar apps inscritos antes de ativar: ${estado.dados.outrosAppsInscritos.join(", ")}.`}
            </p>
            <p className="text-muted-foreground">Próximo passo: operador registra o canal e a inscrição com override (runbook).</p>
          </div>
        )}
      </div>
    </div>
  )
}
