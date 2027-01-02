"use client";

// ============================================================================
// Operações V3 — C3 · Edição Realmente Completa da OS (7 Seções Navegáveis)
// ----------------------------------------------------------------------------
// Requisito central do Founder (GOAL 005 §9 / C3):
//   • 7 seções diretamente navegáveis (sem preencher a OS do zero):
//       1. Cliente e contatos
//       2. Equipamento e identificação (DeviceCatalogAutocompleteV3; SEM desconto)
//       3. Recepção, datas e diagnóstico (com atalho Corrigir datas)
//       4. Serviços, peças e brindes (ProductPickerV3 + GiftPickerV3 + triestado)
//       5. Custos, preços e descontos (MoneyInputBRL + sigilo RBAC podeVerCustos)
//       6. Condições e recebimentos (+ atalho Central de Correção pós-finalização)
//       7. Garantias e documentos (coberturas individuais + aditivo preservado)
//   • Revisão Antes/Depois + justificativa obrigatória + SupervisorGateDialog PIN.
// ============================================================================

import { useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarClock,
  ClipboardList,
  CreditCard,
  Gift,
  Layers,
  Package,
  Percent,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  User,
  Wrench,
} from "lucide-react";
import { cn } from "@/lib/utils";
import styles from "../operacoes-v3-skin.module.css";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SupervisorGateDialog } from "@/components/dashboard/caixa/supervisor-gate-dialog";
import {
  carregarEditorOSV3,
  revisarEditorOSV3,
  salvarEditorOSV3,
  type revisarEdicaoCompletaOSV3,
} from "@/lib/operacoes-v3/edicao-completa-actions";
import {
  totalEdicaoCompletaV3,
  type EdicaoCompletaV3,
  type RevisaoEdicaoV3,
} from "@/lib/operacoes-v3/edicao-completa-model";
import { GARANTIA_CATALOGO_V3 } from "@/lib/operacoes-v3/garantia-textos";
import { NATUREZA_REPARO_ROTULO_V3, erroGarantiaLegalServicoV3, naturezaEfetivaGarantiaV3, prazoModeloGarantiaV3, semCoberturaModeloGarantiaV3, type NaturezaReparoV3 } from "@/lib/operacoes-v3/garantia-padrao-model";
import type { MovimentaEstoqueV3 } from "@/lib/operacoes-v3/movimenta-estoque-model";
import type { OrcamentoLinhaKindV3 } from "@/lib/operacoes-v3/orcamento-model";
import type { ProdutoCatalogoV3 } from "@/lib/operacoes-v3/produto-link";
import { useClienteSearchV4 } from "@/components/operacoes-v4-preview/use-clientes-v4";
import { DeviceCatalogAutocompleteV3 } from "./DeviceCatalogAutocompleteV3";
import { GiftPickerV3, type GiftPickerModeV3, type SelectedGiftProductV3 } from "./GiftPickerV3";
import { MoneyInputBRL } from "./MoneyInputBRL";
import { ProductPickerV3 } from "./ProductPickerV3";
import { CHARGE_KIND_OPTIONS_V3 } from "./ServiceItemLauncherV3";

type Previa = Awaited<ReturnType<typeof revisarEdicaoCompletaOSV3>>;
type SecaoId = "cliente" | "equipamento" | "recepcao" | "itens" | "valores" | "financeiro" | "garantias";

const SECOES: { id: SecaoId; label: string; curto: string; icon: typeof User }[] = [
  { id: "cliente", label: "Cliente e contatos", curto: "Cliente", icon: User },
  { id: "equipamento", label: "Equipamento e identificação", curto: "Equipamento", icon: Smartphone },
  { id: "recepcao", label: "Recepção, datas e diagnóstico", curto: "Recepção", icon: ClipboardList },
  { id: "itens", label: "Serviços, peças e brindes", curto: "Itens & Brindes", icon: Wrench },
  { id: "valores", label: "Custos, preços e descontos", curto: "Valores", icon: Percent },
  { id: "financeiro", label: "Condições e recebimentos", curto: "Financeiro", icon: CreditCard },
  { id: "garantias", label: "Garantias e documentos", curto: "Garantias", icon: ShieldCheck },
];

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const mensagem = (e: unknown) =>
  e instanceof Error ? e.message : "Não foi possível concluir. Reabra e confira os dados antes de tentar novamente.";

const rotulosPrevia: Record<string, string> = {
  nome: "Nome",
  documento: "CPF / CNPJ",
  telefone: "Telefone",
  email: "Email",
  tipo: "Tipo",
  marca: "Marca",
  modelo: "Modelo",
  numeroSerie: "Número de série",
  imei: "IMEI",
  cor: "Cor",
  operadora: "Operadora",
  recebidoPor: "Recebido por",
  localFisico: "Local físico",
  descricao: "Descrição",
  valor: "Preço de venda",
  custoV3: "Custo interno",
  desconto: "Desconto",
  quantidade: "Quantidade",
  valorUnitario: "Venda unitária",
  custoUnitario: "Custo unitário",
  vencimento: "Vencimento",
  formaPreferida: "Forma preferida",
  prazoDias: "Prazo em dias",
  termoCustom: "Termo complementar",
  inicioOriginal: "Início original",
  vencimentoOriginal: "Fim original",
  kindV3: "Classificação",
  movimentaEstoqueV3: "Estoque",
  selecionadaV3: "Opção escolhida",
};

