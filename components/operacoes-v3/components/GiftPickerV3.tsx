"use client";

// ============================================================================
// Operações V3 — C2 · Seletor Específico de Brindes & Combo (Catálogo Real)
// ----------------------------------------------------------------------------
// Requisito do Founder (GOAL 005 §6 / C2):
//   • Atalhos Capinha, Película, Outro Brinde e Combo NUNCA inserem produto
//     genérico fictício automaticamente.
//   • Abre o catálogo REAL da unidade (listProdutos + compatibilidade oficial
//     de capinhas `/api/catalogo/compat/consulta` e películas
//     `/api/catalogo/peliculas/search` quando `modelKey` está disponível).
//   • Combo permite escolher uma Capinha específica + uma Película específica
//     com quantidades independentes antes de confirmar.
//   • Mostra nome, SKU, compatibilidade/localização, estoque e custo (somente
//     quando `podeVerCustos === true`, protegendo SEC-02).
//   • Respeita o contrato triestado da PR #437 (`movimentaEstoque: "sim" | "nao"`).
// ============================================================================

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, Check, Gift, Layers, Loader2, MapPin, Package, Search, Sparkles, X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { MovimentaEstoqueV3 } from "@/lib/operacoes-v3/movimenta-estoque-model";
import type { ProdutoCatalogoV3 } from "@/lib/operacoes-v3/produto-link";
import { useProdutoCatalogoV3 } from "../hooks/use-produto-catalogo-v3";
import { ButtonV3 } from "./UiV3";
import { formatBRL } from "../lib/format";

export type GiftPickerModeV3 = "capinha" | "pelicula" | "outro" | "combo";

export interface SelectedGiftProductV3 {
  produto: ProdutoCatalogoV3;
  quantidade: number;
  movimentaEstoque: MovimentaEstoqueV3;
  rotuloCategoria: "Capinha" | "Película" | "Brinde";
}

interface CompatCapinhaItem {
  id: string;
  name: string;
  sku: string | null;
  stock: number;
  vinculo: "modelo" | "compativel";
  viaModelo: string | null;
  viaStatus: string | null;
}

interface CompatLocalizacao {
  id: string;
  painelNome?: string;
  fileiraNome?: string;
  codigo?: string;
  produtoId?: string | null;
}

interface Props {
  open: boolean;
  mode: GiftPickerModeV3;
  storeId: string | null;
  deviceLabel?: string;
  modelKey?: string;
  podeVerCustos: boolean;
  onConfirm: (selected: SelectedGiftProductV3[]) => void;
  onClose: () => void;
}

const inputCls =
  "w-full rounded-lg border border-border bg-background px-3 py-2 pl-9 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40";

const MODE_META: Record<GiftPickerModeV3, { titulo: string; subtitulo: string; defaultQuery: string }> = {
  capinha: {
    titulo: "Selecionar capinha de brinde",
    subtitulo: "Escolha o produto real do catálogo (valor cobrado R$ 0,00; custo interno contabilizado).",
    defaultQuery: "capinha",
  },
  pelicula: {
    titulo: "Selecionar película de brinde",
    subtitulo: "Escolha a película real do catálogo (valor cobrado R$ 0,00; custo interno contabilizado).",
    // "pel" casa "Película" e "Pelicula": a busca do catálogo (listProdutos) não ignora acento.
    defaultQuery: "pel",
  },
  outro: {
    titulo: "Selecionar brinde do catálogo",
    subtitulo: "Busque qualquer produto ou acessório real da unidade para entregar como cortesia.",
    defaultQuery: "",
  },
  combo: {
    titulo: "Montar combo de brindes (Capinha + Película)",
    subtitulo: "Selecione um produto real para a capinha e um produto real para a película antes de confirmar.",
    defaultQuery: "capinha",
  },
};

