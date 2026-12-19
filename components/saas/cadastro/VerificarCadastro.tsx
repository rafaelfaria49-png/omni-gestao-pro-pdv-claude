"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { CheckCircle2, Clock, Loader2, XCircle } from "lucide-react"
import { Aviso } from "./CadastroShell"
import { BotaoPrimario, Campo, CampoSenha, lerTokenDoFragmento, postJson } from "./campos"
import { TurnstileCampo } from "./TurnstileCampo"

type Estado =
  | { estado: "carregando" }
  | { estado: "sem_token" }
  | { estado: "invalido" }
  | { estado: "expirado"; emailMascarado?: string }
  | { estado: "pendente"; nome: string; nomeLoja: string; emailMascarado: string; erroSenha?: string }
  | { estado: "confirmando" }
  | { estado: "concluido"; email: string; comTeste: boolean }
  | { estado: "nao_concluido" }
  | { estado: "erro"; mensagem: string }

type RespostaApi = { ok: boolean; estado?: string; mensagem?: string } & Record<string, unknown>

/**
 * /cadastro/verificar — lê o token do fragmento, MOSTRA a conta que será criada (consultar) e só
 * cria quando a pessoa confirma. Clicar duas vezes, recarregar ou repetir depois de uma falha de
 * rede é seguro: o servidor devolve o mesmo resultado.
 */
export function VerificarCadastro({ turnstileSiteKey, laboratorio, abrirReenvio }: { turnstileSiteKey: string | null; laboratorio: boolean; abrirReenvio: boolean }) {
  const [token, setToken] = useState<string | null>(null)
  const [estado, setEstado] = useState<Estado>({ estado: "carregando" })

  useEffect(() => {
    const t = lerTokenDoFragmento()
    setToken(t)
    if (!t) { setEstado({ estado: "sem_token" }); return }
    void (async () => {
      const { dados } = await postJson<RespostaApi>("/api/saas/cadastro/verificar", { token: t, acao: "consultar" })
      setEstado(traduzir(dados))
    })()
  }, [])

  async function confirmar(senha: string) {
    if (!token || estado.estado !== "pendente") return
    const pendente = estado
    setEstado({ estado: "confirmando" })
    // Uma nova tentativa automática se a rede cair: o servidor é idempotente para o mesmo token.
    for (let i = 0; i < 2; i++) {
      const { status, dados } = await postJson<RespostaApi>("/api/saas/cadastro/verificar", { token, acao: "confirmar", senha })
      if (status !== 0 && status < 500) {
        if (dados?.ok && dados.estado === "senha_incorreta") {
          setEstado({ ...pendente, erroSenha: "A senha não confere com a do cadastro. Se você não fez este cadastro, feche esta página." })
          return
        }
        setEstado(traduzir(dados))
        return
      }
    }
    setEstado({ estado: "erro", mensagem: "Não conseguimos concluir agora. Nada foi perdido: tente de novo com o mesmo link." })
  }

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-border bg-card p-6 text-card-foreground shadow-sm" data-testid="verificacao" data-estado={estado.estado}>
        <Conteudo estado={estado} onConfirmar={confirmar} />
      </div>
      {estado.estado === "expirado" || estado.estado === "sem_token" || abrirReenvio ? (
        <Reenvio turnstileSiteKey={turnstileSiteKey} laboratorio={laboratorio} />
      ) : null}
    </div>
  )
}

function traduzir(d: RespostaApi | null): Estado {
  if (!d) return { estado: "erro", mensagem: "Sem conexão. Confira a internet e tente de novo." }
  if (!d.ok) return { estado: "erro", mensagem: d.mensagem ?? "Não foi possível verificar agora." }
  switch (d.estado) {
    case "pendente": return { estado: "pendente", nome: String(d.nome ?? ""), nomeLoja: String(d.nomeLoja ?? ""), emailMascarado: String(d.emailMascarado ?? "") }
    case "concluido": return { estado: "concluido", email: String(d.email ?? ""), comTeste: d.comTeste === true }
    case "expirado": return { estado: "expirado", emailMascarado: typeof d.emailMascarado === "string" ? d.emailMascarado : undefined }
    case "nao_concluido": return { estado: "nao_concluido" }
    default: return { estado: "invalido" }
  }
}

