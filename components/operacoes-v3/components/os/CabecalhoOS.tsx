"use client";

// ============================================================================
// Operações V3 — cabeçalho da O.S.: quem é, quanto falta, em que passo está e
// a próxima ação. Impressões e correções ficam nos menus "Imprimir" e "Mais".
// ============================================================================

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft, Ban, CalendarClock, Check, CreditCard, Ellipsis, FileText, Loader2, Lock, MessageCircle, PackageCheck, Pencil, Printer, ReceiptText, RefreshCw, ShieldCheck, SquareArrowRight, Tag } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import type { OrdemServico } from "@/types/os";
import type { DocumentoTipoV3 } from "@/lib/operacoes-v3/documentos";
import { orcamentoRealV3 } from "@/lib/operacoes-v3/orcamento-model";
import { passosDaOSV3, propostaDaOSV3, type AbaOSV3, type PassoOSV3 } from "@/lib/operacoes-v3/os-abas-model";
import type { PagamentoV3 } from "@/lib/operacoes-v3/payment-model";
import { LABEL_TRANSICAO_V3, proximasTransicoesV3, statusV3FromOS, type OperacaoStatusV3 } from "@/lib/operacoes-v3/status-machine";
import { identidadeAtualV4 } from "@/lib/operacoes-v4/identidade-aparelho";
import { StatusBadgeV3 } from "../StatusBadgeV3";
import { ButtonV3 } from "../UiV3";
import { formatBRL } from "../../lib/format";
import { botaoCls, clienteIdDaOS, linkFichaCliente, linkWhatsapp } from "./partes";

const DOCUMENTOS: { tipo: DocumentoTipoV3; label: string; icone: typeof FileText }[] = [
  { tipo: "os_cliente", label: "O.S. do cliente", icone: FileText },
  { tipo: "orcamento_cliente", label: "Orçamento", icone: ReceiptText },
  { tipo: "termo_garantia", label: "Termo de garantia", icone: ShieldCheck },
  { tipo: "termo_entrega", label: "Termo de entrega", icone: PackageCheck },
  { tipo: "comprovante_interno", label: "Via interna", icone: Lock },
  { tipo: "etiqueta", label: "Etiqueta do aparelho", icone: Tag },
];

/** "Samsung Galaxy A54 preto" — sem repetir a marca quando o modelo já começa por ela. */
export function nomeDoAparelho(os: OrdemServico): string {
  const id = identidadeAtualV4(os);
  const modelo = id.marca && !id.modelo.toLowerCase().startsWith(id.marca.toLowerCase()) ? `${id.marca} ${id.modelo}` : id.modelo;
  return modelo.trim() || id.tipo || "Aparelho";
}

function resumoDaOS(os: OrdemServico): string {
  const aparelho = [nomeDoAparelho(os), identidadeAtualV4(os).cor.toLowerCase()].filter(Boolean).join(" ");
  const servico = orcamentoRealV3(os)?.servicos?.find((s) => s.descricao?.trim())?.descricao.trim() ?? "";
  // "Troca de tela" vira "troca de tela" no meio da frase; sigla e texto em maiúsculas ficam como estão.
  const noMeio = /^\p{Lu}\p{Ll}/u.test(servico) ? servico[0]!.toLowerCase() + servico.slice(1) : servico;
  return noMeio ? `${aparelho}, ${noMeio}` : aparelho;
}

export interface AcoesDaOS {
  onVoltar: () => void;
  onAtualizar: () => void;
  onReceber: () => void;
  /** Leva para o registro da entrega. */
  onEntregar: () => void;
  onMudarStatus: (to: OperacaoStatusV3) => Promise<boolean>;
  onImprimir: (tipo: DocumentoTipoV3) => void;
  onEditar: () => void;
  /** Central de Correção: só existe quando está ligada. */
  onCorrigir?: () => void;
  onCorrigirDatas: () => void;
  onCancelar: () => void;
}

interface ItemMenu {
  label: string;
  nota?: string;
  icone: typeof FileText;
  onClick: () => void;
  perigo?: boolean;
}

