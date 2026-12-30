"use client";

// ============================================================================
// Operações V3 — C3 · Central de Correção Pós-Finalização (BE-02..BE-05)
// ----------------------------------------------------------------------------
// Acessível pela própria OS (aberta, paga ou entregue). Usa exclusivamente os
// writers oficiais auditados com trava por OS e autorização por PIN:
//   1. Forma de pagamento (BE-02)       — Dinheiro ↔ PIX ↔ Cartão (caixa aberto)
//   2. Desconto pós-pagamento (BE-03)   — regulariza diferença via estorno/crédito
//   3. Brinde/Estoque pós-entrega (BE-04)— baixa física incremental (PR #437)
//   4. Caixa/Período fechado (BE-05)    — ajuste compensatório no caixa atual
// ============================================================================

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, ArrowRightLeft, Gift, Lock, PackagePlus, Percent, RefreshCw, ShieldAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import styles from "../operacoes-v3-skin.module.css";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SupervisorGateDialog } from "@/components/dashboard/caixa/supervisor-gate-dialog";
import {
  carregarCentralCorrecaoOSV3,
  corrigirFormaRecebimentoOSV3,
  lancarAjusteCompensatorioCaixaFechadoOSV3,
  registrarDeltaEstoquePosEntregaOSV3,
  regularizarDiferencaPosPagamentoOSV3,
  type CentralCorrecaoSnapshotV3,
} from "@/lib/operacoes-v3/correcao-pos-finalizacao-actions";
import {
  ACAO_AJUSTE_CAIXA_FECHADO_V3,
  ACAO_CORRECAO_FORMA_V3,
  ACAO_DELTA_ESTOQUE_POS_ENTREGA_V3,
  ACAO_REGULARIZAR_DIFERENCA_V3,
  calcularResumoComercialCorrigidoV3,
  FORMAS_CORRECAO_V3,
  type DestinoDiferencaPosPagamentoV3,
} from "@/lib/operacoes-v3/correcao-pos-finalizacao-model";
import { formaLabelRecebimentoV3, type FormaRecebimentoV3 } from "@/lib/operacoes-v3/payment-model";
import type { MovimentaEstoqueV3 } from "@/lib/operacoes-v3/movimenta-estoque-model";
import { GiftPickerV3, type GiftPickerModeV3, type SelectedGiftProductV3 } from "./GiftPickerV3";
import { MoneyInputBRL } from "./MoneyInputBRL";
import { ButtonV3 } from "./UiV3";
import { formatBRL, formatDataHora } from "../lib/format";

type TabId = "forma" | "desconto" | "brinde" | "caixa_fechado";

interface Props {
  open: boolean;
  storeId: string;
  osId: string;
  deviceLabel?: string;
  onClose: () => void;
  onSaved: () => void;
}

const inputCls =
  "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40";

async function sha256Hex40(parts: unknown[]): Promise<string> {
  const txt = JSON.stringify(parts);
  if (typeof window === "undefined" || !window.crypto?.subtle) {
    throw new Error("Navegador sem suporte a criptografia segura para autorizar a correção.");
  }
  const buf = await window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(txt));
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 40);
}

/**
 * Sessão de caixa enviada ao writer. BE-02 só corrige na MESMA gaveta que recebeu: em loja com
 * vários caixas abertos usa a sessão do pagamento (se aberta), não a última aberta da loja.
 */
function sessaoDaCorrecao(
  tab: string,
  pag: { sessaoId: string | null; sessaoAberta: boolean } | null | undefined,
  caixaAtual: string | null | undefined,
): string {
  if (tab === "forma" && pag?.sessaoAberta && pag.sessaoId) return pag.sessaoId;
  return caixaAtual ?? "";
}

