"use client"

import { useCallback, useEffect, useState } from "react"
import { AlertTriangle, CalendarClock, CheckCircle2, Copy, CreditCard, FlaskConical, Loader2, QrCode, RefreshCw, ShieldAlert, Users } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { PainelAssinatura } from "@/lib/saas/billing/servidor"

/**
 * "Minha assinatura" da organização — SAAS-003 (§11 do GOAL).
 *
 * Tudo que aparece vem do servidor (`/api/saas/assinatura`); a tela nunca calcula preço nem decide
 * acesso. O AMBIENTE é sempre exibido (laboratório sintético · Sandbox · desligado) e cobrança
 * sintética é marcada como tal. Não existe formulário de cartão: cartão só no checkout hospedado
 * do provedor.
 */

type Estado = { fase: "carregando" } | { fase: "erro"; mensagem: string } | { fase: "pronto"; painel: PainelAssinatura }
type Acao = "contratar" | "reativar" | "cancelar"

const brl = (centavos: number) => (centavos / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
const data = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }) : "—")

const STATUS_ROTULO: Record<string, string> = {
  trialing: "Teste grátis",
  trial_expired: "Teste encerrado",
  pending_payment: "Aguardando pagamento",
  active: "Ativa",
  past_due: "Pagamento em atraso",
  canceled: "Cancelada",
  suspended: "Suspensa",
}
const COBRANCA_ROTULO: Record<string, string> = {
  pendente: "Pendente",
  paga: "Paga",
  vencida: "Vencida",
  estornada: "Estornada",
  estorno_parcial: "Estorno parcial",
  contestada: "Contestada",
  cancelada: "Cancelada",
  recusada: "Recusada",
  em_analise: "Em análise",
  divergente: "Em revisão",
}

function rotuloStatus(p: PainelAssinatura): string {
  if (p.assinatura.suspensa) return "Suspensa pela equipe OmniGestão"
  return STATUS_ROTULO[p.assinatura.statusComercial] ?? p.assinatura.statusComercial
}