export function CabecalhoOS({ os, aba, pagamento, aPrazo, atualizando, acoes }: { os: OrdemServico; aba: AbaOSV3; pagamento: PagamentoV3; aPrazo: boolean; atualizando: boolean; acoes: AcoesDaOS }) {
  const [indo, setIndo] = useState<OperacaoStatusV3 | null>(null);
  const [folhaAberta, setFolhaAberta] = useState(false);

  const status = statusV3FromOS(os);
  const passos = passosDaOSV3(os);
  const proposta = propostaDaOSV3(os, pagamento.recebido);
  const temSaldo = pagamento.status !== "sem_cobranca" && pagamento.saldo > 0 && proposta !== "recusada";
  const naEntrega = status === "pronta" || status === "recebida";
  const clienteId = clienteIdDaOS(os);
  const telefone = os.cliente?.whatsapp || os.cliente?.telefone;
  const whatsapp = linkWhatsapp(telefone);

  const mudar = async (to: OperacaoStatusV3) => {
    if (indo) return;
    setIndo(to);
    try {
      await acoes.onMudarStatus(to);
    } finally {
      setIndo(null);
    }
  };

  // A próxima ação: avançar a etapa; com o aparelho pronto e saldo em aberto, levar à etapa de Recebimento;
  // quando quitado ou autorizado a prazo (ou já na etapa Recebida), registrar entrega.
  const destinos = proximasTransicoesV3(status);
  const avanco = destinos.find((t) => t !== "cancelada" && !(status === "aprovado" && t === "aguardando_peca"));
  const primaria: { label: string; to?: OperacaoStatusV3; onClick: () => void } | null = naEntrega
    ? temSaldo && !aPrazo
      ? { label: "Receber pagamento", onClick: acoes.onReceber }
      : { label: "Registrar entrega", onClick: acoes.onEntregar }
    : avanco
      ? { label: LABEL_TRANSICAO_V3[avanco], to: avanco, onClick: () => void mudar(avanco) }
      : null;
  const mostraReceber = temSaldo && status !== "cancelada" && !(naEntrega && !aPrazo);

  // O que não é a próxima ação, mas continua possível nesta etapa.
  const outrasEtapas = destinos.filter((t) => t !== "cancelada" && t !== primaria?.to);
  // "Aguardar peça" tem botão próprio no computador; no menu "Mais" dele não se repete.
  const comBotao = status === "aprovado" && outrasEtapas.includes("aguardando_peca");

  const etapas: (ItemMenu & { to?: OperacaoStatusV3 })[] = [
    ...(naEntrega && temSaldo && !aPrazo ? [{ label: "Registrar só a entrega", icone: PackageCheck, onClick: acoes.onEntregar }] : []),
    ...outrasEtapas.map((to) => ({ label: LABEL_TRANSICAO_V3[to], to, icone: SquareArrowRight, onClick: () => void mudar(to) })),
  ];
  const corrigir: ItemMenu[] = [
    { label: "Editar O.S.", nota: "Cliente, aparelho, itens e valores", icone: Pencil, onClick: acoes.onEditar },
    ...(acoes.onCorrigir ? [{ label: "Corrigir itens ou pagamento", nota: "Fica guardado quem corrigiu", icone: CreditCard, onClick: acoes.onCorrigir }] : []),
    { label: "Corrigir datas", icone: CalendarClock, onClick: acoes.onCorrigirDatas },
  ];
  const imprimir: ItemMenu[] = DOCUMENTOS.filter((d) => d.tipo !== "orcamento_cliente" || orcamentoRealV3(os)).map((d) => ({ label: d.label, icone: d.icone, onClick: () => acoes.onImprimir(d.tipo) }));
  const cancelar: ItemMenu[] = destinos.includes("cancelada") ? [{ label: "Cancelar O.S.", icone: Ban, onClick: acoes.onCancelar, perigo: true }] : [];

  const botaoPrimario = (className: string) =>
    primaria ? (
      <button
        type="button"
        disabled={indo !== null}
        onClick={primaria.onClick}
        className={cn(
          "inline-flex h-11 min-w-0 items-center justify-center gap-2 rounded-[10px] bg-[var(--primary)] px-[18px] text-sm font-semibold text-[var(--primary-foreground)] transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-60",
          className,
        )}
      >
        {indo && indo === primaria.to ? <Loader2 className="h-[18px] w-[18px] shrink-0 animate-spin" aria-hidden /> : naEntrega ? <PackageCheck className="h-[18px] w-[18px] shrink-0" aria-hidden /> : <Check className="h-[18px] w-[18px] shrink-0" aria-hidden />}
        <span className="truncate">{primaria.label}</span>
      </button>
    ) : null;
  const botaoReceber = (className?: string) =>
    mostraReceber ? (
      <ButtonV3 variant="outline" className={cn(botaoCls, "sm:h-11", className)} onClick={acoes.onReceber}>
        <CreditCard className="h-[18px] w-[18px]" aria-hidden /> Receber
      </ButtonV3>
    ) : null;

  return (
    <>
      <div className="mb-2 hidden items-center justify-between gap-2 sm:flex">
        <button type="button" onClick={acoes.onVoltar} className="inline-flex min-h-8 items-center gap-1.5 rounded-md text-sm font-medium text-[var(--ops-v3-muted)] hover:text-[var(--ops-v3-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
          <ArrowLeft className="h-[17px] w-[17px]" aria-hidden /> Fila de O.S.
        </button>
        <button type="button" onClick={acoes.onAtualizar} className="inline-flex min-h-8 items-center gap-1.5 rounded-md text-[13px] font-medium text-[var(--ops-v3-muted)] hover:text-[var(--ops-v3-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
          <RefreshCw className={cn("h-3.5 w-3.5", atualizando && "animate-spin")} aria-hidden /> Atualizar
        </button>
      </div>

      <section aria-label="Resumo da O.S." className="-mx-3 min-w-0 bg-[var(--ops-v3-surface)] px-4 pb-3 pt-1 sm:mx-0 sm:rounded-2xl sm:border sm:border-[var(--ops-v3-line)] sm:px-[22px] sm:pb-[18px] sm:pt-5">
        <div className="flex min-w-0 flex-wrap items-start gap-x-6 gap-y-3 sm:gap-y-4">
          <div className="min-w-0 flex-[1_1_100%] sm:flex-[1_1_380px]">
            <div className="flex min-w-0 items-center gap-2 sm:flex-wrap sm:gap-3">
              <button type="button" onClick={acoes.onVoltar} aria-label="Voltar para a fila de O.S." className="-ml-2.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] text-[var(--ops-v3-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 sm:hidden">
                <ArrowLeft className="h-5 w-5" aria-hidden />
              </button>
              <h2 className="font-display min-w-0 truncate text-xl font-semibold leading-8 tracking-[-0.01em] tabular-nums text-[var(--ops-v3-ink)] sm:text-[26px]">{os.codigo}</h2>
              <StatusBadgeV3 status={status} className="h-[26px] border-transparent px-2.5 py-0 text-[13px]" />
              <Sheet open={folhaAberta} onOpenChange={setFolhaAberta}>
                <SheetTrigger asChild>
                  <button type="button" aria-label="Mais opções" className="-mr-2.5 ml-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] text-[var(--ops-v3-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 sm:hidden">
                    <Ellipsis className="h-5 w-5" aria-hidden />
                  </button>
                </SheetTrigger>
                <SheetContent side="bottom" className="max-h-[88dvh] gap-0 overflow-y-auto rounded-t-[20px] px-5 pb-6">
                  <SheetHeader className="px-0 pb-1">
                    <SheetTitle className="font-display text-lg">Mais opções</SheetTitle>
                    <SheetDescription className="sr-only">Correções, impressões e cancelamento desta O.S.</SheetDescription>
                  </SheetHeader>
                  {[
                    { titulo: "Mudar etapa", itens: etapas },
                    { titulo: "Corrigir", itens: corrigir },
                    { titulo: "Imprimir", itens: imprimir },
                    { titulo: "", itens: [...cancelar] },
                  ]
                    .filter((g) => g.itens.length > 0)
                    .map((g) => (
                      <div key={g.titulo || "cancelar"} className={cn(!g.titulo && "mt-2 border-t border-border pt-2")}>
                        {g.titulo ? <p className="mt-3 text-[13px] font-medium text-muted-foreground">{g.titulo}</p> : null}
                        {g.itens.map((i) => (
                          <button
                            key={i.label}
                            type="button"
                            onClick={() => {
                              setFolhaAberta(false);
                              i.onClick();
                            }}
                            className={cn("flex min-h-[52px] w-full items-center gap-3.5 rounded-lg text-left text-base font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40", i.perigo ? "text-destructive" : "text-foreground")}
                          >
                            <i.icone className="h-[21px] w-[21px] shrink-0" aria-hidden />
                            <span className="min-w-0">
                              {i.label}
                              {i.nota ? <span className="block text-[13px] font-normal text-muted-foreground">{i.nota}</span> : null}
                            </span>
                          </button>
                        ))}
                      </div>
                    ))}
                </SheetContent>
              </Sheet>
            </div>
            <div className="mt-1 flex items-end justify-between gap-3 sm:mt-2 sm:block">
              <div className="min-w-0">
                <p className="break-words text-[15px] font-medium leading-[22px] text-[var(--ops-v3-ink)] sm:text-base">{resumoDaOS(os)}</p>
                <p className="mt-1 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-sm">
                  {clienteId ? (
                    <Link href={linkFichaCliente(clienteId)} className="min-w-0 break-words font-semibold text-[var(--ops-v3-ink)] underline underline-offset-[3px]">
                      {os.cliente?.nome || "Cliente"}
                    </Link>
                  ) : (
                    <span className="min-w-0 break-words font-semibold text-[var(--ops-v3-ink)]">{os.cliente?.nome || "Cliente não informado"}</span>
                  )}
                  {whatsapp ? (
                    <a href={whatsapp} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 font-semibold text-[var(--ops-v3-success-fg)]">
                      <MessageCircle className="h-[17px] w-[17px]" aria-hidden />
                      <span className="sr-only">Conversar no WhatsApp: </span>
                      {telefone}
                    </a>
                  ) : telefone ? (
                    <span className="text-[var(--ops-v3-muted)]">{telefone}</span>
                  ) : null}
                </p>
              </div>
              <Falta entregue={status === "entregue"} cancelada={status === "cancelada"} pagamento={pagamento} proposta={proposta} aPrazo={aPrazo} className="shrink-0 sm:hidden" compacto />
            </div>
          </div>
          <Falta entregue={status === "entregue"} cancelada={status === "cancelada"} pagamento={pagamento} proposta={proposta} aPrazo={aPrazo} className="ml-auto hidden sm:block" />
        </div>

        <Passos passos={passos} />

        <div className="mt-4 hidden flex-wrap items-center gap-2.5 sm:flex">
          {botaoPrimario("")}
          {comBotao ? (
            <ButtonV3 variant="outline" disabled={indo !== null} className={cn(botaoCls, "sm:h-11")} onClick={() => void mudar("aguardando_peca")}>
              {LABEL_TRANSICAO_V3.aguardando_peca}
            </ButtonV3>
          ) : null}
          {/* Nas abas Valores e Recebimento o botão de receber já está no cartão de pagamento. */}
          {aba === "valores" || aba === "recebimento" ? null : botaoReceber()}
          <div className="ml-auto flex gap-2.5">
            <MenuOS rotulo="Imprimir" icone={Printer} grupos={[{ itens: imprimir }]} />
            <MenuOS rotulo="Mais" icone={Ellipsis} grupos={[{ titulo: "Mudar etapa", itens: etapas.filter((e) => !(comBotao && e.to === "aguardando_peca")) }, { titulo: "Corrigir", itens: corrigir }, { itens: cancelar }]} />
          </div>
        </div>
      </section>

      {/* Celular: a próxima ação sempre à mão, no rodapé. */}
      {primaria || mostraReceber ? (
        <div className="fixed inset-x-0 bottom-0 z-30 flex gap-2.5 border-t border-[var(--ops-v3-line)] bg-[var(--ops-v3-surface)] px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 sm:hidden">
          {botaoReceber(cn("h-[52px]", !primaria && "flex-1"))}
          {botaoPrimario("h-[52px] flex-1")}
        </div>
      ) : null}
    </>
  );
}

