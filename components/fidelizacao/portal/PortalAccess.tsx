"use client"

import Link from "next/link"
import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Fingerprint, Lock, ShieldCheck, Smartphone, Store } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp"
import { LOYALTY_ERROR_MESSAGES_PT } from "@/lib/loyalty/contracts"
import { PortalBody, PortalTopBar } from "./PortalShell"

export type PortalAccessKind = "negado" | "pin-bloqueado" | "carteira-bloqueada" | "indisponivel"

function base64UrlToBytes(b64u: string): Uint8Array<ArrayBuffer> {
  const pad = b64u.length % 4 === 0 ? "" : "=".repeat(4 - (b64u.length % 4))
  const b64 = b64u.replace(/-/g, "+").replace(/_/g, "/") + pad
  const raw = atob(b64)
  const buf = new ArrayBuffer(raw.length)
  const out = new Uint8Array(buf)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

function bytesToBase64Url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf)
  let s = ""
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i])
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "")
}

function detectDeviceLabel(): string {
  if (typeof navigator === "undefined") return "Navegador"
  const ua = navigator.userAgent
  if (/Android/i.test(ua)) return "Android"
  if (/iPhone|iPad/i.test(ua)) return "iPhone/iPad"
  if (/Windows/i.test(ua)) return "Windows"
  if (/Mac/i.test(ua)) return "Mac"
  return "Navegador"
}

