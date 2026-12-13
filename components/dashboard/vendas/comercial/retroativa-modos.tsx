"use client"

/**
 * Venda Completa — modo da venda retroativa (OMNI-COMMERCIAL-ENTERPRISE-EVOLUTION-001 · ADR-0026).
 *
 * A: pagamento hoje (caixa de hoje). B: venda e pagamento na data efetiva — lançada na sessão de
 * caixa ORIGINAL já fechada (lista vinda de `/api/ops/trocas/sessoes`). C: pagamento já registrado no
 * Financeiro — vínculo com uma entrada existente (`/api/comercial/pagamentos-existentes`).
 * Consultas só leem; quem valida e grava é o servidor na finalização.
 */
import { useEffect, useMemo, useState } from "react"
import { Loader2 } from "lucide-react"
import { Label } from "@/components/ui/label"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { ASSISTEC_LOJA_HEADER } from "@/lib/assistec-headers"
import {
  formatInstantBusinessPtBr,
  parseBusinessDateTimeLocal,
  selectCoveringCashSessionId,
} from "@/lib/pdv/trocas/troca-regularizacao-tempo"
import {
  FORMAS_PAGAMENTO_EXISTENTE,
  MODOS_RETROATIVA,
  modoRetroativa,
  type FormaPagamentoExistente,
  type ModoRetroativaUi,
  type PagamentoExistenteOpcao,
  type RetroativaForm,
  type SessaoFechadaOpcao,
} from "../venda-completa-comercial"

const brl = (n: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(n)

function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine !== false))
  useEffect(() => {
    const on = () => setOnline(true)
    const off = () => setOnline(false)
    window.addEventListener("online", on)
    window.addEventListener("offline", off)
    return () => {
      window.removeEventListener("online", on)
      window.removeEventListener("offline", off)
    }
  }, [])
  return online
}

type Props = {
  form: RetroativaForm
  setForm: (updater: (f: RetroativaForm) => RetroativaForm) => void
  storeId: string
  /** Carrinho tem aparelho por IMEI (bloqueia B). */
  temAparelho: boolean
  /** Total atual da venda (C exige igualdade com a entrada). */
  total: number
  /** Permissão de ver o Financeiro (C lista entradas financeiras). */
  podeVerFinanceiro: boolean
}

export function RetroativaModos({ form, setForm, storeId, temAparelho, total, podeVerFinanceiro }: Props) {
  const modo = modoRetroativa(form)
  const online = useOnline()
  const texto = MODOS_RETROATIVA.find((m) => m.modo === modo)?.texto ?? ""

  const escolher = (m: ModoRetroativaUi) =>
    setForm((f) => ({ ...f, modo: m, ...(m !== "regularizacao" ? { sessao: null } : {}), ...(m !== "pagamento_existente" ? { pagamentoExistente: null } : {}) }))

  const indisponivel = (m: ModoRetroativaUi): string | null => {
    if (m === "regularizacao" && temAparelho) return "Venda de aparelho por IMEI não é regularizada em caixa antigo."
    if (m === "pagamento_existente" && !podeVerFinanceiro) return "Requer acesso ao Financeiro."
    if (m !== "pagamento_hoje" && !online) return "Sem conexão: a consulta ao servidor é obrigatória."
    return null
  }

  return (
    <div className="min-w-0 space-y-2">
      <div role="radiogroup" aria-label="Como foi o pagamento" className="grid min-w-0 gap-1.5">
        {MODOS_RETROATIVA.map((m) => {
          const motivo = m.modo === modo ? null : indisponivel(m.modo)
          const ativo = m.modo === modo
          return (
            <button
              key={m.modo}
              type="button"
              role="radio"
              aria-checked={ativo}
              disabled={!!motivo}
              onClick={() => escolher(m.modo)}
              className={cn(
                "min-w-0 rounded-md border px-2 py-1.5 text-left text-[11px] transition-colors disabled:cursor-not-allowed disabled:opacity-60",
                ativo ? "border-primary bg-primary/10 text-foreground" : "border-border bg-background text-muted-foreground hover:bg-secondary",
              )}
            >
              <span className="block font-medium">{m.label}</span>
              {motivo && <span className="block text-[10px]">{motivo}</span>}
            </button>
          )
        })}
      </div>
      <p className="rounded-md border border-border bg-muted/40 px-2 py-1.5 text-[11px] text-muted-foreground">{texto}</p>
      {modo === "regularizacao" && <SessaoOriginal form={form} setForm={setForm} storeId={storeId} online={online} />}
      {modo === "pagamento_existente" && (
        <PagamentoExistente form={form} setForm={setForm} storeId={storeId} online={online} total={total} />
      )}
    </div>
  )
}

// ── B: sessão original fechada + horário ───────────────────────────────────

