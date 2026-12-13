"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { CheckCircle2 } from "lucide-react"
import { Aviso } from "./CadastroShell"
import { BotaoPrimario, Campo, CampoSenha, lerTokenDoFragmento, postJson } from "./campos"
import { TurnstileCampo } from "./TurnstileCampo"

/** /recuperar-senha — resposta sempre genérica (não revela se a conta existe). */
export function RecuperarSenhaForm({ turnstileSiteKey, laboratorio }: { turnstileSiteKey: string | null; laboratorio: boolean }) {
  const [captcha, setCaptcha] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [ok, setOk] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [erroEmail, setErroEmail] = useState<string | undefined>()

  async function enviar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (enviando) return
    setEnviando(true)
    setErro(null)
    setErroEmail(undefined)
    const email = String(new FormData(e.currentTarget).get("email") ?? "")
    const { dados } = await postJson<{ ok: boolean; mensagem?: string; campos?: Record<string, string> }>("/api/auth/senha/esqueci", { email, turnstileToken: captcha ?? undefined })
    setEnviando(false)
    if (dados?.ok) setOk(dados.mensagem ?? "")
    else if (dados?.campos?.email) setErroEmail(dados.campos.email)
    else setErro(dados?.mensagem ?? "Não conseguimos enviar agora. Tente de novo.")
  }

  if (ok) {
    return (
      <div className="rounded-2xl border border-border bg-card p-6 text-card-foreground shadow-sm" data-testid="recuperar-enviado">
        <h1 className="text-xl font-semibold tracking-tight">Confira seu email</h1>
        <p className="mt-2 text-sm text-muted-foreground">{ok}</p>
        <p className="mt-2 text-sm text-muted-foreground">Contas criadas pela equipe da sua loja: peça ao administrador da loja para redefinir a senha.</p>
        <Link href="/login" className="mt-4 inline-block text-sm text-primary underline-offset-4 hover:underline">Voltar para entrar</Link>
      </div>
    )
  }
  return (
    <form onSubmit={enviar} noValidate className="space-y-4 rounded-2xl border border-border bg-card p-6 text-card-foreground shadow-sm">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Esqueci minha senha</h1>
        <p className="mt-1 text-sm text-muted-foreground">Informe o email da sua conta. Se ela puder usar a recuperação, enviamos um link para criar uma nova senha.</p>
      </div>
      <Campo id="email" rotulo="Email" type="email" autoComplete="email" required maxLength={254} erro={erroEmail} />
      <TurnstileCampo siteKey={turnstileSiteKey} modoTeste={laboratorio} onToken={setCaptcha} />
      {erro ? <Aviso tom="erro">{erro}</Aviso> : null}
      <BotaoPrimario type="submit" carregando={enviando}>{enviando ? "Enviando…" : "Enviar link"}</BotaoPrimario>
      <Link href="/login" className="block text-center text-sm text-primary underline-offset-4 hover:underline">Voltar para entrar</Link>
    </form>
  )
}

/** /redefinir-senha — token no fragmento; ao concluir, todas as sessões anteriores caem. */
export function RedefinirSenhaForm() {
  const [token, setToken] = useState<string | null | undefined>(undefined)
  const [erros, setErros] = useState<Record<string, string>>({})
  const [erro, setErro] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [pronto, setPronto] = useState(false)

  useEffect(() => { setToken(lerTokenDoFragmento()) }, [])

  async function enviar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (enviando || !token) return
    const f = new FormData(e.currentTarget)
    const senha = String(f.get("senha") ?? "")
    const confirmacaoSenha = String(f.get("confirmacaoSenha") ?? "")
    if (senha !== confirmacaoSenha) { setErros({ confirmacaoSenha: "As senhas não conferem." }); return }
    setEnviando(true)
    setErros({})
    setErro(null)
    const { dados } = await postJson<{ ok: boolean; codigo?: string; mensagem?: string; campos?: Record<string, string> }>("/api/auth/senha/redefinir", { token, senha, confirmacaoSenha })
    setEnviando(false)
    if (dados?.ok) { setPronto(true); return }
    if (dados?.campos) { setErros(dados.campos); return }
    setErro(dados?.mensagem ?? "Não conseguimos salvar agora. Tente de novo.")
  }

  if (token === undefined) return null
  if (pronto) {
    return (
      <div className="rounded-2xl border border-border bg-card p-6 text-card-foreground shadow-sm" data-testid="senha-redefinida">
        <CheckCircle2 aria-hidden className="size-8 text-primary" />
        <h1 className="mt-3 text-xl font-semibold tracking-tight">Senha alterada</h1>
        <p className="mt-2 text-sm text-muted-foreground">Por segurança, encerramos os acessos abertos em outros aparelhos. Entre com a senha nova.</p>
        <Link href="/login" className="mt-5 inline-flex w-full items-center justify-center rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground hover:opacity-90">Entrar</Link>
      </div>
    )
  }
  if (!token) {
    return (
      <div className="rounded-2xl border border-border bg-card p-6 text-card-foreground shadow-sm">
        <h1 className="text-xl font-semibold tracking-tight">Link inválido</h1>
        <p className="mt-2 text-sm text-muted-foreground">Abra esta página pelo link do email, ou peça um novo.</p>
        <Link href="/recuperar-senha" className="mt-4 inline-block text-sm text-primary underline-offset-4 hover:underline">Pedir novo link</Link>
      </div>
    )
  }
  return (
    <form onSubmit={enviar} noValidate className="space-y-4 rounded-2xl border border-border bg-card p-6 text-card-foreground shadow-sm">
      <h1 className="text-xl font-semibold tracking-tight">Criar nova senha</h1>
      <CampoSenha id="senha" rotulo="Nova senha" autoComplete="new-password" required maxLength={72} erro={erros.senha} ajuda="Mínimo 12 caracteres, com maiúscula, minúscula e número." />
      <CampoSenha id="confirmacaoSenha" rotulo="Confirmação da nova senha" autoComplete="new-password" required maxLength={72} erro={erros.confirmacaoSenha} />
      {erro ? (
        <Aviso tom="erro">
          {erro} <Link href="/recuperar-senha" className="underline">Pedir novo link</Link>
        </Aviso>
      ) : null}
      <BotaoPrimario type="submit" carregando={enviando}>{enviando ? "Salvando…" : "Salvar nova senha"}</BotaoPrimario>
    </form>
  )
}
