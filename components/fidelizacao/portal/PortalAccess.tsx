"use client"

import Link from "next/link"
import { useState } from "react"
import { Fingerprint, Lock, ShieldCheck, Smartphone, Store } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp"
import { LOYALTY_ERROR_MESSAGES_PT } from "@/lib/loyalty/contracts"
import { PortalBody, PortalTopBar } from "./PortalShell"

export type PortalAccessKind = "negado" | "pin-bloqueado" | "carteira-bloqueada" | "indisponivel"

/** Estados de acesso: sem sessão nunca há dado de carteira (nem por CPF, telefone ou recibo). */
export function PortalAccessState({ kind, clubName = "Clube" }: { kind: PortalAccessKind; clubName?: string }) {
  const content = {
    negado: { icon: Store, title: "Ative o acesso no balcão", text: LOYALTY_ERROR_MESSAGES_PT.PORTAL_ACCESS_DENIED, extra: "Leva menos de um minuto. A loja nunca pede o seu PIN, CPF ou código por mensagem." },
    "pin-bloqueado": { icon: Lock, title: "Acesso bloqueado neste celular", text: "Foram 5 tentativas de PIN erradas. Por segurança, o acesso foi bloqueado.", extra: "Peça a reativação no balcão da loja. O seu saldo continua guardado." },
    "carteira-bloqueada": { icon: ShieldCheck, title: "Carteira bloqueada", text: LOYALTY_ERROR_MESSAGES_PT.MEMBER_BLOCKED, extra: "O saldo não some: ele fica guardado até a loja revisar a carteira com você." },
    indisponivel: { icon: Store, title: "Clube indisponível", text: "O Clube não está disponível no momento.", extra: "As suas compras continuam normais na loja." },
  }[kind]
  const Icon = content.icon
  return (
    <>
      <PortalTopBar title={<strong>{clubName}</strong>} />
      <PortalBody className="items-center justify-center text-center">
        <span className="grid size-16 place-items-center rounded-full bg-secondary"><Icon className="size-7 text-primary" aria-hidden="true" /></span>
        <h1 className="font-display text-2xl font-bold">{content.title}</h1>
        <p className="text-sm">{content.text}</p>
        <p className="text-sm text-muted-foreground">{content.extra}</p>
        {kind !== "indisponivel" ? <Button asChild size="xl" variant="outline" className="h-11 w-full"><Link href="/clube">Conhecer o Clube</Link></Button> : null}
      </PortalBody>
    </>
  )
}

/**
 * Ativação presencial (código de uso único gerado no balcão) → criar acesso seguro → pronto.
 * Somente TELAS: a validação do código, a chave de acesso e o PIN são do Claude Code (auth do portal).
 * Em demonstração nenhuma credencial é criada e a tela final diz isso.
 */