function SessaoOriginal({ form, setForm, storeId, online }: Pick<Props, "form" | "setForm" | "storeId"> & { online: boolean }) {
  const dia = form.dataEfetivaVenda
  const [sessoes, setSessoes] = useState<SessaoFechadaOpcao[]>([])
  const [carregando, setCarregando] = useState(false)
  const [erro, setErro] = useState("")

  useEffect(() => {
    if (!storeId || !/^\d{4}-\d{2}-\d{2}$/.test(dia) || !online) {
      setSessoes([])
      return
    }
    const ctrl = new AbortController()
    setCarregando(true)
    setErro("")
    fetch(`/api/ops/trocas/sessoes?dia=${encodeURIComponent(dia)}`, {
      headers: { [ASSISTEC_LOJA_HEADER]: storeId },
      credentials: "include",
      cache: "no-store",
      signal: ctrl.signal,
    })
      .then(async (r) => {
        const j = (await r.json().catch(() => ({}))) as { sessoes?: Array<{ id: string; abertaEm: string; fechadaEm: string | null; operador?: string | null; terminalId?: string | null }>; error?: string }
        if (ctrl.signal.aborted) return
        if (!r.ok) throw new Error(j.error || `Não foi possível listar as sessões (HTTP ${r.status}).`)
        const lista = (j.sessoes ?? []).filter((s): s is SessaoFechadaOpcao => typeof s.fechadaEm === "string")
        setSessoes(lista)
        if (lista.length === 0) setErro("Nenhuma sessão de caixa fechada nesse dia.")
      })
      .catch((e: unknown) => {
        if (!ctrl.signal.aborted) {
          setSessoes([])
          setErro(e instanceof Error ? e.message : String(e))
        }
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setCarregando(false)
      })
    return () => ctrl.abort()
  }, [dia, storeId, online])

  // Sessão escolhida que não pertence mais à lista do dia (data mudou) sai da seleção.
  const sessaoId = form.sessao?.id ?? ""
  useEffect(() => {
    if (sessaoId && !carregando && !sessoes.some((s) => s.id === sessaoId)) setForm((f) => ({ ...f, sessao: null }))
  }, [sessaoId, sessoes, carregando, setForm])

  const instante = useMemo(() => {
    const hora = form.horaOriginal ?? ""
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dia) || !/^\d{2}:\d{2}$/.test(hora)) return null
    const p = parseBusinessDateTimeLocal(`${dia}T${hora}`)
    return p.ok ? p.timestampMs : null
  }, [dia, form.horaOriginal])

  const definirHora = (hora: string) => {
    setForm((f) => {
      const next = { ...f, horaOriginal: hora }
      const p = /^\d{2}:\d{2}$/.test(hora) && dia ? parseBusinessDateTimeLocal(`${dia}T${hora}`) : null
      if (p?.ok && !f.sessao) {
        const cobre = selectCoveringCashSessionId(sessoes, p.timestampMs)
        const s = sessoes.find((x) => x.id === cobre)
        if (s) next.sessao = s
      }
      return next
    })
  }

  if (!dia) return <p className="text-[11px] text-muted-foreground">Informe a data efetiva para listar as sessões de caixa fechadas.</p>

  return (
    <div className="min-w-0 space-y-2 rounded-md border border-border bg-background p-2">
      <div className="grid min-w-0 gap-2 sm:grid-cols-2">
        <div className="min-w-0 space-y-1">
          <Label htmlFor="venda-retroativa-hora" className="text-[11px] text-muted-foreground">
            Horário original <span className="text-destructive">*</span>
          </Label>
          <Input
            id="venda-retroativa-hora"
            type="time"
            value={form.horaOriginal ?? ""}
            onChange={(e) => definirHora(e.target.value)}
            className="h-8 border-border bg-background text-xs"
          />
        </div>
        <div className="min-w-0 space-y-1">
          <Label htmlFor="venda-retroativa-sessao" className="text-[11px] text-muted-foreground">
            Sessão de caixa (fechada) <span className="text-destructive">*</span>
          </Label>
          <select
            id="venda-retroativa-sessao"
            value={sessaoId}
            disabled={carregando || sessoes.length === 0}
            onChange={(e) => setForm((f) => ({ ...f, sessao: sessoes.find((s) => s.id === e.target.value) ?? null }))}
            className="h-8 w-full min-w-0 rounded-md border border-border bg-background px-2 text-xs text-foreground disabled:opacity-60"
          >
            <option value="">{carregando ? "Carregando…" : "Selecione"}</option>
            {sessoes.map((s) => {
              const cobre = instante != null && instante >= Date.parse(s.abertaEm) && instante <= Date.parse(s.fechadaEm)
              return (
                <option key={s.id} value={s.id}>
                  {formatInstantBusinessPtBr(s.abertaEm)} → {formatInstantBusinessPtBr(s.fechadaEm)}
                  {s.operador ? ` · ${s.operador}` : ""}
                  {cobre ? " · cobre o horário" : ""}
                </option>
              )
            })}
          </select>
        </div>
      </div>
      {carregando && (
        <p className="flex items-center gap-1 text-[11px] text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" /> Consultando sessões…</p>
      )}
      {!online && <p className="text-[11px] text-destructive">Sem conexão: não é possível consultar as sessões.</p>}
      {erro && <p className="text-[11px] text-destructive" role="alert">{erro}</p>}
    </div>
  )
}

