"use client"

/**
 * GM-CONEXOES-ANDROID-001 — Central de Conexões do Gestor Money.
 *
 * Mostra e controla: WhatsApp (atalho para o pareamento já existente), celulares Android
 * vinculados (pareamento por código/QR, revogação), movimentações capturadas de notificações
 * bancárias aguardando decisão, histórico de conexões e diagnóstico.
 *
 * "Lançar" NÃO grava nada por aqui: abre o lançamento rápido já existente (fronteira G001/G004)
 * com os campos preenchidos; só depois do sucesso a captura é marcada como confirmada.
 * Pareamento do celular ≠ cadastro de número WhatsApp Business na Meta.
 */
import * as React from "react"
import qrcode from "qrcode-generator"
import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowUpCircle,
  BellRing,
  CheckCircle2,
  History,
  Loader2,
  MessageSquare,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Stethoscope,
  Unplug,
  XCircle,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { formatarCentavosBRL } from "@/lib/gestor-money/money"
import { calcularContagemRegressiva } from "@/lib/gestor-money/whatsapp-pairing"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

export type CapturaPendente = {
  id: string
  instituicao: string
  tipo: string
  direcao: "ENTRADA" | "SAIDA"
  valorCentavos: string
  ocorridoEm: string
  descricao: string | null
  possivelDuplicataDe: string | null
  dispositivoNome: string
}

type Dispositivo = {
  id: string
  nome: string
  plataforma: string
  modelo: string | null
  appVersao: string | null
  estado: "ATIVO" | "REVOGADO"
  permissoes: { notificacoes?: boolean; apps?: string[] } | null
  criadoEm: string
  ultimoAcessoEm: string | null
  ultimaSincronizacaoEm: string | null
  revogadoEm: string | null
  revogacaoMotivo: string | null
}

type Evento = { id: string; tipo: string; dispositivoId: string | null; detalhe: string | null; criadoEm: string }

type Conexoes = {
  dispositivos: Dispositivo[]
  pareamentoPendente: { expiraEm: string } | null
  eventos: Evento[]
  capturasPendentes: number
}

type CodigoGerado = { codigo: string; expiraEm: string; qr: string }

const ROTULO_TIPO: Record<string, string> = {
  PIX_RECEBIDO: "Pix recebido",
  PIX_ENVIADO: "Pix enviado",
  COMPRA_CARTAO: "Compra no cartão",
  PAGAMENTO: "Pagamento",
  TRANSFERENCIA_ENVIADA: "Transferência enviada",
  TRANSFERENCIA_RECEBIDA: "Transferência recebida",
  RECEBIMENTO: "Recebimento",
}

const ROTULO_EVENTO: Record<string, string> = {
  PAREAMENTO_GERADO: "Código de conexão gerado",
  PAREAMENTO_CANCELADO: "Código de conexão cancelado",
  PAREAMENTO_EXPIRADO: "Código usado após expirar",
  PAREADO: "Celular conectado",
  REVOGADO: "Celular desconectado",
  CAPTURA_CONFIGURADA: "Captura de notificações ativada",
  CAPTURA_DESATIVADA: "Captura de notificações desativada",
  SINCRONIZADO: "Movimentações sincronizadas",
}

const MOTIVO_REVOGACAO: Record<string, string> = {
  USUARIO: "pelo painel",
  APARELHO: "pelo próprio celular",
  CONTA_INATIVA: "conta desativada",
  SUBSTITUIDO: "app reinstalado neste celular",
}

function dataHora(iso: string | null): string {
  if (!iso) return "—"
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return "—"
  return d.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })
}

async function chamar<T>(url: string, init?: RequestInit): Promise<{ ok: true; dados: T } | { ok: false; status: number; erro: string }> {
  try {
    const res = await fetch(url, { cache: "no-store", credentials: "same-origin", ...init,
      headers: { ...(init?.body ? { "Content-Type": "application/json" } : {}), ...(init?.headers ?? {}) } })
    const body = (await res.json().catch(() => null)) as ({ ok?: boolean; error?: string } & T) | null
    if (!res.ok || !body?.ok) return { ok: false, status: res.status, erro: body?.error ?? "Não foi possível concluir agora." }
    return { ok: true, dados: body }
  } catch {
    return { ok: false, status: 0, erro: "Sem conexão com o servidor." }
  }
}

