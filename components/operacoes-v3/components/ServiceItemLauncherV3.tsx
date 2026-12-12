"use client";

// ============================================================================
// Operações V3 — C2 · Lançador Pesquisável 3 Modos (Serviço / Peça / Manual)
// ----------------------------------------------------------------------------
// Substitui o seletor nativo extenso por uma experiência profissional em 3 abas:
//   1. Serviço cadastrado → lê `/api/ops/servicos` (prisma.servico real)
//   2. Peça / estoque     → abre o catálogo oficial `ProductPickerV3`
//   3. Item manual        → serviço ou peça avulsa com MoneyInputBRL
//
// Classificações comerciais simplificadas (preservando domínio canônico):
//   • Cobrado      (cobrado) → compõe o total do cliente
//   • Brinde       (brinde)  → valor cobrado R$ 0,00; custo interno contabilizado
//   • Uso interno  (interno) → custo interno; oculto do cliente
//
// Honestidade de preços: quando um serviço cadastrado não tem preço/custo fixo
// (ou varia por aparelho), exibe "Orçar por modelo" e NUNCA inventa valores.
// ============================================================================

import { useEffect, useMemo, useState } from "react";
import { Loader2, Package, PenLine, Plus, Search, Wrench } from "lucide-react";
import { cn } from "@/lib/utils";
import type { OrcamentoLinhaKindV3 } from "@/lib/operacoes-v3/orcamento-model";
import type { NovaOSItemCategoriaV3 } from "@/lib/operacoes-v3/nova-os-model";
import { MoneyInputBRL } from "./MoneyInputBRL";
import { ButtonV3 } from "./UiV3";
import { formatBRL } from "../lib/format";

export interface CatalogoServicoItemV3 {
  id: string;
  nome: string;
  categoria: string;
  tempo: string;
  custo?: number;
  preco: number;
  garantia: number;
  termo: string;
}

export interface ManualItemDraftV3 {
  categoria: NovaOSItemCategoriaV3;
  descricao: string;
  quantidade: number;
  valorUnitario: number;
  custoUnitario: number;
  kind: OrcamentoLinhaKindV3;
}

export const CHARGE_KIND_OPTIONS_V3: { value: OrcamentoLinhaKindV3; label: string; hint: string }[] = [
  { value: "cobrado", label: "Cobrado", hint: "Compõe o total do cliente." },
  { value: "brinde", label: "Brinde", hint: "Cobrado R$ 0,00 ao cliente; custo entra no lucro." },
  { value: "interno", label: "Uso interno", hint: "Oculto do cliente; custo contabilizado internamente." },
];

interface Props {
  storeId: string | null;
  podeVerCustos: boolean;
  onAddServicoCatalogo: (servico: CatalogoServicoItemV3) => void;
  onOpenProductPicker: () => void;
  onAddManual: (item: ManualItemDraftV3) => void;
}

type LauncherTab = "servico" | "peca" | "manual";

const inputCls =
  "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40";