export function CentralCorrecaoOSDialog({ open, storeId, osId, deviceLabel, onClose, onSaved }: Props) {
  const [snap, setSnap] = useState<CentralCorrecaoSnapshotV3 | null>(null);
  const [loading, setLoading] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [sucesso, setSucesso] = useState<string | null>(null);
  const [tab, setTab] = useState<TabId>("forma");
  const [busy, setBusy] = useState(false);

  // BE-02: Forma (sempre vazia por padrão — nunca pré-seleciona PIX ou Dinheiro)
  const [pagamentoId, setPagamentoId] = useState("");
  const [formaNova, setFormaNova] = useState<FormaRecebimentoV3 | "">("");

  // BE-03: Desconto pós-pagamento
  const [descontoAdicional, setDescontoAdicional] = useState<number | null>(null);
  const [destinoDif, setDestinoDif] = useState<DestinoDiferencaPosPagamentoV3>("credito_cliente");

  // BE-04: Brinde/Estoque pós-entrega
  const [giftPickerMode, setGiftPickerMode] = useState<GiftPickerModeV3 | null>(null);
  const [itemPos, setItemPos] = useState<{
    produtoId?: string;
    nome: string;
    sku?: string;
    quantidade: number;
    custoUnitario: number;
    movimentaEstoque: MovimentaEstoqueV3;
  } | null>(null);

  // BE-05 usa o mesmo pagamento identificado + forma nova (valor e forma de origem vêm do servidor).

  // Motivo + Gate supervisor
  const [motivo, setMotivo] = useState("");
  const [gate, setGate] = useState<{
    open: boolean;
    action: string;
    resource: string;
    operacaoId: string;
    title: string;
    summary: string;
  } | null>(null);

  const recarregar = useCallback(async () => {
    if (!open || !storeId || !osId) return;
    setLoading(true);
    setErro(null);
    try {
      const s = await carregarCentralCorrecaoOSV3(storeId, osId);
      setSnap(s);
      if (s.pagamentosAtivos.length > 0) {
        const first = s.pagamentosAtivos[0]!;
        setPagamentoId(first.id);
      }
      setFormaNova("");
      setDestinoDif(s.caixaAtualAberto ? "estorno_caixa" : "credito_cliente");
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível carregar os dados financeiros da OS.");
    } finally {
      setLoading(false);
    }
  }, [open, storeId, osId]);

  useEffect(() => {
    if (!open) return;
    setSucesso(null);
    setMotivo("");
    setDescontoAdicional(null);
    setItemPos(null);
    setGate(null);
    void recarregar();
  }, [open, recarregar]);

  const pagSelecionado = useMemo(
    () => snap?.pagamentosAtivos.find((p) => p.id === pagamentoId) ?? null,
    [snap, pagamentoId],
  );

  const previewDesconto = useMemo(() => {
    if (!snap) return null;
    return calcularResumoComercialCorrigidoV3({
      totalAnterior: snap.totalOS,
      descontoAdicional: descontoAdicional ?? 0,
      totalRecebido: snap.totalRecebido,
      custoBase: snap.custoTotal ?? 0,
      custosBrindesAdicionais: [],
    });
  }, [snap, descontoAdicional]);

  const solicitarAutorizacao = async () => {
    if (!snap || busy) return;
    setErro(null);
    setSucesso(null);
    if (motivo.trim().length < 10) {
      setErro("Informe a justificativa da correção (mínimo 10 caracteres).");
      return;
    }
    const operacaoId = crypto.randomUUID();

    if (tab === "forma" || tab === "caixa_fechado") {
      if (!pagSelecionado) {
        setErro("Selecione um recebimento ativo para reclassificar.");
        return;
      }
      if (!formaNova) {
        setErro("Escolha explicitamente a nova forma de pagamento.");
        return;
      }
      if (formaNova === pagSelecionado.forma) {
        setErro("A nova forma precisa ser diferente da forma atual do recebimento.");
        return;
      }
      if (!sessaoDaCorrecao(tab, pagSelecionado, snap.caixaAtualSessaoId)) {
        setErro("Abra o caixa para lançar a correção.");
        return;
      }
      const fechado = tab === "caixa_fechado";
      const resHash = await sha256Hex40([storeId, osId, pagSelecionado.id, formaNova, operacaoId]);
      setGate({
        open: true,
        action: fechado ? ACAO_AJUSTE_CAIXA_FECHADO_V3 : ACAO_CORRECAO_FORMA_V3,
        resource: `${osId}:${resHash}`,
        operacaoId,
        title: fechado ? "Autorizar ajuste compensatório (caixa fechado)" : "Autorizar reclassificação de pagamento",
        summary: `${fechado ? "Compensar no caixa aberto atual" : "Reclassificar"} ${formatBRL(pagSelecionado.valor)} de ${pagSelecionado.formaLabel} para ${formaLabelRecebimentoV3(formaNova)} (total recebido preservado).`,
      });
    } else if (tab === "desconto") {
      const desc = descontoAdicional ?? 0;
      if (desc <= 0) {
        setErro("Informe um valor de desconto maior que zero.");
        return;
      }
      const resHash = await sha256Hex40([storeId, osId, desc, destinoDif, operacaoId]);
      setGate({
        open: true,
        action: ACAO_REGULARIZAR_DIFERENCA_V3,
        resource: `${osId}:${resHash}`,
        operacaoId,
        title: "Autorizar regularização pós-pagamento",
        summary: `Desconto adicional ${formatBRL(desc)} · Diferença ${formatBRL(previewDesconto?.diferencaARegularizar ?? 0)} via ${destinoDif === "estorno_caixa" ? "estorno no caixa aberto" : "crédito para o cliente"}.`,
      });
    } else {
      if (!itemPos) {
        setErro("Selecione um produto do catálogo para registrar pós-entrega.");
        return;
      }
      const resHash = await sha256Hex40([
        storeId,
        osId,
        itemPos.produtoId ?? null,
        itemPos.quantidade,
        itemPos.movimentaEstoque,
        "brinde",
        (itemPos.nome ?? "").trim(),
        Math.round((Number(itemPos.custoUnitario) || 0) * 100) / 100,
        operacaoId,
      ]);
      setGate({
        open: true,
        action: ACAO_DELTA_ESTOQUE_POS_ENTREGA_V3,
        resource: `${osId}:${resHash}`,
        operacaoId,
        title: "Autorizar item/brinde pós-entrega",
        summary: `${itemPos.quantidade}× ${itemPos.nome} (${itemPos.movimentaEstoque === "sim" ? "com baixa física de estoque" : "sem baixa física — só custo"}).`,
      });
    }
  };

  const executarAutorizado = async () => {
    if (!gate || !snap || busy) return;
    setBusy(true);
    setErro(null);
    try {
      if ((tab === "forma" || tab === "caixa_fechado") && pagSelecionado && formaNova) {
        const writer = tab === "forma" ? corrigirFormaRecebimentoOSV3 : lancarAjusteCompensatorioCaixaFechadoOSV3;
        await writer({
          storeId,
          osId,
          pagamentoId: pagSelecionado.id,
          formaNova,
          motivo,
          operacaoId: gate.operacaoId,
          sessaoId: sessaoDaCorrecao(tab, pagSelecionado, snap.caixaAtualSessaoId),
          recebidoEsperado: snap.totalRecebido,
        });
        setSucesso(tab === "forma" ? "Forma de pagamento reclassificada com auditoria e total preservado." : "Ajuste compensatório lançado no caixa aberto atual (caixa fechado preservado).");
      } else if (tab === "desconto") {
        await regularizarDiferencaPosPagamentoOSV3({
          storeId,
          osId,
          descontoAdicional: descontoAdicional ?? 0,
          destino: destinoDif,
          motivo,
          operacaoId: gate.operacaoId,
          sessaoId: snap.caixaAtualSessaoId,
          recebidoEsperado: snap.totalRecebido,
          totalEsperado: snap.totalOS,
        });
        setSucesso("Desconto pós-pagamento regularizado com sucesso.");
      } else if (tab === "brinde" && itemPos) {
        await registrarDeltaEstoquePosEntregaOSV3({
          storeId,
          osId,
          produtoId: itemPos.produtoId,
          nome: itemPos.nome,
          sku: itemPos.sku,
          quantidade: itemPos.quantidade,
          custoUnitario: itemPos.custoUnitario,
          kind: "brinde",
          movimentaEstoque: itemPos.movimentaEstoque,
          motivo,
          operacaoId: gate.operacaoId,
        });
        setSucesso("Brinde pós-entrega registrado com integridade de estoque.");
      }
      setGate(null);
      setMotivo("");
      setDescontoAdicional(null);
      setItemPos(null);
      onSaved();
      await recarregar();
    } catch (e) {
      setGate(null);
      setErro(e instanceof Error ? e.message : "Falha ao executar correção autorizada.");
    } finally {
      setBusy(false);
    }
  };

  const onConfirmGift = (selected: SelectedGiftProductV3[]) => {
    const first = selected[0];
    if (!first) return;
    setItemPos({
      produtoId: first.produto.id,
      nome: first.produto.nome,
      sku: first.produto.sku || undefined,
      quantidade: first.quantidade,
      custoUnitario: first.produto.custo,
      movimentaEstoque: first.movimentaEstoque,
    });
  };

  return (
    <>
      <Dialog open={open} onOpenChange={(v) => !v && !busy && onClose()}>
        {/* Portal fora do Shell: o skin da V3 (paleta 005, claro/escuro) vai no próprio conteúdo. */}
        <DialogContent className={cn(styles.skin, "max-h-[90dvh] overflow-y-auto sm:max-w-3xl bg-[var(--ops-v3-surface)] text-[var(--ops-v3-ink)] border-[var(--ops-v3-line)]")}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldAlert className="h-5 w-5 text-primary" />
              Central de Correção da OS {snap?.codigo ?? ""}
            </DialogTitle>
            <DialogDescription>
              Correções financeiras, comerciais e de estoque auditadas com autorização de supervisor. Nenhum registro histórico ou caixa fechado é alterado silenciosamente.
            </DialogDescription>
          </DialogHeader>

          {snap && !snap.escritaHabilitada ? (
            <p role="status" data-testid="central-correcao-escrita-bloqueada" className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-xs font-medium text-foreground">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              <span>{snap.escritaBloqueadaMotivo}</span>
            </p>
          ) : null}
          {erro ? (
            <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive">
              {erro}
            </p>
          ) : null}
          {sucesso ? (
            <p role="status" className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-xs font-medium text-success">
              {sucesso}
            </p>
          ) : null}

          {loading || !snap ? (
            <p className="py-8 text-center text-sm text-muted-foreground">Carregando estado financeiro e de estoque…</p>
          ) : (
            <div className="space-y-4">
              {/* Resumo do estado real da OS */}
              <div className="grid grid-cols-2 gap-2 rounded-xl border border-border bg-muted/20 p-3 text-xs sm:grid-cols-4">
                <div>
                  <p className="text-muted-foreground">Total da OS</p>
                  <p className="font-semibold tabular-nums text-foreground">{formatBRL(snap.totalOS)}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Total recebido</p>
                  <p className="font-semibold tabular-nums text-success">{formatBRL(snap.totalRecebido)}</p>
                </div>
                <div>
                  <p className="text-muted-foreground">Caixa atual</p>
                  <p className={cn("font-semibold", snap.caixaAtualAberto ? "text-success" : "text-warning")}>
                    {snap.caixaAtualAberto ? "Sessão aberta" : "Fechado"}
                  </p>
                </div>
                <div>
                  <p className="text-muted-foreground">Estoque da OS</p>
                  <p className="font-semibold text-foreground">{snap.estoqueConsumido ? "Consumido" : "Pendente"}</p>
                </div>
              </div>

              {/* Abas dos 4 motores oficiais */}
              <div className="flex flex-wrap gap-1.5 border-b border-border pb-2">
                {(
                  [
                    ["forma", "Forma de pagamento", ArrowRightLeft],
                    ["desconto", "Desconto pós-pagamento", Percent],
                    ["brinde", "Brinde / Estoque pós-entrega", PackagePlus],
                    ["caixa_fechado", "Caixa fechado", Lock],
                  ] as const
                ).map(([id, label, Icon]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setTab(id);
                      setErro(null);
                      setSucesso(null);
                    }}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors",
                      tab === id
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {label}
                  </button>
                ))}
              </div>

              {/* TAB 1 — BE-02: Reclassificar forma (PIX ↔ Dinheiro ↔ Cartão) */}
              {tab === "forma" || tab === "caixa_fechado" ? (
                <div className="space-y-3">
                  {tab === "caixa_fechado" ? (
                    <div className="rounded-lg border border-info/30 bg-info/5 p-3 text-xs text-foreground">
                      Caixas e competências já fechados nunca são reabertos. O estorno da entrada original e a entrada na forma correta são lançados na sessão de caixa <strong>ABERTA hoje</strong>, referenciando o recebimento original. Valor e forma de origem vêm do registro real.
                    </div>
                  ) : null}
                  {snap.pagamentosAtivos.length === 0 ? (
                    <p className="rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                      Esta OS ainda não possui recebimentos efetivados.
                    </p>
                  ) : (
                    <>
                      <label className="block">
                        <span className="mb-1 block text-xs font-medium text-muted-foreground">Recebimento a corrigir</span>
                        <select
                          className={inputCls}
                          value={pagamentoId}
                          onChange={(e) => {
                            setPagamentoId(e.target.value);
                            setFormaNova("");
                          }}
                        >
                          {snap.pagamentosAtivos.map((p) => (
                            <option key={p.id} value={p.id}>
                              {formatBRL(p.valor)} · {p.formaLabel} · {p.dataIso ? formatDataHora(p.dataIso) : "data não registrada"}
                              {!p.sessaoAberta ? " (caixa fechado)" : p.periodoFechado ? " (período fechado)" : ""}
                            </option>
                          ))}
                        </select>
                      </label>

                      {pagSelecionado && tab === "forma" && (!pagSelecionado.sessaoAberta || pagSelecionado.periodoFechado) ? (
                        <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 text-xs text-foreground">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
                          <span>
                            Este recebimento pertence a uma sessão ou competência já fechada. Para preservar o fechamento histórico, use a aba <strong>Caixa fechado</strong>.
                          </span>
                        </div>
                      ) : null}

                      <label className="block">
                        <span className="mb-1 block text-xs font-medium text-muted-foreground">Nova forma de pagamento</span>
                        <select
                          aria-label="Nova forma de pagamento"
                          className={inputCls}
                          value={formaNova}
                          onChange={(e) => setFormaNova(e.target.value as FormaRecebimentoV3 | "")}
                        >
                          <option value="" disabled>
                            Escolha a nova forma de pagamento…
                          </option>
                          {FORMAS_CORRECAO_V3.map((f) => (
                            <option key={f} value={f} disabled={pagSelecionado?.forma === f}>
                              {formaLabelRecebimentoV3(f)}
                              {pagSelecionado?.forma === f ? " (forma atual)" : ""}
                            </option>
                          ))}
                        </select>
                      </label>
                      {pagSelecionado && pagSelecionado.caixa !== "encontrada" ? (
                        <p className="text-[11px] text-warning">
                          {pagSelecionado.caixa === "sem_caixa" ? "Este recebimento não passou pelo caixa: corrija pelo Financeiro." : "Entrada de caixa não identificável com segurança: a correção será recusada."}
                        </p>
                      ) : null}
                      <p className="text-[11px] text-muted-foreground">
                        O valor recebido ({pagSelecionado ? formatBRL(pagSelecionado.valor) : "R$ 0,00"}) é integralmente preservado — sem duplicidade de entrada no caixa.
                      </p>
                      <p className="rounded-lg border border-border bg-muted/20 px-3 py-2 text-[11px] text-muted-foreground">
                        Cliente não realizou esse pagamento (quitação indevida)? Use <strong>Estornar último recebimento</strong> na aba <strong>Recebimento</strong> ou no PDV de Serviço com o caixa aberto.
                      </p>
                    </>
                  )}
                </div>
              ) : null}

              {/* TAB 2 — BE-03: Desconto pós-pagamento */}
              {tab === "desconto" ? (
                <div className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="block">
                      <span className="mb-1 block text-xs font-medium text-muted-foreground">Desconto adicional (R$)</span>
                      <MoneyInputBRL value={descontoAdicional} onChange={setDescontoAdicional} />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-xs font-medium text-muted-foreground">Regularização da diferença</span>
                      <select
                        className={inputCls}
                        value={destinoDif}
                        onChange={(e) => setDestinoDif(e.target.value as DestinoDiferencaPosPagamentoV3)}
                      >
                        <option value="estorno_caixa" disabled={!snap.caixaAtualAberto}>
                          Devolver pelo caixa aberto atual {!snap.caixaAtualAberto ? "(abra o caixa)" : ""}
                        </option>
                        <option value="credito_cliente">Gerar Crédito do Cliente (ClienteCredito)</option>
                      </select>
                    </label>
                  </div>

                  {previewDesconto ? (
                    <div className="grid grid-cols-2 gap-2 rounded-lg border border-border bg-muted/20 p-3 text-xs sm:grid-cols-4">
                      <div>
                        <p className="text-muted-foreground">Novo total OS</p>
                        <p className="font-semibold tabular-nums text-foreground">{formatBRL(previewDesconto.totalCorrigido)}</p>
                      </div>
                      <div>
                        <p className="text-muted-foreground">Diferença a regularizar</p>
                        <p className="font-semibold tabular-nums text-warning">{formatBRL(previewDesconto.diferencaARegularizar)}</p>
                      </div>
                      {snap.podeVerCustos ? (
                        <>
                          <div>
                            <p className="text-muted-foreground">Custo total</p>
                            <p className="font-semibold tabular-nums text-foreground">{formatBRL(previewDesconto.custoTotal)}</p>
                          </div>
                          <div>
                            <p className="text-muted-foreground">Lucro bruto est.</p>
                            <p className="font-semibold tabular-nums text-success">{formatBRL(previewDesconto.lucroBrutoEstimado)}</p>
                          </div>
                        </>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* TAB 3 — BE-04: Brinde / Estoque pós-entrega */}
              {tab === "brinde" ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-2">
                    <ButtonV3 variant="outline" onClick={() => setGiftPickerMode("capinha")}>
                      <Gift className="h-3.5 w-3.5" /> Selecionar Capinha
                    </ButtonV3>
                    <ButtonV3 variant="outline" onClick={() => setGiftPickerMode("pelicula")}>
                      <Gift className="h-3.5 w-3.5" /> Selecionar Película
                    </ButtonV3>
                    <ButtonV3 variant="outline" onClick={() => setGiftPickerMode("outro")}>
                      <PackagePlus className="h-3.5 w-3.5" /> Outro produto do catálogo
                    </ButtonV3>
                  </div>

                  {itemPos ? (
                    <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 text-xs">
                      <p className="font-semibold text-foreground">
                        {itemPos.quantidade}× {itemPos.nome}
                        {itemPos.sku ? ` (SKU ${itemPos.sku})` : ""}
                      </p>
                      <p className="mt-1 text-muted-foreground">
                        Valor ao cliente: <strong>R$ 0,00 (Brinde)</strong>
                        {snap.podeVerCustos ? ` · Custo unit.: ${formatBRL(itemPos.custoUnitario)}` : ""}
                        {" · "}
                        {itemPos.movimentaEstoque === "sim"
                          ? "Registra baixa física auditada no estoque (PR #437)."
                          : "Apenas custo interno (sem movimentação física)."}
                      </p>
                    </div>
                  ) : (
                    <p className="rounded-lg border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                      Escolha o produto real entregue como brinde para registrar o delta pós-entrega sem editar o consumo original.
                    </p>
                  )}
                </div>
              ) : null}

              {/* Justificativa obrigatória */}
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-muted-foreground">
                  Motivo / justificativa auditável (mínimo 10 caracteres) *
                </span>
                <textarea
                  rows={2}
                  className={inputCls}
                  value={motivo}
                  maxLength={500}
                  onChange={(e) => setMotivo(e.target.value)}
                  placeholder="Ex.: Cliente pagou via PIX no comprovante #8821, mas foi lançado em Dinheiro no balcão…"
                />
              </label>

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border pt-3">
                <ButtonV3 variant="outline" disabled={busy} onClick={onClose}>
                  Fechar
                </ButtonV3>
                <ButtonV3
                  variant="primary"
                  disabled={
                    busy ||
                    !snap?.escritaHabilitada ||
                    motivo.trim().length < 10 ||
                    ((tab === "forma" || tab === "caixa_fechado") && (!pagSelecionado || !formaNova))
                  }
                  onClick={() => void solicitarAutorizacao()}
                >
                  <RefreshCw className="h-4 w-4" />
                  Solicitar PIN e aplicar
                </ButtonV3>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <SupervisorGateDialog
        open={Boolean(gate?.open)}
        onOpenChange={(v) => {
          if (!v && !busy) setGate(null);
        }}
        title={gate?.title ?? "Autorizar correção"}
        description={`OS ${snap?.codigo ?? ""}. O PIN autoriza exclusivamente esta operação nesta loja.`}
        storeId={storeId}
        scope={gate ? { action: gate.action, resource: gate.resource } : undefined}
        canSubmit={!busy}
        closeOnAuthorized={false}
        confirmLabel={busy ? "Aplicando…" : "Confirmar com PIN"}
        onAuthorized={() => void executarAutorizado()}
      >
        <p className="text-sm font-medium text-foreground">{gate?.summary}</p>
        <p className="mt-1 text-xs text-muted-foreground">Motivo: {motivo}</p>
      </SupervisorGateDialog>

      <GiftPickerV3
        open={giftPickerMode !== null}
        mode={giftPickerMode ?? "capinha"}
        storeId={storeId}
        deviceLabel={deviceLabel}
        podeVerCustos={Boolean(snap?.podeVerCustos)}
        onConfirm={onConfirmGift}
        onClose={() => setGiftPickerMode(null)}
      />
    </>
  );
}