export function GiftPickerV3({
  open,
  mode,
  storeId,
  deviceLabel,
  modelKey,
  podeVerCustos,
  onConfirm,
  onClose,
}: Props) {
  const { resultados, loading, error, buscar } = useProdutoCatalogoV3(storeId);
  const [comboStep, setComboStep] = useState<"capinha" | "pelicula">("capinha");
  const [q, setQ] = useState("");
  const [quantidade, setQuantidade] = useState(1);
  const [movimentaEstoque, setMovimentaEstoque] = useState<MovimentaEstoqueV3>("sim");

  // Seleção para modo Combo (dois produtos específicos antes de confirmar)
  const [comboCapinha, setComboCapinha] = useState<{ produto: ProdutoCatalogoV3; quantidade: number } | null>(null);
  const [comboPelicula, setComboPelicula] = useState<{ produto: ProdutoCatalogoV3; quantidade: number } | null>(null);

  // Compatibilidade oficial quando `modelKey` está disponível
  const [compatCapinhas, setCompatCapinhas] = useState<CompatCapinhaItem[]>([]);
  const [compatLocs, setCompatLocs] = useState<CompatLocalizacao[]>([]);
  const [compatPeliculaNomes, setCompatPeliculaNomes] = useState<string[]>([]);
  const [compatLoading, setCompatLoading] = useState(false);

  const activeCategory: "capinha" | "pelicula" | "outro" = mode === "combo" ? comboStep : mode;

  // Reset ao abrir
  useEffect(() => {
    if (!open) return;
    setComboStep("capinha");
    setComboCapinha(null);
    setComboPelicula(null);
    setQuantidade(1);
    setMovimentaEstoque("sim");
    const initQ = mode === "outro" ? "" : MODE_META[mode].defaultQuery;
    setQ(initQ);
  }, [open, mode]);

  // Busca no catálogo real debounced
  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => void buscar(q), 220);
    return () => window.clearTimeout(t);
  }, [open, q, buscar]);

  // Consulta compatibilidade oficial quando temos `modelKey`
  useEffect(() => {
    if (!open || !storeId || !modelKey) {
      setCompatCapinhas([]);
      setCompatLocs([]);
      setCompatPeliculaNomes([]);
      return;
    }
    let ativo = true;
    setCompatLoading(true);
    const qs = `modelKey=${encodeURIComponent(modelKey)}&storeId=${encodeURIComponent(storeId)}`;

    void Promise.allSettled([
      fetch(`/api/catalogo/compat/consulta?${qs}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
      fetch(`/api/catalogo/peliculas/search?${qs}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
    ]).then(([capRes, pelRes]) => {
      if (!ativo) return;
      if (capRes.status === "fulfilled" && capRes.value?.ok) {
        const det = Array.isArray(capRes.value.produtos?.detalhados)
          ? (capRes.value.produtos.detalhados as CompatCapinhaItem[])
          : [];
        const locs = Array.isArray(capRes.value.localizacoes)
          ? (capRes.value.localizacoes as CompatLocalizacao[])
          : [];
        setCompatCapinhas(det);
        setCompatLocs(locs);
      } else {
        setCompatCapinhas([]);
        setCompatLocs([]);
      }

      if (pelRes.status === "fulfilled" && pelRes.value) {
        // `/api/catalogo/peliculas/search` devolve `results[].peliculaGroups[]`; `groups` fica como fallback.
        type GrupoPeliculaV3 = { members?: { canonicalName?: string }[] };
        const groups: GrupoPeliculaV3[] = Array.isArray(pelRes.value.results)
          ? (pelRes.value.results as { peliculaGroups?: GrupoPeliculaV3[] }[]).flatMap((r) =>
              Array.isArray(r?.peliculaGroups) ? r.peliculaGroups : [],
            )
          : Array.isArray(pelRes.value.groups)
            ? (pelRes.value.groups as GrupoPeliculaV3[])
            : [];
        const nomes = groups
          .flatMap((g) => (g.members ?? []).map((m) => m.canonicalName || ""))
          .filter(Boolean);
        setCompatPeliculaNomes([...new Set(nomes)].slice(0, 6));
      } else {
        setCompatPeliculaNomes([]);
      }
      setCompatLoading(false);
    });

    return () => {
      ativo = false;
    };
  }, [open, storeId, modelKey]);

  // Escape fecha
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const compatCapinhaById = useMemo(
    () => new Map(compatCapinhas.map((c) => [c.id, c])),
    [compatCapinhas],
  );

  // Ordena resultados: compatíveis confirmados primeiro, depois com estoque
  const listaOrdenada = useMemo(() => {
    return [...resultados].sort((a, b) => {
      const ca = activeCategory === "capinha" ? compatCapinhaById.get(a.id) : undefined;
      const cb = activeCategory === "capinha" ? compatCapinhaById.get(b.id) : undefined;
      if (!!ca !== !!cb) return ca ? -1 : 1;
      if ((a.estoque > 0) !== (b.estoque > 0)) return a.estoque > 0 ? -1 : 1;
      return a.nome.localeCompare(b.nome, "pt-BR");
    });
  }, [resultados, activeCategory, compatCapinhaById]);

  if (!open || typeof document === "undefined") return null;

  const selecionarProduto = (produto: ProdutoCatalogoV3) => {
    const qtd = Math.max(1, Math.trunc(quantidade) || 1);
    if (mode === "combo") {
      if (comboStep === "capinha") {
        setComboCapinha({ produto, quantidade: qtd });
        setComboStep("pelicula");
        setQ("pel");
        setQuantidade(1);
      } else {
        setComboPelicula({ produto, quantidade: qtd });
      }
      return;
    }

    const rotuloCategoria =
      mode === "capinha" ? "Capinha" : mode === "pelicula" ? "Película" : "Brinde";
    onConfirm([{ produto, quantidade: qtd, movimentaEstoque, rotuloCategoria }]);
    onClose();
  };

  const confirmarCombo = () => {
    const escolhidos: SelectedGiftProductV3[] = [];
    if (comboCapinha) {
      escolhidos.push({
        produto: comboCapinha.produto,
        quantidade: comboCapinha.quantidade,
        movimentaEstoque,
        rotuloCategoria: "Capinha",
      });
    }
    if (comboPelicula) {
      escolhidos.push({
        produto: comboPelicula.produto,
        quantidade: comboPelicula.quantidade,
        movimentaEstoque,
        rotuloCategoria: "Película",
      });
    }
    if (escolhidos.length === 0) return;
    onConfirm(escolhidos);
    onClose();
  };

  const meta = MODE_META[mode];

  return createPortal(
    <div
      className="fixed inset-0 z-[72] flex items-start justify-center bg-black/55 p-3 pt-[5vh] sm:p-4"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={meta.titulo}
        className="flex max-h-[86dvh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl"
      >
        <header className="flex flex-none items-start gap-3 border-b border-border px-5 py-3.5">
          <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
            {mode === "combo" ? <Layers className="h-4 w-4" /> : <Gift className="h-4 w-4" />}
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-sm font-semibold text-foreground">{meta.titulo}</h3>
            <p className="text-xs text-muted-foreground">{meta.subtitulo}</p>
            {deviceLabel ? (
              <p className="mt-1 inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">
                <Sparkles className="h-3 w-3 text-primary" /> Aparelho da OS: {deviceLabel}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label="Fechar seletor de brindes"
          >
            <X className="h-4 w-4" />
          </button>
        </header>

        {/* Barra de etapas do Combo */}
        {mode === "combo" ? (
          <div className="flex flex-none flex-wrap items-center gap-2 border-b border-border bg-muted/25 px-5 py-2.5 text-xs">
            <button
              type="button"
              onClick={() => {
                setComboStep("capinha");
                setQ("capinha");
              }}
              className={cn(
                "flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-medium transition-colors",
                comboStep === "capinha"
                  ? "border-primary bg-primary/10 text-primary"
                  : comboCapinha
                    ? "border-success/40 bg-success/10 text-success"
                    : "border-border bg-background text-muted-foreground",
              )}
            >
              {comboCapinha ? <Check className="h-3.5 w-3.5" /> : <span>1.</span>}
              Capinha{comboCapinha ? `: ${comboCapinha.produto.nome}` : " (escolher)"}
            </button>
            <button
              type="button"
              onClick={() => {
                setComboStep("pelicula");
                setQ("pel");
              }}
              className={cn(
                "flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-medium transition-colors",
                comboStep === "pelicula"
                  ? "border-primary bg-primary/10 text-primary"
                  : comboPelicula
                    ? "border-success/40 bg-success/10 text-success"
                    : "border-border bg-background text-muted-foreground",
              )}
            >
              {comboPelicula ? <Check className="h-3.5 w-3.5" /> : <span>2.</span>}
              Película{comboPelicula ? `: ${comboPelicula.produto.nome}` : " (escolher)"}
            </button>
          </div>
        ) : null}

        {/* Banner de compatibilidade real (quando disponível) ou aviso honesto */}
        <div className="flex-none space-y-2 border-b border-border px-5 py-3">
          {compatLoading ? (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Consultando compatibilidade oficial da loja…
            </p>
          ) : activeCategory === "capinha" && modelKey && (compatCapinhas.length > 0 || compatLocs.length > 0) ? (
            <div className="rounded-lg border border-success/30 bg-success/5 px-3 py-2 text-xs text-foreground">
              <p className="font-medium text-success">
                Compatibilidade oficial encontrada ({compatCapinhas.length} capinha(s) vinculadas)
              </p>
              {compatLocs.length > 0 ? (
                <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                  <MapPin className="h-3 w-3 shrink-0" />
                  Painéis:{" "}
                  {compatLocs
                    .slice(0, 4)
                    .map((l) => [l.painelNome, l.fileiraNome, l.codigo].filter(Boolean).join(" / "))
                    .join(" · ")}
                </p>
              ) : null}
            </div>
          ) : activeCategory === "pelicula" && modelKey && compatPeliculaNomes.length > 0 ? (
            <div className="rounded-lg border border-info/30 bg-info/5 px-3 py-2 text-xs text-foreground">
              <p className="font-medium text-info">Modelos com película compatível no catálogo:</p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">{compatPeliculaNomes.join(" · ")}</p>
            </div>
          ) : (
            <p className="flex items-start gap-1.5 rounded-lg border border-border bg-muted/30 px-3 py-2 text-[11px] text-muted-foreground">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
              <span>
                {modelKey
                  ? "Sem vínculo específico cadastrado para este modelo nesta categoria. Selecione manualmente o produto real do catálogo abaixo e confirme a compatibilidade física."
                  : "Aparelho sem vínculo no catálogo canônico — selecione manualmente o produto real abaixo (nenhuma compatibilidade é presumida)."}
              </span>
            </p>
          )}

          {/* Busca + Quantidade + Regra de Estoque PR #437 */}
          <div className="grid gap-2 sm:grid-cols-[1fr_92px_auto]">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                className={inputCls}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Buscar produto real por nome, SKU ou código de barras…"
                autoFocus
              />
            </div>
            <label className="flex items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs">
              <span className="text-muted-foreground">Qtd</span>
              <input
                type="number"
                min={1}
                max={99}
                value={quantidade}
                onChange={(e) => setQuantidade(Math.max(1, Math.trunc(Number(e.target.value)) || 1))}
                className="w-full bg-transparent py-1.5 text-right font-medium tabular-nums text-foreground focus:outline-none"
              />
            </label>
            <div className="flex items-center gap-1 rounded-lg border border-border bg-muted/30 p-1 text-[11px]">
              <button
                type="button"
                onClick={() => setMovimentaEstoque("sim")}
                className={cn(
                  "rounded-md px-2 py-1 font-medium transition-colors",
                  movimentaEstoque === "sim"
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                Baixa estoque
              </button>
              <button
                type="button"
                onClick={() => setMovimentaEstoque("nao")}
                className={cn(
                  "rounded-md px-2 py-1 font-medium transition-colors",
                  movimentaEstoque === "nao"
                    ? "bg-foreground text-background shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                Só custo
              </button>
            </div>
          </div>
        </div>

        {/* Lista de produtos reais */}
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          {loading ? (
            <p className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Carregando catálogo real…
            </p>
          ) : error ? (
            <p className="py-10 text-center text-sm text-destructive">{error}</p>
          ) : listaOrdenada.length === 0 ? (
            <div className="py-10 text-center">
              <Package className="mx-auto h-7 w-7 text-muted-foreground/50" />
              <p className="mt-2 text-sm font-medium text-foreground">Nenhum produto encontrado</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Limpe ou ajuste o termo de busca para localizar o item cadastrado nesta unidade.
              </p>
              {q ? (
                <ButtonV3 variant="outline" className="mt-3" onClick={() => setQ("")}>
                  Mostrar catálogo geral
                </ButtonV3>
              ) : null}
            </div>
          ) : (
            <ul className="space-y-1.5">
              {listaOrdenada.map((p) => {
                const compat = activeCategory === "capinha" ? compatCapinhaById.get(p.id) : undefined;
                const isSelectedInCombo =
                  (comboStep === "capinha" && comboCapinha?.produto.id === p.id) ||
                  (comboStep === "pelicula" && comboPelicula?.produto.id === p.id);
                return (
                  <li key={p.id}>
                    <button
                      type="button"
                      onClick={() => selecionarProduto(p)}
                      className={cn(
                        "flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors",
                        isSelectedInCombo
                          ? "border-primary bg-primary/5"
                          : "border-border/70 bg-background hover:border-border-hover hover:bg-muted/40",
                      )}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-sm font-medium text-foreground">{p.nome}</span>
                          {compat ? (
                            <span className="rounded-full bg-success/10 px-2 py-0.5 text-[10px] font-semibold text-success">
                              {compat.vinculo === "modelo"
                                ? "Compatível direto"
                                : `Compatível via ${compat.viaModelo ?? "catálogo"}`}
                            </span>
                          ) : null}
                        </span>
                        <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                          {p.sku ? `SKU ${p.sku}` : "Sem SKU"}
                          {p.barcode ? ` · EAN ${p.barcode}` : ""}
                          {podeVerCustos ? ` · Custo unit.: ${formatBRL(p.custo)}` : ""}
                        </span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block text-xs font-semibold text-success">Brinde R$ 0,00</span>
                        <span
                          className={cn(
                            "block text-[11px] tabular-nums",
                            p.estoque > 0 ? "text-muted-foreground" : "font-medium text-destructive",
                          )}
                        >
                          {p.estoque > 0 ? `${p.estoque} em estoque` : "Sem estoque"}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <footer className="flex flex-none flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/20 px-5 py-3">
          <span className="text-[11px] text-muted-foreground">
            {movimentaEstoque === "sim"
              ? "Estoque: baixa física oficial na entrega (PR #437)."
              : "Estoque: custo interno contabilizado sem movimentação física."}
          </span>
          <div className="flex items-center gap-2">
            <ButtonV3 variant="outline" onClick={onClose}>
              Cancelar
            </ButtonV3>
            {mode === "combo" ? (
              <ButtonV3
                variant="primary"
                disabled={!comboCapinha && !comboPelicula}
                onClick={confirmarCombo}
              >
                <Check className="h-4 w-4" />
                Adicionar combo ({[comboCapinha, comboPelicula].filter(Boolean).length}/2)
              </ButtonV3>
            ) : null}
          </div>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
