"use client";

// ============================================================================
// Operações V3 — C2 · Autocomplete Canônico de Marca, Modelo e Cor
// ----------------------------------------------------------------------------
// Reaproveita exclusivamente as APIs oficiais do catálogo de aparelhos:
//   • GET  /api/catalogo/compat/marcas        → marcas A–Z (com overlay da loja)
//   • GET  /api/catalogo/aparelhos/search     → busca natural (A03, A54, G84, iPhone 13…)
//   • POST /api/catalogo/aparelhos/modelos    → cadastro autorizado na loja (409 duplicidade)
//   • GET  /api/catalogo/compat/cores         → cores oficiais + próprias da loja
//   • POST /api/catalogo/compat/cores         → cadastro autorizado de cor na loja
//
// Reutilizado na Nova OS (Etapa 2) e na Edição Completa da OS.
// Sempre permite digitação livre para notebooks, consoles, tablets e aparelhos
// fora do catálogo — nunca bloqueia o balcão.
// ============================================================================

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Loader2, Plus, Search, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";

interface MarcaCatalogo {
  key: string;
  nome: string;
  modelos: number;
  visivel: boolean;
}

interface ModeloResultado {
  model: {
    modelKey: string;
    canonicalName: string;
    brand: string;
    commercialLine?: string;
    source: "global" | "loja";
  };
  aliases?: string[];
}

/**
 * `/api/catalogo/aparelhos/search` devolve resultados PLANOS (`{ modelKey, canonicalName, brand, … }`);
 * aceita também o formato aninhado `{ model }`. Itens sem `modelKey`/`canonicalName` são descartados.
 */
/**
 * O nome canônico do catálogo já inclui a marca ("Samsung Galaxy A54"), mas a OS guarda
 * `marca` e `modelo` separados e as telas exibem `marca + modelo`. Sem isso o rótulo saía
 * "Samsung Samsung Galaxy A54".
 */
export function modeloSemPrefixoMarcaV3(canonicalName: string, marca: string): string {
  const nome = canonicalName.trim();
  const m = marca.trim();
  if (!m) return nome;
  if (nome.toLowerCase().startsWith(`${m.toLowerCase()} `)) {
    const resto = nome.slice(m.length).trim();
    if (resto) return resto;
  }
  return nome;
}

export function normalizarResultadosModeloV3(raw: unknown): ModeloResultado[] {
  if (!Array.isArray(raw)) return [];
  const out: ModeloResultado[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const m = (r.model && typeof r.model === "object" ? r.model : r) as Record<string, unknown>;
    const modelKey = typeof m.modelKey === "string" ? m.modelKey : "";
    const canonicalName = typeof m.canonicalName === "string" ? m.canonicalName : "";
    if (!modelKey || !canonicalName) continue;
    out.push({
      model: {
        modelKey,
        canonicalName,
        brand: typeof m.brand === "string" ? m.brand : "",
        commercialLine: typeof m.commercialLine === "string" ? m.commercialLine : undefined,
        source: m.source === "loja" ? "loja" : "global",
      },
      aliases: Array.isArray(r.aliases) ? (r.aliases as unknown[]).filter((a): a is string => typeof a === "string") : undefined,
    });
  }
  return out;
}

interface CorCatalogo {
  /** A API de cores identifica por `id`; `key` fica como alias opcional. */
  key?: string;
  id?: string;
  label: string;
  ativo: boolean;
  origem: "padrao" | "loja";
  visual?: { hex?: string } | null;
}

export interface DeviceCatalogSelection {
  marca: string;
  modelo: string;
  cor: string;
  /** Chave canônica opcional do catálogo oficial (usada para compatibilidade real de brindes). */
  modelKey?: string;
}

interface Props {
  storeId: string | null;
  marca: string;
  modelo: string;
  cor: string;
  disabled?: boolean;
  onChange: (patch: Partial<DeviceCatalogSelection>) => void;
}

const inputCls =
  "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-60";

