"use client";

// ============================================================================
// Operações V3 — aba "Valores": o orçamento e o que já foi pago.
// ----------------------------------------------------------------------------
// O orçamento é editado aqui até ser aprovado; depois, mudar item ou pagamento
// passa pela correção registrada. Receber dinheiro é sempre no PDV de Serviço.
// Custo e ganho ficam escondidos até alguém com permissão pedir para ver.
// ============================================================================

import { useMemo, useState } from "react";
import { CircleCheck, CreditCard, Eye, EyeOff, Gift, Link2, Loader2, Package, Pencil, Plus, Send, Sparkles, Trash2 } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import type { OrdemServico } from "@/types/os";
import { formatarDiaDeIsoNaLojaV3 } from "@/lib/operacoes-v3/datas-operacionais-model";
import { pagamentoFormaLabelV3, type NovaOSPagamentoFormaV3 } from "@/lib/operacoes-v3/nova-os-model";
import {
  computeTotaisV3,
  lerVersoesV3,
  linhaKind,
  ORCAMENTO_STATUS_META_V3,
  orcamentoRealV3,
  statusEfetivoOrcamentoV3,
  validadeExpiradaV3,
  type OrcamentoLinhaKindV3,
  type PecaV3,
  type ServicoV3,
} from "@/lib/operacoes-v3/orcamento-model";
import { aprovacaoDaOSV3, dataCurtaV3, propostaDaOSV3, recebimentosDaOSV3 } from "@/lib/operacoes-v3/os-abas-model";
import { aPrazoVisivelV3, lerPagamentoV3 } from "@/lib/operacoes-v3/payment-model";
import type { EmpresaPrintInputV3 } from "@/lib/operacoes-v3/print-model";
import { pecaFromProdutoV3, pecaVinculadaAoEstoqueV3, vincularPecaProdutoV3, type ProdutoCatalogoV3 } from "@/lib/operacoes-v3/produto-link";
import { formatarVencimentoV3 } from "@/lib/operacoes-v3/recebimento-misto-model";
import { statusV3FromOS } from "@/lib/operacoes-v3/status-machine";
import { montarOrcamentoClienteViewV4 } from "@/lib/operacoes-v4/orcamento-cliente-view";
import { montarLinkWaV4, montarMensagemOrcamentoV4 } from "@/lib/operacoes-v4/orcamento-mensagem";
import { useOrcamentoV3 } from "../../hooks/use-orcamento-v3";
import { formatBRL } from "../../lib/format";
import { GiftPickerV3, type GiftPickerModeV3, type SelectedGiftProductV3 } from "../GiftPickerV3";
import { MoneyInputBRL } from "../MoneyInputBRL";
import { ProductPickerV3 } from "../ProductPickerV3";
import { SenhaDescontoV3 } from "../SenhaDescontoV3";
import { ButtonV3 } from "../UiV3";
import { nomeDoAparelho } from "./CabecalhoOS";
import { botaoCls, Campo, campoCls, Cartao, Colunas, Erro, linkCls, Vazio } from "./partes";

export interface ValoresOSProps {
  os: OrdemServico;
  storeId: string | null;
  empresa: EmpresaPrintInputV3;
  podeVerCustos: boolean;
  onChanged: () => void;
  notificar: (msg: string) => void;
  onReceber: () => void;
  onEntregar: () => void;
  /** Depois de aprovado, item e pagamento só mudam pela correção registrada. */
  /** Abre a edição dos itens da O.S. */
  onCorrigir: () => void;
  onCorrigirDatas: () => void;
}

const TIPO_LINHA: Record<OrcamentoLinhaKindV3, string> = { cobrado: "Cobrado", brinde: "Brinde", interno: "Uso da loja" };

/** Peça e serviço na mesma tabela; serviço conta sempre como 1. */
interface Linha {
  id: string;
  origem: "peca" | "servico";
  nome: string;
  quantidade: number;
  valor: number;
  desconto: number;
  custo: number | null;
  tipo: OrcamentoLinhaKindV3;
  noEstoque: boolean;
}

