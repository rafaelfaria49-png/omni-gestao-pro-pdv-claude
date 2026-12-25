"use client"

/**
 * GM-CONEXOES-ANDROID-001 — Conexões do Gestor Money: celulares Android vinculados, WhatsApp do
 * Assistente e, numa tela de dentro, os avisos do banco que esperam conferência.
 *
 * "Lançar" NÃO grava nada por aqui: abre o lançamento rápido já existente (fronteira G001/G004)
 * com os campos preenchidos; só depois do sucesso a captura é marcada como confirmada.
 * Conectar o celular ≠ cadastrar número WhatsApp Business na Meta.
 */
import * as React from "react"
import qrcode from "qrcode-generator"
import {
  ArrowDownLeft, ArrowUpRight, BellRing, CheckCircle2, ChevronRight, Copy, Inbox, Loader2, LoaderCircle,
  MessageCircle, QrCode, Smartphone, TriangleAlert, Unplug,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { nomesDosBancos } from "@/lib/gestor-money/dispositivos/bancos"
import { hojeSaoPaulo, parseBigIntCentavos, somarDias } from "@/lib/gestor-money/money"
import { diaCurto, horaMovimentacao } from "@/lib/gestor-money/transactions"
import { calcularContagemRegressiva } from "@/lib/gestor-money/whatsapp-pairing"
import { Button } from "@/components/ui/button"
import { CabecalhoDetalhe, CARTAO, Erro, Folha, Linha, Secao, TituloTela } from "./pecas"
import { comSinal, EmptyStateCard, VALOR_OCULTO } from "./shared"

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
  PAREAMENTO_GERADO: "Código criado",
  PAREAMENTO_CANCELADO: "Código cancelado",
  PAREAMENTO_EXPIRADO: "Código usado depois do prazo",
  PAREADO: "Celular conectado",
  REVOGADO: "Celular desconectado",
  CAPTURA_CONFIGURADA: "Avisos do banco ligados",
  CAPTURA_DESATIVADA: "Avisos do banco desligados",
  SINCRONIZADO: "Avisos do banco recebidos",
}

const MOTIVO_REVOGACAO: Record<string, string> = {
  USUARIO: "pelas Conexões",
  APARELHO: "pelo próprio celular",
  CONTA_INATIVA: "conta desativada",
  SUBSTITUIDO: "app reinstalado",
}

/** "hoje, 14:20" · "ontem, 09:13" · "22 dez, 18:40". */
function quando(iso: string | null): string {
  if (!iso || Number.isNaN(Date.parse(iso))) return "—"
  const dia = hojeSaoPaulo(new Date(iso))
  const hoje = hojeSaoPaulo()
  return `${dia === hoje ? "hoje" : dia === somarDias(hoje, -1) ? "ontem" : diaCurto(dia)}, ${horaMovimentacao(iso)}`
}