function Conteudo({ estado, onConfirmar }: { estado: Estado; onConfirmar: (senha: string) => void }) {
  switch (estado.estado) {
    case "carregando":
      return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Conferindo o link…</p>
    case "sem_token":
      return (
        <>
          <h1 className="text-xl font-semibold tracking-tight">Confirmação de cadastro</h1>
          <p className="mt-2 text-sm text-muted-foreground">Abra esta página pelo link que enviamos ao seu email. Se o link não chegou, peça outro abaixo.</p>
        </>
      )
    case "invalido":
      return (
        <>
          <XCircle aria-hidden className="size-8 text-destructive" />
          <h1 className="mt-3 text-xl font-semibold tracking-tight">Link inválido</h1>
          <p className="mt-2 text-sm text-muted-foreground">Este link não existe ou foi substituído por um mais novo. Use o último email que enviamos ou peça outro.</p>
          <Link href="/cadastro/verificar?reenviar=1" className="mt-4 inline-block text-sm text-primary underline-offset-4 hover:underline">Pedir um novo link</Link>
        </>
      )
    case "expirado":
      return (
        <>
          <Clock aria-hidden className="size-8 text-muted-foreground" />
          <h1 className="mt-3 text-xl font-semibold tracking-tight">Link expirado</h1>
          <p className="mt-2 text-sm text-muted-foreground">O link vale por 24 horas{estado.emailMascarado ? ` (enviado para ${estado.emailMascarado})` : ""}. Peça um novo abaixo ou <Link href="/cadastro" className="text-primary underline-offset-4 hover:underline">faça o cadastro de novo</Link>.</p>
        </>
      )
    case "pendente":
      return (
        <>
          <h1 className="text-xl font-semibold tracking-tight">Confirme a criação da sua conta</h1>
          <dl className="mt-4 grid gap-2 text-sm sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-x-4">
            <dt className="text-muted-foreground">Responsável</dt><dd className="min-w-0 break-words font-medium">{estado.nome}</dd>
            <dt className="text-muted-foreground">Loja</dt><dd className="min-w-0 break-words font-medium" data-testid="verificacao-loja">{estado.nomeLoja}</dd>
            <dt className="text-muted-foreground">Email</dt><dd className="min-w-0 break-words font-medium">{estado.emailMascarado}</dd>
          </dl>
          <p className="mt-4 text-sm text-muted-foreground">Se estes dados não são seus, feche esta página: nenhuma conta será criada.</p>
          <form
            className="mt-5 space-y-4"
            noValidate
            onSubmit={(e) => {
              e.preventDefault()
              onConfirmar(String(new FormData(e.currentTarget).get("senhaCadastro") ?? ""))
            }}
          >
            <CampoSenha id="senhaCadastro" rotulo="Senha criada no cadastro" autoComplete="current-password" required maxLength={72} erro={estado.erroSenha} ajuda="Por segurança, confirme com a senha que você escolheu." />
            <BotaoPrimario type="submit">Confirmar e criar minha loja</BotaoPrimario>
          </form>
        </>
      )
    case "confirmando":
      return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" /> Criando sua loja… não feche esta página.</p>
    case "concluido":
      return (
        <>
          <CheckCircle2 aria-hidden className="size-8 text-primary" />
          <h1 className="mt-3 text-xl font-semibold tracking-tight">Sua conta está pronta</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {estado.comTeste
              ? "Seu teste gratuito de 7 dias começou agora. Nenhuma cobrança é feita automaticamente."
              : "O período de teste gratuito já foi usado por este contato, então a conta foi criada sem um novo teste. Fale com a equipe para contratar."}
          </p>
          <p className="mt-2 text-sm">Entre com <strong className="break-all">{estado.email}</strong> e a senha que você criou.</p>
          <Link href={`/login?email=${encodeURIComponent(estado.email)}`} className="mt-5 inline-flex w-full items-center justify-center rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground hover:opacity-90">Entrar</Link>
        </>
      )
    case "nao_concluido":
      return (
        <>
          <XCircle aria-hidden className="size-8 text-destructive" />
          <h1 className="mt-3 text-xl font-semibold tracking-tight">Não foi possível criar a conta</h1>
          <p className="mt-2 text-sm text-muted-foreground">Este email já tem uma conta. Entre com ela ou crie uma nova senha.</p>
          <div className="mt-4 flex flex-col gap-2 text-sm sm:flex-row sm:gap-4">
            <Link href="/login" className="text-primary underline-offset-4 hover:underline">Entrar</Link>
            <Link href="/recuperar-senha" className="text-primary underline-offset-4 hover:underline">Esqueci minha senha</Link>
          </div>
        </>
      )
    case "erro":
      return (
        <>
          <h1 className="text-xl font-semibold tracking-tight">Algo deu errado</h1>
          <div className="mt-3"><Aviso tom="erro">{estado.mensagem}</Aviso></div>
          <button type="button" onClick={() => window.location.reload()} className="mt-4 text-sm text-primary underline-offset-4 hover:underline">Tentar de novo</button>
        </>
      )
  }
}

function Reenvio({ turnstileSiteKey, laboratorio }: { turnstileSiteKey: string | null; laboratorio: boolean }) {
  const [captcha, setCaptcha] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ tom: "sucesso" | "erro"; texto: string } | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [erroEmail, setErroEmail] = useState<string | undefined>()

  async function enviar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (enviando) return
    setEnviando(true)
    setMsg(null)
    setErroEmail(undefined)
    const email = String(new FormData(e.currentTarget).get("emailReenvio") ?? "")
    const { dados } = await postJson<{ ok: boolean; mensagem?: string; campos?: Record<string, string> }>("/api/saas/cadastro/reenviar", { email, turnstileToken: captcha ?? undefined })
    setEnviando(false)
    if (dados?.ok) setMsg({ tom: "sucesso", texto: dados.mensagem ?? "" })
    else if (dados?.campos?.email) setErroEmail(dados.campos.email)
    else setMsg({ tom: "erro", texto: dados?.mensagem ?? "Não conseguimos enviar agora. Tente de novo." })
  }

  return (
    <form onSubmit={enviar} noValidate className="space-y-4 rounded-2xl border border-border bg-card p-6 text-card-foreground shadow-sm" data-testid="reenvio">
      <h2 className="text-base font-semibold">Reenviar link de confirmação</h2>
      <Campo id="emailReenvio" rotulo="Email do cadastro" type="email" autoComplete="email" required maxLength={254} erro={erroEmail} />
      <TurnstileCampo siteKey={turnstileSiteKey} modoTeste={laboratorio} onToken={setCaptcha} />
      {msg ? <Aviso tom={msg.tom}>{msg.texto}</Aviso> : null}
      <BotaoPrimario type="submit" carregando={enviando}>{enviando ? "Enviando…" : "Enviar novo link"}</BotaoPrimario>
    </form>
  )
}
