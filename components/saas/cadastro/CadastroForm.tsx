"use client"

import { useState } from "react"
import Link from "next/link"
import { MailCheck } from "lucide-react"
import { Aviso } from "./CadastroShell"
import { BotaoPrimario, Campo, CampoSenha, postJson } from "./campos"
import { TurnstileCampo } from "./TurnstileCampo"

type Versoes = { termos: string; privacidade: string; avisoFiscal: string }
type Resposta = { ok: boolean; codigo?: string; mensagem?: string; campos?: Record<string, string> }

/**
 * Formulário de cadastro self-service (SAAS-001B). A resposta de sucesso é SEMPRE genérica
 * (o servidor não revela se o email já existe); a tela só diz "confira seu email".
 */
export function CadastroForm({ versoes, turnstileSiteKey, laboratorio }: { versoes: Versoes; turnstileSiteKey: string | null; laboratorio: boolean }) {
  const [erros, setErros] = useState<Record<string, string>>({})
  const [mensagem, setMensagem] = useState<string | null>(null)
  const [erroGeral, setErroGeral] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [captcha, setCaptcha] = useState<string | null>(null)
  const [emailEnviado, setEmailEnviado] = useState<string | null>(null)

  async function enviar(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (enviando) return
    const f = new FormData(e.currentTarget)
    const senha = String(f.get("senha") ?? "")
    const confirmacaoSenha = String(f.get("confirmacaoSenha") ?? "")
    if (senha !== confirmacaoSenha) { setErros({ confirmacaoSenha: "As senhas não conferem." }); return }
    setEnviando(true)
    setErros({})
    setErroGeral(null)
    const corpo = {
      nome: String(f.get("nome") ?? ""), nomeLoja: String(f.get("nomeLoja") ?? ""), email: String(f.get("email") ?? ""),
      whatsapp: String(f.get("whatsapp") ?? ""), documento: String(f.get("documento") ?? "") || undefined,
      senha, confirmacaoSenha,
      aceiteTermos: f.get("aceiteTermos") === "on", aceiteAvisoFiscal: f.get("aceiteAvisoFiscal") === "on",
      termosVersao: versoes.termos, privacidadeVersao: versoes.privacidade, avisoFiscalVersao: versoes.avisoFiscal,
      turnstileToken: captcha ?? undefined, site: String(f.get("site") ?? "") || undefined,
      // SAAS-006A (§9): convite do rollout gradual chega pelo link (?convite=…); sem ele, ausente.
      codigoConvite: new URLSearchParams(window.location.search).get("convite")?.trim().slice(0, 512) || undefined,
    }
    const { status, dados } = await postJson<Resposta>("/api/saas/cadastro", corpo)
    setEnviando(false)
    if (dados?.ok) {
      setEmailEnviado(corpo.email.trim().toLowerCase())
      setMensagem(dados.mensagem ?? null)
      return
    }
    if (dados?.codigo === "INVALIDO" && dados.campos) { setErros(dados.campos); return }
    setErroGeral(dados?.mensagem ?? (status === 0 ? "Sem conexão. Confira a internet e tente de novo — nada foi enviado." : "Não conseguimos enviar agora. Tente de novo em instantes."))
  }

  if (emailEnviado) {
    return (
      <div className="rounded-2xl border border-border bg-card p-6 text-card-foreground shadow-sm" data-testid="cadastro-enviado">
        <MailCheck aria-hidden className="size-8 text-primary" />
        <h1 className="mt-3 text-xl font-semibold tracking-tight">Confira seu email</h1>
        <p className="mt-2 text-sm text-muted-foreground">{mensagem}</p>
        <p className="mt-2 text-sm">Endereço informado: <strong className="break-all">{emailEnviado}</strong></p>
        <ul className="mt-4 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li>Procure também na caixa de spam ou promoções.</li>
          <li>Abra o link no mesmo aparelho ou em outro — ele só funciona uma vez.</li>
        </ul>
        <div className="mt-5 flex flex-col gap-2 sm:flex-row">
          <Link href={`/cadastro/verificar?reenviar=1`} className="inline-flex items-center justify-center rounded-lg border border-border px-4 py-2 text-sm font-medium hover:bg-accent">Não recebi — reenviar</Link>
          <button type="button" onClick={() => setEmailEnviado(null)} className="inline-flex items-center justify-center rounded-lg px-4 py-2 text-sm text-primary underline-offset-4 hover:underline">Corrigir o email</button>
        </div>
      </div>
    )
  }

  return (
    <form onSubmit={enviar} noValidate className="space-y-5 rounded-2xl border border-border bg-card p-6 text-card-foreground shadow-sm" aria-labelledby="cadastro-titulo">
      <div>
        <h1 id="cadastro-titulo" className="text-2xl font-semibold tracking-tight">Crie sua conta</h1>
        <p className="mt-1 text-sm text-muted-foreground">Leva 2 minutos. Você confirma pelo email e a loja fica pronta na hora.</p>
      </div>
      {laboratorio ? <Aviso>Ambiente de laboratório: dados sintéticos, nenhum email real é enviado a clientes.</Aviso> : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <Campo id="nome" rotulo="Nome completo" autoComplete="name" required maxLength={120} erro={erros.nome} />
        <Campo id="nomeLoja" rotulo="Nome da empresa ou loja" autoComplete="organization" required maxLength={160} erro={erros.nomeLoja} />
        <Campo id="email" rotulo="Email" type="email" autoComplete="email" inputMode="email" required maxLength={254} erro={erros.email} ajuda="Será o seu login." />
        <Campo id="whatsapp" rotulo="Telefone / WhatsApp" type="tel" autoComplete="tel" inputMode="tel" required maxLength={30} placeholder="(11) 99999-9999" erro={erros.whatsapp} />
        <div className="sm:col-span-2">
          <Campo id="documento" rotulo="CPF ou CNPJ (opcional)" inputMode="numeric" maxLength={30} erro={erros.documento} ajuda="Se informar, usamos só para identificar a empresa e o período de teste." />
        </div>
        <CampoSenha id="senha" rotulo="Senha" autoComplete="new-password" required maxLength={72} erro={erros.senha} ajuda="Mínimo 12 caracteres, com maiúscula, minúscula e número." />
        <CampoSenha id="confirmacaoSenha" rotulo="Confirmação da senha" autoComplete="new-password" required maxLength={72} erro={erros.confirmacaoSenha} />
      </div>

      {/* Campo-isca: invisível para pessoas, preenchido por robôs. */}
      <div aria-hidden className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label htmlFor="site">Site</label>
        <input id="site" name="site" tabIndex={-1} autoComplete="off" />
      </div>

      <div className="space-y-3 rounded-lg border border-border bg-muted/40 p-4 text-sm">
        <p className="font-medium">Aviso fiscal</p>
        <p className="text-muted-foreground">
          O plano Vendas e Estoque <strong className="text-foreground">não emite nota fiscal</strong> (NF-e / NFC-e). O comprovante de venda é não fiscal.
          Se a sua loja precisa emitir nota pelo sistema, este plano ainda não atende.
        </p>
        <label className="flex items-start gap-2">
          <input type="checkbox" name="aceiteAvisoFiscal" className="mt-0.5 size-4 shrink-0 accent-primary" aria-invalid={erros.aceiteAvisoFiscal ? true : undefined} />
          <span>Li e entendi o aviso fiscal.</span>
        </label>
        {erros.aceiteAvisoFiscal ? <p className="text-xs text-destructive">{erros.aceiteAvisoFiscal}</p> : null}
      </div>

      <div className="space-y-2 text-sm">
        <label className="flex items-start gap-2">
          <input type="checkbox" name="aceiteTermos" className="mt-0.5 size-4 shrink-0 accent-primary" aria-invalid={erros.aceiteTermos ? true : undefined} />
          <span>
            Li e aceito os <Link href="/cadastro/termos" target="_blank" className="text-primary underline-offset-4 hover:underline">termos de uso</Link> e a{" "}
            <Link href="/privacy" target="_blank" className="text-primary underline-offset-4 hover:underline">política de privacidade</Link>.
          </span>
        </label>
        {erros.aceiteTermos ? <p className="text-xs text-destructive">{erros.aceiteTermos}</p> : null}
        {erros.termosVersao || erros.privacidadeVersao || erros.avisoFiscalVersao ? (
          <p className="text-xs text-destructive">{erros.termosVersao ?? erros.privacidadeVersao ?? erros.avisoFiscalVersao}</p>
        ) : null}
      </div>

      <TurnstileCampo siteKey={turnstileSiteKey} modoTeste={laboratorio} onToken={setCaptcha} />

      {erroGeral ? <Aviso tom="erro">{erroGeral}</Aviso> : null}
      {erros.form ? <Aviso tom="erro">{erros.form}</Aviso> : null}

      <BotaoPrimario type="submit" carregando={enviando}>{enviando ? "Enviando…" : "Começar teste grátis de 7 dias"}</BotaoPrimario>
      <p className="text-center text-xs text-muted-foreground">Sem cartão. Nenhuma cobrança automática.</p>
    </form>
  )
}