const daPeca = (p: PecaV3): Linha => ({
  id: p.id,
  origem: "peca",
  nome: p.nome,
  quantidade: p.quantidade,
  valor: p.valorUnitario,
  desconto: p.desconto ?? 0,
  custo: p.custoUnitario ?? null,
  tipo: linhaKind(p),
  noEstoque: pecaVinculadaAoEstoqueV3(p),
});
const doServico = (s: ServicoV3): Linha => ({ id: s.id, origem: "servico", nome: s.descricao, quantidade: 1, valor: s.valor, desconto: s.desconto ?? 0, custo: s.custoV3 ?? null, tipo: linhaKind(s), noEstoque: false });
const totalDaLinha = (l: Linha): number => (l.tipo === "cobrado" ? Math.max(0, l.quantidade * (l.valor || 0) - l.desconto) : 0);

export function ValoresOS(props: ValoresOSProps) {
  return <Colunas principal={<Orcamento {...props} />} lado={<Pagamento {...props} />} />;
}

interface Rascunho {
  servicos: ServicoV3[];
  pecas: PecaV3[];
  desconto: number;
}

function Orcamento({ os, storeId, empresa, podeVerCustos, onChanged, notificar, onCorrigir, onCorrigirDatas }: ValoresOSProps) {
  const orc = orcamentoRealV3(os);
  const acoes = useOrcamentoV3(storeId, os.id, onChanged);
  const versoes = useMemo(() => lerVersoesV3(os), [os]);
  const gravado: Rascunho = { servicos: orc?.servicos ?? [], pecas: orc?.pecas ?? [], desconto: orc?.desconto ?? 0 };

  // O rascunho vale para a versão em que começou: se o orçamento mudar no servidor, mostra o que está gravado.
  const versaoAtual = orc ? `${orc.id}:${orc.status}:${orc.atualizadoEm ?? ""}` : "";
  const [edicao, setEdicao] = useState<{ versao: string; dados: Rascunho } | null>(null);
  const rascunho = edicao?.versao === versaoAtual ? edicao.dados : null;
  const { servicos, pecas, desconto } = rascunho ?? gravado;
  const mudar = (fn: (r: Rascunho) => Rascunho) => setEdicao((e) => ({ versao: versaoAtual, dados: fn(e?.versao === versaoAtual ? e.dados : gravado) }));

  const [verCusto, setVerCusto] = useState(false);
  const [verVersoes, setVerVersoes] = useState(false);
  const [recusando, setRecusando] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [senhaDesconto, setSenhaDesconto] = useState(false);
  // `alvo` = peça que vai ser ligada a um produto; null = peça nova.
  const [catalogo, setCatalogo] = useState<{ alvo: string | null } | null>(null);
  const [brinde, setBrinde] = useState<GiftPickerModeV3 | null>(null);

  const custos = podeVerCustos && verCusto;
  const totais = computeTotaisV3({ servicos, pecas, desconto });
  const ocupado = acoes.pending !== null;
  const editavel = orc?.status === "rascunho" || orc?.status === "enviado";
  const vencida = !!orc && editavel && validadeExpiradaV3(orc.validoAte);
  const aprovacao = aprovacaoDaOSV3(os);
  const linhas = [...pecas.map(daPeca), ...servicos.map(doServico)];

  const mudarPeca = (id: string, patch: Partial<PecaV3>) => mudar((r) => ({ ...r, pecas: r.pecas.map((p) => (p.id === id ? { ...p, ...patch } : p)) }));
  const mudarServico = (id: string, patch: Partial<ServicoV3>) => mudar((r) => ({ ...r, servicos: r.servicos.map((s) => (s.id === id ? { ...s, ...patch } : s)) }));
  const mudarLinha = (l: Linha, patch: Partial<Pick<Linha, "nome" | "quantidade" | "valor" | "custo" | "tipo">>) => {
    const custo = "custo" in patch ? { custo: patch.custo ?? undefined } : null;
    if (l.origem === "peca") {
      mudarPeca(l.id, {
        ...(patch.nome !== undefined ? { nome: patch.nome } : {}),
        ...(patch.quantidade !== undefined ? { quantidade: patch.quantidade } : {}),
        ...(patch.valor !== undefined ? { valorUnitario: patch.valor } : {}),
        ...(patch.tipo ? { kindV3: patch.tipo } : {}),
        ...(custo ? { custoUnitario: custo.custo } : {}),
      });
    } else {
      mudarServico(l.id, {
        ...(patch.nome !== undefined ? { descricao: patch.nome } : {}),
        ...(patch.valor !== undefined ? { valor: patch.valor } : {}),
        ...(patch.tipo ? { kindV3: patch.tipo } : {}),
        ...(custo ? { custoV3: custo.custo } : {}),
      });
    }
  };
  const tirar = (l: Linha) => mudar((r) => (l.origem === "peca" ? { ...r, pecas: r.pecas.filter((p) => p.id !== l.id) } : { ...r, servicos: r.servicos.filter((s) => s.id !== l.id) }));
  const novoServico = () => mudar((r) => ({ ...r, servicos: [...r.servicos, { id: crypto.randomUUID(), descricao: "", valor: 0, desconto: 0, custoV3: 0, kindV3: "cobrado" }] }));
  const novaPeca = () => mudar((r) => ({ ...r, pecas: [...r.pecas, { id: crypto.randomUUID(), nome: "", quantidade: 1, valorUnitario: 0, custoUnitario: 0, desconto: 0, kindV3: "cobrado" }] }));
  const escolherProduto = (produto: ProdutoCatalogoV3) => {
    if (catalogo?.alvo) mudarPeca(catalogo.alvo, vincularPecaProdutoV3(produto));
    else mudar((r) => ({ ...r, pecas: [...r.pecas, pecaFromProdutoV3(produto)] }));
  };
  const escolherBrindes = (escolhidos: SelectedGiftProductV3[]) =>
    mudar((r) => ({
      ...r,
      pecas: [...r.pecas, ...escolhidos.map((b) => ({ ...pecaFromProdutoV3(b.produto, { quantidade: b.quantidade, kindV3: "brinde" }), valorUnitario: 0, movimentaEstoqueV3: b.movimentaEstoque }))],
    }));

  const gravar = async () => {
    if (await acoes.salvar({ servicos, pecas, desconto, observacao: orc?.observacao })) {
      setEdicao(null);
      notificar("Orçamento salvo.");
    }
  };
  // Desconto novo, ou maior que o já salvo, pede a senha do supervisor a cada orçamento.
  const salvar = () => {
    if (totais.desconto > gravado.desconto + 0.009) setSenhaDesconto(true);
    else void gravar();
  };
  const enviar = async () => {
    // Abre a conversa com o orçamento já escrito; quem aperta enviar é a pessoa. A janela
    // precisa abrir no clique, antes de falar com o servidor, senão o navegador bloqueia.
    // "Loja 1 - Fulano" é o nome interno da unidade; o cliente lê só "Fulano".
    const versaoDoCliente = montarOrcamentoClienteViewV4(os, { ...empresa, nomeFantasia: empresa.nomeFantasia?.replace(/^Loja \S+ - /, "") });
    const link = versaoDoCliente ? montarLinkWaV4(os.cliente?.whatsapp || os.cliente?.telefone, montarMensagemOrcamentoV4(versaoDoCliente)) : null;
    if (link?.valido) window.open(link.url, "_blank", "noopener,noreferrer");
    if (await acoes.enviar()) notificar(link?.valido ? "Marcado como enviado. Aperte enviar na conversa do WhatsApp." : "Marcado como enviado. O cliente está sem WhatsApp no cadastro.");
  };
  const aprovar = async () => {
    if (await acoes.aprovar()) notificar("Orçamento aprovado.");
  };
  const recusar = async () => {
    if (await acoes.recusar(motivo.trim())) {
      setRecusando(false);
      setMotivo("");
      notificar("Orçamento recusado.");
    }
  };

  if (!orc) {
    const temItens = (os.orcamento as { sintetizado?: boolean } | undefined)?.sintetizado === true;
    const pago = lerPagamentoV3(os).recebido;
    const montar = async () => {
      if (await acoes.gerar()) notificar(pago > 0 ? "Orçamento montado e aprovado." : "Orçamento montado.");
    };
    return (
      <Cartao titulo="Orçamento">
        <Vazio>{temItens && pago > 0 ? `O cliente já pagou ${formatBRL(pago)} sobre as peças e os serviços lançados nesta O.S. O orçamento é montado com esses valores e já entra como aprovado.` : temItens ? "Esta O.S. já tem peças ou serviços lançados. Monte o orçamento para mudar, enviar e aprovar." : "Esta O.S. ainda não tem orçamento."}</Vazio>
        <ButtonV3 variant="primary" className={`${botaoCls} self-start`} disabled={ocupado} onClick={() => void montar()}>
          {acoes.pending === "gerar" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Plus className="h-4 w-4" aria-hidden />} Montar orçamento
        </ButtonV3>
        <Erro>{acoes.error}</Erro>
      </Cartao>
    );
  }

  const status = statusEfetivoOrcamentoV3(orc);
  const cabecalho = "hidden border-b border-[var(--ops-v3-line)] pb-2.5 text-[13px] text-[var(--ops-v3-muted)] @xl:grid";
  const grade = editavel ? "@xl:grid-cols-[minmax(0,1fr)_64px_112px_104px_40px]" : "@xl:grid-cols-[minmax(0,1fr)_96px_104px_104px]";

  return (
    <>
      <Cartao
        titulo="Orçamento"
        lado={
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {status === "aprovado" ? null : <SeloOrcamento status={status} />}
            {podeVerCustos ? (
              <button
                type="button"
                aria-pressed={verCusto}
                onClick={() => setVerCusto((v) => !v)}
                className="inline-flex min-h-8 items-center gap-2 rounded-md text-sm font-semibold text-[var(--ops-v3-muted)] hover:text-[var(--ops-v3-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
              >
                {verCusto ? <EyeOff className="h-4 w-4" aria-hidden /> : <Eye className="h-4 w-4" aria-hidden />}
                {verCusto ? "Esconder custo e ganho" : "Mostrar custo e ganho"}
              </button>
            ) : null}
          </span>
        }
      >
        <div className="@container min-w-0">
          <div aria-hidden className={cn(cabecalho, grade, "gap-3")}>
            <span>Peça ou serviço</span>
            <span className="text-right">{editavel ? "Quant." : "Quantidade"}</span>
            <span className="text-right">Valor</span>
            <span className="text-right">Total</span>
          </div>
          {linhas.length === 0 ? <p className="py-4 text-sm text-[var(--ops-v3-muted)]">Nenhuma peça ou serviço ainda.</p> : null}
          <ul>
            {linhas.map((l) => (
              <li key={l.id} className="border-b border-[var(--ops-v3-line)] py-3 last:border-b-2">
                {editavel ? (
                  <LinhaEditavel l={l} grade={grade} custos={custos} onMudar={(p) => mudarLinha(l, p)} onTirar={() => tirar(l)} onCatalogo={() => setCatalogo({ alvo: l.id })} />
                ) : (
                  <LinhaPronta l={l} grade={grade} custos={custos} />
                )}
              </li>
            ))}
          </ul>
        </div>

        <dl className="flex flex-col gap-1.5">
          <div className="flex min-h-8 items-center justify-between gap-3 text-sm text-[var(--ops-v3-muted)]">
            <dt>Desconto</dt>
            <dd className="tabular-nums">
              {editavel ? <MoneyInputBRL className="h-10 w-32 rounded-[10px]" aria-label="Desconto do orçamento" value={desconto} emptyWhenZero onChange={(v) => mudar((r) => ({ ...r, desconto: v ?? 0 }))} /> : formatBRL(totais.desconto)}
            </dd>
          </div>
          <div className="font-display flex items-center justify-between gap-3 text-lg font-semibold text-[var(--ops-v3-ink)]">
            <dt>Total</dt>
            <dd className="tabular-nums">{formatBRL(totais.total)}</dd>
          </div>
          {custos ? (
            <div className="mt-1 grid grid-cols-2 gap-3 rounded-[10px] bg-[var(--ops-v3-muted-bg)] px-4 py-3 text-sm">
              <div>
                <dt className="text-[13px] text-[var(--ops-v3-muted)]">Custo da loja</dt>
                <dd className="font-semibold tabular-nums text-[var(--ops-v3-ink)]">{formatBRL(totais.custo)}</dd>
              </div>
              <div>
                <dt className="text-[13px] text-[var(--ops-v3-muted)]">Ganho</dt>
                <dd className={cn("font-semibold tabular-nums", totais.lucro >= 0 ? "text-[var(--ops-v3-success-fg)]" : "text-[var(--ops-v3-danger-fg)]")}>{formatBRL(totais.lucro)}</dd>
              </div>
            </div>
          ) : null}
        </dl>

        {status === "aprovado" ? (
          <p className="flex items-center gap-3 rounded-[10px] bg-[var(--ops-v3-success-bg)] px-4 py-3 text-sm text-[var(--ops-v3-success-fg)]">
            <CircleCheck className="h-[18px] w-[18px] shrink-0" aria-hidden />
            <span className="min-w-0">
              <strong className="font-semibold">Aprovado pelo cliente</strong>
              {aprovacao?.em ? ` em ${aprovacao.em}` : ""}
              {aprovacao?.por ? `, registrado por ${aprovacao.por}` : ""}
            </span>
          </p>
        ) : null}

        {editavel ? (
          <div className="flex flex-wrap items-center gap-2.5">
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <ButtonV3 variant="outline" className={botaoCls}>
                  <Plus className="h-4 w-4" aria-hidden /> Adicionar peça
                </ButtonV3>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-[270px] rounded-xl p-1.5">
                {[
                  { label: "Do estoque", icone: Package, onClick: () => setCatalogo({ alvo: null }) },
                  { label: "Escrever à mão", icone: Pencil, onClick: novaPeca },
                  { label: "Capinha de brinde", icone: Gift, onClick: () => setBrinde("capinha") },
                  { label: "Película de brinde", icone: Gift, onClick: () => setBrinde("pelicula") },
                  { label: "Capinha e película de brinde", icone: Sparkles, onClick: () => setBrinde("combo") },
                  { label: "Outro brinde", icone: Gift, onClick: () => setBrinde("outro") },
                ].map((o) => (
                  <DropdownMenuItem key={o.label} onSelect={o.onClick} className="min-h-11 cursor-pointer gap-3 rounded-lg px-3 text-sm font-medium">
                    <o.icone className="h-[18px] w-[18px]" aria-hidden /> {o.label}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            <ButtonV3 variant="outline" className={botaoCls} onClick={novoServico}>
              <Plus className="h-4 w-4" aria-hidden /> Adicionar serviço
            </ButtonV3>
            {rascunho ? null : (
              <ButtonV3 variant="outline" className={botaoCls} disabled={ocupado} onClick={() => void enviar()}>
                {acoes.pending === "enviar" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Send className="h-4 w-4" aria-hidden />}
                {orc.status === "enviado" ? "Enviar de novo" : "Enviar ao cliente"}
              </ButtonV3>
            )}
          </div>
        ) : (
          <p className="text-[13px] text-[var(--ops-v3-muted)]">
            {status === "aprovado" ? "Orçamento aprovado não muda por aqui. " : "Orçamento recusado. "}
            <button type="button" className={linkCls} onClick={onCorrigir}>
              Editar itens e valores
            </button>
          </p>
        )}

        {editavel && rascunho ? (
          <div className="sticky bottom-[84px] z-10 flex flex-wrap items-center gap-2.5 rounded-[12px] border border-[var(--ops-v3-line)] bg-[var(--ops-v3-surface)] p-2.5 shadow-md sm:bottom-3">
            <span role="status" className="min-w-0 flex-1 pl-1 text-sm text-[var(--ops-v3-body)]">
              Salve para enviar ou aprovar
            </span>
            <ButtonV3 variant="ghost" className={botaoCls} disabled={ocupado} onClick={() => setEdicao(null)}>
              Descartar
            </ButtonV3>
            <ButtonV3 variant="primary" className={botaoCls} disabled={ocupado} onClick={salvar}>
              {acoes.pending === "salvar" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null} Salvar orçamento
            </ButtonV3>
          </div>
        ) : null}

        {editavel && !rascunho ? (
          <div className="flex flex-col gap-3 border-t border-[var(--ops-v3-line)] pt-3.5">
            {vencida ? (
              <p role="status" className="text-sm text-[var(--ops-v3-warning-fg)]">
                Este orçamento venceu em {formatarDiaDeIsoNaLojaV3(orc.validoAte)}. Para aprovar,{" "}
                <button type="button" className={linkCls} onClick={onCorrigirDatas}>
                  mude a data de validade
                </button>
                .
              </p>
            ) : null}
            {recusando ? (
              <>
                <Campo rotulo="Por que o cliente recusou">
                  <input className={campoCls} autoFocus value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Opcional" />
                </Campo>
                <div className="flex flex-wrap gap-2.5">
                  <ButtonV3 variant="danger" className={botaoCls} disabled={ocupado} onClick={() => void recusar()}>
                    {acoes.pending === "recusar" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null} Confirmar recusa
                  </ButtonV3>
                  <ButtonV3 variant="ghost" className={botaoCls} disabled={ocupado} onClick={() => setRecusando(false)}>
                    Cancelar
                  </ButtonV3>
                </div>
              </>
            ) : (
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="mr-1 text-sm text-[var(--ops-v3-body)]">O cliente respondeu?</span>
                <ButtonV3 variant="primary" className={botaoCls} disabled={ocupado || vencida} onClick={() => void aprovar()}>
                  {acoes.pending === "aprovar" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null} Aprovou
                </ButtonV3>
                <ButtonV3 variant="outline" className={botaoCls} disabled={ocupado} onClick={() => setRecusando(true)}>
                  Recusou
                </ButtonV3>
              </div>
            )}
          </div>
        ) : null}
        <Erro>{acoes.error}</Erro>

        {versoes.length > 0 ? (
          <div className="flex flex-col gap-2">
            <button type="button" className={`${linkCls} self-start`} aria-expanded={verVersoes} onClick={() => setVerVersoes((v) => !v)}>
              {verVersoes ? "Esconder as versões anteriores" : `Ver as versões anteriores (${versoes.length})`}
            </button>
            {verVersoes ? (
              <ol className="flex flex-col">
                {[...versoes].reverse().map((v) => (
                  <li key={v.versao} className="flex min-w-0 items-start justify-between gap-3 border-b border-[var(--ops-v3-line)] py-2 text-sm last:border-0">
                    <span className="min-w-0">
                      <span className="font-medium text-[var(--ops-v3-ink)]">
                        Versão {v.versao}, {(ORCAMENTO_STATUS_META_V3[v.status]?.label ?? v.status).toLowerCase()}
                      </span>
                      <span className="block text-[13px] text-[var(--ops-v3-muted)]">
                        {[dataCurtaV3(v.registradoEm), v.registradoPor, `${(v.snapshot.servicos?.length ?? 0) + (v.snapshot.pecas?.length ?? 0)} itens`].filter(Boolean).join(", ")}
                      </span>
                    </span>
                    <span className="shrink-0 tabular-nums text-[var(--ops-v3-ink)]">{formatBRL(v.total)}</span>
                  </li>
                ))}
              </ol>
            ) : null}
          </div>
        ) : null}
      </Cartao>

      <ProductPickerV3 open={catalogo !== null} storeId={storeId} onSelect={escolherProduto} onClose={() => setCatalogo(null)} titulo={catalogo?.alvo ? "Ligar a peça a um produto do estoque" : "Adicionar peça do estoque"} />
      <SenhaDescontoV3 open={senhaDesconto} onOpenChange={setSenhaDesconto} valor={totais.desconto} storeId={storeId} recurso={`os:${os.id}`} onAuthorized={() => void gravar()} />
      <GiftPickerV3 open={brinde !== null} mode={brinde ?? "capinha"} storeId={storeId} deviceLabel={nomeDoAparelho(os)} podeVerCustos={custos} onConfirm={escolherBrindes} onClose={() => setBrinde(null)} />
    </>
  );
}

const SELO_CLS: Record<string, string> = {
  neutral: "bg-[var(--ops-v3-muted-bg-2)] text-[var(--ops-v3-body)]",
  info: "bg-[var(--ops-v3-info-bg)] text-[var(--ops-v3-info-fg)]",
  warning: "bg-[var(--ops-v3-warning-bg)] text-[var(--ops-v3-warning-fg)]",
  success: "bg-[var(--ops-v3-success-bg)] text-[var(--ops-v3-success-fg)]",
  danger: "bg-[var(--ops-v3-danger-bg)] text-[var(--ops-v3-danger-fg)]",
};

function SeloOrcamento({ status }: { status: keyof typeof ORCAMENTO_STATUS_META_V3 }) {
  const meta = ORCAMENTO_STATUS_META_V3[status];
  return <span className={cn("inline-flex h-6 items-center rounded-full px-2.5 text-[13px] font-semibold", SELO_CLS[meta.tone] ?? SELO_CLS.neutral)}>{meta.label}</span>;
}

/** Marcas da linha que não é uma cobrança comum. */
function notaDaLinha(l: Linha, custos: boolean): string {
  return [
    l.tipo === "cobrado" ? "" : TIPO_LINHA[l.tipo],
    l.noEstoque ? "Do estoque" : "",
    l.desconto > 0 ? `Desconto de ${formatBRL(l.desconto)}` : "",
    custos && l.custo !== null ? `Custo ${formatBRL(l.custo)}` : "",
  ]
    .filter(Boolean)
    .map((t, i) => (i === 0 ? t : t.charAt(0).toLowerCase() + t.slice(1)))
    .join(", ");
}

function LinhaPronta({ l, grade, custos }: { l: Linha; grade: string; custos: boolean }) {
  const nota = notaDaLinha(l, custos);
  return (
    <div className={cn("grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 text-sm text-[var(--ops-v3-ink)]", grade)}>
      <span className="min-w-0 break-words font-medium">
        {l.nome || (l.origem === "peca" ? "Peça" : "Serviço")}
        {nota ? <span className="block text-[13px] font-normal text-[var(--ops-v3-muted)]">{nota}</span> : null}
      </span>
      <span className="col-start-1 text-[13px] tabular-nums text-[var(--ops-v3-muted)] @xl:col-start-auto @xl:text-right @xl:text-sm @xl:text-[var(--ops-v3-ink)]">
        {l.quantidade}
        <span className="@xl:hidden"> x {formatBRL(l.tipo === "cobrado" ? l.valor : 0)}</span>
      </span>
      <span className="hidden text-right tabular-nums @xl:block">{formatBRL(l.tipo === "cobrado" ? l.valor : 0)}</span>
      <span className="col-start-2 row-start-1 text-right font-medium tabular-nums @xl:col-start-auto @xl:row-start-auto @xl:font-normal">{formatBRL(totalDaLinha(l))}</span>
    </div>
  );
}

function LinhaEditavel({
  l,
  grade,
  custos,
  onMudar,
  onTirar,
  onCatalogo,
}: {
  l: Linha;
  grade: string;
  custos: boolean;
  onMudar: (patch: Partial<Pick<Linha, "nome" | "quantidade" | "valor" | "custo" | "tipo">>) => void;
  onTirar: () => void;
  onCatalogo: () => void;
}) {
  const nome = l.nome || (l.origem === "peca" ? "peça" : "serviço");
  const campo = cn(campoCls, "min-h-10 px-3 py-2");
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className={cn("grid min-w-0 grid-cols-[64px_minmax(0,1fr)_auto_40px] items-center gap-2 @xl:gap-3", grade)}>
        <input className={cn(campo, "col-span-4 @xl:col-span-1")} value={l.nome} placeholder={l.origem === "peca" ? "Nome da peça" : "O que vai ser feito"} aria-label={l.origem === "peca" ? "Peça" : "Serviço"} onChange={(e) => onMudar({ nome: e.target.value })} />
        {l.origem === "peca" ? (
          <input className={cn(campo, "text-right tabular-nums")} type="number" inputMode="numeric" min={0} step={1} value={l.quantidade} aria-label={`Quantidade: ${nome}`} onChange={(e) => onMudar({ quantidade: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} />
        ) : (
          <span className="pr-3 text-right text-sm tabular-nums text-[var(--ops-v3-ink)]">1</span>
        )}
        <MoneyInputBRL className="h-10 rounded-[10px]" aria-label={`Valor: ${nome}`} disabled={l.tipo !== "cobrado"} value={l.tipo === "cobrado" ? l.valor : 0} emptyWhenZero={l.tipo === "cobrado"} onChange={(v) => onMudar({ valor: v ?? 0 })} />
        <span className="text-right text-sm font-medium tabular-nums text-[var(--ops-v3-ink)]">{formatBRL(totalDaLinha(l))}</span>
        <button type="button" onClick={onTirar} aria-label={`Tirar: ${nome}`} className="flex h-10 w-10 items-center justify-center rounded-md text-[var(--ops-v3-muted)] hover:text-[var(--ops-v3-danger-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40">
          <Trash2 className="h-4 w-4" aria-hidden />
        </button>
      </div>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-[13px]">
        <select
          className="h-9 rounded-lg border border-[var(--ops-v3-input)] bg-[var(--ops-v3-soft)] px-2 text-[13px] text-[var(--ops-v3-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          value={l.tipo}
          aria-label={`Como entra na conta: ${nome}`}
          onChange={(e) => onMudar({ tipo: e.target.value as OrcamentoLinhaKindV3 })}
        >
          {(Object.keys(TIPO_LINHA) as OrcamentoLinhaKindV3[]).map((t) => (
            <option key={t} value={t}>
              {TIPO_LINHA[t]}
            </option>
          ))}
        </select>
        {l.origem === "peca" ? (
          <>
            <span className="text-[var(--ops-v3-muted)]">{l.noEstoque ? "Do estoque" : "Não baixa do estoque"}</span>
            <button type="button" onClick={onCatalogo} className={cn(linkCls, "inline-flex items-center gap-1")}>
              <Link2 className="h-3.5 w-3.5" aria-hidden /> {l.noEstoque ? "Trocar produto" : "Ligar ao estoque"}
            </button>
          </>
        ) : null}
        {l.desconto > 0 ? <span className="text-[var(--ops-v3-muted)]">Desconto de {formatBRL(l.desconto)}</span> : null}
        {custos ? (
          <label className="ml-auto flex items-center gap-2 text-[var(--ops-v3-muted)]">
            Custo
            <MoneyInputBRL className="h-9 w-28 rounded-lg" aria-label={`Custo: ${nome}`} allowNull value={l.custo} onChange={(v) => onMudar({ custo: v })} />
          </label>
        ) : null}
      </div>
    </div>
  );
}

function Pagamento({ os, onReceber, onEntregar }: ValoresOSProps) {
  const pagamento = lerPagamentoV3(os);
  const aPrazo = aPrazoVisivelV3(os, pagamento.saldo);
  const recebimentos = recebimentosDaOSV3(os, pagamento.recebido);
  const combinado = os.faturamentoFormaPagamento || os.faturamentoModoCobranca;
  const cancelada = statusV3FromOS(os) === "cancelada";

  if (pagamento.status === "sem_cobranca") {
    return (
      <Cartao titulo="Pagamento">
        <Vazio>Ainda não há valor para cobrar. Monte o orçamento primeiro.</Vazio>
      </Cartao>
    );
  }
  if (propostaDaOSV3(os, pagamento.recebido) === "recusada") {
    return (
      <Cartao titulo="Pagamento">
        <Vazio>O cliente recusou o orçamento, então não há o que cobrar.</Vazio>
        <button type="button" className={`${linkCls} self-start`} onClick={onReceber}>
          Receber mesmo assim
        </button>
        <button type="button" className={`${linkCls} self-start`} onClick={onEntregar}>
          Devolver o aparelho sem cobrar
        </button>
      </Cartao>
    );
  }
  return (
    <Cartao titulo="Pagamento">
      <dl className="flex flex-col gap-2 text-sm">
        <div className="flex justify-between gap-3 text-[var(--ops-v3-ink)]">
          <dt>Total</dt>
          <dd className="tabular-nums">{formatBRL(pagamento.total)}</dd>
        </div>
        {recebimentos.map((r) => (
          <div key={r.id} className="flex justify-between gap-3 text-[var(--ops-v3-success-fg)]">
            <dt className="min-w-0 break-words">{r.label}</dt>
            <dd className="shrink-0 tabular-nums">− {formatBRL(r.valor)}</dd>
          </div>
        ))}
        <div className="font-display mt-1 flex justify-between gap-3 border-t border-[var(--ops-v3-line)] pt-3 text-lg font-semibold text-[var(--ops-v3-ink)]">
          <dt>{cancelada ? "O.S. cancelada, nada a receber" : pagamento.saldo > 0 ? "Falta receber" : "Tudo pago"}</dt>
          {cancelada ? null : <dd className="tabular-nums">{formatBRL(pagamento.saldo > 0 ? pagamento.saldo : pagamento.total)}</dd>}
        </div>
      </dl>
      {aPrazo ? (
        <p className="rounded-[10px] bg-[var(--ops-v3-info-bg)] px-3.5 py-2.5 text-sm text-[var(--ops-v3-info-fg)]">
          Combinado para pagar depois: {formatBRL(aPrazo.valor)}
          {aPrazo.vencimento ? `, até ${formatarVencimentoV3(aPrazo.vencimento)}` : ""}.
        </p>
      ) : null}
      {pagamento.saldo > 0 && !cancelada ? (
        <>
          <ButtonV3 variant="primary" className="h-[46px] w-full rounded-[10px] font-semibold" onClick={onReceber}>
            <CreditCard className="h-[18px] w-[18px]" aria-hidden /> Receber {formatBRL(pagamento.saldo)}
          </ButtonV3>
          <p className="text-[13px] text-[var(--ops-v3-muted)]">
            Dinheiro, Pix, cartão ou para pagar depois. Dá para juntar mais de uma forma.
            {combinado ? ` O cliente disse que ia pagar em: ${pagamentoFormaLabelV3(combinado as NovaOSPagamentoFormaV3)}.` : ""}
          </p>
        </>
      ) : null}
    </Cartao>
  );
}