/** Estados de acesso: sem sessão nunca há dado de carteira (nem por CPF, telefone ou recibo). */
export function PortalAccessState({
  kind,
  clubName = "Clube",
  canUnlockWithDevice = false,
}: {
  kind: PortalAccessKind
  clubName?: string
  canUnlockWithDevice?: boolean
}) {
  const router = useRouter()
  const [pin, setPin] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [lockedNow, setLockedNow] = useState(kind === "pin-bloqueado")
  const [webAuthnAvailable, setWebAuthnAvailable] = useState(false)

  useEffect(() => {
    setWebAuthnAvailable(typeof window !== "undefined" && typeof PublicKeyCredential !== "undefined" && Boolean(navigator.credentials))
  }, [])

  const effectiveKind: PortalAccessKind = lockedNow ? "pin-bloqueado" : kind
  const content = {
    negado: { icon: Store, title: "Ative o acesso no balcão", text: LOYALTY_ERROR_MESSAGES_PT.PORTAL_ACCESS_DENIED, extra: "Leva menos de um minuto. A loja nunca pede o seu PIN, CPF ou código por mensagem." },
    "pin-bloqueado": { icon: Lock, title: "Acesso bloqueado neste celular", text: "Foram 5 tentativas de PIN erradas. Por segurança, o acesso foi bloqueado.", extra: "Peça a reativação no balcão da loja. O seu saldo continua guardado." },
    "carteira-bloqueada": { icon: ShieldCheck, title: "Carteira bloqueada", text: LOYALTY_ERROR_MESSAGES_PT.MEMBER_BLOCKED, extra: "O saldo não some: ele fica guardado até a loja revisar a carteira com você." },
    indisponivel: { icon: Store, title: "Clube indisponível", text: "O Clube não está disponível no momento.", extra: "As suas compras continuam normais na loja." },
  }[effectiveKind]
  const Icon = content.icon

  const unlockPin = async () => {
    if (pin.length !== 6) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch("/api/loyalty/portal/pin", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pin, deviceLabel: detectDeviceLabel() }),
      })
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; details?: { locked?: boolean } } | null
      if (!res.ok || !json?.ok) {
        if (json?.details?.locked) setLockedNow(true)
        setError(json?.error ?? LOYALTY_ERROR_MESSAGES_PT.PORTAL_ACCESS_DENIED)
        setPin("")
        return
      }
      router.refresh()
    } catch {
      setError("Erro de conexão ao verificar PIN.")
    } finally {
      setBusy(false)
    }
  }

  const unlockPasskey = async () => {
    if (!webAuthnAvailable) return
    setBusy(true)
    setError(null)
    try {
      const optRes = await fetch("/api/loyalty/portal/passkey/auth/options", { method: "POST" })
      const optJson = (await optRes.json().catch(() => null)) as {
        ok?: boolean
        error?: string
        data?: { challenge: string; rpId: string; timeout: number; allowCredentials: { id: string; type: "public-key" }[] }
      } | null
      if (!optRes.ok || !optJson?.ok || !optJson.data) {
        setError(optJson?.error ?? "Nenhuma chave de acesso registrada neste dispositivo.")
        return
      }
      const assertion = (await navigator.credentials.get({
        publicKey: {
          challenge: base64UrlToBytes(optJson.data.challenge),
          rpId: optJson.data.rpId,
          timeout: optJson.data.timeout,
          userVerification: "required",
          allowCredentials: optJson.data.allowCredentials.map((c) => ({ id: base64UrlToBytes(c.id), type: "public-key" })),
        },
      })) as PublicKeyCredential | null
      if (!assertion) {
        setError("Autenticação cancelada.")
        return
      }
      const resp = assertion.response as AuthenticatorAssertionResponse
      const verRes = await fetch("/api/loyalty/portal/passkey/auth/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challenge: optJson.data.challenge,
          credentialId: assertion.id,
          clientDataJSON: bytesToBase64Url(resp.clientDataJSON),
          authenticatorData: bytesToBase64Url(resp.authenticatorData),
          signature: bytesToBase64Url(resp.signature),
          deviceLabel: detectDeviceLabel(),
        }),
      })
      const verJson = (await verRes.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (!verRes.ok || !verJson?.ok) {
        setError(verJson?.error ?? LOYALTY_ERROR_MESSAGES_PT.PORTAL_ACCESS_DENIED)
        return
      }
      router.refresh()
    } catch {
      setError("Não foi possível confirmar com a chave de acesso neste navegador.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PortalTopBar title={<strong>{clubName}</strong>} />
      <PortalBody className="items-center justify-center text-center">
        <span className="grid size-16 place-items-center rounded-full bg-secondary"><Icon className="size-7 text-primary" aria-hidden="true" /></span>
        <h1 className="font-display text-2xl font-bold">{content.title}</h1>
        <p className="text-sm">{content.text}</p>
        <p className="text-sm text-muted-foreground">{content.extra}</p>

        {canUnlockWithDevice && effectiveKind === "negado" ? (
          <div className="mt-2 grid w-full gap-3 rounded-2xl border border-border bg-card p-4 text-left">
            <strong className="text-sm">Entrar novamente neste dispositivo</strong>
            <InputOTP maxLength={6} value={pin} onChange={setPin} aria-label="PIN de 6 dígitos" inputMode="numeric" pattern="^[0-9]*$">
              <InputOTPGroup className="w-full justify-between">
                {Array.from({ length: 6 }).map((_, i) => <InputOTPSlot key={i} index={i} className="size-10 text-base" />)}
              </InputOTPGroup>
            </InputOTP>
            <Button type="button" size="xl" className="h-11 w-full" disabled={busy || pin.length !== 6} onClick={() => void unlockPin()}>
              {busy ? "Verificando…" : "Entrar com PIN"}
            </Button>
            {webAuthnAvailable ? (
              <Button type="button" size="xl" variant="outline" className="h-11 w-full" disabled={busy} onClick={() => void unlockPasskey()}>
                <Fingerprint className="size-4" aria-hidden="true" />Entrar com biometria / chave de acesso
              </Button>
            ) : null}
            {error ? <p role="alert" className="text-xs font-medium text-destructive">{error}</p> : null}
          </div>
        ) : null}

        {effectiveKind !== "indisponivel" ? (
          <div className="grid w-full gap-2">
            <Button asChild size="xl" className="h-11 w-full"><Link href="/clube/ativar">Ativar com código do balcão</Link></Button>
            <Button asChild size="xl" variant="outline" className="h-11 w-full"><Link href="/clube">Conhecer o Clube</Link></Button>
          </div>
        ) : null}
      </PortalBody>
    </>
  )
}