// ── C: pagamento já registrado ─────────────────────────────────────────────

function PagamentoExistente({ form, setForm, storeId, online, total }: Pick<Props, "form" | "setForm" | "storeId" | "total"> & { online: boolean }) {
  const [itens, setItens] = useState<PagamentoExistenteOpcao[]>([])
  const [carregando, setCarregando] = useState(false)
  const [erro, setErro] = useState("")
  const [recarregar, setRecarregar] = useState(0)

  useEffect(() => {
    if (!storeId || !online) return
    const ctrl = new AbortController()
    setCarregando(true)
    setErro("")
    fetch("/api/comercial/pagamentos-existentes", {
      headers: { [ASSISTEC_LOJA_HEADER]: storeId },
      credentials: "same-origin",
      cache: "no-store",
      signal: ctrl.signal,
    })
      .then(async (r) => {
        const j = (await r.json().catch(() => ({}))) as { pagamentos?: PagamentoExistenteOpcao[]; error?: string }
        if (ctrl.signal.aborted) return
        if (!r.ok) throw new Error(j.error || `Não foi possível listar os pagamentos (HTTP ${r.status}).`)
        setItens(j.pagamentos ?? [])
      })
      .catch((e: unknown) => {
        if (!ctrl.signal.aborted) {
          setItens([])
          setErro(e instanceof Error ? e.message : String(e))
        }
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setCarregando(false)
      })
    return () => ctrl.abort()
  }, [storeId, online, recarregar])

  const escolhido = form.pagamentoExistente?.id ?? ""
  const totalCent = Math.round(total * 100)

  return (
    <div className="min-w-0 space-y-2 rounded-md border border-border bg-background p-2">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <p className="min-w-0 text-[11px] font-medium text-foreground">Entradas dos últimos 60 dias ainda não vinculadas</p>
        <button
          type="button"
          onClick={() => setRecarregar((n) => n + 1)}
          disabled={carregando || !online}
          className="shrink-0 text-[11px] text-primary underline-offset-2 hover:underline disabled:opacity-60"
        >
          Atualizar
        </button>
      </div>
      {carregando && (
        <p className="flex items-center gap-1 text-[11px] text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" /> Consultando o Financeiro…</p>
      )}
      {!online && <p className="text-[11px] text-destructive">Sem conexão: não é possível consultar os pagamentos.</p>}
      {erro && <p className="text-[11px] text-destructive" role="alert">{erro}</p>}
      {!carregando && !erro && online && itens.length === 0 && (
        <p className="text-[11px] text-muted-foreground">Nenhuma entrada disponível para vínculo.</p>
      )}
      {itens.length > 0 && (
        <ul role="listbox" aria-label="Pagamento já registrado" className="max-h-44 min-w-0 space-y-1 overflow-y-auto">
          {itens.map((p) => {
            const sel = p.id === escolhido
            const confere = Math.round(p.valor * 100) === totalCent
            return (
              <li key={p.id} className="min-w-0">
                <button
                  type="button"
                  role="option"
                  aria-selected={sel}
                  onClick={() => setForm((f) => ({ ...f, pagamentoExistente: sel ? null : p }))}
                  className={cn(
                    "flex w-full min-w-0 items-start justify-between gap-2 rounded-md border px-2 py-1.5 text-left text-[11px]",
                    sel ? "border-primary bg-primary/10" : "border-border hover:bg-secondary",
                  )}
                >
                  <span className="min-w-0">
                    <span className="block truncate text-foreground">{p.descricao || "Entrada sem descrição"}</span>
                    <span className="block text-[10px] text-muted-foreground">
                      {formatInstantBusinessPtBr(p.createdAt)}{p.carteira ? ` · ${p.carteira}` : ""}
                    </span>
                  </span>
                  <span className={cn("shrink-0 tabular-nums font-medium", confere ? "text-foreground" : "text-muted-foreground")}>
                    {brl(p.valor)}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
      <div className="min-w-0 space-y-1">
        <Label htmlFor="venda-retroativa-forma-existente" className="text-[11px] text-muted-foreground">Forma em que foi recebido</Label>
        <select
          id="venda-retroativa-forma-existente"
          value={form.formaPagamentoExistente ?? "pix"}
          onChange={(e) => setForm((f) => ({ ...f, formaPagamentoExistente: e.target.value as FormaPagamentoExistente }))}
          className="h-8 w-full min-w-0 rounded-md border border-border bg-background px-2 text-xs text-foreground"
        >
          {FORMAS_PAGAMENTO_EXISTENTE.map((f) => (
            <option key={f.forma} value={f.forma}>{f.label}</option>
          ))}
        </select>
      </div>
      <p className="text-[10px] text-muted-foreground">
        Ao finalizar, a venda é registrada já paga por esta entrada (o total precisa ser igual ao valor dela). Nenhuma entrada nova é criada.
      </p>
    </div>
  )
}