export function MinhaAssinaturaOrganizacao() {
  const [estado, setEstado] = useState<Estado>({ fase: "carregando" })
  const [aviso, setAviso] = useState<{ tipo: "ok" | "erro" | "pendente"; texto: string } | null>(null)
  const [dialogo, setDialogo] = useState<Acao | null>(null)
  const [metodo, setMetodo] = useState<"pix" | "cartao">("pix")
  const [documento, setDocumento] = useState("")
  const [enviando, setEnviando] = useState(false)
  const [pix, setPix] = useState<{ payload: string; imagemBase64: string | null; sintetico: boolean } | null>(null)

  const carregar = useCallback(async () => {
    try {
      const r = await fetch("/api/saas/assinatura", { cache: "no-store" })
      const j = (await r.json().catch(() => null)) as { ok?: boolean; painel?: PainelAssinatura; error?: string } | null
      if (!r.ok || !j?.ok || !j.painel) {
        setEstado({ fase: "erro", mensagem: j?.error ?? "Não foi possível carregar a assinatura." })
        return
      }
      setEstado({ fase: "pronto", painel: j.painel })
    } catch {
      setEstado({ fase: "erro", mensagem: "Sem conexão. Tente de novo." })
    }
  }, [])

  useEffect(() => {
    void carregar()
    const retorno = new URLSearchParams(window.location.search).get("checkout")
    // O retorno do checkout NÃO é prova de pagamento: só avisamos e conferimos no servidor.
    if (retorno === "concluido") setAviso({ tipo: "pendente", texto: "Recebemos o retorno do pagamento. A confirmação vem do provedor e pode levar alguns minutos." })
    if (retorno === "cancelado" || retorno === "expirado") setAviso({ tipo: "erro", texto: "O pagamento com cartão não foi concluído. Nada foi cobrado." })
  }, [carregar])

  const enviar = async (corpo: Record<string, unknown>) => {
    setEnviando(true)
    setAviso(null)
    try {
      const r = await fetch("/api/saas/assinatura", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo), cache: "no-store" })
      const j = (await r.json().catch(() => null)) as { ok?: boolean; estado?: string; checkoutUrl?: string | null; codigo?: string; error?: string } | null
      if (j?.ok && j.checkoutUrl) {
        window.location.assign(j.checkoutUrl)
        return
      }
      if (j?.ok) {
        setAviso({ tipo: "ok", texto: j.estado === "cancelada" ? "Renovação cancelada. O acesso continua até o fim do período já pago." : j.codigo === "VERIFICADA" ? "Situação conferida com o provedor." : "Assinatura registrada. Pague a cobrança Pix para manter o acesso." })
      } else if (r.status === 202) {
        setAviso({ tipo: "pendente", texto: j?.error ?? "Ainda não recebemos a confirmação do provedor. Nada será cobrado em duplicidade." })
      } else {
        setAviso({ tipo: "erro", texto: j?.error ?? "Não foi possível concluir agora." })
      }
    } catch {
      setAviso({ tipo: "pendente", texto: "A conexão caiu antes da resposta. Use “Conferir pagamento” antes de tentar de novo — nada será cobrado em duplicidade." })
    } finally {
      setEnviando(false)
      setDialogo(null)
      void carregar()
    }
  }

  const abrirPix = async (cobrancaId: string) => {
    setPix(null)
    const r = await fetch(`/api/saas/assinatura/pix?cobranca=${encodeURIComponent(cobrancaId)}`, { cache: "no-store" })
    const j = (await r.json().catch(() => null)) as { ok?: boolean; pix?: { payload: string; imagemBase64: string | null; sintetico: boolean }; error?: string } | null
    if (j?.ok && j.pix) setPix(j.pix)
    else setAviso({ tipo: "erro", texto: j?.error ?? "Pix indisponível agora." })
  }

  if (estado.fase === "carregando") {
    return (
      <div className="flex min-h-[40vh] min-w-0 items-center justify-center gap-2 text-sm text-muted-foreground" data-testid="assinatura-carregando">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> Carregando assinatura…
      </div>
    )
  }
  if (estado.fase === "erro") {
    return (
      <Card className="mx-auto mt-6 max-w-xl min-w-0" data-testid="assinatura-erro">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base"><AlertTriangle className="h-4 w-4 text-destructive" aria-hidden="true" /> Assinatura indisponível</CardTitle>
          <CardDescription>{estado.mensagem}</CardDescription>
        </CardHeader>
        <CardContent><Button variant="outline" onClick={() => { setEstado({ fase: "carregando" }); void carregar() }}><RefreshCw className="mr-2 h-4 w-4" /> Tentar de novo</Button></CardContent>
      </Card>
    )
  }

  const p = estado.painel
  const a = p.assinatura
  const precisaDocumento = !p.organizacao.documentoInformado
  const acaoContratar: Acao = p.acoes.reativar ? "reativar" : "contratar"

  return (
    <div className="mx-auto flex w-full max-w-5xl min-w-0 flex-col gap-4 py-2" data-testid="minha-assinatura">
      <AmbienteFaixa painel={p} />

      <div className="flex min-w-0 flex-col gap-1">
        <h1 className="text-xl font-semibold text-foreground">Minha assinatura</h1>
        <p className="text-sm text-muted-foreground">{p.organizacao.nome}</p>
      </div>

      {aviso ? (
        <div
          role="status"
          data-testid="assinatura-aviso"
          className={`min-w-0 rounded-md border px-3 py-2 text-sm ${aviso.tipo === "erro" ? "border-destructive/40 bg-destructive/10 text-foreground" : aviso.tipo === "pendente" ? "border-border bg-muted text-foreground" : "border-primary/40 bg-primary/10 text-foreground"}`}
        >
          {aviso.texto}
        </div>
      ) : null}

      {p.operacao.estado === "desconhecida" || p.operacao.estado === "revisao" ? (
        <div className="flex min-w-0 items-start gap-2 rounded-md border border-border bg-muted px-3 py-2 text-sm text-foreground" data-testid="assinatura-incerta">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0">
            {p.operacao.estado === "revisao"
              ? "Uma operação de cobrança está em revisão pela equipe OmniGestão. Nenhuma nova cobrança será criada até a conferência."
              : "Ainda não temos a confirmação do provedor para a última operação. Estamos conferindo — nada será cobrado em duplicidade."}
          </span>
        </div>
      ) : null}

      <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-3">
        <Card className="min-w-0 md:col-span-2">
          <CardHeader className="pb-3">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <CardTitle className="min-w-0 text-base">{p.plano.nome}</CardTitle>
              <Badge variant={a.modo === "pleno" ? "secondary" : "destructive"} data-testid="assinatura-status">{rotuloStatus(p)}</Badge>
            </div>
            <CardDescription>
              {brl(p.plano.precoPorLojaCentavos)} por loja/mês · {p.organizacao.lojas} {p.organizacao.lojas === 1 ? "loja" : "lojas"} ·{" "}
              <span className="font-medium text-foreground" data-testid="assinatura-total">{brl(p.plano.totalMensalCentavos)}/mês</span>
            </CardDescription>
          </CardHeader>
          <CardContent className="grid min-w-0 grid-cols-1 gap-3 text-sm sm:grid-cols-2">
            <Linha icone={<CalendarClock className="h-4 w-4" />} rotulo="Teste grátis" valor={a.diasRestantesTeste !== null ? `${a.diasRestantesTeste} ${a.diasRestantesTeste === 1 ? "dia restante" : "dias restantes"} (até ${data(a.trialEndsAt)})` : a.trialEndsAt ? `Encerrado em ${data(a.trialEndsAt)}` : "—"} />
            <Linha icone={<CalendarClock className="h-4 w-4" />} rotulo="Próxima cobrança" valor={p.proximaCobranca ? `${data(p.proximaCobranca.venceEm)} · ${brl(p.proximaCobranca.valorCentavos)}` : a.contratada && a.currentPeriodEnd ? data(a.currentPeriodEnd) : "—"} />
            <Linha icone={<CreditCard className="h-4 w-4" />} rotulo="Forma de pagamento" valor={a.metodo === "pix" ? "Pix mensal" : a.metodo === "cartao" ? "Cartão (recorrente)" : "Não contratada"} />
            <Linha icone={<Users className="h-4 w-4" />} rotulo="Usuários desta loja" valor={p.usuarios.limite !== null ? `${p.usuarios.usados} de ${p.usuarios.limite}` : String(p.usuarios.usados)} />
            {a.cancelada && a.currentPeriodEnd ? <Linha icone={<CalendarClock className="h-4 w-4" />} rotulo="Acesso pago até" valor={data(a.currentPeriodEnd)} /> : null}
            {a.suspensa ? <p className="text-xs text-muted-foreground sm:col-span-2">Pagamentos continuam sendo aceitos, mas a suspensão só é retirada pela equipe OmniGestão.</p> : null}
          </CardContent>
        </Card>

        <Card className="min-w-0">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Ações</CardTitle>
            {!p.podeGerenciar ? <CardDescription>Só o administrador responsável pela assinatura pode alterar a cobrança.</CardDescription> : null}
          </CardHeader>
          <CardContent className="flex min-w-0 flex-col gap-2">
            {p.acoes.contratar || p.acoes.reativar ? (
              <Button onClick={() => { setMetodo("pix"); setDialogo(acaoContratar) }} disabled={enviando} data-testid="assinatura-contratar">
                {p.acoes.reativar ? "Reativar assinatura" : a.statusComercial === "trialing" ? "Assinar e manter meus dias grátis" : "Assinar agora"}
              </Button>
            ) : null}
            {p.operacao.estado === "checkout" && p.operacao.checkoutUrl ? (
              <Button variant="secondary" onClick={() => window.location.assign(p.operacao.checkoutUrl!)}>Continuar pagamento com cartão</Button>
            ) : null}
            {p.acoes.regularizar && p.proximaCobranca && p.proximaCobranca.metodo === "pix" ? (
              <Button variant="secondary" onClick={() => void abrirPix(p.proximaCobranca!.id)} data-testid="assinatura-pagar-pix"><QrCode className="mr-2 h-4 w-4" /> Pagar com Pix</Button>
            ) : null}
            {p.podeGerenciar && p.ambiente.modo !== "desligado" ? (
              <Button variant="outline" onClick={() => void enviar({ acao: "verificar" })} disabled={enviando} data-testid="assinatura-verificar">
                {enviando ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />} Conferir pagamento
              </Button>
            ) : null}
            {p.acoes.cancelar ? (
              <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setDialogo("cancelar")} disabled={enviando} data-testid="assinatura-cancelar">Cancelar renovação</Button>
            ) : null}
            {p.ambiente.modo === "desligado" ? <p className="text-xs text-muted-foreground">{p.ambiente.detalhe}</p> : null}
          </CardContent>
        </Card>
      </div>

      {pix ? (
        <Card className="min-w-0" data-testid="assinatura-pix">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base"><QrCode className="h-4 w-4" /> Pix {pix.sintetico ? <Badge variant="outline">SINTÉTICO — não pague</Badge> : null}</CardTitle>
            <CardDescription>{pix.sintetico ? "Código gerado pelo laboratório. Não é um Pix real e não deve ser pago." : "Pague pelo app do seu banco. A confirmação chega em instantes."}</CardDescription>
          </CardHeader>
          <CardContent className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start">
            {pix.imagemBase64 && !pix.sintetico ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={`data:image/png;base64,${pix.imagemBase64}`} alt="QR Code Pix" className="h-40 w-40 shrink-0 rounded-md border border-border bg-background" />
            ) : null}
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <code className="block min-w-0 break-all rounded-md border border-border bg-muted p-2 text-xs text-foreground">{pix.payload}</code>
              <Button variant="outline" size="sm" className="self-start" onClick={() => void navigator.clipboard?.writeText(pix.payload)}><Copy className="mr-2 h-4 w-4" /> Copiar código</Button>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <Card className="min-w-0">
        <CardHeader className="pb-3"><CardTitle className="text-base">Histórico de cobranças</CardTitle></CardHeader>
        <CardContent className="min-w-0">
          {p.cobrancas.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhuma cobrança ainda.</p>
          ) : (
            <ul className="flex min-w-0 flex-col divide-y divide-border" data-testid="assinatura-historico">
              {p.cobrancas.map((c) => (
                <li key={c.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2 text-sm">
                  <span className="min-w-0 text-foreground">{data(c.venceEm)} · {c.metodo === "pix" ? "Pix" : "Cartão"}</span>
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="font-medium text-foreground">{brl(c.valorCentavos)}</span>
                    <Badge variant={c.status === "paga" ? "secondary" : "outline"}>{COBRANCA_ROTULO[c.status] ?? c.status}</Badge>
                    {c.sintetica ? <Badge variant="outline">sintética</Badge> : null}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Dialog open={dialogo !== null} onOpenChange={(o) => (!o && !enviando ? setDialogo(null) : undefined)}>
        <DialogContent className="max-w-md">
          {dialogo === "cancelar" ? (
            <>
              <DialogHeader>
                <DialogTitle>Cancelar a renovação?</DialogTitle>
                <DialogDescription>
                  Nenhuma nova cobrança será gerada. O acesso continua até {a.currentPeriodEnd ? data(a.currentPeriodEnd) : "o fim do período já pago"}; nenhum dado é apagado e nenhum usuário é desativado.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button variant="outline" onClick={() => setDialogo(null)} disabled={enviando}>Voltar</Button>
                <Button variant="destructive" onClick={() => void enviar({ acao: "cancelar", confirmacao: true })} disabled={enviando} data-testid="assinatura-confirmar-cancelar">
                  {enviando ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null} Cancelar renovação
                </Button>
              </DialogFooter>
            </>
          ) : dialogo ? (
            <>
              <DialogHeader>
                <DialogTitle>{dialogo === "reativar" ? "Reativar assinatura" : "Confirmar assinatura"}</DialogTitle>
                <DialogDescription>
                  {brl(p.plano.totalMensalCentavos)}/mês ({p.organizacao.lojas} {p.organizacao.lojas === 1 ? "loja" : "lojas"}).{" "}
                  {a.statusComercial === "trialing" && a.diasRestantesTeste !== null ? `Seus ${a.diasRestantesTeste} dias grátis continuam: a primeira cobrança vence em ${data(a.trialEndsAt)}.` : dialogo === "reativar" && a.currentPeriodEnd ? `A próxima cobrança vence em ${data(a.currentPeriodEnd)}, quando termina o período já pago.` : "A primeira cobrança vence hoje."}
                </DialogDescription>
              </DialogHeader>
              <div className="flex min-w-0 flex-col gap-3">
                <div className="grid min-w-0 grid-cols-2 gap-2" role="radiogroup" aria-label="Forma de pagamento">
                  <Button type="button" variant={metodo === "pix" ? "default" : "outline"} onClick={() => setMetodo("pix")} aria-pressed={metodo === "pix"} data-testid="assinatura-metodo-pix">Pix mensal</Button>
                  <Button type="button" variant={metodo === "cartao" ? "default" : "outline"} onClick={() => setMetodo("cartao")} disabled={!p.acoes.cartaoDisponivel} aria-pressed={metodo === "cartao"}>Cartão</Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  {metodo === "pix" ? "Todo mês uma cobrança Pix é gerada 5 dias antes do vencimento. Sem boleto, sem débito automático." : "Você será levado à página segura do provedor. Nenhum dado de cartão passa pelo OmniGestão."}
                  {!p.acoes.cartaoDisponivel ? " Cartão ainda não está disponível neste ambiente." : ""}
                </p>
                {precisaDocumento ? (
                  <div className="flex min-w-0 flex-col gap-1">
                    <Label htmlFor="assinatura-documento">CPF ou CNPJ do responsável</Label>
                    <Input id="assinatura-documento" inputMode="numeric" autoComplete="off" value={documento} onChange={(e) => setDocumento(e.target.value)} maxLength={18} data-testid="assinatura-documento" />
                  </div>
                ) : null}
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setDialogo(null)} disabled={enviando}>Voltar</Button>
                <Button
                  onClick={() => void enviar({ acao: dialogo, metodo, ...(precisaDocumento ? { documento } : {}), confirmacao: true })}
                  disabled={enviando || (precisaDocumento && documento.replace(/\D/g, "").length < 11)}
                  data-testid="assinatura-confirmar"
                >
                  {enviando ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <CheckCircle2 className="mr-2 h-4 w-4" />} Confirmar
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  )
}

function AmbienteFaixa({ painel }: { painel: PainelAssinatura }) {
  const modo = painel.ambiente.modo
  return (
    <div
      data-testid="assinatura-ambiente"
      data-ambiente={modo}
      className={`flex min-w-0 items-start gap-2 rounded-md border px-3 py-2 text-xs ${modo === "laboratorio" || modo === "sandbox" ? "border-destructive/40 bg-destructive/10 text-foreground" : "border-border bg-muted text-muted-foreground"}`}
    >
      <FlaskConical className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0"><span className="font-semibold">{painel.ambiente.titulo}</span> — {painel.ambiente.detalhe}</span>
    </div>
  )
}

function Linha({ icone, rotulo, valor }: { icone: React.ReactNode; rotulo: string; valor: string }) {
  return (
    <div className="flex min-w-0 items-start gap-2">
      <span className="mt-0.5 shrink-0 text-muted-foreground" aria-hidden="true">{icone}</span>
      <div className="flex min-w-0 flex-col">
        <span className="text-xs text-muted-foreground">{rotulo}</span>
        <span className="min-w-0 break-words text-foreground">{valor}</span>
      </div>
    </div>
  )
}