function Falta({ entregue, cancelada, pagamento, proposta, aPrazo, compacto, className }: { entregue: boolean; cancelada: boolean; pagamento: PagamentoV3; proposta: ReturnType<typeof propostaDaOSV3>; aPrazo: boolean; compacto?: boolean; className?: string }) {
  if (pagamento.status === "sem_cobranca") {
    return (
      <div className={cn("text-right", className)}>
        <p className="text-[13px] leading-[18px] text-[var(--ops-v3-muted)]">{entregue ? "Sem cobrança" : "Ainda sem valor"}</p>
      </div>
    );
  }
  // O.S. cancelada não cobra mais nada: só aparece o que o cliente chegou a pagar.
  if (cancelada) {
    return (
      <div className={cn("text-right", className)}>
        <p className="text-[13px] leading-[18px] text-[var(--ops-v3-muted)]">
          {pagamento.recebido > 0 ? `Cliente já pagou ${formatBRL(pagamento.recebido)}` : "Nada a receber"}
        </p>
      </div>
    );
  }
  const quitado = pagamento.saldo <= 0;
  return (
    <div className={cn("text-right", className)}>
      <p className="text-[13px] leading-[18px] text-[var(--ops-v3-muted)]">{quitado ? "Tudo pago" : proposta === "recusada" ? "O cliente recusou" : proposta === "aberta" ? "Orçamento" : aPrazo ? "Vai pagar depois" : "Falta receber"}</p>
      <p className={cn("font-display whitespace-nowrap font-semibold tracking-[-0.01em] tabular-nums text-[var(--ops-v3-ink)]", compacto ? "text-xl leading-[26px]" : "text-[28px] leading-[34px]")}>
        {formatBRL(quitado ? pagamento.total : pagamento.saldo)}
      </p>
      {!compacto && !quitado && !proposta ? (
        <p className="mt-0.5 text-[13px] leading-[18px] text-[var(--ops-v3-muted)]">
          Total {formatBRL(pagamento.total)}
          {pagamento.recebido > 0 ? `, já pagou ${formatBRL(pagamento.recebido)}` : ""}
        </p>
      ) : null}
    </div>
  );
}