export function PortalActivation({
  clubName,
  storeName,
  memberFirstName,
  demo,
  initialCode = "",
}: {
  clubName: string
  storeName: string
  memberFirstName: string
  demo: boolean
  initialCode?: string
}) {
  const [step, setStep] = useState<1 | 2 | 3 | "nao-sou-eu">(1)
  const [code, setCode] = useState(initialCode)
  const [pin, setPin] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submitActivation = async (withPin: string | null) => {
    if (demo) {
      setPin("")
      setStep(3)
      return
    }
    setBusy(true)
    setError(null)
    try {
      const res = await fetch("/api/loyalty/portal/activate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, pin: withPin || undefined }),
      })
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (!res.ok || !json?.ok) {
        setError(json?.error ?? LOYALTY_ERROR_MESSAGES_PT.PORTAL_ACCESS_DENIED)
        return
      }
      setPin("")
      setStep(3)
    } catch {
      setError("Erro de conexão ao ativar o acesso.")
    } finally {
      setBusy(false)
    }
  }
  if (step === "nao-sou-eu") {
    return (
      <>
        <PortalTopBar title={<strong>{clubName}</strong>} />
        <PortalBody className="items-center justify-center text-center">
          <h1 className="font-display text-2xl font-bold">Tudo bem, nada foi ativado</h1>
          <p className="text-sm text-muted-foreground">Pode fechar esta página. Se alguém pediu o seu código, avise a loja.</p>
        </PortalBody>
      </>
    )
  }
  if (step === 1) {
    return (
      <>
        <PortalTopBar title={<strong>{clubName}</strong>} right={<span className="text-xs text-muted-foreground">Ativação</span>} />
        <PortalBody>
          <span className="mt-4 grid size-14 place-items-center rounded-full bg-secondary"><Smartphone className="size-6 text-primary" aria-hidden="true" /></span>
          <h1 className="font-display text-2xl font-bold">Olá, {memberFirstName}!</h1>
          <p className="text-sm">Este celular vai poder abrir a sua carteira do {clubName}.</p>
          <dl className="grid gap-2 rounded-2xl bg-card p-4 text-sm">
            <div className="flex justify-between gap-2"><dt className="text-muted-foreground">Loja</dt><dd className="font-semibold">{storeName}</dd></div>
            <div className="flex justify-between gap-2"><dt className="text-muted-foreground">Atendente</dt><dd className="font-semibold">quem gerou o código</dd></div>
            <div className="flex justify-between gap-2"><dt className="text-muted-foreground">Código</dt><dd className="font-semibold">uso único · expira em minutos</dd></div>
          </dl>
          {!demo ? (
            <div className="grid gap-1.5">
              <label htmlFor="portal-activation-code" className="text-xs font-medium text-foreground">Código de ativação do balcão</label>
              <Input
                id="portal-activation-code"
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase())}
                placeholder="XXXX-XXXX"
                className="h-10 font-mono uppercase tracking-widest"
              />
            </div>
          ) : null}
          <p className="text-xs text-muted-foreground">Este código só funciona uma vez e foi gerado agora no balcão. Se não foi você que pediu, feche esta página.</p>
          <div className="mt-auto grid gap-2">
            <Button size="xl" className="h-11" disabled={!demo && code.trim().length < 6} onClick={() => setStep(2)}>Continuar</Button>
            <Button size="xl" variant="outline" className="h-11" onClick={() => setStep("nao-sou-eu")}>Não sou eu</Button>
          </div>
        </PortalBody>
      </>
    )
  }
  if (step === 2) {
    return (
      <>
        <PortalTopBar title="Passo 2 de 2" right={<Button variant="ghost" size="lg" className="h-11" onClick={() => setStep(1)}>Voltar</Button>} />
        <PortalBody>
          <h1 className="font-display text-2xl font-bold">Como você quer entrar?</h1>
          <Button type="button" variant="outline" className="h-auto min-h-16 justify-start gap-3 whitespace-normal rounded-2xl p-4 text-left" disabled={busy} onClick={() => void submitActivation(null)}>
            <Fingerprint className="size-6 shrink-0 text-primary" aria-hidden="true" />
            <span className="min-w-0"><strong className="block">Biometria ou bloqueio de tela</strong><span className="text-xs text-muted-foreground">Recomendado · usa a chave de acesso do celular</span></span>
          </Button>
          <div className="grid gap-2 rounded-2xl bg-card p-4">
            <strong className="text-sm">Ou crie um PIN de 6 dígitos</strong>
            <InputOTP maxLength={6} value={pin} onChange={setPin} aria-label="PIN de 6 dígitos" inputMode="numeric" pattern="^[0-9]*$">
              <InputOTPGroup className="w-full justify-between">
                {Array.from({ length: 6 }).map((_, i) => <InputOTPSlot key={i} index={i} className="size-11 text-lg" />)}
              </InputOTPGroup>
            </InputOTP>
            <span className="text-xs text-muted-foreground">Evite datas e sequências. Após 5 tentativas erradas, o acesso é bloqueado e reativado no balcão.</span>
          </div>
          {error ? <p role="alert" className="text-xs font-medium text-destructive">{error}</p> : null}
          <p className="text-xs text-muted-foreground">A loja nunca pede o seu PIN, CPF ou código por mensagem. O acesso vale só neste celular e pode ser desligado a qualquer momento.</p>
          <Button size="xl" className="mt-auto h-11" disabled={busy || pin.length !== 6} onClick={() => void submitActivation(pin)}>{busy ? "Ativando…" : "Ativar acesso"}</Button>
        </PortalBody>
      </>
    )
  }
  return (
    <>
      <PortalTopBar title={<strong>{clubName}</strong>} />
      <PortalBody className="items-center text-center">
        <span className="mt-6 grid size-16 place-items-center rounded-full bg-secondary"><ShieldCheck className="size-7 text-success" aria-hidden="true" /></span>
        {demo ? (
          <>
            <h1 className="font-display text-2xl font-bold">Prévia da confirmação</h1>
            <p className="text-sm font-semibold text-warning">Demonstração: nenhum acesso foi criado.</p>
            <p className="text-sm text-muted-foreground">Nenhuma chave de acesso, PIN ou dispositivo foi registrado. Com a ativação real, esta tela confirma: “Acesso ativado neste celular”.</p>
          </>
        ) : (
          <h1 className="font-display text-2xl font-bold">Acesso ativado neste celular</h1>
        )}
        <p className="text-sm">Da próxima vez, é só abrir a página do Clube e confirmar com a biometria.</p>
        <p className="text-xs text-muted-foreground">Perdeu o celular? Em Perfil você sai de todos os dispositivos, ou peça no balcão.</p>
        <Button asChild size="xl" className="mt-auto h-11 w-full"><Link href="/clube/carteira">Ver minha carteira</Link></Button>
      </PortalBody>
    </>
  )
}
