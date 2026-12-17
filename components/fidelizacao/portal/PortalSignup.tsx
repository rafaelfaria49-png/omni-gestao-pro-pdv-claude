"use client"

import { useState } from "react"
import { CheckCircle2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PortalBody, PortalTopBar } from "./PortalShell"

/**
 * Cadastro pelo próprio cliente (QR no balcão): dados mínimos → regulamento e consentimentos → mostrar
 * ao atendente. Somente TELAS. O envio real, o código de confirmação e a expiração são do servidor
 * (Claude Code). Sem confirmação no balcão, nada vira membro. Em demonstração nada é enviado.
 */
export function PortalSignup({ clubName, regulamentoVersion, summary, demo, storeId }: { clubName: string; regulamentoVersion: string; summary: string; demo: boolean; storeId?: string | null }) {
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [name, setName] = useState("")
  const [phone, setPhone] = useState("")
  const [day, setDay] = useState("")
  const [month, setMonth] = useState("")
  const [rules, setRules] = useState(false)
  const [alerts, setAlerts] = useState(false)
  const [offers, setOffers] = useState(false)
  const digits = phone.replace(/\D/g, "")
  const phoneOk = digits.length === 10 || digits.length === 11
  const nameOk = name.trim().length >= 2
  const bdayOk = (!day && !month) || (/^\d{1,2}$/.test(day) && /^\d{1,2}$/.test(month) && +day >= 1 && +day <= 31 && +month >= 1 && +month <= 12)
  const lojaQs = storeId ? `?loja=${encodeURIComponent(storeId)}` : ""

  // Em modo REAL a adesão é presencial no balcão com confirmação do atendente (nunca stub de código vazio · P0-2).
  if (!demo) {
    return (
      <>
        <PortalTopBar back={`/clube${lojaQs}`} title={<strong>{clubName}</strong>} />
        <PortalBody>
          <h1 className="font-display text-2xl font-bold">Adesão presencial no balcão</h1>
          <p className="text-sm text-muted-foreground">
            Para proteger o seu saldo e seus dados, a adesão ao {clubName} é concluída no balcão ou na recepção da loja, em menos de 1 minuto.
          </p>
          <div className="rounded-2xl bg-card p-4 text-sm">
            <strong className="block">Resumo do regulamento ({regulamentoVersion})</strong>
            <p className="mt-1 text-muted-foreground">{summary}</p>
            <a href={`/clube/regulamento${lojaQs}`} className="mt-1 inline-flex min-h-11 items-center font-semibold text-primary underline-offset-4 hover:underline">
              Ler regulamento completo
            </a>
          </div>
          <ol className="grid gap-2 text-sm text-muted-foreground">
            <li className="rounded-2xl border border-border p-3">1. Peça ao atendente para ativar seu cadastro no Clube.</li>
            <li className="rounded-2xl border border-border p-3">2. Receba o código presencial de uso único e escaneie o QR ou digite o código abaixo.</li>
            <li className="rounded-2xl border border-border p-3">3. Crie seu PIN de 6 dígitos ou biometria neste celular.</li>
          </ol>
          <Button asChild size="xl" className="mt-auto h-11">
            <a href="/clube/ativar">Já tenho um código de ativação</a>
          </Button>
        </PortalBody>
      </>
    )
  }

  if (step === 1) {
    return (
      <>
        <PortalTopBar title={<strong>{clubName}</strong>} right={<span className="text-xs text-muted-foreground">1 de 2</span>} />
        <PortalBody>
          <h1 className="font-display text-2xl font-bold">Entre no Clube em 1 minuto</h1>
          <p className="text-sm text-muted-foreground">Grátis. Você ganha cashback nas compras e o bônus de boas-vindas da sua primeira assistência.</p>
          <form className="grid gap-4" onSubmit={(e) => { e.preventDefault(); if (nameOk && phoneOk && bdayOk) setStep(2) }}>
            <div className="grid gap-1.5"><Label htmlFor="cad-nome">Nome</Label><Input id="cad-nome" autoComplete="name" className="h-11" value={name} onChange={(e) => setName(e.target.value)} /></div>
            <div className="grid gap-1.5">
              <Label htmlFor="cad-tel">Celular com WhatsApp</Label>
              <Input id="cad-tel" type="tel" autoComplete="tel-national" inputMode="tel" className="h-11" value={phone} onChange={(e) => setPhone(e.target.value)} aria-invalid={phone.length > 0 && !phoneOk ? true : undefined} aria-describedby="cad-tel-h" />
              <span id="cad-tel-h" className="text-xs text-muted-foreground">Usado para identificar você no balcão. Não dá acesso à carteira.</span>
            </div>
            <fieldset className="grid gap-1.5">
              <legend className="text-sm font-medium">Aniversário (opcional)</legend>
              <div className="grid grid-cols-2 gap-2">
                <Input aria-label="Dia" placeholder="Dia" inputMode="numeric" className="h-11" value={day} onChange={(e) => setDay(e.target.value)} />
                <Input aria-label="Mês" placeholder="Mês" inputMode="numeric" className="h-11" value={month} onChange={(e) => setMonth(e.target.value)} />
              </div>
              <span className="text-xs text-muted-foreground">Sem o ano. Só para um mimo no seu mês.</span>
            </fieldset>
            <p className="text-xs text-muted-foreground">Não pedimos CPF, e-mail nem endereço.</p>
            <Button type="submit" size="xl" className="h-11" disabled={!nameOk || !phoneOk || !bdayOk}>Continuar</Button>
          </form>
        </PortalBody>
      </>
    )
  }
  if (step === 2) {
    return (
      <>
        <PortalTopBar title="2 de 2" right={<Button variant="ghost" size="lg" className="h-11" onClick={() => setStep(1)}>Voltar</Button>} />
        <PortalBody>
          <h1 className="font-display text-2xl font-bold">Combinado?</h1>
          <div className="rounded-2xl bg-card p-4 text-sm">
            <strong className="block">Resumo do regulamento ({regulamentoVersion})</strong>
            <p className="mt-1 text-muted-foreground">{summary}</p>
            <a href="/clube/regulamento" className="mt-1 inline-flex min-h-11 items-center font-semibold text-primary underline-offset-4 hover:underline">Ler completo</a>
          </div>
          <div className="grid gap-1">
            <label className="flex min-h-12 cursor-pointer items-start gap-3 py-1 text-sm"><Checkbox className="mt-0.5" checked={rules} onCheckedChange={(v) => setRules(v === true)} /><span><strong>Li e aceito o regulamento</strong> e o uso dos meus dados para o Clube. <span className="text-muted-foreground">Obrigatório</span></span></label>
            <label className="flex min-h-12 cursor-pointer items-start gap-3 py-1 text-sm"><Checkbox className="mt-0.5" checked={alerts} onCheckedChange={(v) => setAlerts(v === true)} /><span><strong>Avisos de saldo e vencimento</strong> por WhatsApp. <span className="text-muted-foreground">Opcional</span></span></label>
            <label className="flex min-h-12 cursor-pointer items-start gap-3 py-1 text-sm"><Checkbox className="mt-0.5" checked={offers} onCheckedChange={(v) => setOffers(v === true)} /><span><strong>Ofertas e campanhas</strong> por WhatsApp. <span className="text-muted-foreground">Opcional · desligue quando quiser</span></span></label>
          </div>
          <p className="text-xs text-muted-foreground">Os opcionais vêm desmarcados. Recusar não muda os seus benefícios.</p>
          <Button size="xl" className="mt-auto h-11" disabled={!rules} onClick={() => setStep(3)}>Entrar no Clube</Button>
        </PortalBody>
      </>
    )
  }
  return (
    <>
      <PortalTopBar title={<strong>{clubName}</strong>} />
      <PortalBody className="items-center text-center">
        <CheckCircle2 className="mt-6 size-12 text-success" aria-hidden="true" />
        {demo ? (
          <>
            <h1 className="font-display text-2xl font-bold">Prévia: mostre ao atendente</h1>
            <p className="text-sm font-semibold text-warning">Demonstração: nenhum cadastro foi enviado e nenhum código foi gerado.</p>
          </>
        ) : (
          <h1 className="font-display text-2xl font-bold">Mostre esta tela ao atendente</h1>
        )}
        <p className="text-sm">O atendente confirma o seu celular e, se você quiser, já ativa o acesso à sua carteira neste aparelho.</p>
        <div className="w-full rounded-2xl bg-card p-5">
          <span className="text-xs text-muted-foreground">Código de confirmação</span>
          <p className="font-display text-3xl font-bold tracking-[0.3em]">{demo ? "— —" : ""}</p>
          <span className="text-xs text-muted-foreground">vale por 30 minutos</span>
        </div>
        <p className="text-xs text-muted-foreground">Sem confirmação no balcão, o cadastro expira em 7 dias e nenhum dado fica guardado.</p>
      </PortalBody>
    </>
  )
}