function Passos({ passos }: { passos: PassoOSV3[] }) {
  return (
    <ol aria-label="Andamento da O.S." className="mt-3 grid grid-cols-7 gap-1 sm:mt-[18px] sm:gap-1.5">
      {passos.map((p) => (
        <li key={p.id} aria-current={p.estado === "atual" ? "step" : undefined} className="min-w-0">
          <span
            aria-hidden
            className={cn("block h-1 rounded-sm", p.estado === "feito" ? "bg-[var(--ops-v3-ink)]" : p.estado === "atual" ? "bg-[var(--primary)]" : "bg-[var(--ops-v3-line)]")}
          />
          <p className={cn("mt-2 hidden break-words text-sm sm:block", p.estado === "atual" ? "font-semibold text-[var(--ops-v3-ink)]" : p.estado === "feito" ? "font-medium text-[var(--ops-v3-ink)]" : "font-medium text-[var(--ops-v3-muted)]")}>
            {p.label}
            <span className="sr-only">{p.estado === "feito" ? " (feito)" : p.estado === "atual" ? " (agora)" : " (falta)"}</span>
          </p>
          {p.detalhe ? <p className="hidden break-words text-[13px] leading-[18px] text-[var(--ops-v3-muted)] sm:block">{p.detalhe}</p> : null}
        </li>
      ))}
    </ol>
  );
}