const quantos = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`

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
      className="size-48 rounded-2xl bg-white p-1.5 [&>svg]:h-full [&>svg]:w-full"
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
  oculto = false,
  conferindo = false,
  onConferir,
  onVoltar,
  onAvisosDoBanco,
}: {
  demonstracao: boolean
  perfilNome: string
  onAbrirWhatsApp: () => void
  onLancarCaptura: (c: CapturaPendente) => void
  /** Incrementado pelo pai depois que uma captura foi confirmada, para recarregar a lista. */
  versaoCapturas: number
  oculto?: boolean
  /** Mostra a tela "Para conferir" no lugar das conexões. */
  conferindo?: boolean
  onConferir?: () => void
  onVoltar?: () => void
  /** Só existe dentro do app Android: abre a tela nativa dos avisos deste celular. */
  onAvisosDoBanco?: () => void
}) {
  const [estado, setEstado] = React.useState<"carregando" | "pronto" | "desligado" | "erro">("carregando")
  const [erro, setErro] = React.useState<string | null>(null)
  const [aviso, setAviso] = React.useState<string | null>(null)
  const [conexoes, setConexoes] = React.useState<Conexoes | null>(null)
  /** Nula enquanto a lista não chegou: "não sei" é diferente de "nada para conferir". */
  const [recebidas, setRecebidas] = React.useState<CapturaPendente[] | null>(null)
  const capturas = recebidas ?? []
  const [codigo, setCodigo] = React.useState<CodigoGerado | null>(null)
  const [gerando, setGerando] = React.useState(false)
  const [agora, setAgora] = React.useState(() => Date.now())
  const [revogar, setRevogar] = React.useState<Dispositivo | null>(null)
  const [historico, setHistorico] = React.useState(false)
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
      // Uma falha de rede não apaga o que já estava na tela.
      setEstado(atual => c.status === 404 ? "desligado" : atual === "pronto" ? atual : "erro")
      setErro(c.erro)
      return
    }
    setConexoes(c.dados)
    if (p.ok) setRecebidas(p.dados.itens)
    setEstado("pronto")
    setErro(p.ok ? null : p.erro)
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

  // Se o código sumiu do servidor antes do prazo, um celular acabou de usá-lo.
  React.useEffect(() => {
    if (!codigo || !conexoes || conexoes.pareamentoPendente) return
    if (Date.parse(codigo.expiraEm) > Date.now()) {
      setCodigo(null)
      setAviso("Celular conectado.")
    }
  }, [codigo, conexoes])

  async function gerarCodigo() {
    if (gerando) return
    setGerando(true)
    setAviso(null)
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
    setCodigo(null)
    await chamar("/api/gestor-money/conexoes/pareamento", { method: "DELETE" })
    void carregar()
  }

  async function confirmarRevogacao() {
    if (!revogar) return
    setOcupado(revogar.id)
    const r = await chamar(`/api/gestor-money/conexoes/dispositivos/${revogar.id}`, { method: "DELETE" })
    setOcupado(null)
    setRevogar(null)
    await carregar()
    if (!r.ok) setErro(r.erro)
  }

  async function descartar(c: CapturaPendente) {
    setOcupado(c.id)
    const r = await chamar(`/api/gestor-money/conexoes/capturas/${c.id}`, { method: "POST", body: JSON.stringify({ acao: "REJEITAR" }) })
    await carregar()
    setOcupado(null)
    if (!r.ok) setErro(r.erro)
  }

  if (conferindo && estado !== "desligado") {
    return (
      <div className="gm-toque mx-auto min-w-0 max-w-3xl" data-testid="gm-conferir">
        <CabecalhoDetalhe titulo="Para conferir" onVoltar={() => onVoltar?.()}
          detalhe={!recebidas ? undefined : capturas.length === 0 ? "Tudo conferido" : `${quantos(capturas.length, "aviso", "avisos")} do banco esperando você`} />
        {erro && <div className="mb-3"><Erro>{erro}</Erro></div>}
        {estado === "carregando" ? <Carregando /> : !recebidas ? <TentarDeNovo onClick={() => void carregar()} /> : capturas.length === 0 ? (
          <EmptyStateCard icon={<CheckCircle2 className="size-5" />} title="Nada para conferir"
            description={ativos.some(d => d.permissoes?.notificacoes) ? "Quando o banco avisar de um Pix, uma compra ou um pagamento, ele aparece aqui." : "Ligue os avisos do banco no app do celular para eles aparecerem aqui."} />
        ) : (
          <>
            <ul className="grid gap-2.5 lg:grid-cols-2" data-testid="gm-conexoes-capturas">
              {capturas.map(c => <Aviso key={c.id} captura={c} repetido={capturas.find(o => o.id === c.possivelDuplicataDe)} oculto={oculto} ocupado={ocupado === c.id} travado={ocupado !== null}
                onLancar={() => onLancarCaptura(c)} onDescartar={() => void descartar(c)} />)}
            </ul>
            <p className="mt-3 px-1 text-sm text-muted-foreground">Lançar abre o registro preenchido no perfil {perfilNome}, para você confirmar.</p>
          </>
        )}
      </div>
    )
  }

  if (estado === "carregando" || estado === "erro") {
    return (
      <div className="gm-toque mx-auto min-w-0 max-w-3xl">
        <TituloTela titulo="Conexões" />
        {estado === "carregando" ? <Carregando /> : <><Erro>{erro}</Erro><TentarDeNovo onClick={() => void carregar()} /></>}
      </div>
    )
  }

  const whatsapp = <Linha icone={<MessageCircle />} titulo="WhatsApp" detalhe="Fale com o Assistente por lá" onClick={onAbrirWhatsApp} />
  if (estado === "desligado") {
    return (
      <div className="gm-toque mx-auto min-w-0 max-w-3xl" data-testid="gm-conexoes-desligado">
        <TituloTela titulo="Conexões" />
        <div className={CARTAO}>{whatsapp}</div>
        <p className="mt-3 px-1 text-[15px] text-muted-foreground">
          {demonstracao ? "Na demonstração não há celulares para conectar." : "A conexão de celulares ainda não está liberada nesta conta."}
        </p>
      </div>
    )
  }

  const pendencias = ativos.flatMap(d => {
    if (!d.permissoes?.notificacoes) return [`${d.nome}: os avisos do banco estão desligados.`]
    if (!d.permissoes.apps?.length) return [`${d.nome}: falta escolher os bancos.`]
    const ultimo = d.ultimoAcessoEm ? Date.parse(d.ultimoAcessoEm) : 0
    return ultimo && agora - ultimo > 48 * 3600_000 ? [`${d.nome}: sem contato há mais de 2 dias. Abra o app no celular.`] : []
  })
  const nomeDoCelular = (id: string | null) => conexoes?.dispositivos.find(d => d.id === id)?.nome

  return (
    <div className="gm-toque mx-auto min-w-0 max-w-3xl" data-testid="gm-conexoes">
      <TituloTela titulo="Conexões" />
      {erro && <div className="mb-3"><Erro>{erro}</Erro></div>}
      {aviso && <p role="status" className="mb-3 flex items-center gap-2 rounded-2xl bg-accent px-3.5 py-3 text-[15px] font-semibold text-accent-foreground"><CheckCircle2 aria-hidden="true" className="size-5 shrink-0" />{aviso}</p>}
      {!aviso && ativos.length > 0 && pendencias.length === 0 && (
        <p className="mb-3 flex items-center gap-2 rounded-2xl bg-accent px-3.5 py-3 text-[15px] font-semibold text-accent-foreground"><CheckCircle2 aria-hidden="true" className="size-5 shrink-0" />Tudo funcionando</p>
      )}
      {pendencias.length > 0 && (
        <ul className="mb-3 grid gap-1.5 rounded-2xl bg-(--gm-aviso) px-3.5 py-3 text-[15px] font-medium text-(--gm-aviso-texto)">
          {pendencias.map(texto => <li key={texto} className="flex items-start gap-2"><TriangleAlert aria-hidden="true" className="mt-0.5 size-5 shrink-0" /><span className="min-w-0">{texto}</span></li>)}
        </ul>
      )}

      <div className={cn(CARTAO, "divide-y divide-border")}>
        <Linha testid="gm-conexoes-conferir" icone={<Inbox />} tom={capturas.length ? "aviso" : undefined} titulo="Para conferir"
          detalhe={!recebidas ? "Não foi possível buscar os avisos" : capturas.length ? `${quantos(capturas.length, "aviso", "avisos")} do banco` : "Nenhum aviso do banco"} onClick={onConferir} />
        {whatsapp}
      </div>

      <Secao titulo={ativos.length > 1 ? "Seus celulares" : "Seu celular"}>
        <div className="grid gap-3" data-testid="gm-conexoes-dispositivos">
          {ativos.length === 0 && <p className="px-0.5 text-[15px] text-muted-foreground">Conecte o app Gestor Money para Android e receba aqui os avisos do banco.</p>}
          {ativos.map(d => (
            <article key={d.id} aria-label={d.nome} className={cn(CARTAO, "pb-3.5")}>
              <Linha icone={<Smartphone />} tom="destaque" titulo={d.nome} detalhe={`Visto ${quando(d.ultimoAcessoEm)}`} />
              <dl className="text-[15px]">
                <Dado rotulo="Avisos do banco">{d.permissoes?.notificacoes ? "Ligados" : "Desligados"}</Dado>
                {d.permissoes?.notificacoes && <Dado rotulo="Bancos escolhidos">{nomesDosBancos(d.permissoes.apps ?? [])}</Dado>}
              </dl>
              <div className="mt-2 grid auto-cols-fr grid-flow-col gap-2">
                {onAvisosDoBanco && ativos.length === 1 && (
                  <Button type="button" variant="outline" className="min-w-0 bg-card px-2 font-semibold" onClick={onAvisosDoBanco}><BellRing className="size-5 text-primary" />Avisos do banco</Button>
                )}
                <Button type="button" variant="outline" className="min-w-0 bg-card px-2 font-semibold" disabled={ocupado === d.id} onClick={() => setRevogar(d)}><Unplug className="size-5 text-primary" />Desconectar</Button>
              </div>
            </article>
          ))}
          <Button type="button" variant={ativos.length ? "outline" : "default"} data-testid="gm-conexoes-gerar" aria-disabled={gerando} className={cn("w-full font-semibold", ativos.length ? "bg-card" : "gm-toque-principal")} onClick={() => void gerarCodigo()}>
            {gerando ? <Loader2 className="size-5 motion-safe:animate-spin" /> : <QrCode className="size-5" />}{ativos.length ? "Conectar outro celular" : "Conectar celular"}
          </Button>
        </div>
      </Secao>

      {Boolean(conexoes?.eventos.length) && (
        <button type="button" onClick={() => setHistorico(true)} className="mt-1.5 flex min-h-12 w-full items-center justify-between gap-3 px-1 text-left text-[15px] font-medium text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring">
          Histórico de conexões<ChevronRight aria-hidden="true" className="size-5 shrink-0" />
        </button>
      )}

      <Folha aberta={Boolean(codigo)} onFechar={() => void cancelarCodigo()} titulo="Conectar celular" descricao="Código e QR Code para conectar o app Gestor Money.">
        {codigo && (
          <div className="mt-2 grid justify-items-center gap-3 text-center">
            <p className="text-[15px] text-muted-foreground">No app Gestor Money do outro celular, digite o código ou leia o QR com a câmera.</p>
            {contagem.expirado ? (
              <Button type="button" disabled={gerando} className="gm-toque-principal my-4 w-full font-semibold" onClick={() => void gerarCodigo()}>Criar outro código</Button>
            ) : (
              <>
                <p data-testid="gm-conexoes-codigo" className="font-display text-[2.5rem] font-semibold leading-none tracking-widest tabular-nums">{codigo.codigo}</p>
                <QrSvg valor={codigo.qr} />
              </>
            )}
            <p className={cn("text-[15px] tabular-nums", contagem.expirado ? "font-semibold text-destructive" : "text-muted-foreground")}>{contagem.expirado ? "O código venceu." : `Vale por mais ${contagem.formatado}`}</p>
            <p className="text-sm text-muted-foreground">Funciona uma vez só. Não mostre para ninguém: quem usar vê as suas finanças.</p>
          </div>
        )}
      </Folha>

      <Folha aberta={Boolean(revogar)} onFechar={() => setRevogar(null)} titulo={`Desconectar ${revogar?.nome ?? "celular"}?`} descricao="Confirme a desconexão do celular.">
        <p className="mt-2 text-[15px] text-muted-foreground">Ele perde o acesso na hora e para de enviar os avisos do banco. O que já foi lançado continua guardado.</p>
        <div className="mt-4 grid gap-2">
          <Button type="button" variant="destructive" disabled={ocupado !== null} className="w-full font-semibold" onClick={() => void confirmarRevogacao()}>{ocupado ? <Loader2 className="size-5 motion-safe:animate-spin" /> : <Unplug className="size-5" />}Desconectar</Button>
          <Button type="button" variant="outline" className="w-full bg-card font-semibold" onClick={() => setRevogar(null)}>Manter conectado</Button>
        </div>
      </Folha>

      <Folha aberta={historico} onFechar={() => setHistorico(false)} titulo="Histórico de conexões" descricao="O que aconteceu com os celulares conectados.">
        <ul className="mt-2 divide-y divide-border">
          {conexoes?.eventos.map(e => (
            <li key={e.id} className="py-3 text-[15px]">
              <p className="font-medium">{ROTULO_EVENTO[e.tipo] ?? "Mudança na conexão"}{e.detalhe && MOTIVO_REVOGACAO[e.detalhe] ? ` ${MOTIVO_REVOGACAO[e.detalhe]}` : ""}</p>
              <p className="text-sm text-muted-foreground">{[nomeDoCelular(e.dispositivoId), quando(e.criadoEm)].filter(Boolean).join(" · ")}</p>
            </li>
          ))}
        </ul>
      </Folha>
    </div>
  )
}

function Aviso({ captura: c, repetido, oculto, ocupado, travado, onLancar, onDescartar }: {
  captura: CapturaPendente
  /** O outro aviso de mesmo valor, quando ele também está na lista. */
  repetido: CapturaPendente | undefined
  oculto: boolean
  ocupado: boolean
  travado: boolean
  onLancar: () => void
  onDescartar: () => void
}) {
  const entrou = c.direcao === "ENTRADA"
  const centavos = parseBigIntCentavos(c.valorCentavos)
  const [dia, hora] = repetido ? quando(repetido.ocorridoEm).split(", ") : []
  return (
    <li className={cn(CARTAO, "flex min-w-0 flex-col py-3.5")}>
      <div className="flex items-start gap-3">
        <span aria-hidden="true" className={cn("grid size-11 shrink-0 place-items-center rounded-2xl", entrou ? "bg-accent text-accent-foreground" : "bg-muted")}>{entrou ? <ArrowDownLeft className="size-5" /> : <ArrowUpRight className="size-5" />}</span>
        <div className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3">
          <div className="min-w-0">
            <p className="text-[15px] font-semibold">{ROTULO_TIPO[c.tipo] ?? (entrou ? "Entrada" : "Saída")}</p>
            {c.descricao && <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{c.descricao}</p>}
            <p className="text-sm text-muted-foreground">{c.instituicao} · {quando(c.ocorridoEm)}</p>
          </div>
          <p className={cn("whitespace-nowrap text-base font-semibold tabular-nums", entrou && "text-(--gm-entrou)")}>{oculto ? VALOR_OCULTO : comSinal(entrou ? centavos : -centavos)}</p>
        </div>
      </div>
      {c.possivelDuplicataDe && (
        <p className="mt-2 flex items-center gap-2 text-sm font-medium text-(--gm-aviso-texto)"><Copy aria-hidden="true" className="size-4 shrink-0" />Pode ser repetido: {repetido ? `mesmo valor ${dia === quando(c.ocorridoEm).split(", ")[0] ? "" : `${dia} `}às ${hora}` : "outro aviso com o mesmo valor"}</p>
      )}
      <div className="mt-auto grid grid-cols-[2fr_3fr] gap-2 pt-3">
        <Button type="button" variant="outline" disabled={travado} className="min-w-0 bg-card px-2 font-semibold" onClick={onDescartar}>{ocupado && <Loader2 className="size-5 motion-safe:animate-spin" />}Descartar</Button>
        <Button type="button" disabled={travado} className="min-w-0 px-2 font-semibold" onClick={onLancar}>Lançar</Button>
      </div>
    </li>
  )
}

function Dado({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return <div className="flex justify-between gap-4 py-2"><dt className="shrink-0 text-muted-foreground">{rotulo}</dt><dd className="min-w-0 text-right font-semibold">{children}</dd></div>
}

function Carregando() {
  return <p role="status" className="flex items-center justify-center gap-2 py-16 text-[15px] text-muted-foreground"><LoaderCircle aria-hidden="true" className="size-5 motion-safe:animate-spin" />Buscando…</p>
}

function TentarDeNovo({ onClick }: { onClick: () => void }) {
  return <Button type="button" variant="outline" className="mt-3 w-full bg-card font-semibold" onClick={onClick}>Tentar de novo</Button>
}