function textoPrevia(v: unknown): string {
  if (v == null || v === "") return "Não informado";
  if (Array.isArray(v)) return v.length ? v.map((l, i) => `${i + 1}. ${textoPrevia(l)}`).join("\n\n") : "Nenhum item";
  if (typeof v === "object") {
    return Object.entries(v)
      .flatMap(([k, value]) =>
        k === "modeloId"
          ? [`Modelo: ${GARANTIA_CATALOGO_V3.find((g) => g.id === value)?.titulo ?? "Não definido"}`]
          : rotulosPrevia[k]
            ? [`${rotulosPrevia[k]}: ${textoPrevia(value)}`]
            : [],
      )
      .join("\n");
  }
  return typeof v === "boolean" ? (v ? "Sim" : "Não") : String(v);
}

function Campo({
  label,
  value,
  onChange,
  type = "text",
}: {
  label: string;
  value: string | number;
  onChange: (v: string) => void;
  type?: string;
}) {
  const id = `edicao-${label.replace(/\W/g, "-")}`;
  return (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={id} className="text-xs text-muted-foreground">
        {label}
      </Label>
      <Input
        id={id}
        type={type}
        step={type === "number" ? "0.01" : undefined}
        min={type === "number" ? 0 : undefined}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

/** Editor completo em 7 seções navegáveis (V3 e V4); dados sempre carregados do servidor. */
export function EdicaoCompletaOSDialog({
  open,
  storeId,
  osId,
  onClose,
  onSaved,
  onOpenCorrigirDatas,
  onOpenCentralCorrecao,
  secaoInicial = "itens",
}: {
  open: boolean;
  storeId: string;
  osId: string;
  onClose: () => void;
  onSaved: () => void;
  onOpenCorrigirDatas?: () => void;
  onOpenCentralCorrecao?: () => void;
  secaoInicial?: SecaoId;
}) {
  const [dados, setDados] = useState<EdicaoCompletaV3 | null>(null);
  const [garantiasOriginais, setGarantiasOriginais] = useState<EdicaoCompletaV3["garantias"]>([]);
  const [versao, setVersao] = useState("");
  const [codigo, setCodigo] = useState("");
  const [podeVerCustos, setPodeVerCustos] = useState(false);
  const [secao, setSecao] = useState<SecaoId>(secaoInicial);
  const [motivo, setMotivo] = useState("");
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [revisao, setRevisao] = useState<RevisaoEdicaoV3 | null>(null);
  const [gate, setGate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  const [deviceModelKey, setDeviceModelKey] = useState<string | undefined>(undefined);
  const [productPickerOpen, setProductPickerOpen] = useState(false);
  const [giftMode, setGiftMode] = useState<GiftPickerModeV3 | null>(null);

  const clientes = useClienteSearchV4(open ? storeId : null);
  const emVoo = useRef(false);
  const alvo = useRef(`${storeId}:${osId}:${open}`);
  alvo.current = `${storeId}:${osId}:${open}`;

  useEffect(() => {
    if (!open) return;
    let ativo = true;
    setDados(null);
    setPrevia(null);
    setRevisao(null);
    setGate(false);
    setErro(null);
    setMotivo("");
    setSecao(secaoInicial);
    setDeviceModelKey(undefined);
    setProductPickerOpen(false);
    setGiftMode(null);
    void carregarEditorOSV3(storeId, osId)
      .then((r) => {
        if (!r.ok) throw new Error(r.error);
        if (ativo) {
          setDados(r.data.dados);
          setGarantiasOriginais(r.data.dados.garantias);
          setVersao(r.data.versao);
          setCodigo(r.data.codigo);
          setPodeVerCustos(Boolean(r.data.podeVerCustos));
        }
      })
      .catch((e) => {
        if (ativo) setErro(mensagem(e));
      });
    return () => {
      ativo = false;
    };
  }, [open, storeId, osId, secaoInicial]);

  // Garantia legal irredutível — mesma regra do servidor (só coberturas alteradas; PIN não a contorna).
  const garantiaLegal = (g: EdicaoCompletaV3["garantias"][number]) => {
    const anterior = garantiasOriginais.find((a) => a.linhaId === g.linhaId);
    if (anterior && JSON.stringify(anterior) === JSON.stringify(g)) return null;
    return erroGarantiaLegalServicoV3({ descricoes: [g.descricao, anterior?.descricao], modeloId: g.modeloId, prazoDias: g.prazoDias, natureza: anterior && naturezaEfetivaGarantiaV3({ descricoes: [anterior.descricao], modeloId: anterior.modeloId, declarada: anterior.natureza }) === "duravel" ? "duravel" : g.natureza ?? anterior?.natureza, ...(anterior ? { anteriorPrazoDias: anterior.prazoDias } : {}) });
  };
  const errosGarantiaLegal = (dados?.garantias ?? []).map(garantiaLegal).filter((e): e is string => !!e);

  const atualizar = (d: EdicaoCompletaV3) => {
    setDados(d);
    setPrevia(null);
    setRevisao(null);
    setErro(null);
  };

  const resumoComercial = useMemo(() => {
    if (!dados) return { total: 0, custo: 0, lucro: 0, margem: 0 };
    const total = totalEdicaoCompletaV3(dados);
    const custoServ = dados.servicos.reduce((acc, s) => acc + Math.max(0, Number(s.custoV3 ?? 0)), 0);
    const custoPecas = dados.pecas.reduce(
      (acc, p) => acc + Math.max(0, Number(p.quantidade || 0)) * Math.max(0, Number(p.custoUnitario ?? 0)),
      0,
    );
    const custo = custoServ + custoPecas;
    const lucro = total - custo;
    const margem = total > 0 ? (lucro / total) * 100 : 0;
    return { total, custo, lucro, margem };
  }, [dados]);

  const onAddProdutoCatalogo = (p: ProdutoCatalogoV3) => {
    if (!dados) return;
    atualizar({
      ...dados,
      pecas: [
        ...dados.pecas,
        {
          id: crypto.randomUUID(),
          nome: p.nome,
          quantidade: 1,
          valorUnitario: p.preco,
          ...(podeVerCustos ? { custoUnitario: p.custo } : {}),
          produtoId: p.id,
          sku: p.sku || undefined,
          barcode: p.barcode || undefined,
          produtoOrigem: "prisma",
          kindV3: "cobrado",
          movimentaEstoqueV3: "sim",
        },
      ],
    });
  };

  const onConfirmGifts = (selected: SelectedGiftProductV3[]) => {
    if (!dados) return;
    const novas = selected.map((sel) => ({
      id: crypto.randomUUID(),
      nome: sel.produto.nome,
      quantidade: sel.quantidade,
      valorUnitario: 0,
      ...(podeVerCustos ? { custoUnitario: sel.produto.custo } : {}),
      produtoId: sel.produto.id,
      sku: sel.produto.sku || undefined,
      barcode: sel.produto.barcode || undefined,
      produtoOrigem: "prisma" as const,
      kindV3: "brinde" as const,
      movimentaEstoqueV3: sel.movimentaEstoque,
    }));
    atualizar({ ...dados, pecas: [...dados.pecas, ...novas] });
  };

  const revisar = async () => {
    if (!dados || emVoo.current) return;
    const chave = alvo.current;
    emVoo.current = true;
    setBusy(true);
    setErro(null);
    try {
      const r = { versao, operacaoId: crypto.randomUUID(), motivo };
      const p = await revisarEditorOSV3(storeId, osId, dados, r);
      if (!p.ok) throw new Error(p.error);
      if (chave === alvo.current) {
        setPrevia(p.data);
        setRevisao(r);
      }
    } catch (e) {
      if (chave === alvo.current) setErro(mensagem(e));
    } finally {
      emVoo.current = false;
      if (chave === alvo.current) setBusy(false);
    }
  };

  const salvar = async () => {
    if (!dados || !revisao || !previa || emVoo.current) return;
    const chave = alvo.current;
    emVoo.current = true;
    setBusy(true);
    setErro(null);
    try {
      const r = await salvarEditorOSV3(storeId, osId, dados, revisao);
      if (!r.ok) throw new Error(r.error);
      if (chave === alvo.current) {
        setGate(false);
        onSaved();
        onClose();
      }
    } catch (e) {
      if (chave === alvo.current) {
        setGate(false);
        setErro(mensagem(e));
      }
    } finally {
      emVoo.current = false;
      if (chave === alvo.current) setBusy(false);
    }
  };

  const deviceLabel = dados ? [dados.equipamento.marca, dados.equipamento.modelo].filter(Boolean).join(" ").trim() : "";

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(v) => {
          if (!v && !busy) onClose();
        }}
      >
        <DialogContent
          // Portal fora do Shell: o skin da V3 (paleta 005, claro/escuro) vai no próprio conteúdo.
          className={cn(styles.skin, "flex max-h-[92dvh] flex-col overflow-hidden p-0 sm:max-w-5xl bg-[var(--ops-v3-surface)] text-[var(--ops-v3-ink)] border-[var(--ops-v3-line)]")}
          onInteractOutside={(e) => {
            if (busy || productPickerOpen || giftMode !== null) e.preventDefault();
          }}
          onEscapeKeyDown={(e) => {
            if (busy || productPickerOpen || giftMode !== null) e.preventDefault();
          }}
        >
          <DialogHeader className="flex-none border-b border-border px-5 py-3.5">
            <DialogTitle>Editar OS {codigo}</DialogTitle>
            <DialogDescription>
              Navegue diretamente até a seção desejada. Todas as alterações passam por revisão antes/depois e autorização do supervisor por PIN.
            </DialogDescription>
          </DialogHeader>

          {erro ? (
            <p role="alert" className="mx-5 mt-3 rounded-md border border-destructive/30 bg-destructive/10 p-2.5 text-xs font-medium text-destructive">
              {erro}
            </p>
          ) : null}

          {!dados ? (
            <p role="status" className="px-5 py-10 text-center text-sm text-muted-foreground">
              {erro ? "Feche e reabra para carregar novamente." : "Carregando os dados persistidos…"}
            </p>
          ) : (
            <>
              {/* Barra de navegação direta das 7 seções */}
              <nav
                aria-label="Seções da edição completa"
                className="flex flex-none items-center gap-1.5 overflow-x-auto border-b border-border bg-muted/25 px-5 py-2"
              >
                {SECOES.map((s) => {
                  const Icon = s.icon;
                  const active = secao === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setSecao(s.id)}
                      className={cn(
                        "inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors",
                        active
                          ? "border-primary bg-primary text-primary-foreground shadow-xs"
                          : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground",
                      )}
                    >
                      <Icon className="h-3.5 w-3.5" aria-hidden />
                      {s.curto}
                    </button>
                  );
                })}
              </nav>

              {/* Corpo rolável da seção selecionada */}
              <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
                <fieldset disabled={busy || !!previa} className="space-y-5 disabled:opacity-80">
                  {/* SEÇÃO 1 — CLIENTE */}
                  {secao === "cliente" ? (
                    <section className="space-y-3">
                      <h3 className="text-sm font-semibold text-foreground">1. Cliente e contatos</h3>
                      <div className="space-y-1">
                        <Label htmlFor="edicao-busca-cliente" className="text-xs text-muted-foreground">
                          Vincular outro cliente existente (sem duplicar cadastro)
                        </Label>
                        <Input
                          id="edicao-busca-cliente"
                          placeholder="Buscar por nome, CPF ou telefone"
                          value={clientes.query}
                          onChange={(e) => clientes.setQuery(e.target.value)}
                          autoComplete="off"
                        />
                        {clientes.query.trim() ? (
                          <div className="max-h-40 space-y-1 overflow-y-auto rounded-md border p-2">
                            {clientes.loading ? <p role="status" className="text-xs">Buscando clientes…</p> : null}
                            {clientes.error ? <p role="alert" className="text-xs text-destructive">{clientes.error}</p> : null}
                            {clientes.clientes.map((c) => (
                              <Button
                                key={c.id}
                                type="button"
                                variant="ghost"
                                className="w-full justify-start whitespace-normal text-left text-xs"
                                onClick={() => {
                                  atualizar({
                                    ...dados,
                                    cliente: { id: c.id, nome: c.nome, documento: c.documento, telefone: c.telefone, email: c.email },
                                  });
                                  clientes.setQuery("");
                                }}
                              >
                                {c.nome} · {c.documento || "Sem documento"}
                              </Button>
                            ))}
                          </div>
                        ) : null}
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        A correção atualiza o cadastro vinculado. Documentos emitidos preservam seus snapshots originais.
                      </p>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <Campo label="Nome do cliente" value={dados.cliente.nome} onChange={(nome) => atualizar({ ...dados, cliente: { ...dados.cliente, nome } })} />
                        <Campo label="CPF / CNPJ" value={dados.cliente.documento} onChange={(documento) => atualizar({ ...dados, cliente: { ...dados.cliente, documento } })} />
                        <Campo label="Telefone" value={dados.cliente.telefone} onChange={(telefone) => atualizar({ ...dados, cliente: { ...dados.cliente, telefone } })} />
                        <Campo label="Email" type="email" value={dados.cliente.email} onChange={(email) => atualizar({ ...dados, cliente: { ...dados.cliente, email } })} />
                      </div>
                    </section>
                  ) : null}

                  {/* SEÇÃO 2 — EQUIPAMENTO (SEM DESCONTO!) */}
                  {secao === "equipamento" ? (
                    <section className="space-y-4">
                      <h3 className="text-sm font-semibold text-foreground">2. Equipamento e identificação</h3>
                      <DeviceCatalogAutocompleteV3
                        storeId={storeId}
                        marca={dados.equipamento.marca}
                        modelo={dados.equipamento.modelo}
                        cor={dados.equipamento.cor}
                        disabled={busy || !!previa}
                        onChange={(patch) => {
                          atualizar({
                            ...dados,
                            equipamento: {
                              ...dados.equipamento,
                              ...(patch.marca !== undefined ? { marca: patch.marca } : {}),
                              ...(patch.modelo !== undefined ? { modelo: patch.modelo } : {}),
                              ...(patch.cor !== undefined ? { cor: patch.cor } : {}),
                            },
                          });
                          if ("modelKey" in patch) setDeviceModelKey(patch.modelKey);
                        }}
                      />
                      <div className="grid gap-3 sm:grid-cols-2">
                        <Campo label="Tipo de equipamento" value={dados.equipamento.tipo} onChange={(tipo) => atualizar({ ...dados, equipamento: { ...dados.equipamento, tipo } })} />
                        <Campo label="IMEI" value={dados.equipamento.imei} onChange={(imei) => atualizar({ ...dados, equipamento: { ...dados.equipamento, imei } })} />
                        <Campo label="Número de série" value={dados.equipamento.numeroSerie} onChange={(numeroSerie) => atualizar({ ...dados, equipamento: { ...dados.equipamento, numeroSerie } })} />
                        <Campo label="Operadora" value={dados.equipamento.operadora} onChange={(operadora) => atualizar({ ...dados, equipamento: { ...dados.equipamento, operadora } })} />
                      </div>
                    </section>
                  ) : null}

                  {/* SEÇÃO 3 — RECEPÇÃO, DATAS E DIAGNÓSTICO */}
                  {secao === "recepcao" ? (
                    <section className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold text-foreground">3. Recepção, datas e diagnóstico</h3>
                        {onOpenCorrigirDatas ? (
                          <Button type="button" variant="outline" size="sm" onClick={onOpenCorrigirDatas}>
                            <CalendarClock className="mr-1.5 h-3.5 w-3.5" /> Corrigir datas (contrato oficial)
                          </Button>
                        ) : null}
                      </div>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <Campo label="Recebido por" value={dados.recepcao.recebidoPor} onChange={(recebidoPor) => atualizar({ ...dados, recepcao: { ...dados.recepcao, recebidoPor } })} />
                        <Campo label="Local físico" value={dados.recepcao.localFisico} onChange={(localFisico) => atualizar({ ...dados, recepcao: { ...dados.recepcao, localFisico } })} />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="edicao-problema" className="text-xs text-muted-foreground">Problema relatado</Label>
                        <Textarea id="edicao-problema" rows={3} value={dados.problema} onChange={(e) => atualizar({ ...dados, problema: e.target.value })} />
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="edicao-observacao" className="text-xs text-muted-foreground">Observações do cliente</Label>
                        <Textarea id="edicao-observacao" rows={2} value={dados.observacaoCliente} onChange={(e) => atualizar({ ...dados, observacaoCliente: e.target.value })} />
                      </div>
                    </section>
                  ) : null}

                  {/* SEÇÃO 4 — SERVIÇOS, PEÇAS E BRINDES */}
                  {secao === "itens" ? (
                    <section className="space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold text-foreground">4. Serviços, peças e brindes</h3>
                        <div className="flex flex-wrap gap-1.5">
                          <Button type="button" variant="outline" size="sm" onClick={() => setProductPickerOpen(true)}>
                            <Package className="mr-1.5 h-3.5 w-3.5" /> Peça do estoque
                          </Button>
                          <Button type="button" variant="outline" size="sm" onClick={() => setGiftMode("capinha")}>
                            <Gift className="mr-1.5 h-3.5 w-3.5" /> + Capinha brinde
                          </Button>
                          <Button type="button" variant="outline" size="sm" onClick={() => setGiftMode("pelicula")}>
                            <Gift className="mr-1.5 h-3.5 w-3.5" /> + Película brinde
                          </Button>
                          <Button type="button" variant="outline" size="sm" onClick={() => setGiftMode("combo")}>
                            <Layers className="mr-1.5 h-3.5 w-3.5" /> Combo brinde
                          </Button>
                        </div>
                      </div>

                      {/* Serviços */}
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Serviços ({dados.servicos.length})</p>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              atualizar({
                                ...dados,
                                servicos: [
                                  ...dados.servicos,
                                  { id: crypto.randomUUID(), descricao: "", valor: 0, kindV3: "cobrado", ...(podeVerCustos ? { custoV3: 0 } : {}) },
                                ],
                              })
                            }
                          >
                            <Plus className="mr-1 h-3.5 w-3.5" /> Adicionar serviço
                          </Button>
                        </div>
                        {dados.servicos.map((s, i) => {
                          const k = (s.kindV3 ?? "cobrado") as OrcamentoLinhaKindV3;
                          return (
                            <div key={s.id} className="space-y-2 rounded-xl border border-border bg-background p-3">
                              <div className="flex items-center gap-2">
                                <Input
                                  aria-label={`Descrição do serviço ${i + 1}`}
                                  value={s.descricao}
                                  placeholder="Descrição do serviço"
                                  onChange={(e) =>
                                    atualizar({ ...dados, servicos: dados.servicos.map((l, j) => (j === i ? { ...l, descricao: e.target.value } : l)) })
                                  }
                                />
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  aria-label={`Remover serviço ${i + 1}`}
                                  onClick={() => atualizar({ ...dados, servicos: dados.servicos.filter((_, j) => j !== i) })}
                                >
                                  <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                                </Button>
                              </div>
                              <div className={cn("grid gap-2", podeVerCustos ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
                                <div className="space-y-1">
                                  <Label className="text-[11px] text-muted-foreground">Classificação</Label>
                                  <select
                                    className="h-9 w-full rounded-md border border-border bg-background px-2.5 text-xs"
                                    value={k}
                                    onChange={(e) => {
                                      const novoKind = e.target.value as OrcamentoLinhaKindV3;
                                      atualizar({
                                        ...dados,
                                        servicos: dados.servicos.map((l, j) =>
                                          j === i ? { ...l, kindV3: novoKind, valor: novoKind === "cobrado" ? l.valor : 0 } : l,
                                        ),
                                      });
                                    }}
                                  >
                                    {CHARGE_KIND_OPTIONS_V3.map((o) => (
                                      <option key={o.value} value={o.value}>{o.label}</option>
                                    ))}
                                  </select>
                                </div>
                                <div className="space-y-1">
                                  <Label className="text-[11px] text-muted-foreground">Preço de venda</Label>
                                  <MoneyInputBRL
                                    value={k === "cobrado" ? s.valor : 0}
                                    disabled={k !== "cobrado"}
                                    onChange={(v) =>
                                      atualizar({ ...dados, servicos: dados.servicos.map((l, j) => (j === i ? { ...l, valor: v ?? 0 } : l)) })
                                    }
                                    className="h-9 text-xs"
                                  />
                                </div>
                                {podeVerCustos ? (
                                  <div className="space-y-1">
                                    <Label className="text-[11px] text-muted-foreground">Custo interno</Label>
                                    <MoneyInputBRL
                                      value={s.custoV3 ?? null}
                                      allowNull
                                      onChange={(v) =>
                                        atualizar({ ...dados, servicos: dados.servicos.map((l, j) => (j === i ? { ...l, custoV3: v ?? 0 } : l)) })
                                      }
                                      className="h-9 text-xs"
                                    />
                                  </div>
                                ) : null}
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* Peças & Brindes */}
                      <div className="space-y-2 border-t border-border pt-3">
                        <div className="flex items-center justify-between">
                          <div>
                            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Peças e brindes ({dados.pecas.length})</p>
                            <p className="text-[11px] text-muted-foreground">
                              Itens já consumidos preservam quantidade física.{onOpenCentralCorrecao ? " Para adicionar brinde pós-entrega com baixa de estoque, use a Central de Correção." : ""}
                            </p>
                          </div>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() =>
                              atualizar({
                                ...dados,
                                pecas: [
                                  ...dados.pecas,
                                  { id: crypto.randomUUID(), nome: "", quantidade: 1, valorUnitario: 0, ...(podeVerCustos ? { custoUnitario: 0 } : {}), produtoOrigem: "manual", kindV3: "cobrado" },
                                ],
                              })
                            }
                          >
                            <Plus className="mr-1 h-3.5 w-3.5" /> Peça manual
                          </Button>
                        </div>

                        {dados.pecas.map((p, i) => {
                          const k = (p.kindV3 ?? "cobrado") as OrcamentoLinhaKindV3;
                          return (
                            <div key={p.id} className="space-y-2 rounded-xl border border-border bg-background p-3">
                              <div className="flex items-center gap-2">
                                <Input
                                  aria-label={`Nome da peça ${i + 1}`}
                                  value={p.nome}
                                  placeholder="Nome da peça ou brinde"
                                  onChange={(e) =>
                                    atualizar({ ...dados, pecas: dados.pecas.map((l, j) => (j === i ? { ...l, nome: e.target.value } : l)) })
                                  }
                                />
                                {p.sku ? <span className="shrink-0 rounded bg-muted px-2 py-1 text-[10px] text-muted-foreground">SKU {p.sku}</span> : null}
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  aria-label={`Remover peça ${i + 1}`}
                                  onClick={() => atualizar({ ...dados, pecas: dados.pecas.filter((_, j) => j !== i) })}
                                >
                                  <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                                </Button>
                              </div>
                              <div className={cn("grid gap-2", podeVerCustos ? "sm:grid-cols-5" : "sm:grid-cols-4")}>
                                <div className="space-y-1">
                                  <Label className="text-[11px] text-muted-foreground">Classificação</Label>
                                  <select
                                    className="h-9 w-full rounded-md border border-border bg-background px-2 text-xs"
                                    value={k}
                                    onChange={(e) => {
                                      const novoKind = e.target.value as OrcamentoLinhaKindV3;
                                      atualizar({
                                        ...dados,
                                        pecas: dados.pecas.map((l, j) =>
                                          j === i ? { ...l, kindV3: novoKind, valorUnitario: novoKind === "cobrado" ? l.valorUnitario : 0 } : l,
                                        ),
                                      });
                                    }}
                                  >
                                    {CHARGE_KIND_OPTIONS_V3.map((o) => (
                                      <option key={o.value} value={o.value}>{o.label}</option>
                                    ))}
                                  </select>
                                </div>
                                <div className="space-y-1">
                                  <Label className="text-[11px] text-muted-foreground">Qtd</Label>
                                  <Input
                                    type="number"
                                    min={1}
                                    value={p.quantidade}
                                    className="h-9 text-right text-xs tabular-nums"
                                    onChange={(e) =>
                                      atualizar({
                                        ...dados,
                                        pecas: dados.pecas.map((l, j) => (j === i ? { ...l, quantidade: Math.max(1, Math.trunc(Number(e.target.value)) || 1) } : l)),
                                      })
                                    }
                                  />
                                </div>
                                <div className="space-y-1">
                                  <Label className="text-[11px] text-muted-foreground">Venda unit.</Label>
                                  <MoneyInputBRL
                                    value={k === "cobrado" ? p.valorUnitario : 0}
                                    disabled={k !== "cobrado"}
                                    onChange={(v) =>
                                      atualizar({ ...dados, pecas: dados.pecas.map((l, j) => (j === i ? { ...l, valorUnitario: v ?? 0 } : l)) })
                                    }
                                    className="h-9 text-xs"
                                  />
                                </div>
                                {podeVerCustos ? (
                                  <div className="space-y-1">
                                    <Label className="text-[11px] text-muted-foreground">Custo unit.</Label>
                                    <MoneyInputBRL
                                      value={p.custoUnitario ?? null}
                                      allowNull
                                      onChange={(v) =>
                                        atualizar({ ...dados, pecas: dados.pecas.map((l, j) => (j === i ? { ...l, custoUnitario: v ?? 0 } : l)) })
                                      }
                                      className="h-9 text-xs"
                                    />
                                  </div>
                                ) : null}
                                <div className="space-y-1">
                                  <Label className="text-[11px] text-muted-foreground">Estoque</Label>
                                  <select
                                    className="h-9 w-full rounded-md border border-border bg-background px-2 text-xs"
                                    value={p.movimentaEstoqueV3 ?? ""}
                                    onChange={(e) => {
                                      const v = e.target.value as "" | MovimentaEstoqueV3;
                                      atualizar({
                                        ...dados,
                                        pecas: dados.pecas.map((l, j) => (j === i ? { ...l, movimentaEstoqueV3: v === "" ? undefined : v } : l)),
                                      });
                                    }}
                                  >
                                    <option value="sim">Sim (baixa)</option>
                                    <option value="nao">Não (só custo)</option>
                                    <option value="">Legado</option>
                                  </select>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  ) : null}

                  {/* SEÇÃO 5 — CUSTOS, PREÇOS E DESCONTOS */}
                  {secao === "valores" ? (
                    <section className="space-y-4">
                      <h3 className="text-sm font-semibold text-foreground">5. Custos, preços e descontos</h3>
                      <div className="max-w-xs space-y-1">
                        <Label className="text-xs text-muted-foreground">Desconto comercial geral (R$)</Label>
                        <MoneyInputBRL
                          value={dados.desconto}
                          onChange={(v) => atualizar({ ...dados, desconto: v ?? 0 })}
                        />
                      </div>
                      <div className="grid gap-3 rounded-xl border border-border bg-muted/20 p-4 sm:grid-cols-2 lg:grid-cols-4">
                        <div>
                          <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Total ao cliente</p>
                          <p className="text-lg font-bold tabular-nums text-primary">{brl(resumoComercial.total)}</p>
                        </div>
                        {podeVerCustos ? (
                          <>
                            <div>
                              <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Custo total interno</p>
                              <p className="text-lg font-semibold tabular-nums text-foreground">{brl(resumoComercial.custo)}</p>
                            </div>
                            <div>
                              <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Lucro bruto est.</p>
                              <p className={cn("text-lg font-semibold tabular-nums", resumoComercial.lucro >= 0 ? "text-success" : "text-destructive")}>
                                {brl(resumoComercial.lucro)}
                              </p>
                            </div>
                            <div>
                              <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Margem estimada</p>
                              <p className="text-lg font-semibold tabular-nums text-foreground">{resumoComercial.margem.toFixed(1)}%</p>
                            </div>
                          </>
                        ) : null}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Alterar preços ou descontos em OS já paga não estorna dinheiro automaticamente — {onOpenCentralCorrecao ? "para devolver diferença financeira ou gerar crédito ao cliente, use a Central de Correção." : "para devolver diferença ao cliente, estorne em Recebimento, com o caixa aberto, e receba de novo o valor certo."}
                      </p>
                    </section>
                  ) : null}

                  {/* SEÇÃO 6 — CONDIÇÕES E RECEBIMENTOS */}
                  {secao === "financeiro" ? (
                    <section className="space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold text-foreground">6. Condições e recebimentos financeiros</h3>
                        {onOpenCentralCorrecao ? (
                          <Button type="button" variant="outline" size="sm" onClick={onOpenCentralCorrecao}>
                            <ShieldAlert className="mr-1.5 h-3.5 w-3.5" /> Abrir Central de Correção (PIX / Estorno / Caixa fechado)
                          </Button>
                        ) : null}
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Os campos abaixo corrigem condições pendentes de cobrança. {onOpenCentralCorrecao ? "Reclassificação de forma (Dinheiro ↔ PIX), desconto pós-pagamento e ajustes em caixa fechado são executados pela Central de Correção." : "Para trocar a forma ou o valor já recebido, estorne em Recebimento, com o caixa aberto, e receba de novo."}
                      </p>
                      <div className="grid gap-3 sm:grid-cols-2">
                        <Campo label="Vencimento da cobrança" type="date" value={dados.pagamento.vencimento} onChange={(vencimento) => atualizar({ ...dados, pagamento: { ...dados.pagamento, vencimento } })} />
                        <Campo label="Forma de pagamento preferida" value={dados.pagamento.formaPreferida} onChange={(formaPreferida) => atualizar({ ...dados, pagamento: { ...dados.pagamento, formaPreferida } })} />
                      </div>
                    </section>
                  ) : null}

                  {/* SEÇÃO 7 — GARANTIAS E DOCUMENTOS */}
                  {secao === "garantias" ? (
                    <section className="space-y-3">
                      <h3 className="text-sm font-semibold text-foreground">7. Garantias individuais e documentos</h3>
                      <p className="text-xs text-muted-foreground">
                        Alterações em OS já entregue geram aditivo formal e preservam integralmente os snapshots dos documentos anteriores.
                      </p>
                      {dados.garantias.map((g, i) => (
                        <div key={g.linhaId} className="space-y-2 rounded-xl border border-border bg-background p-3">
                          <p className="text-sm font-semibold text-foreground">{g.descricao}</p>
                          <div className="grid gap-3 sm:grid-cols-2">
                            <div className="space-y-1">
                              <Label htmlFor={`garantia-modelo-${i}`} className="text-xs text-muted-foreground">Modelo de garantia</Label>
                              <select
                                id={`garantia-modelo-${i}`}
                                className="h-9 w-full rounded-md border border-border bg-background px-2.5 text-xs"
                                value={g.modeloId}
                                onChange={(e) => {
                                  const m = GARANTIA_CATALOGO_V3.find((x) => x.id === e.target.value);
                                  if (!m) return;
                                  const nat = naturezaEfetivaGarantiaV3({ descricoes: [g.descricao], modeloId: m.id, declarada: g.natureza });
                                  atualizar({
                                    ...dados,
                                    garantias: dados.garantias.map((l, j) =>
                                      j === i ? { ...l, modeloId: m.id, prazoDias: prazoModeloGarantiaV3(m.id, nat), origem: "edicao" } : l,
                                    ),
                                  });
                                }}
                              >
                                {g.modeloId === "nao_definida" ? <option value="nao_definida">Não definida</option> : null}
                                {GARANTIA_CATALOGO_V3.filter((m) => !semCoberturaModeloGarantiaV3(m.id) || m.id === g.modeloId).map((m) => (
                                  <option key={m.id} value={m.id}>{m.titulo}</option>
                                ))}
                              </select>
                            </div>
                            <Campo
                              label={`Prazo em dias (${i + 1})`}
                              type="number"
                              value={g.prazoDias}
                              onChange={(v) =>
                                atualizar({
                                  ...dados,
                                  garantias: dados.garantias.map((l, j) => (j === i ? { ...l, prazoDias: Number(v), origem: "edicao" } : l)),
                                })
                              }
                            />
                          </div>
                          {!naturezaEfetivaGarantiaV3({ descricoes: [g.descricao], modeloId: g.modeloId }) && !garantiasOriginais.some((a) => a.linhaId === g.linhaId && naturezaEfetivaGarantiaV3({ descricoes: [a.descricao], modeloId: a.modeloId, declarada: a.natureza }) === "duravel") ? (
                            <div className="space-y-1">
                              <Label htmlFor={`garantia-natureza-${i}`} className="text-xs text-muted-foreground">Natureza do serviço (garantia legal)</Label>
                              <select
                                id={`garantia-natureza-${i}`}
                                className="h-9 w-full rounded-md border border-border bg-background px-2.5 text-xs"
                                value={g.natureza ?? ""}
                                onChange={(e) => {
                                  const natureza = (e.target.value || undefined) as NaturezaReparoV3 | undefined;
                                  atualizar({ ...dados, garantias: dados.garantias.map((l, j) => (j === i ? { ...l, natureza, origem: "edicao" } : l)) });
                                }}
                              >
                                <option value="">Confirme a natureza…</option>
                                <option value="duravel">{NATUREZA_REPARO_ROTULO_V3.duravel}</option>
                                <option value="nao_duravel">{NATUREZA_REPARO_ROTULO_V3.nao_duravel}</option>
                              </select>
                            </div>
                          ) : null}
                          {garantiaLegal(g) ? <p role="alert" className="text-xs text-destructive">{garantiaLegal(g)}</p> : null}
                          <div className="space-y-1">
                            <Label htmlFor={`garantia-termo-${i}`} className="text-xs text-muted-foreground">Termo complementar</Label>
                            <Textarea
                              id={`garantia-termo-${i}`}
                              rows={2}
                              value={g.termoCustom ?? ""}
                              onChange={(e) =>
                                atualizar({
                                  ...dados,
                                  garantias: dados.garantias.map((l, j) => (j === i ? { ...l, termoCustom: e.target.value, origem: "edicao" } : l)),
                                })
                              }
                            />
                          </div>
                        </div>
                      ))}
                      <div className="flex flex-wrap gap-2">
                        {dados.servicos
                          .filter((s) => !dados.garantias.some((g) => g.linhaId === s.id))
                          .map((s) => (
                            <Button
                              key={s.id}
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                atualizar({
                                  ...dados,
                                  garantias: [
                                    ...dados.garantias,
                                    { linhaId: s.id, descricao: s.descricao || "Serviço", modeloId: "personalizado", prazoDias: 90, origem: "edicao" },
                                  ],
                                })
                              }
                            >
                              + Definir garantia: {s.descricao || "Serviço"}
                            </Button>
                          ))}
                      </div>
                    </section>
                  ) : null}

                  {/* Motivo obrigatório sempre acessível no rodapé do formulário */}
                  <section className="space-y-1.5 border-t border-border pt-4">
                    <Label htmlFor="edicao-motivo" className="text-xs font-semibold text-foreground">
                      Motivo obrigatório da edição (mínimo 10 caracteres) *
                    </Label>
                    <Textarea
                      id="edicao-motivo"
                      rows={2}
                      value={motivo}
                      maxLength={500}
                      placeholder="Descreva o que foi corrigido e o motivo para trilha de auditoria…"
                      onChange={(e) => {
                        setMotivo(e.target.value);
                        setPrevia(null);
                      }}
                    />
                  </section>
                </fieldset>

                {previa ? (
                  <section aria-label="Prévia das alterações" className="mt-4 space-y-3 rounded-xl border border-primary/30 bg-primary/5 p-3.5">
                    <h3 className="text-sm font-semibold text-foreground">Confira o Antes / Depois antes de autorizar</h3>
                    <p className="text-sm font-medium text-foreground">
                      Total: {brl(previa.totalAnterior)} → {brl(previa.totalNovo)}
                    </p>
                    {previa.aditivo ? (
                      <p className="text-xs text-warning">OS entregue: alterações relevantes geram aditivo e preservam os documentos anteriores.</p>
                    ) : null}
                    {previa.alteracoes.map((a) => (
                      <details key={a.campo} open className="rounded-lg border border-border bg-card p-2">
                        <summary className="cursor-pointer text-xs font-semibold text-foreground">{a.campo}</summary>
                        <div className="mt-2 grid gap-2 text-xs sm:grid-cols-2">
                          <pre className="whitespace-pre-wrap break-words rounded bg-muted p-2">Antes: {textoPrevia(a.antes)}</pre>
                          <pre className="whitespace-pre-wrap break-words rounded bg-muted p-2">Depois: {textoPrevia(a.depois)}</pre>
                        </div>
                      </details>
                    ))}
                    <p className="text-xs text-muted-foreground">Motivo: {motivo}</p>
                  </section>
                ) : null}
              </div>

              {/* Rodapé fixo */}
              <footer className="flex flex-none flex-wrap items-center justify-between gap-2 border-t border-border bg-card px-5 py-3">
                <span className="text-xs font-semibold tabular-nums text-foreground">
                  Total cliente: {brl(resumoComercial.total)}
                </span>
                <div className="flex items-center gap-2">
                  <Button variant="outline" disabled={busy} onClick={onClose}>
                    Cancelar
                  </Button>
                  {previa ? (
                    <>
                      <Button variant="outline" disabled={busy} onClick={() => { setPrevia(null); setRevisao(null); }}>
                        Voltar à edição
                      </Button>
                      <Button disabled={busy} onClick={() => setGate(true)}>
                        Autorizar e salvar (PIN)
                      </Button>
                    </>
                  ) : (
                    <Button disabled={busy || motivo.trim().length < 10 || errosGarantiaLegal.length > 0} onClick={() => void revisar()}>
                      {busy ? "Conferindo…" : "Revisar alterações"}
                    </Button>
                  )}
                </div>
              </footer>
            </>
          )}
        </DialogContent>
      </Dialog>

      <SupervisorGateDialog
        open={gate}
        onOpenChange={(v) => {
          if (!busy) setGate(v);
        }}
        title="Autorizar edição completa da OS"
        description={`OS ${codigo}. O PIN confirma somente esta revisão nesta loja.`}
        storeId={storeId}
        scope={previa?.scope}
        canSubmit={!busy}
        closeOnAuthorized={false}
        confirmLabel={busy ? "Salvando…" : "Confirmar edição"}
        onAuthorized={() => void salvar()}
      >
        <p className="text-sm">{motivo}</p>
        {previa ? (
          <p className="text-sm">
            {brl(previa.totalAnterior)} → {brl(previa.totalNovo)} · {previa.alteracoes.map((a) => a.campo).join(", ")}
          </p>
        ) : null}
      </SupervisorGateDialog>

      <ProductPickerV3
        open={productPickerOpen}
        storeId={storeId}
        onSelect={onAddProdutoCatalogo}
        onClose={() => setProductPickerOpen(false)}
        titulo="Adicionar peça do catálogo oficial"
      />
      <GiftPickerV3
        open={giftMode !== null}
        mode={giftMode ?? "capinha"}
        storeId={storeId}
        deviceLabel={deviceLabel || undefined}
        modelKey={deviceModelKey}
        podeVerCustos={podeVerCustos}
        onConfirm={onConfirmGifts}
        onClose={() => setGiftMode(null)}
      />
    </>
  );
}