function MenuOS({ rotulo, icone: Icone, grupos }: { rotulo: string; icone: typeof FileText; grupos: { titulo?: string; itens: ItemMenu[] }[] }): ReactNode {
  const comItens = grupos.filter((g) => g.itens.length > 0);
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className="inline-flex h-11 items-center justify-center gap-2 rounded-[10px] border border-[var(--ops-v3-input)] bg-[var(--ops-v3-surface)] px-3.5 text-sm font-semibold text-[var(--ops-v3-ink)] hover:bg-[var(--ops-v3-muted-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          <Icone className="h-[18px] w-[18px]" aria-hidden /> {rotulo}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-[290px] rounded-xl p-1.5">
        {comItens.map((g, i) => (
          <div key={g.titulo ?? i}>
            {i > 0 ? <DropdownMenuSeparator /> : null}
            {g.titulo ? <DropdownMenuLabel className="px-3 text-[13px] font-medium text-muted-foreground">{g.titulo}</DropdownMenuLabel> : null}
            {g.itens.map((item) => (
              <DropdownMenuItem key={item.label} variant={item.perigo ? "destructive" : "default"} onSelect={item.onClick} className="min-h-11 cursor-pointer gap-3 rounded-lg px-3 text-sm font-medium">
                <item.icone className="h-[18px] w-[18px] shrink-0" aria-hidden />
                <span className="min-w-0">
                  {item.label}
                  {item.nota ? <span className="block text-[13px] font-normal text-muted-foreground">{item.nota}</span> : null}
                </span>
              </DropdownMenuItem>
            ))}
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