export function ServiceItemLauncherV3({
  storeId,
  podeVerCustos,
  onAddServicoCatalogo,
  onOpenProductPicker,
  onAddManual,
}: Props) {
  const [tab, setTab] = useState<LauncherTab>("servico");
  const [servicos, setServicos] = useState<CatalogoServicoItemV3[]>([]);
  const [loading, setLoading] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [q, setQ] = useState("");

  // Estado do formulário manual
  const [mCat, setMCat] = useState<NovaOSItemCategoriaV3>("servico");
  const [mDesc, setMDesc] = useState("");
  const [mQtd, setMQtd] = useState(1);
  const [mValor, setMValor] = useState<number | null>(null);
  const [mCusto, setMCusto] = useState<number | null>(null);
  const [mKind, setMKind] = useState<OrcamentoLinhaKindV3>("cobrado");

  useEffect(() => {
    if (!storeId) {
      setServicos([]);
      return;
    }
    let ativo = true;
    setLoading(true);
    setErro(null);
    void fetch(`/api/ops/servicos?storeId=${encodeURIComponent(storeId)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("Não foi possível carregar os serviços da loja."))))
      .then((data) => {
        if (!ativo) return;
        setServicos(Array.isArray(data?.items) ? (data.items as CatalogoServicoItemV3[]) : []);
      })
      .catch((e) => {
        if (!ativo) return;
        setErro(e instanceof Error ? e.message : "Falha ao carregar catálogo de serviços.");
        setServicos([]);
      })
      .finally(() => {
        if (ativo) setLoading(false);
      });
    return () => {
      ativo = false;
    };
  }, [storeId]);

  const servicosFiltrados = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (!term) return servicos.slice(0, 12);
    return servicos
      .filter((s) => `${s.nome} ${s.categoria}`.toLowerCase().includes(term))
      .slice(0, 18);
  }, [servicos, q]);

  const submeterManual = () => {
    if (!mDesc.trim()) return;
    onAddManual({
      categoria: mCat,
      descricao: mDesc.trim(),
      quantidade: Math.max(1, Math.trunc(mQtd) || 1),
      valorUnitario: mKind === "cobrado" ? Math.max(0, mValor ?? 0) : 0,
      custoUnitario: podeVerCustos ? Math.max(0, mCusto ?? 0) : 0,
      kind: mKind,
    });
    setMDesc("");
    setMQtd(1);
    setMValor(null);
    setMCusto(null);
    setMKind("cobrado");
  };

  return (
    <div className="rounded-xl border border-border bg-card p-3 shadow-xs">
      {/* Abas 3 modos */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-border/70 pb-2.5">
        <button
          type="button"
          onClick={() => setTab("servico")}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
            tab === "servico"
              ? "bg-primary text-primary-foreground shadow-xs"
              : "bg-muted/50 text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <Wrench className="h-3.5 w-3.5" />
          1. Serviço cadastrado
        </button>
        <button
          type="button"
          onClick={() => {
            setTab("peca");
            onOpenProductPicker();
          }}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
            tab === "peca"
              ? "bg-primary text-primary-foreground shadow-xs"
              : "bg-muted/50 text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <Package className="h-3.5 w-3.5" />
          2. Peça / estoque
        </button>
        <button
          type="button"
          onClick={() => setTab("manual")}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors",
            tab === "manual"
              ? "bg-primary text-primary-foreground shadow-xs"
              : "bg-muted/50 text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <PenLine className="h-3.5 w-3.5" />
          3. Item manual
        </button>
      </div>

      {/* MODO 1: Serviço cadastrado */}
      {tab === "servico" ? (
        <div className="mt-2.5 space-y-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              className={cn(inputCls, "pl-8 py-1.5 text-xs")}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Buscar serviço no catálogo da loja (ex.: Troca de tela, Bateria, Conector)…"
            />
          </div>

          {loading ? (
            <p className="flex items-center gap-2 py-3 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Carregando serviços cadastrados…
            </p>
          ) : erro ? (
            <p className="py-2 text-xs text-destructive">{erro}</p>
          ) : servicosFiltrados.length === 0 ? (
            <p className="py-3 text-xs text-muted-foreground">
              {servicos.length === 0
                ? "Nenhum serviço cadastrado nesta unidade ainda — use “Item manual” ou cadastre em Cadastros › Serviços."
                : "Nenhum serviço encontrado para esta busca."}
            </p>
          ) : (
            <ul className="grid max-h-44 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">
              {servicosFiltrados.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    onClick={() => onAddServicoCatalogo(s)}
                    className="flex w-full items-center justify-between gap-2 rounded-lg border border-border/70 bg-background px-2.5 py-2 text-left transition-colors hover:border-primary/50 hover:bg-primary/5"
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-medium text-foreground">{s.nome}</span>
                      <span className="block truncate text-[10px] text-muted-foreground">
                        {s.categoria}
                        {s.tempo && s.tempo !== "—" ? ` · ${s.tempo}` : ""}
                        {s.garantia > 0 ? ` · ${s.garantia}d gar.` : ""}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block text-xs font-semibold tabular-nums text-foreground">
                        {s.preco > 0 ? formatBRL(s.preco) : "Orçar por modelo"}
                      </span>
                      {podeVerCustos && typeof s.custo === "number" && s.custo > 0 ? (
                        <span className="block text-[10px] tabular-nums text-muted-foreground">
                          Custo {formatBRL(s.custo)}
                        </span>
                      ) : null}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className="text-[11px] text-muted-foreground">
            O catálogo sugere valores cadastrados quando disponíveis; ajustes manuais na OS são sempre preservados.
          </p>
        </div>
      ) : null}

      {/* MODO 2: Peça / estoque */}
      {tab === "peca" ? (
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-border bg-muted/20 p-3">
          <div className="min-w-0">
            <p className="text-xs font-medium text-foreground">Peça vinculada ao estoque oficial</p>
            <p className="text-[11px] text-muted-foreground">
              Vincula produto, SKU e saldo real da loja para baixa automática na entrega (evitando dupla contagem).
            </p>
          </div>
          <ButtonV3 variant="outline" onClick={onOpenProductPicker}>
            <Package className="h-3.5 w-3.5" />
            Abrir catálogo de estoque
          </ButtonV3>
        </div>
      ) : null}

      {/* MODO 3: Item manual */}
      {tab === "manual" ? (
        <div className="mt-2.5 space-y-2.5">
          <div className="grid gap-2 sm:grid-cols-[120px_1fr_76px]">
            <select
              aria-label="Categoria do item manual"
              className={cn(inputCls, "py-1.5 text-xs")}
              value={mCat}
              onChange={(e) => setMCat(e.target.value as NovaOSItemCategoriaV3)}
            >
              <option value="servico">Serviço</option>
              <option value="peca">Peça avulsa</option>
            </select>
            <input
              aria-label="Descrição do item manual"
              className={cn(inputCls, "py-1.5 text-xs")}
              value={mDesc}
              onChange={(e) => setMDesc(e.target.value)}
              placeholder="Ex.: Troca de frontal OLED, Mão de obra placa…"
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  submeterManual();
                }
              }}
            />
            <input
              aria-label="Quantidade do item manual"
              type="number"
              min={1}
              className={cn(inputCls, "py-1.5 text-right text-xs tabular-nums")}
              value={mQtd}
              onChange={(e) => setMQtd(Math.max(1, Math.trunc(Number(e.target.value)) || 1))}
            />
          </div>

          <div className="grid gap-2 sm:grid-cols-3">
            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-muted-foreground">Classificação comercial</span>
              <select
                className={cn(inputCls, "py-1.5 text-xs")}
                value={mKind}
                onChange={(e) => setMKind(e.target.value as OrcamentoLinhaKindV3)}
              >
                {CHARGE_KIND_OPTIONS_V3.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="mb-1 block text-[11px] font-medium text-muted-foreground">
                {mKind === "cobrado" ? "Valor unitário (cliente)" : "Valor ao cliente (isento)"}
              </span>
              <MoneyInputBRL
                value={mKind === "cobrado" ? mValor : 0}
                onChange={setMValor}
                disabled={mKind !== "cobrado"}
                className="py-1.5 text-xs"
              />
            </label>

            {podeVerCustos ? (
              <label className="block">
                <span className="mb-1 block text-[11px] font-medium text-muted-foreground">Custo unitário interno</span>
                <MoneyInputBRL value={mCusto} onChange={setMCusto} className="py-1.5 text-xs" />
              </label>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-muted-foreground">
              {CHARGE_KIND_OPTIONS_V3.find((o) => o.value === mKind)?.hint}
            </p>
            <ButtonV3 variant="outline" disabled={!mDesc.trim()} onClick={submeterManual}>
              <Plus className="h-3.5 w-3.5" />
              Inserir item
            </ButtonV3>
          </div>
        </div>
      ) : null}
    </div>
  );
}