function QrSvg({ valor }: { valor: string }) {
  const svg = React.useMemo(() => {
    const qr = qrcode(0, "M")
    qr.addData(valor)
    qr.make()
    return qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true })
  }, [valor])
  return (
    <div
      role="img"
      aria-label="QR Code de conexão do celular"
      className="h-44 w-44 rounded-xl bg-white p-1 [&>svg]:h-full [&>svg]:w-full"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  )
}

export function ConnectionsView({
  demonstracao,
  perfilNome,
  onAbrirWhatsApp,
  onLancarCaptura,
  versaoCapturas,
}: {
  demonstracao: boolean
  perfilNome: string
  onAbrirWhatsApp: () => void
  onLancarCaptura: (c: CapturaPendente) => void
  /** Incrementado pelo pai depois que uma captura foi confirmada, para recarregar a lista. */
  versaoCapturas: number
}) {
  const [estado, setEstado] = React.useState<"carregando" | "pronto" | "desligado" | "erro">("carregando")
  const [erro, setErro] = React.useState<string | null>(null)
  const [conexoes, setConexoes] = React.useState<Conexoes | null>(null)
  const [capturas, setCapturas] = React.useState<CapturaPendente[]>([])
  const [codigo, setCodigo] = React.useState<CodigoGerado | null>(null)
  const [gerando, setGerando] = React.useState(false)
  const [agora, setAgora] = React.useState(() => Date.now())
  const [revogar, setRevogar] = React.useState<Dispositivo | null>(null)
  const [ocupado, setOcupado] = React.useState<string | null>(null)

  const carregar = React.useCallback(async () => {
    if (demonstracao) {
      setEstado("desligado")
      return
    }
    const [c, p] = await Promise.all([
      chamar<Conexoes>("/api/gestor-money/conexoes"),
      chamar<{ itens: CapturaPendente[] }>("/api/gestor-money/conexoes/capturas?estado=PENDENTE"),
    ])
    if (!c.ok) {
      setEstado(c.status === 404 ? "desligado" : "erro")
      setErro(c.erro)
      return
    }
    setConexoes(c.dados)
    setCapturas(p.ok ? p.dados.itens : [])
    setEstado("pronto")
    setErro(null)
  }, [demonstracao])

  React.useEffect(() => {
    void carregar()
  }, [carregar, versaoCapturas])

  // Enquanto há código na tela, atualiza o relógio e verifica se o celular já conectou.
  React.useEffect(() => {
    if (!codigo) return
    const relogio = window.setInterval(() => setAgora(Date.now()), 1000)
    const sonda = window.setInterval(() => void carregar(), 5000)
    return () => {
      window.clearInterval(relogio)
      window.clearInterval(sonda)
    }
  }, [codigo, carregar])

  const ativos = conexoes?.dispositivos.filter((d) => d.estado === "ATIVO") ?? []
  const contagem = calcularContagemRegressiva(codigo?.expiraEm, agora)

  // Se o código sumiu do servidor (usado ou expirado), fecha o painel do código.
  React.useEffect(() => {
    if (codigo && conexoes && !conexoes.pareamentoPendente) setCodigo(null)
  }, [codigo, conexoes])

  async function gerarCodigo() {
    setGerando(true)
    const r = await chamar<CodigoGerado>("/api/gestor-money/conexoes/pareamento", { method: "POST" })
    setGerando(false)
    if (!r.ok) {
      setErro(r.erro)
      return
    }
    // Atualiza junto: com o valor antigo (null), o efeito acima apagaria o código recém-gerado.
    setConexoes((c) => (c ? { ...c, pareamentoPendente: { expiraEm: r.dados.expiraEm } } : c))
    setCodigo({ codigo: r.dados.codigo, expiraEm: r.dados.expiraEm, qr: r.dados.qr })
    setAgora(Date.now())
    void carregar()
  }

  async function cancelarCodigo() {
    await chamar("/api/gestor-money/conexoes/pareamento", { method: "DELETE" })
    setCodigo(null)
    void carregar()
  }

  async function confirmarRevogacao() {
    if (!revogar) return
    setOcupado(revogar.id)
    const r = await chamar(`/api/gestor-money/conexoes/dispositivos/${revogar.id}`, { method: "DELETE" })
    setOcupado(null)
    setRevogar(null)
    if (!r.ok) setErro(r.erro)
    void carregar()
  }

  async function descartar(c: CapturaPendente) {
    setOcupado(c.id)
    const r = await chamar(`/api/gestor-money/conexoes/capturas/${c.id}`, { method: "POST", body: JSON.stringify({ acao: "REJEITAR" }) })
    setOcupado(null)
    if (!r.ok) setErro(r.erro)
    void carregar()
  }

  const diagnostico: string[] = []
  if (conexoes) {
    if (ativos.length === 0) diagnostico.push("Nenhum celular conectado. Gere um código e conecte o app Gestor Money para Android.")
    for (const d of ativos) {
      if (!d.permissoes?.notificacoes) diagnostico.push(`${d.nome}: a captura de notificações está desligada no celular.`)
      else if (!d.permissoes.apps?.length) diagnostico.push(`${d.nome}: nenhum app de banco foi selecionado para monitorar.`)
      const ultimo = d.ultimoAcessoEm ? Date.parse(d.ultimoAcessoEm) : 0
      if (ultimo && agora - ultimo > 48 * 3600_000) {
        diagnostico.push(`${d.nome}: sem contato há mais de 2 dias. Abra o app no celular para sincronizar.`)
      }
    }
  }

  if (estado === "carregando") {
    return (
      <div className="flex items-center gap-2 rounded-2xl border border-border bg-card p-6 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Carregando conexões…
      </div>
    )
  }

  if (estado === "desligado") {
    return (
      <div className="space-y-4" data-testid="gm-conexoes-desligado">
        <section className="rounded-2xl border border-border bg-card p-5">
          <h3 className="font-display text-base font-bold text-foreground">Central de conexões</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            {demonstracao
              ? "Na demonstração não há celulares reais para conectar."
              : "A conexão de celulares ainda não está liberada nesta conta."}
          </p>
          <Button type="button" variant="outline" className="mt-4" onClick={onAbrirWhatsApp}>
            <MessageSquare className="h-4 w-4" /> Configurar WhatsApp do assistente
          </Button>
        </section>
      </div>
    )
  }

  const movimentacoes = (
    <section className="rounded-2xl border border-border bg-card p-5" data-testid="gm-conexoes-capturas">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-display text-base font-bold text-foreground">Movimentações capturadas no celular</h3>
        <Button type="button" variant="ghost" size="icon" aria-label="Atualizar" onClick={() => void carregar()}>
          <RefreshCw className="h-4 w-4" />
        </Button>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        Nada é lançado sozinho. Ao tocar em Lançar, o lançamento rápido abre preenchido no perfil atual ({perfilNome}); confira conta e categoria antes de salvar.
      </p>
      {capturas.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">Nenhuma movimentação aguardando revisão.</p>
      ) : (
        <ul className="mt-4 divide-y divide-border">
          {capturas.map((c) => (
            <li key={c.id} className="flex min-w-0 flex-wrap items-center gap-3 py-3">
              {c.direcao === "ENTRADA" ? (
                <ArrowDownCircle className="h-5 w-5 shrink-0 text-primary" aria-label="Entrada" />
              ) : (
                <ArrowUpCircle className="h-5 w-5 shrink-0 text-destructive" aria-label="Saída" />
              )}
              {/* basis: em tela estreita os botões descem de linha em vez de cortar tipo e valor. */}
              <div className="min-w-0 flex-1 basis-48">
                <p className="break-words text-sm font-semibold text-foreground">
                  {ROTULO_TIPO[c.tipo] ?? c.tipo} · {formatarCentavosBRL(c.valorCentavos)}
                </p>
                <p className="break-words text-xs text-muted-foreground">
                  {c.instituicao}{c.descricao ? ` · ${c.descricao}` : ""} · {dataHora(c.ocorridoEm)} · {c.dispositivoNome}
                </p>
                {c.possivelDuplicataDe && (
                  <p className="mt-0.5 flex items-center gap-1 text-xs text-amber-600 dark:text-amber-400">
                    <AlertTriangle className="h-3.5 w-3.5" /> Possível duplicata de outra notificação com o mesmo valor.
                  </p>
                )}
              </div>
              <div className="flex shrink-0 gap-2">
                <Button type="button" size="sm" onClick={() => onLancarCaptura(c)} disabled={ocupado === c.id}>Lançar</Button>
                <Button type="button" size="sm" variant="outline" onClick={() => void descartar(c)} disabled={ocupado === c.id}>Descartar</Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )

  return (
    <div className="min-w-0 space-y-5" data-testid="gm-conexoes">
      {erro && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-sm text-foreground">
          <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
          <span className="min-w-0 flex-1">{erro}</span>
          <button type="button" className="text-xs underline" onClick={() => setErro(null)}>Fechar</button>
        </div>
      )}

      {/* O que espera conferência vem primeiro: é para onde o sino leva. */}
      {capturas.length > 0 && movimentacoes}

      {/* Status */}
      <div className="grid min-w-0 gap-3 sm:grid-cols-3">
        <button
          type="button"
          onClick={onAbrirWhatsApp}
          className="min-w-0 rounded-2xl border border-border bg-card p-4 text-left transition-colors hover:border-primary/40"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground"><MessageSquare className="h-4 w-4 text-primary" /> WhatsApp</div>
          <p className="mt-1 text-xs text-muted-foreground">Vincule seu número ao assistente em Assistente › WhatsApp.</p>
        </button>
        <div className="min-w-0 rounded-2xl border border-border bg-card p-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground"><Smartphone className="h-4 w-4 text-primary" /> Celulares</div>
          <p className="mt-1 text-xs text-muted-foreground" data-testid="gm-conexoes-ativos">
            {ativos.length === 0 ? "Nenhum conectado" : `${ativos.length} conectado(s)`}
          </p>
        </div>
        <div className="min-w-0 rounded-2xl border border-border bg-card p-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground"><BellRing className="h-4 w-4 text-primary" /> A revisar</div>
          <p className="mt-1 text-xs text-muted-foreground">{capturas.length} movimentação(ões) capturada(s)</p>
        </div>
      </div>

      {/* Conectar celular */}
      <section className="rounded-2xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="font-display text-base font-bold text-foreground">Conectar celular Android</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Abra o app Gestor Money no celular e digite o código ou aponte a câmera para o QR Code. O código vale 10 minutos e só pode ser usado uma vez.
            </p>
          </div>
          {!codigo && (
            <Button type="button" onClick={() => void gerarCodigo()} disabled={gerando} data-testid="gm-conexoes-gerar">
              {gerando ? <Loader2 className="h-4 w-4 animate-spin" /> : <QrCode className="h-4 w-4" />}
              {ativos.length ? "Conectar outro celular" : "Gerar código"}
            </Button>
          )}
        </div>
        {codigo && (
          <div className="mt-4 flex flex-col items-center gap-4 rounded-xl border border-primary/30 bg-primary/5 p-4 sm:flex-row sm:items-start">
            <QrSvg valor={codigo.qr} />
            <div className="min-w-0 flex-1 space-y-2 text-center sm:text-left">
              <p className="text-xs uppercase tracking-wide text-muted-foreground">Código de conexão</p>
              <p className="font-mono text-3xl font-bold tracking-widest text-foreground" data-testid="gm-conexoes-codigo">{codigo.codigo}</p>
              <p className={cn("text-sm", contagem.expirado ? "text-destructive" : "text-muted-foreground")}>
                {contagem.expirado ? "Código expirado. Gere outro." : `Expira em ${contagem.formatado}`}
              </p>
              <p className="text-xs text-muted-foreground">Não compartilhe este código. Quem o usar terá acesso às suas finanças pelo celular.</p>
              <div className="flex flex-wrap justify-center gap-2 pt-1 sm:justify-start">
                {contagem.expirado && <Button type="button" size="sm" onClick={() => void gerarCodigo()}>Gerar novo</Button>}
                <Button type="button" size="sm" variant="outline" onClick={() => void cancelarCodigo()}>Cancelar</Button>
              </div>
            </div>
          </div>
        )}
      </section>

      {capturas.length === 0 && movimentacoes}

      {/* Dispositivos */}
      <section className="rounded-2xl border border-border bg-card p-5" data-testid="gm-conexoes-dispositivos">
        <h3 className="font-display text-base font-bold text-foreground">Dispositivos vinculados</h3>
        {conexoes?.dispositivos.length ? (
          <ul className="mt-3 divide-y divide-border">
            {conexoes.dispositivos.map((d) => (
              <li key={d.id} className="flex min-w-0 flex-wrap items-start gap-3 py-3">
                <Smartphone className={cn("mt-0.5 h-5 w-5 shrink-0", d.estado === "ATIVO" ? "text-primary" : "text-muted-foreground")} />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="truncate text-sm font-semibold text-foreground">
                    {d.nome}{d.modelo ? ` · ${d.modelo}` : ""}
                    <span className={cn("ml-2 rounded-full px-2 py-0.5 text-[10px] font-semibold",
                      d.estado === "ATIVO" ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground")}>
                      {d.estado === "ATIVO" ? "Conectado" : "Desconectado"}
                    </span>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Conectado em {dataHora(d.criadoEm)} · último contato {dataHora(d.ultimoAcessoEm)} · última sincronização {dataHora(d.ultimaSincronizacaoEm)}
                    {d.appVersao ? ` · app ${d.appVersao}` : ""}
                  </p>
                  {d.estado === "ATIVO" ? (
                    <p className="flex items-center gap-1 text-xs text-muted-foreground">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      {d.permissoes?.notificacoes
                        ? `Captura de notificações ativa em ${d.permissoes.apps?.length ?? 0} app(s)`
                        : "Captura de notificações desligada"}
                    </p>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      Desconectado em {dataHora(d.revogadoEm)}{d.revogacaoMotivo ? ` (${MOTIVO_REVOGACAO[d.revogacaoMotivo] ?? d.revogacaoMotivo})` : ""}. Para reconectar, gere um novo código.
                    </p>
                  )}
                </div>
                {d.estado === "ATIVO" && (
                  <Button type="button" size="sm" variant="outline" onClick={() => setRevogar(d)} disabled={ocupado === d.id}>
                    <Unplug className="h-4 w-4" /> Desconectar
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">Nenhum celular conectado ainda.</p>
        )}
      </section>

      {/* Diagnóstico + histórico */}
      <div className="grid min-w-0 gap-5 lg:grid-cols-2">
        <section className="min-w-0 rounded-2xl border border-border bg-card p-5">
          <h3 className="flex items-center gap-2 font-display text-base font-bold text-foreground"><Stethoscope className="h-4 w-4" /> Diagnóstico</h3>
          {diagnostico.length === 0 ? (
            <p className="mt-3 flex items-center gap-2 text-sm text-muted-foreground"><CheckCircle2 className="h-4 w-4 text-primary" /> Tudo certo com as conexões.</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {diagnostico.map((t) => (
                <li key={t} className="flex items-start gap-2 text-sm text-foreground">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" /> <span className="min-w-0">{t}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="min-w-0 rounded-2xl border border-border bg-card p-5">
          <h3 className="flex items-center gap-2 font-display text-base font-bold text-foreground"><History className="h-4 w-4" /> Histórico de conexões</h3>
          {conexoes?.eventos.length ? (
            <ul className="mt-3 max-h-72 space-y-2 overflow-y-auto pr-1">
              {conexoes.eventos.map((e) => (
                <li key={e.id} className="flex min-w-0 justify-between gap-3 text-xs">
                  <span className="min-w-0 truncate text-foreground">{ROTULO_EVENTO[e.tipo] ?? e.tipo}{e.detalhe ? ` · ${MOTIVO_REVOGACAO[e.detalhe] ?? e.detalhe}` : ""}</span>
                  <span className="shrink-0 text-muted-foreground">{dataHora(e.criadoEm)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">Sem eventos ainda.</p>
          )}
        </section>
      </div>

      <Dialog open={!!revogar} onOpenChange={(o) => !o && setRevogar(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Desconectar {revogar?.nome}?</DialogTitle>
            <DialogDescription>
              O celular perde o acesso imediatamente e para de enviar notificações. Para usar de novo, será preciso gerar um novo código.
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => setRevogar(null)}>Cancelar</Button>
            <Button type="button" variant="destructive" onClick={() => void confirmarRevogacao()} disabled={!!ocupado}>
              {ocupado ? <Loader2 className="h-4 w-4 animate-spin" /> : <Unplug className="h-4 w-4" />} Desconectar
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