function normalize(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function DeviceCatalogAutocompleteV3({
  storeId,
  marca,
  modelo,
  cor,
  disabled = false,
  onChange,
}: Props) {
  // ---- Marcas ----
  const [marcas, setMarcas] = useState<MarcaCatalogo[]>([]);
  const [marcaOpen, setMarcaOpen] = useState(false);
  const [marcaHighlight, setMarcaHighlight] = useState(0);

  // ---- Modelos ----
  const [modelos, setModelos] = useState<ModeloResultado[]>([]);
  const [modeloLoading, setModeloLoading] = useState(false);
  const [modeloOpen, setModeloOpen] = useState(false);
  const [modeloHighlight, setModeloHighlight] = useState(0);
  const [cadastrandoModelo, setCadastrandoModelo] = useState(false);
  const [modeloMsg, setModeloMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const modeloReqRef = useRef(0);

  // ---- Cores ----
  const [cores, setCores] = useState<CorCatalogo[]>([]);
  const [corOpen, setCorOpen] = useState(false);
  const [corHighlight, setCorHighlight] = useState(0);
  const [cadastrandoCor, setCadastrandoCor] = useState(false);
  const [corMsg, setCorMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);

  // Fecha dropdowns ao clicar fora
  useEffect(() => {
    const onDocDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setMarcaOpen(false);
        setModeloOpen(false);
        setCorOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocDown);
    return () => document.removeEventListener("mousedown", onDocDown);
  }, []);

  // Carrega marcas A–Z e cores da loja uma vez por storeId
  useEffect(() => {
    if (!storeId) return;
    let ativo = true;
    const qs = `?storeId=${encodeURIComponent(storeId)}`;
    void fetch(`/api/catalogo/compat/marcas${qs}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!ativo || !data || !Array.isArray(data.marcas)) return;
        const ordenadas = [...(data.marcas as MarcaCatalogo[])]
          .filter((m) => m.visivel !== false)
          .sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
        setMarcas(ordenadas);
      })
      .catch(() => {
        /* fallback silencioso: digitação livre continua 100% funcional */
      });

    void fetch(`/api/catalogo/compat/cores${qs}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!ativo || !data || !Array.isArray(data.cores)) return;
        const ativas = (data.cores as CorCatalogo[])
          .filter((c) => c.ativo !== false)
          .sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
        setCores(ativas);
      })
      .catch(() => {
        /* fallback silencioso */
      });

    return () => {
      ativo = false;
    };
  }, [storeId]);

  const marcasFiltradas = useMemo(() => {
    const q = normalize(marca);
    if (!q) return marcas.slice(0, 20);
    const prefix: MarcaCatalogo[] = [];
    const contains: MarcaCatalogo[] = [];
    for (const m of marcas) {
      const n = normalize(m.nome);
      if (n.startsWith(q)) prefix.push(m);
      else if (n.includes(q)) contains.push(m);
    }
    return [...prefix, ...contains].slice(0, 15);
  }, [marcas, marca]);

  const coresFiltradas = useMemo(() => {
    const q = normalize(cor);
    if (!q) return cores.slice(0, 20);
    const prefix: CorCatalogo[] = [];
    const contains: CorCatalogo[] = [];
    for (const c of cores) {
      const n = normalize(c.label);
      if (n.startsWith(q)) prefix.push(c);
      else if (n.includes(q)) contains.push(c);
    }
    return [...prefix, ...contains].slice(0, 15);
  }, [cores, cor]);

  // Busca debounced de modelos no catálogo canônico (natural: A03, A54, G84, iPhone 13…)
  useEffect(() => {
    const q = modelo.trim();
    if (!modeloOpen || q.length < 2) {
      setModelos([]);
      setModeloLoading(false);
      return;
    }
    const reqId = ++modeloReqRef.current;
    const t = window.setTimeout(() => {
      setModeloLoading(true);
      const params = new URLSearchParams({ q, limit: "18" });
      if (marca.trim()) params.set("brand", marca.trim());
      if (storeId) params.set("storeId", storeId);
      void fetch(`/api/catalogo/aparelhos/search?${params.toString()}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (modeloReqRef.current !== reqId) return;
          setModelos(normalizarResultadosModeloV3(data?.results));
          setModeloHighlight(0);
        })
        .catch(() => {
          if (modeloReqRef.current === reqId) setModelos([]);
        })
        .finally(() => {
          if (modeloReqRef.current === reqId) setModeloLoading(false);
        });
    }, 220);
    return () => window.clearTimeout(t);
  }, [modelo, marca, modeloOpen, storeId]);

  const escolherMarca = useCallback(
    (nome: string) => {
      onChange({ marca: nome, modelKey: undefined });
      setMarcaOpen(false);
    },
    [onChange],
  );

  const escolherModelo = useCallback(
    (item: ModeloResultado) => {
      const m = item.model;
      const marcaEscolhida = m.brand || marca;
      onChange({
        marca: marcaEscolhida,
        modelo: modeloSemPrefixoMarcaV3(m.canonicalName, marcaEscolhida),
        modelKey: m.modelKey,
      });
      setModeloOpen(false);
      setModeloMsg(null);
    },
    [marca, onChange],
  );

  const escolherCor = useCallback(
    (label: string) => {
      onChange({ cor: label });
      setCorOpen(false);
      setCorMsg(null);
    },
    [onChange],
  );

  const cadastrarModeloNaLoja = async () => {
    if (!storeId || !marca.trim() || !modelo.trim() || cadastrandoModelo) return;
    setCadastrandoModelo(true);
    setModeloMsg(null);
    try {
      const res = await fetch(`/api/catalogo/aparelhos/modelos?storeId=${encodeURIComponent(storeId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brand: marca.trim(), name: modelo.trim() }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setModeloMsg({
          tone: "err",
          text:
            data?.error ||
            (res.status === 403
              ? "Sem permissão para cadastrar no catálogo — o texto digitado segue normalmente na OS."
              : res.status === 409
                ? "Este modelo já existe no catálogo."
                : "Não foi possível salvar no catálogo agora."),
        });
        return;
      }
      const saved = data.modelo as { modelKey?: string; brand?: string; name?: string } | undefined;
      if (saved?.modelKey) {
        onChange({ marca: saved.brand || marca.trim(), modelo: saved.name || modelo.trim(), modelKey: saved.modelKey });
      }
      setModeloMsg({ tone: "ok", text: "Modelo cadastrado no catálogo da loja." });
      setModeloOpen(false);
    } catch {
      setModeloMsg({ tone: "err", text: "Falha de conexão ao cadastrar modelo." });
    } finally {
      setCadastrandoModelo(false);
    }
  };

  const cadastrarCorNaLoja = async () => {
    if (!storeId || !cor.trim() || cadastrandoCor) return;
    setCadastrandoCor(true);
    setCorMsg(null);
    try {
      const res = await fetch(`/api/catalogo/compat/cores?storeId=${encodeURIComponent(storeId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: cor.trim() }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setCorMsg({
          tone: "err",
          text:
            data?.error ||
            (res.status === 403
              ? "Sem permissão para cadastrar cor — o texto segue normalmente na OS."
              : res.status === 409
                ? "Esta cor já existe no catálogo."
                : "Não foi possível cadastrar a cor agora."),
        });
        return;
      }
      const novaCor: CorCatalogo = {
        key: normalize(cor.trim()),
        label: cor.trim(),
        ativo: true,
        origem: "loja",
      };
      setCores((prev) => [...prev, novaCor].sort((a, b) => a.label.localeCompare(b.label, "pt-BR")));
      setCorMsg({ tone: "ok", text: "Cor adicionada ao catálogo da loja." });
      setCorOpen(false);
    } catch {
      setCorMsg({ tone: "err", text: "Falha de conexão ao cadastrar cor." });
    } finally {
      setCadastrandoCor(false);
    }
  };

  const modeloExatoEncontrado = useMemo(() => {
    const q = normalize(modelo);
    if (!q) return true;
    return modelos.some(
      (m) =>
        normalize(m.model.canonicalName) === q ||
        normalize(modeloSemPrefixoMarcaV3(m.model.canonicalName, m.model.brand || marca)) === q,
    );
  }, [modelos, modelo, marca]);

  const corExataEncontrada = useMemo(() => {
    const q = normalize(cor);
    if (!q) return true;
    return cores.some((c) => normalize(c.label) === q);
  }, [cores, cor]);

  return (
    <div ref={rootRef} className="grid gap-3 sm:grid-cols-3">
      {/* MARCA */}
      <div className="relative min-w-0">
        <label className="block min-w-0">
          <span className="mb-1 block text-xs font-medium text-muted-foreground">Marca</span>
          <div className="relative">
            <input
              type="text"
              role="combobox"
              aria-expanded={marcaOpen}
              aria-autocomplete="list"
              aria-controls="ops-v3-marca-listbox"
              disabled={disabled}
              className={inputCls}
              value={marca}
              onFocus={() => setMarcaOpen(true)}
              onChange={(e) => {
                onChange({ marca: e.target.value, modelKey: undefined });
                setMarcaOpen(true);
                setMarcaHighlight(0);
              }}
              onKeyDown={(e) => {
                if (!marcaOpen || marcasFiltradas.length === 0) return;
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setMarcaHighlight((i) => Math.min(marcasFiltradas.length - 1, i + 1));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setMarcaHighlight((i) => Math.max(0, i - 1));
                } else if (e.key === "Enter") {
                  const sel = marcasFiltradas[marcaHighlight];
                  if (sel) {
                    e.preventDefault();
                    escolherMarca(sel.nome);
                  }
                } else if (e.key === "Escape") {
                  setMarcaOpen(false);
                }
              }}
              placeholder="Apple, Samsung, Motorola…"
              autoComplete="off"
            />
          </div>
        </label>
        {marcaOpen && marcasFiltradas.length > 0 ? (
          <ul
            id="ops-v3-marca-listbox"
            role="listbox"
            className="absolute z-40 mt-1 max-h-52 w-full overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-lg"
          >
            {marcasFiltradas.map((m, idx) => (
              <li key={m.key}>
                <button
                  type="button"
                  role="option"
                  aria-selected={idx === marcaHighlight}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => escolherMarca(m.nome)}
                  className={cn(
                    "flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors",
                    idx === marcaHighlight ? "bg-primary/10 text-primary" : "text-foreground hover:bg-muted/60",
                  )}
                >
                  <span className="truncate font-medium">{m.nome}</span>
                  <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground">{m.modelos} mod.</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      {/* MODELO */}
      <div className="relative min-w-0">
        <label className="block min-w-0">
          <span className="mb-1 block text-xs font-medium text-muted-foreground">Modelo *</span>
          <div className="relative">
            <input
              type="text"
              role="combobox"
              aria-expanded={modeloOpen}
              aria-autocomplete="list"
              aria-controls="ops-v3-modelo-listbox"
              disabled={disabled}
              className={cn(inputCls, "pr-8")}
              value={modelo}
              onFocus={() => setModeloOpen(true)}
              onChange={(e) => {
                onChange({ modelo: e.target.value, modelKey: undefined });
                setModeloOpen(true);
                setModeloMsg(null);
              }}
              onKeyDown={(e) => {
                if (!modeloOpen) return;
                if (e.key === "ArrowDown" && modelos.length > 0) {
                  e.preventDefault();
                  setModeloHighlight((i) => Math.min(modelos.length - 1, i + 1));
                } else if (e.key === "ArrowUp" && modelos.length > 0) {
                  e.preventDefault();
                  setModeloHighlight((i) => Math.max(0, i - 1));
                } else if (e.key === "Enter" && modelos[modeloHighlight]) {
                  e.preventDefault();
                  escolherModelo(modelos[modeloHighlight]);
                } else if (e.key === "Escape") {
                  setModeloOpen(false);
                }
              }}
              placeholder="A03, A54, G84, iPhone 13…"
              autoComplete="off"
            />
            {modeloLoading ? (
              <Loader2 className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-muted-foreground" />
            ) : (
              <Search className="pointer-events-none absolute right-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground/60" />
            )}
          </div>
        </label>
        {modeloMsg ? (
          <p className={cn("mt-1 text-[11px]", modeloMsg.tone === "ok" ? "text-success" : "text-destructive")}>
            {modeloMsg.text}
          </p>
        ) : null}
        {modeloOpen && modelo.trim().length >= 2 ? (
          <div
            id="ops-v3-modelo-listbox"
            role="listbox"
            className="absolute z-40 mt-1 max-h-60 w-full overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-lg"
          >
            {modeloLoading && modelos.length === 0 ? (
              <p className="px-2.5 py-2 text-xs text-muted-foreground">Buscando no catálogo oficial…</p>
            ) : modelos.length > 0 ? (
              <ul>
                {modelos.map((item, idx) => (
                  <li key={item.model.modelKey}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={idx === modeloHighlight}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => escolherModelo(item)}
                      className={cn(
                        "flex w-full items-start justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors",
                        idx === modeloHighlight ? "bg-primary/10 text-primary" : "text-foreground hover:bg-muted/60",
                      )}
                    >
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{item.model.canonicalName}</span>
                        <span className="block truncate text-[10px] text-muted-foreground">
                          {item.model.brand}
                          {item.aliases && item.aliases.length > 0 ? ` · ${item.aliases.slice(0, 2).join(", ")}` : ""}
                        </span>
                      </span>
                      {item.model.source === "loja" ? (
                        <span className="shrink-0 rounded bg-primary/10 px-1.5 py-0.5 text-[10px] font-medium text-primary">
                          Loja
                        </span>
                      ) : null}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-2.5 py-2 text-xs text-muted-foreground">Nenhum modelo encontrado — você pode manter o texto digitado.</p>
            )}

            {storeId && marca.trim() && modelo.trim().length >= 2 && !modeloExatoEncontrado ? (
              <div className="mt-1 border-t border-border pt-1">
                <button
                  type="button"
                  disabled={cadastrandoModelo}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void cadastrarModeloNaLoja()}
                  className="flex w-full items-center gap-1.5 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-primary hover:bg-primary/10 disabled:opacity-60"
                >
                  {cadastrandoModelo ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                  Cadastrar “{marca.trim()} {modelo.trim()}” na loja
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* COR */}
      <div className="relative min-w-0">
        <label className="block min-w-0">
          <span className="mb-1 block text-xs font-medium text-muted-foreground">Cor do aparelho</span>
          <input
            type="text"
            role="combobox"
            aria-expanded={corOpen}
            aria-autocomplete="list"
            aria-controls="ops-v3-cor-listbox"
            disabled={disabled}
            className={inputCls}
            value={cor}
            onFocus={() => setCorOpen(true)}
            onChange={(e) => {
              onChange({ cor: e.target.value });
              setCorOpen(true);
              setCorHighlight(0);
              setCorMsg(null);
            }}
            onKeyDown={(e) => {
              if (!corOpen) return;
              if (e.key === "ArrowDown" && coresFiltradas.length > 0) {
                e.preventDefault();
                setCorHighlight((i) => Math.min(coresFiltradas.length - 1, i + 1));
              } else if (e.key === "ArrowUp" && coresFiltradas.length > 0) {
                e.preventDefault();
                setCorHighlight((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter" && coresFiltradas[corHighlight]) {
                e.preventDefault();
                escolherCor(coresFiltradas[corHighlight].label);
              } else if (e.key === "Escape") {
                setCorOpen(false);
              }
            }}
            placeholder="Preto, Azul, Titânio…"
            autoComplete="off"
          />
        </label>
        {corMsg ? (
          <p className={cn("mt-1 text-[11px]", corMsg.tone === "ok" ? "text-success" : "text-destructive")}>
            {corMsg.text}
          </p>
        ) : null}
        {corOpen && (coresFiltradas.length > 0 || (storeId && cor.trim().length >= 2 && !corExataEncontrada)) ? (
          <div
            id="ops-v3-cor-listbox"
            role="listbox"
            className="absolute z-40 mt-1 max-h-52 w-full overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-lg"
          >
            {coresFiltradas.map((c, idx) => (
              <button
                key={c.key || c.id || c.label}
                type="button"
                role="option"
                aria-selected={idx === corHighlight}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => escolherCor(c.label)}
                className={cn(
                  "flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors",
                  idx === corHighlight ? "bg-primary/10 text-primary" : "text-foreground hover:bg-muted/60",
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  {c.visual?.hex ? (
                    <span
                      className="h-3 w-3 shrink-0 rounded-full border border-border"
                      style={{ backgroundColor: c.visual.hex }}
                      aria-hidden
                    />
                  ) : (
                    <Sparkles className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden />
                  )}
                  <span className="truncate">{c.label}</span>
                </span>
                {normalize(cor) === normalize(c.label) ? <Check className="h-3.5 w-3.5 text-primary" /> : null}
              </button>
            ))}
            {storeId && cor.trim().length >= 2 && !corExataEncontrada ? (
              <div className="mt-1 border-t border-border pt-1">
                <button
                  type="button"
                  disabled={cadastrandoCor}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void cadastrarCorNaLoja()}
                  className="flex w-full items-center gap-1.5 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-primary hover:bg-primary/10 disabled:opacity-60"
                >
                  {cadastrandoCor ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                  Cadastrar cor “{cor.trim()}” na loja
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