/**
 * Ativação presencial (código de uso único gerado no balcão) → PIN de 6 dígitos ou Passkey real → pronto.
 * Nunca afirma que PIN ou biometria foram registrados sem confirmação real do servidor.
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
  const [registeredMethod, setRegisteredMethod] = useState<"PIN" | "PASSKEY" | "SESSION_ONLY" | null>(null)
  const [sessionActivated, setSessionActivated] = useState(false)
  const [webAuthnAvailable, setWebAuthnAvailable] = useState(false)

  useEffect(() => {
    setWebAuthnAvailable(typeof window !== "undefined" && typeof PublicKeyCredential !== "undefined" && Boolean(navigator.credentials))
  }, [])

  const submitPinActivation = async () => {
    if (demo) {
      setPin("")
      setRegisteredMethod(null)
      setStep(3)
      return
    }
    setBusy(true)
    setError(null)
    try {
      // Se a sessão já foi ativada no passo anterior (ex.: Passkey cancelada), registra o PIN direto na sessão ativa (P1-8)!
      const res = sessionActivated
        ? await fetch("/api/loyalty/portal/pin", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ pin, deviceLabel: detectDeviceLabel() }),
          })
        : await fetch("/api/loyalty/portal/activate", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ code, pin, deviceLabel: detectDeviceLabel() }),
          })
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { pinConfigured?: boolean } } | null
      if (!res.ok || !json?.ok) {
        setError(json?.error ?? LOYALTY_ERROR_MESSAGES_PT.PORTAL_ACCESS_DENIED)
        return
      }
      setSessionActivated(true)
      setPin("")
      setRegisteredMethod(sessionActivated || json.data?.pinConfigured ? "PIN" : "SESSION_ONLY")
      setStep(3)
    } catch {
      setError("Erro de conexão ao ativar o acesso.")
    } finally {
      setBusy(false)
    }
  }

  const submitPasskeyActivation = async () => {
    if (demo) {
      setRegisteredMethod(null)
      setStep(3)
      return
    }
    if (!webAuthnAvailable) {
      setError("Biometria/chave de acesso indisponível neste navegador. Crie um PIN de 6 dígitos abaixo.")
      return
    }
    setBusy(true)
    setError(null)
    try {
      if (!sessionActivated) {
        const actRes = await fetch("/api/loyalty/portal/activate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code, deviceLabel: detectDeviceLabel() }),
        })
        const actJson = (await actRes.json().catch(() => null)) as { ok?: boolean; error?: string } | null
        if (!actRes.ok || !actJson?.ok) {
          setError(actJson?.error ?? LOYALTY_ERROR_MESSAGES_PT.PORTAL_ACCESS_DENIED)
          return
        }
        setSessionActivated(true)
      }
      const optRes = await fetch("/api/loyalty/portal/passkey/register/options", { method: "POST" })
      const optJson = (await optRes.json().catch(() => null)) as {
        ok?: boolean
        error?: string
        data?: {
          challenge: string
          rp: { id: string; name: string }
          user: { id: string; name: string; displayName: string }
          pubKeyCredParams: { type: "public-key"; alg: number }[]
          timeout: number
          attestation: AttestationConveyancePreference
          authenticatorSelection: AuthenticatorSelectionCriteria
          excludeCredentials: { id: string; type: "public-key" }[]
        }
      } | null
      if (!optRes.ok || !optJson?.ok || !optJson.data) {
        setRegisteredMethod("SESSION_ONLY")
        setStep(3)
        return
      }
      const cred = (await navigator.credentials.create({
        publicKey: {
          challenge: base64UrlToBytes(optJson.data.challenge),
          rp: optJson.data.rp,
          user: {
            id: base64UrlToBytes(optJson.data.user.id),
            name: optJson.data.user.name,
            displayName: optJson.data.user.displayName,
          },
          pubKeyCredParams: optJson.data.pubKeyCredParams,
          timeout: optJson.data.timeout,
          attestation: optJson.data.attestation,
          authenticatorSelection: optJson.data.authenticatorSelection,
          excludeCredentials: optJson.data.excludeCredentials.map((c) => ({ id: base64UrlToBytes(c.id), type: "public-key" })),
        },
      })) as PublicKeyCredential | null
      if (!cred) {
        setRegisteredMethod("SESSION_ONLY")
        setStep(3)
        return
      }
      const resp = cred.response as AuthenticatorAttestationResponse
      const verRes = await fetch("/api/loyalty/portal/passkey/register/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          challenge: optJson.data.challenge,
          credentialId: cred.id,
          clientDataJSON: bytesToBase64Url(resp.clientDataJSON),
          attestationObject: bytesToBase64Url(resp.attestationObject),
          deviceLabel: detectDeviceLabel(),
          transports: typeof resp.getTransports === "function" ? resp.getTransports() : [],
        }),
      })
      const verJson = (await verRes.json().catch(() => null)) as { ok?: boolean; error?: string } | null
      if (!verRes.ok || !verJson?.ok) {
        setRegisteredMethod("SESSION_ONLY")
        setStep(3)
        return
      }
      setRegisteredMethod("PASSKEY")
      setStep(3)
    } catch {
      setError("Não foi possível concluir a chave de acesso. Você pode criar um PIN de 6 dígitos abaixo.")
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
          <Button
            type="button"
            variant="outline"
            className="h-auto min-h-16 justify-start gap-3 whitespace-normal rounded-2xl p-4 text-left"
            disabled={busy || (!demo && !webAuthnAvailable)}
            onClick={() => void submitPasskeyActivation()}
          >
            <Fingerprint className="size-6 shrink-0 text-primary" aria-hidden="true" />
            <span className="min-w-0">
              <strong className="block">Biometria ou chave de acesso (Passkey)</strong>
              <span className="text-xs text-muted-foreground">
                {webAuthnAvailable || demo
                  ? "Usa a chave de acesso WebAuthn deste aparelho"
                  : "Indisponível neste navegador — use o PIN de 6 dígitos abaixo"}
              </span>
            </span>
          </Button>
          <div className="grid gap-2 rounded-2xl bg-card p-4">
            <strong className="text-sm">Crie um PIN de 6 dígitos</strong>
            <InputOTP maxLength={6} value={pin} onChange={setPin} aria-label="PIN de 6 dígitos" inputMode="numeric" pattern="^[0-9]*$">
              <InputOTPGroup className="w-full justify-between">
                {Array.from({ length: 6 }).map((_, i) => <InputOTPSlot key={i} index={i} className="size-11 text-lg" />)}
              </InputOTPGroup>
            </InputOTP>
            <span className="text-xs text-muted-foreground">Evite repetições e sequências (ex.: 123456). Após 5 tentativas erradas, o acesso é bloqueado e reativado no balcão.</span>
          </div>
          {error ? <p role="alert" className="text-xs font-medium text-destructive">{error}</p> : null}
          <p className="text-xs text-muted-foreground">A loja nunca pede o seu PIN, CPF ou código por mensagem. O acesso vale só neste celular e pode ser desligado a qualquer momento.</p>
          <Button size="xl" className="mt-auto h-11" disabled={busy || pin.length !== 6} onClick={() => void submitPinActivation()}>
            {busy ? "Ativando…" : "Ativar acesso com PIN"}
          </Button>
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
          <>
            <h1 className="font-display text-2xl font-bold">Acesso ativado neste celular</h1>
            <p className="text-sm">
              {registeredMethod === "PASSKEY"
                ? "Chave de acesso (biometria/Passkey) registrada com sucesso neste aparelho."
                : registeredMethod === "PIN"
                  ? "PIN de 6 dígitos registrado com segurança. Você já pode abrir sua carteira."
                  : "Sessão ativada neste aparelho. Nenhuma biometria ou PIN adicional foi gravado ainda — você pode configurar no Perfil."}
            </p>
          </>
        )}
        <p className="text-xs text-muted-foreground">Perdeu o celular? Em Perfil você sai de todos os dispositivos, ou peça no balcão.</p>
        <Button asChild size="xl" className="mt-auto h-11 w-full"><Link href="/clube/carteira">Ver minha carteira</Link></Button>
      </PortalBody>
    </>
  )
}
