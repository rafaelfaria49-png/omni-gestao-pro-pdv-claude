import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  Sparkles, Barcode, Type, Check, Loader2,
  Wand2, Layers, Tag as TagIcon, Store,
  AlertCircle, Image as ImageIcon,
  Send, Plus, ChevronDown, Mic, MessageSquareText, PackagePlus,
} from "lucide-react";
import { Badge, Card, SectionTitle } from "./ui-kit";
import { MovimentacaoEstoqueModal } from "./MovimentacaoEstoqueModal";
import { AvisoRepetido, BarraCaptura, EscreverFrase, InicioCelular, Ouvindo } from "./produto-ficha/captura";
import { CameraFotos, LeitorCodigo } from "./produto-ficha/camera";
import { AreaTexto, botao, Campo, classeCampo, Entrada, FichaJanela, Linha, Seletor, TituloSecao, useCelular } from "./produto-ficha/estrutura";
import { FotosDoProduto } from "./produto-ficha/fotos";
import { PreviaProduto, ProntidaoLateral, ProntidaoLinha } from "./produto-ficha/previa";
import { useConferencia } from "./produto-ficha/use-conferencia";
import { useFotos } from "./produto-ficha/use-fotos";
import {
  listCategorias,
  listCategoriasMarcasUsadasEmProduto,
  listMarcas,
  listProdutosPaginado,
  resolverCodigoBarras,
  upsertCategoria,
  upsertMarca,
  upsertProduto,
  type ResolverCodigoBarrasResult,
} from "@/app/actions/cadastros";
import { carregarApoioFicha, escreverDescricaoProduto, type ApoioFicha } from "@/app/actions/produto-ficha";
import { interpretarProdutoTextoLivre } from "@/app/actions/produto-texto-livre";
import {
  AVISO_IA_INDISPONIVEL,
  calcularAplicacaoTextoLivre,
  CAMPOS_SENSIVEIS_TEXTO_LIVRE,
  type CaptureSourceTextoLivre,
  type NomeCampoTextoLivre,
  type SugestaoTextoLivre,
} from "@/lib/cadastros/natural-text";
import {
  detectVoiceCaptureCapability,
  reduceVoiceCapture,
  startBrowserVoiceCapture,
  VOICE_CAPTURE_INITIAL,
  type VoiceBrowserSession,
  type VoiceCaptureEvent,
  type VoiceCaptureSnapshot,
} from "@/lib/cadastros/voice-capture";
import {
  anuncioDoMetadata, CONDICOES_ANUNCIO, montarPatchAnuncio, prontidaoMercadoLivre, resumoAnuncio,
  type AnuncioFormulario,
  type ItemProntidao,
} from "@/lib/cadastros/produto-ficha/anuncio";
import { nomeEhCodigoBipado, type ProdutoExistenteResumo } from "@/lib/cadastros/produto-ficha/conferencia";
import { fotosDaFicha, fotosPendentes, sincronizarFotos } from "@/lib/cadastros/produto-ficha/enviar-fotos";
import {
  categoriaNaFala, lerCorrecaoFalada, nomeDaFala, normalizarNumerosFalados, previaDaFala, valorParaCampo,
} from "@/lib/cadastros/produto-ficha/fala";
import { FOTOS_MAX, FOTOS_NAO_LIGADAS } from "@/lib/cadastros/produto-ficha/foto-regras";
// CATALOGO-APARELHOS-UI-CADASTROSV2-002 — reaproveita a seção do Catálogo de Aparelhos
// (mesma UI/guardrails do /dashboard/estoque) e o contrato de metadata já publicado.
import {
  ProdutoCompatibilidadeAparelhos,
  emptyCompatibilidade,
  type CompatibilidadeValue,
} from "@/components/dashboard/estoque/produto-compatibilidade-aparelhos";
import { ProdutoAcessoriosConfig } from "@/components/dashboard/estoque/produto-acessorios-config";
import {
  produtoAcessoriosFormFromMetadata,
  produtoAcessoriosMetadataFromForm,
  type ProdutoAcessoriosFormValue,
} from "@/lib/acessorios/form";
import {
  sanitizeCatalogoAparelhos,
  type CatalogoAparelhosMetadata,
} from "@/lib/catalogo-aparelhos/produto-metadata";
import { ASSISTEC_LOJA_HEADER } from "@/lib/assistec-headers";
import { normalizeProdutoTags } from "@/lib/cadastros/produto-upsert-metadata";
import {
  calcularCamposAplicaveis,
  construirProvenienciaBarcode,
} from "@/lib/cadastros/provider-governance";
import { validarGtin, type GtinFormato } from "@/lib/cadastros/gtin";
import { getProdutoFiscal } from "@/lib/produto-fiscal";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { useStoreBusiness } from "@/lib/use-store-business";
import { hasInvalidProductCommercial, productCommercialFromMetadata, productSpecificApplicability, productStockMovementAvailability, type ProductCommercialV1 } from "@/lib/cadastros/product-commercial-contract";
import { manualProductNumberText, parseManualProductNumber } from "@/lib/cadastros/manual-product-input";
import { usesClientExperience } from "@/lib/navigation/client-experience";
import { notifyCatalogChanged } from "@/lib/estoque/catalog-sync";
import { NovaCategoriaDialog, type NovaCategoriaResult } from "./NovaCategoriaDialog";
import {
  chaveNomeCadastro,
  correspondeBuscaCadastro,
  unirNomesCadastro,
} from "@/lib/cadastros/nome-cadastro";

/** União sem caixa/acento/espaço: a primeira lista tem precedência para o nome canônico. */
function mergeCatalogNames(preferred: string[], fallback: string[]): string[] {
  return unirNomesCadastro(preferred, fallback);
}

function productCategoryNames(cats: Awaited<ReturnType<typeof listCategorias>>): string[] {
  return cats.filter((c) => c.active && (c.type === "produto" || c.type === "geral")).map((c) => c.name);
}

function metadataRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

type ExternalBarcodeLookup = {
  gtin: string;
  formato: GtinFormato;
  consultadoEm: string;
  // INTERNO nunca chega aqui (runExternalBarcodeLookup retorna antes) — o tipo
  // exclui esse caso para que só status da cadeia alimentem a proveniência.
  result: Exclude<Extract<ResolverCodigoBarrasResult, { ok: true }>, { status: "INTERNO" }>;
};

type BarcodeSuggestionApplication = {
  aplicadoEm: string;
  camposAplicados: string[];
};

function nomeProvedor(provedor: "cosmos" | "upcitemdb" | "openfoodfacts"): string {
  return provedor === "cosmos" ? "Cosmos" : provedor === "upcitemdb" ? "UPCitemdb" : "Open Food Facts";
}

const CONSULTA_SEM_DADOS: Record<string, string> = {
  nao_encontrado: "Nenhuma base externa conhece este código. Preencha à mão.",
  limite_excedido: "A consulta externa atingiu o limite de hoje. Preencha à mão.",
  erro_config: "A consulta externa ainda não está ligada neste servidor. Preencha à mão.",
};

/* ── Combobox com autocomplete + "criar novo" (Categoria/Marca) ── */
/**
 * Compatível com o legado: trabalha em cima de string (nome).
 * Não força vínculo por id — apenas grava o nome canônico em Produto.category/brand.
 *
 * Com `explicitCreate` (experiência do cliente) o campo só busca e seleciona: Enter e
 * saída do campo nunca gravam nem aceitam texto fora da lista; criar exige a janela
 * explícita aberta por `explicitCreate.onRequest`.
 */
function CategoriaMarcaCombobox({
  value,
  onChange,
  options,
  onCreate,
  placeholder,
  loading,
  inputId,
  inputLabel,
  azul,
  explicitCreate,
}: {
  value: string;
  onChange: (next: string) => void;
  options: string[];
  onCreate: (name: string) => Promise<string | null>;
  placeholder: string;
  loading?: boolean;
  inputId?: string;
  inputLabel?: string;
  /** Preenchido pela fala ou pela IA, ainda não conferido. */
  azul?: boolean;
  explicitCreate?: {
    label: string;
    onRequest: (draft: string) => void;
    onUnmatched: (draft: string) => void;
    describedBy?: string;
  };
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const [creating, setCreating] = useState(false);
  const [active, setActive] = useState(-1);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setDraft(value);
  }, [value]);

  // Setas: a opção ativa fica visível na lista rolável (max-h-64) antes do Enter.
  useEffect(() => {
    if (active < 0) return;
    wrapRef.current?.querySelector<HTMLElement>('[data-active="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [active]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (!wrapRef.current) return;
      if (!wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);

  // Padrão global: comparação sem caixa, acento e espaço extra ("pelicula" acha "Películas").
  const normalized = chaveNomeCadastro(draft);
  const filtered = useMemo(() => {
    if (!normalized) return options.slice(0, 50);
    return options
      .filter((o) => correspondeBuscaCadastro([o], draft))
      .slice(0, 50);
  }, [options, normalized, draft]);

  const hasExact = useMemo(
    () => options.some((o) => chaveNomeCadastro(o) === normalized),
    [options, normalized]
  );

  const commit = (next: string) => {
    const trimmed = next.trim();
    onChange(trimmed);
    setDraft(trimmed);
    setOpen(false);
  };

  // Seleção estrita: devolve o nome canônico da lista (sem diferenciar caixa/acento/espaços).
  const matchOption = (candidate: string) => {
    const key = chaveNomeCadastro(candidate);
    return key ? options.find((o) => chaveNomeCadastro(o) === key) : undefined;
  };

  const handleCreate = async () => {
    const candidate = draft.trim();
    if (!candidate || creating) return;
    setCreating(true);
    try {
      const canonical = await onCreate(candidate);
      if (!wrapRef.current?.isConnected) return;
      if (canonical) commit(canonical);
      else commit(candidate);
    } finally {
      setCreating(false);
    }
  };

  return (
    <div ref={wrapRef} className="relative">
      <div className="relative">
        <input
          ref={inputRef}
          id={inputId}
          aria-label={inputLabel}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            setActive(-1);
            if (!open) setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => {
            if (explicitCreate) {
              const trimmed = draft.trim();
              if (trimmed === value.trim()) {
                setDraft(value);
                setOpen(false);
                setActive(-1);
                return;
              }
              const match = trimmed ? matchOption(trimmed) : "";
              if (match !== undefined) {
                if (match !== value) onChange(match);
                setDraft(match);
              } else {
                // Texto fora da lista não vira categoria: volta ao valor selecionado.
                setDraft(value);
                explicitCreate.onUnmatched(trimmed);
              }
              // Fecha a lista: com itens fora da ordem de Tab, o foco segue para o próximo controle.
              setOpen(false);
              setActive(-1);
              return;
            }
            // Commit do nome digitado (texto livre permitido p/ manter compat com strings legadas)
            onChange(draft.trim());
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              setOpen(false);
              return;
            }
            if (explicitCreate && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
              e.preventDefault();
              setOpen(true);
              setActive((i) => e.key === "ArrowDown" ? Math.min(i + 1, filtered.length - 1) : Math.max(i - 1, 0));
              return;
            }
            if (e.key === "Enter" && explicitCreate) {
              e.preventDefault();
              const match = active >= 0 && filtered[active] ? filtered[active] : matchOption(draft);
              if (match !== undefined) commit(match);
              else if (filtered.length === 1) commit(filtered[0]);
              setActive(-1);
              return;
            }
            if (e.key === "Enter") {
              if (!hasExact && draft.trim()) {
                e.preventDefault();
                void handleCreate();
              } else {
                e.preventDefault();
                commit(draft);
              }
            }
            if (e.key === "ArrowDown" && !open) setOpen(true);
          }}
          placeholder={placeholder}
          aria-describedby={explicitCreate?.describedBy}
          autoComplete="off"
          data-preenchido={azul || undefined}
          className={cn(classeCampo(azul), "h-[46px] pr-10")}
        />
        <button
          type="button"
          tabIndex={-1}
          onClick={() => {
            setOpen((v) => !v);
            inputRef.current?.focus();
          }}
          className="absolute right-2 top-1/2 -translate-y-1/2 grid h-7 w-7 place-items-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
          aria-label="Abrir lista"
        >
          <ChevronDown className="h-3.5 w-3.5" />
        </button>
      </div>

      {open && (
        <div className="absolute z-50 mt-1 w-full max-h-64 overflow-auto rounded-lg border border-border bg-popover text-popover-foreground shadow-lg">
          {loading ? (
            <div className="px-3 py-2 text-xs text-muted-foreground">Carregando…</div>
          ) : (
            <>
              {filtered.length === 0 && !draft.trim() ? (
                <div className="px-3 py-2 text-xs text-muted-foreground">Nenhum cadastro ainda.</div>
              ) : null}
              {explicitCreate && filtered.length === 0 && draft.trim() ? (
                <div className="px-3 py-2 text-xs text-muted-foreground">Nenhuma categoria encontrada.</div>
              ) : null}
              {filtered.map((o, index) => (
                <button
                  key={o}
                  type="button"
                  // Modo explícito: itens só por mouse/setas; Tab vai direto ao próximo controle.
                  tabIndex={explicitCreate ? -1 : undefined}
                  data-active={explicitCreate && index === active ? "true" : undefined}
                  onMouseDown={(e) => {
                    // mousedown para vencer o onBlur do input
                    e.preventDefault();
                    commit(o);
                  }}
                  className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-accent hover:text-accent-foreground ${
                    chaveNomeCadastro(o) === normalized || (explicitCreate && index === active) ? "bg-accent/60 text-accent-foreground" : "text-foreground"
                  }`}
                >
                  <span className="truncate">{o}</span>
                  {chaveNomeCadastro(o) === normalized && <Check className="h-3.5 w-3.5 shrink-0 text-primary" />}
                </button>
              ))}
              {explicitCreate && draft.trim() && !hasExact && (
                <button
                  type="button"
                  tabIndex={-1}
                  onMouseDown={(e) => {
                    // Só abre a janela de confirmação; nada é gravado aqui.
                    e.preventDefault();
                    const candidate = draft.trim();
                    setDraft(value);
                    setOpen(false);
                    explicitCreate.onRequest(candidate);
                  }}
                  className="flex w-full items-center gap-2 border-t border-border bg-primary/5 px-3 py-2 text-left text-sm text-primary hover:bg-primary/10"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span className="truncate">{explicitCreate.label} &quot;{draft.trim()}&quot;…</span>
                </button>
              )}
              {!explicitCreate && draft.trim() && !hasExact && (
                <button
                  type="button"
                  disabled={creating}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    void handleCreate();
                  }}
                  className="flex w-full items-center gap-2 border-t border-border bg-primary/5 px-3 py-2 text-left text-sm text-primary hover:bg-primary/10 disabled:opacity-60"
                >
                  {creating ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Plus className="h-3.5 w-3.5" />
                  )}
                  <span className="truncate">Criar &quot;{draft.trim()}&quot;</span>
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Model key (`samsung_galaxy_a05`) → rótulo legível (`Samsung Galaxy A05`) para o chip reidratado. */
function humanizeModelKey(key: string): string {
  return key
    .split("_")
    .filter(Boolean)
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");
}

type ProductAIModalProps = {
  open: boolean;
  onClose: () => void;
  storeId: string;
  onSaved?: () => void;
  /** Código já cadastrado: abre a ficha do produto existente no lugar desta. */
  onOpenProduct?: (produto: ProdutoExistenteResumo) => Promise<void> | void;
  initial?: Partial<{
    nome: string; sku: string; barras: string; categoria: string; marca: string;
    fornecedor: string; estoque: number; custo: number; preco: number; garantia: number;
    ncm?: string; cest?: string; metadata?: Record<string, unknown> | null;
  }>;
  productId?: string;
};

/** Campos de texto da ficha, com os mesmos nomes do contrato de texto livre. */
type Campos = Record<NomeCampoTextoLivre, string>;

function camposIniciais(initial: ProductAIModalProps["initial"]): Campos {
  const metadata = metadataRecord(initial?.metadata);
  const atributos = metadataRecord(metadata?.atributos);
  // NCM/CEST: `metadata.fiscal` primeiro, legado `metadata.ncm`/`metadata.cest` como fallback.
  // `metadata.fiscalRegime` legado é preservado no banco e não é editável aqui: o regime
  // tributário é da loja, não do produto.
  const fiscal = getProdutoFiscal({ metadata });
  return {
    nome: initial?.nome ?? "",
    marca: initial?.marca ?? "",
    categoria: initial?.categoria ?? "",
    descricao: typeof atributos?.descricao === "string" ? atributos.descricao : "",
    preco: manualProductNumberText(initial?.preco),
    custo: manualProductNumberText(initial?.custo),
    estoque: "0",
    fornecedor: initial?.fornecedor ?? "",
    sku: initial?.sku ?? "",
    ean: initial?.barras ?? "",
    garantia: initial?.garantia === undefined ? "" : String(initial.garantia),
    ncm: fiscal.ncm || initial?.ncm || "",
    cest: fiscal.cest || initial?.cest || "",
  };
}

const ROTULO_CAMPO: Record<NomeCampoTextoLivre, string> = {
  nome: "nome", marca: "marca", categoria: "categoria", descricao: "descrição", preco: "preço", custo: "custo",
  estoque: "estoque", fornecedor: "fornecedor", sku: "SKU", ean: "código de barras", garantia: "garantia", ncm: "NCM", cest: "CEST",
};

const lista = (itens: string[]) => itens.length < 2 ? itens.join("") : `${itens.slice(0, -1).join(", ")} e ${itens.at(-1)}`;
const reais = (valor: number) => valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const quantos = (n: number, singular: string, plural: string) => `${n} ${n === 1 ? singular : plural}`;

const COMO_CORRIGIR = "Para corrigir, fale: “muda o preço para 35”.";

type Resultado = {
  titulo: string;
  detalhe: string;
  /** Presente quando algo foi escrito nos campos: permite voltar atrás. */
  mudanca?: { antes: Partial<Campos>; depois: Partial<Campos> };
};

// Uma montagem por abertura/loja/produto. Respostas antigas não alcançam a ficha seguinte.
export function ProductAIModal(props: ProductAIModalProps) {
  if (!props.open) return null;
  return <ProductAIModalSession key={`${props.storeId}:${props.productId ?? "new"}`} {...props} />;
}

function ProductAIModalSession(props: ProductAIModalProps) {
  const [generation, setGeneration] = useState(0);
  const [lastSaved, setLastSaved] = useState("");
  return <ProductAIEditor key={generation} {...props}
    productId={generation ? undefined : props.productId}
    initial={generation ? undefined : props.initial}
    lastSaved={lastSaved}
    onCreateAnother={(name) => { setLastSaved(name); setGeneration((value) => value + 1); }} />;
}

function ProductAIEditor({
  open,
  onClose,
  storeId,
  onSaved,
  onOpenProduct,
  initial,
  productId,
  onCreateAnother,
  lastSaved,
}: ProductAIModalProps & { onCreateAnother: (name: string) => void; lastSaved: string }) {
  const business = useStoreBusiness();
  const storeReady = business.ready && business.storeId === storeId;
  const bakery = storeReady && business.branch === "padaria";
  // Recurso não liberado à loja não aparece como promessa (mesma regra da lista de produtos).
  const iaLiberada = business.permissions?.modules?.ai === true;
  const mostrarAnuncio = storeReady && !bakery && business.permissions?.modules?.marketplace === true;
  const invalidCommercial = hasInvalidProductCommercial(initial?.metadata);
  const allowCompatibility = storeReady && business.resource("catalog.deviceCompatibility").operational;
  const allowAccessories = storeReady && business.resource("pdv.accessoryModelColor").operational;
  const allowWeight = storeReady && !invalidCommercial && business.resource("catalog.weight").enabled;
  const allowVariants = storeReady && !invalidCommercial && business.resource("catalog.variants").enabled;
  const [applies, setApplies] = useState(() => productSpecificApplicability(initial?.metadata));
  const [applicabilityTouched, setApplicabilityTouched] = useState({ compatibilidade: false, acessorios: false });
  const [commercial, setCommercial] = useState<ProductCommercialV1>(() => productCommercialFromMetadata(initial?.metadata));
  const [commercialTouched, setCommercialTouched] = useState(false);
  const priceBasisLabel = invalidCommercial ? "R$ — base a revisar" : `R$ / ${commercial.basePreco}`;
  // Apresentação: plataforma e lojas legadas mantêm o combobox histórico; o cliente cria só pela janela explícita.
  const explicitCategoryCreation = usesClientExperience(business.permissions) !== false;
  const [novaCategoriaOpen, setNovaCategoriaOpen] = useState(false);
  const [novaCategoriaNome, setNovaCategoriaNome] = useState("");
  const [categoriaPendente, setCategoriaPendente] = useState("");
  const categoriaPendenteRef = useRef("");
  // Ao fechar a janela o foco volta ao botão (também quando aberta pelo item da lista,
  // para não reabrir a lista do campo por cima da ficha).
  const novaCategoriaButtonRef = useRef<HTMLButtonElement | null>(null);
  const [categoriaStatus, setCategoriaStatus] = useState<string | null>(null);
  const [categoriaLoadError, setCategoriaLoadError] = useState(false);
  // Leitura da projeção comercial canônica; o writer de estoque mantém o próprio guard.
  const stockMovement = productStockMovementAvailability(initial?.metadata);
  const [estoqueAtual, setEstoqueAtual] = useState(initial?.estoque ?? 0);
  const [estoqueStatus, setEstoqueStatus] = useState<string | null>(null);
  const showCompatibility = allowCompatibility && applies.compatibilidade;
  const showAccessories = allowAccessories && applies.acessorios;
  const [saving, startSaving] = useTransition();
  const saveLockRef = useRef(false);
  const mountedRef = useRef(true);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [uncertain, setUncertain] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const [reconciliation, setReconciliation] = useState<string | null>(null);
  const [lookingUpExternalBarcode, startExternalBarcodeLookup] = useTransition();
  const [interpretandoTexto, startInterpretacaoTexto] = useTransition();
  const [descrevendo, startDescricao] = useTransition();

  const janelaRef = useRef<HTMLDivElement | null>(null);
  const nomeRef = useRef<HTMLInputElement | null>(null);
  const skuRef = useRef<HTMLInputElement | null>(null);
  const barrasRef = useRef<HTMLInputElement | null>(null);
  const estoqueRef = useRef<HTMLInputElement | null>(null);
  const custoRef = useRef<HTMLInputElement | null>(null);
  const precoRef = useRef<HTMLInputElement | null>(null);
  const garantiaRef = useRef<HTMLInputElement | null>(null);
  const ncmRef = useRef<HTMLInputElement | null>(null);
  const cestRef = useRef<HTMLInputElement | null>(null);
  const barcodeLookupRequestRef = useRef(0);

  // Todos os textos num só lugar: a fala escreve em vários de uma vez e "Desfazer" devolve.
  const [campos, setCampos] = useState<Campos>(() => camposIniciais(initial));
  const camposRef = useRef(campos);
  const [azuis, setAzuis] = useState<ReadonlySet<NomeCampoTextoLivre>>(() => new Set());
  const [resultado, setResultado] = useState<Resultado | null>(null);
  // "0" é o valor de fábrica do estoque: só conta como escolha depois que alguém mexe.
  const estoqueTocadoRef = useRef(false);
  const { categoria, marca, descricao, ncm: ncmDisplay, cest: cestDisplay } = campos;

  const trocarCampos = (novos: Partial<Campos>) => {
    camposRef.current = { ...camposRef.current, ...novos };
    setCampos(camposRef.current);
  };
  /** Digitação da pessoa: o campo deixa de ser "a conferir". */
  const editar = (campo: NomeCampoTextoLivre, valor: string) => {
    if (campo === "estoque") estoqueTocadoRef.current = true;
    trocarCampos({ [campo]: valor });
    setAzuis((atual) => atual.has(campo) ? new Set([...atual].filter((c) => c !== campo)) : atual);
  };
  /** Escrita da fala, da IA ou da consulta de código: fica azul até alguém conferir. */
  const preencher = (depois: Partial<Campos>, titulo: string, detalhe: string) => {
    const chaves = Object.keys(depois) as NomeCampoTextoLivre[];
    const antes: Partial<Campos> = Object.fromEntries(chaves.map((c) => [c, camposRef.current[c]]));
    trocarCampos(depois);
    setAzuis((atual) => new Set([...atual, ...chaves]));
    if (depois.categoria) limparCategoriaPendente();
    setResultado({ titulo, detalhe, mudanca: { antes, depois } });
  };
  const desfazer = () => {
    const mudanca = resultado?.mudanca;
    if (!mudanca) return;
    const chaves = Object.keys(mudanca.depois) as NomeCampoTextoLivre[];
    // O que a pessoa já corrigiu à mão depois não volta atrás.
    trocarCampos(Object.fromEntries(chaves.filter((c) => camposRef.current[c] === mudanca.depois[c]).map((c) => [c, mudanca.antes[c]])));
    setAzuis((atual) => new Set([...atual].filter((c) => !chaves.includes(c))));
    setBarcodeSuggestionApplication(null);
    setResultado(null);
  };

  const [categoriaOpts, setCategoriaOpts] = useState<string[]>([]);
  const [marcaOpts, setMarcaOpts] = useState<string[]>([]);
  const [optsLoading, setOptsLoading] = useState(false);

  const atributosSalvos = metadataRecord(metadataRecord(initial?.metadata)?.atributos);
  const [modeloCompativel, setModeloCompativel] = useState(typeof atributosSalvos?.modeloCompativel === "string" ? atributosSalvos.modeloCompativel : "");
  const [tags, setTags] = useState(Array.isArray(atributosSalvos?.tags) ? atributosSalvos.tags.filter((tag): tag is string => typeof tag === "string").join(", ") : "");
  const [externalBarcodeLookup, setExternalBarcodeLookup] = useState<ExternalBarcodeLookup | null>(null);
  const [consultaErro, setConsultaErro] = useState<string | null>(null);
  const [barcodeSuggestionApplication, setBarcodeSuggestionApplication] = useState<BarcodeSuggestionApplication | null>(null);
  const [anuncio, setAnuncio] = useState<AnuncioFormulario>(() => anuncioDoMetadata(initial?.metadata));

  // Conferência imediata: a loja responde enquanto a pessoa ainda está no código.
  const conferenciaCodigo = useConferencia(storeId, "codigo", campos.ean, { ignorarId: productId, original: initial?.barras });
  const conferenciaSku = useConferencia(storeId, "sku", campos.sku, { ignorarId: productId, original: initial?.sku });
  const repetido = conferenciaCodigo.estado === "repetido" ? conferenciaCodigo.produto : null;
  const [abrindoProduto, setAbrindoProduto] = useState(false);

  // CAD-R2-016/017 — fala ou frase digitada → interpretador canônico → campos azuis para
  // conferir. Áudio e transcrição ficam só na memória desta ficha; nada aqui grava produto.
  const [textoLivre, setTextoLivre] = useState("");
  const [escrevendoFrase, setEscrevendoFrase] = useState(false);
  const [voz, setVoz] = useState<VoiceCaptureSnapshot>(VOICE_CAPTURE_INITIAL);
  const vozSessionRef = useRef<VoiceBrowserSession | null>(null);
  const falaRef = useRef(0);
  const vozDisponivel = voz.status !== "unavailable";
  const ouvindo = voz.status === "listening" || voz.status === "transcribing" || voz.status === "completed";

  const celular = useCelular();
  const [tela, setTela] = useState<"inicio" | "ficha">(() => (celular && !productId ? "inicio" : "ficha"));
  const [camera, setCamera] = useState<"codigo" | "fotos" | null>(null);

  const [apoio, setApoio] = useState<ApoioFicha | null>(null);
  const [apoioFalhou, setApoioFalhou] = useState(false);
  const fotos = useFotos();
  const [guardandoFotos, setGuardandoFotos] = useState(false);
  const [salvoSemFotos, setSalvoSemFotos] = useState<{ id: string; nome: string; another: boolean; erro: string } | null>(null);

  // Modal de movimentação de estoque (Parte 13) — só em edição.
  const [movimentacaoAberta, setMovimentacaoAberta] = useState(false);

  // Validação fiscal na digitação: vazio é válido; senão exige a quantidade exata
  // de dígitos. Mesma regra do importador (lib/cadastros/importacao-produtos/linha.ts).
  const ncmDigitos = ncmDisplay.replace(/\D/g, "");
  const cestDigitos = cestDisplay.replace(/\D/g, "");
  const ncmInvalido = ncmDigitos.length > 0 && ncmDigitos.length !== 8;
  const cestInvalido = cestDigitos.length > 0 && cestDigitos.length !== 7;

  // CATALOGO-APARELHOS-UI-CADASTROSV2-002 — estado da seção "Compatibilidade com aparelhos".
  const [catalogoValue, setCatalogoValue] = useState<CompatibilidadeValue>(() => emptyCompatibilidade());
  const [catalogoTouched, setCatalogoTouched] = useState(false);
  // CADASTROS-ACESSORIOS-COMPATIBILIDADE-MANUAL-001 — só permite LIMPAR o vínculo (remover o
  // último modelo) quando o estado salvo foi de fato lido; rede instável nunca apaga.
  const catalogoLoadedRef = useRef(false);
  const [accessoriesTouched, setAccessoriesTouched] = useState(false);
  const [acessoriosValue, setAcessoriosValue] = useState<ProdutoAcessoriosFormValue>(() =>
    produtoAcessoriosFormFromMetadata(initial?.metadata),
  );

  const requestClose = () => { if (!saveLockRef.current || uncertain) onClose(); };

  useEffect(() => {
    mountedRef.current = true;
    const previousFocus = document.activeElement;
    const dialog = janelaRef.current;
    nomeRef.current?.focus();
    // Celular começa pelos três caminhos, com o formulário ainda escondido.
    if (document.activeElement !== nomeRef.current) dialog?.focus();
    const onKey = (event: Event) => {
      const key = event as KeyboardEvent;
      if (key.key !== "Tab" || !dialog) return;
      const controls = [...dialog.querySelectorAll<HTMLElement>('button, input, select, textarea, summary, [tabindex="0"]')]
        .filter((element) => !element.matches(':disabled') && !element.closest("[inert]") && element.getClientRects().length > 0);
      const target = key.shiftKey ? controls.at(-1) : controls[0];
      if ((key.shiftKey && document.activeElement === controls[0]) || (!key.shiftKey && document.activeElement === controls.at(-1))) {
        key.preventDefault(); target?.focus();
      }
    };
    dialog?.addEventListener("keydown", onKey);
    return () => {
      mountedRef.current = false;
      barcodeLookupRequestRef.current += 1;
      falaRef.current += 1;
      dialog?.removeEventListener("keydown", onKey);
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, []);

  /** Foca o elemento; se ele estiver fora da tela, o foco fica na janela e não se perde. */
  const focar = (elemento: HTMLElement | null | undefined) => {
    elemento?.focus();
    if (!elemento || document.activeElement !== elemento) janelaRef.current?.focus();
  };
  const depoisDeDesenhar = (acao: () => void) => { setTimeout(() => { if (mountedRef.current) acao(); }, 0); };

  // Câmera e fala em tela cheia devolvem o foco a quem as abriu.
  const abriuRef = useRef<HTMLElement | null>(null);
  const abrirCamera = (qual: "codigo" | "fotos") => {
    abriuRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setCamera(qual);
  };
  const fecharCamera = () => {
    setCamera(null);
    depoisDeDesenhar(() => focar(abriuRef.current));
  };
  const irParaFicha = (focarNome = false) => {
    setTela("ficha");
    depoisDeDesenhar(() => focar(focarNome ? nomeRef.current : null));
  };

  // Celular: código novo lido ou digitado por inteiro segue sozinho para a ficha.
  const codigoInteiro = conferenciaCodigo.confirmado || validarGtin(campos.ean).valid;
  const codigoResolvido = conferenciaCodigo.estado === "livre" || conferenciaCodigo.estado === "erro";
  useEffect(() => {
    if (tela === "inicio" && codigoInteiro && codigoResolvido) setTela("ficha");
  }, [tela, codigoInteiro, codigoResolvido]);

  // CAD-R2-017 — feature detection honesta. Nunca inicia captura no mount.
  useEffect(() => {
    const cap = detectVoiceCaptureCapability(typeof window === "undefined" ? null : window);
    setVoz((prev) => reduceVoiceCapture(prev, { type: "capability", available: cap.available }));
    return () => {
      vozSessionRef.current?.dispose();
      vozSessionRef.current = null;
    };
  }, []);

  // Fotos já guardadas e o que está ligado neste servidor.
  const { trocar: trocarFotos } = fotos;
  useEffect(() => {
    if (!storeReady) return;
    let vivo = true;
    carregarApoioFicha(storeId, productId)
      .then((r) => {
        if (!vivo) return;
        setApoio(r);
        if (r.fotos.length) trocarFotos(fotosDaFicha(r.fotos));
      })
      .catch(() => { if (vivo) setApoioFalhou(true); });
    return () => { vivo = false; };
  }, [storeReady, storeId, productId, trocarFotos]);

  // CATALOGO-APARELHOS-UI-CADASTROSV2-002 — reidrata a compatibilidade ao abrir/editar.
  // Lê o endpoint read-only já publicado (GET /api/catalogo/aparelhos/produto/[id]). Sempre
  // parte de vazio; se o fetch falhar, mantém vazio e NÃO envia nada no save (a chave é
  // omitida), então o metadata salvo é preservado — nunca apaga por rede instável.
  useEffect(() => {
    if (!open || !showCompatibility) return;
    setCatalogoValue(emptyCompatibilidade());
    catalogoLoadedRef.current = false;
    if (!productId) return; // criação: nada a reidratar
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/catalogo/aparelhos/produto/${encodeURIComponent(productId)}`, {
          credentials: "include",
          headers: { [ASSISTEC_LOJA_HEADER]: storeId },
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = (await res.json().catch(() => null)) as {
          catalogoAparelhos?: CatalogoAparelhosMetadata | null;
        } | null;
        if (cancelled || !data) return;
        catalogoLoadedRef.current = true;
        const c = data?.catalogoAparelhos;
        if (c && Array.isArray(c.deviceModelKeys) && c.deviceModelKeys.length > 0) {
          setCatalogoValue({
            models: c.deviceModelKeys.map((k) => ({ modelKey: k, canonicalName: humanizeModelKey(k), brand: "" })),
            aliases: Array.isArray(c.deviceAliases) ? c.deviceAliases : [],
            status: c.compatibilityStatus,
            types: Array.isArray(c.compatibilityTypes) ? c.compatibilityTypes : [],
            notes: typeof c.notes === "string" ? c.notes : "",
          });
        }
      } catch {
        /* rede falhou: mantém vazio (o save omite a chave e preserva o metadata) */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, productId, storeId, showCompatibility]);

  // Carrega dicionário (CategoriaCadastro/MarcaCadastro) + valores legados em uso ao abrir.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setOptsLoading(true);
    Promise.all([
      listCategorias(storeId),
      listMarcas(storeId),
      listCategoriasMarcasUsadasEmProduto(storeId),
    ])
      .then(([cats, brs, usadas]) => {
        if (cancelled) return;
        // União case-insensitive: dicionário tem precedência sobre legado para o nome canônico.
        const brandDic = brs.filter((b) => b.active).map((b) => b.name);
        setCategoriaOpts(mergeCatalogNames(productCategoryNames(cats), usadas.categorias));
        setMarcaOpts(mergeCatalogNames(brandDic, usadas.marcas));
        setCategoriaLoadError(false);
      })
      .catch(() => {
        if (cancelled) return;
        setCategoriaOpts([]);
        setMarcaOpts([]);
        setCategoriaLoadError(true);
      })
      .finally(() => {
        if (!cancelled) setOptsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, storeId]);

  const createCategoria = async (name: string): Promise<string | null> => {
    try {
      const res = await upsertCategoria(storeId, { name, type: "produto", active: true });
      if (!mountedRef.current) return null;
      setCategoriaOpts((prev) => (unirNomesCadastro(prev, [res.name])));
      return res.name;
    } catch (e) {
      if (mountedRef.current) toast.error("Não foi possível criar categoria.");
      return null;
    }
  };

  /**
   * Criação explícita (experiência do cliente) pelo writer canônico `upsertCategoria`,
   * que normaliza, deduplica sem diferenciar caixa e escopa pela loja. Só seleciona o
   * nome devolvido depois da confirmação; em seguida relê a lista da loja.
   */
  const submitNovaCategoria = async (name: string): Promise<NovaCategoriaResult> => {
    let canonical: string;
    try {
      const res = await upsertCategoria(storeId, { name, type: "produto", active: true });
      if (!res || typeof res.name !== "string" || !res.name.trim()) throw new Error("Resposta sem categoria");
      canonical = res.name.trim();
    } catch {
      if (mountedRef.current) void reloadCategoriaOpts();
      return { ok: false, message: "Não foi possível confirmar a criação da categoria. Nenhuma categoria foi selecionada; confira a lista e tente novamente." };
    }
    if (!mountedRef.current) return { ok: true, name: canonical };
    setCategoriaOpts((prev) => mergeCatalogNames([canonical], prev));
    editar("categoria", canonical);
    categoriaPendenteRef.current = "";
    setCategoriaPendente("");
    setCategoriaStatus(`Categoria "${canonical}" salva nesta loja e selecionada.`);
    void reloadCategoriaOpts(canonical);
    return { ok: true, name: canonical };
  };

  const reloadCategoriaOpts = async (ensure?: string) => {
    try {
      const [cats, usadas] = await Promise.all([listCategorias(storeId), listCategoriasMarcasUsadasEmProduto(storeId)]);
      if (!mountedRef.current) return;
      setCategoriaOpts(mergeCatalogNames([...(ensure ? [ensure] : []), ...productCategoryNames(cats)], usadas.categorias));
      setCategoriaLoadError(false);
    } catch {
      // Lista anterior permanece; a categoria confirmada já foi incluída acima.
    }
  };

  const openNovaCategoria = (draft: string) => {
    const known = categoriaOpts.some((o) => chaveNomeCadastro(o) === chaveNomeCadastro(draft));
    setNovaCategoriaNome(known ? "" : draft.trim());
    setNovaCategoriaOpen(true);
  };

  const createMarca = async (name: string): Promise<string | null> => {
    try {
      const res = await upsertMarca(storeId, { name, type: "", active: true });
      if (!mountedRef.current) return null;
      setMarcaOpts((prev) => (unirNomesCadastro(prev, [res.name])));
      return res.name;
    } catch (e) {
      if (mountedRef.current) toast.error("Não foi possível criar marca.");
      return null;
    }
  };

  const limparCategoriaPendente = () => { categoriaPendenteRef.current = ""; setCategoriaPendente(""); setCategoriaStatus(null); };
  const marcarCategoriaPendente = (nome: string) => { categoriaPendenteRef.current = nome; setCategoriaPendente(nome); setCategoriaStatus(null); };

  /** Categoria falada ou sugerida → nome da lista da loja; fora da lista nunca vira categoria sozinha. */
  const resolverCategoria = (dita: string, frase: string): string => {
    const chave = chaveNomeCadastro(dita);
    const igual = chave ? categoriaOpts.find((o) => chaveNomeCadastro(o) === chave) : undefined;
    return igual ?? (categoriaNaFala(`${dita} ${frase}`, categoriaOpts) || (explicitCategoryCreation ? "" : dita.trim()));
  };

  const mudarCodigo = (valor: string) => {
    barcodeLookupRequestRef.current += 1;
    editar("ean", valor);
    setExternalBarcodeLookup(null);
    setConsultaErro(null);
    setBarcodeSuggestionApplication(null);
  };
  const receberCodigo = (valor: string) => {
    mudarCodigo(valor);
    conferenciaCodigo.confirmar(valor);
  };
  const usarOutroCodigo = () => {
    mudarCodigo(initial?.barras ?? "");
    if (celular) abrirCamera("codigo");
    else depoisDeDesenhar(() => focar(barrasRef.current));
  };
  const abrirExistente = async () => {
    if (!repetido || !onOpenProduct || abrindoProduto) return;
    setAbrindoProduto(true);
    try { await onOpenProduct(repetido); } finally { if (mountedRef.current) setAbrindoProduto(false); }
  };

  // Consulta externa: só para código de fábrica novo na loja, e só com clique explícito.
  const gtin = validarGtin(campos.ean);
  const gtinConsultavel = conferenciaCodigo.estado === "livre" && gtin.valid && !gtin.interno ? gtin : null;
  // Trocou o código: a consulta anterior não vale mais nem para a tela nem para o registro de origem.
  const consulta = externalBarcodeLookup && gtin.valid && gtin.gtin === externalBarcodeLookup.gtin ? externalBarcodeLookup : null;

  const runExternalBarcodeLookup = () => {
    if (!gtinConsultavel) return;
    const requestId = ++barcodeLookupRequestRef.current;
    const alvo = { gtin: gtinConsultavel.gtin, formato: gtinConsultavel.formato };
    setConsultaErro(null);
    startExternalBarcodeLookup(async () => {
      try {
        const result = await resolverCodigoBarras(storeId, alvo.gtin);
        if (requestId !== barcodeLookupRequestRef.current) return;
        if (!result.ok) { setConsultaErro(result.message); return; }
        if (result.status === "INTERNO") { setConsultaErro(result.mensagem); return; }
        setBarcodeSuggestionApplication(null);
        setExternalBarcodeLookup({ ...alvo, consultadoEm: new Date().toISOString(), result });
      } catch {
        if (requestId !== barcodeLookupRequestRef.current) return;
        setExternalBarcodeLookup({ ...alvo, consultadoEm: new Date().toISOString(), result: { ok: true, status: "erro", tentativas: [] } });
      }
    });
  };

  const applyExternalBarcodeSuggestions = () => {
    if (!consulta || consulta.result.status !== "encontrado") return;
    const { dados, provedor } = consulta.result;
    // CAD-R2-015: campos aplicáveis vêm da governança canônica (allow-list por
    // provider + nunca sobrescrever o operador + nunca preco/custo/estoque/
    // fornecedor/sku). Nada aqui salva Produto — só preenche o formulário para
    // revisão; a persistência continua sendo upsertProduto ("Salvar produto").
    const atual = camposRef.current;
    const novos: Partial<Campos> = {};
    for (const item of calcularCamposAplicaveis(provedor, dados, atual)) {
      if (item.campo !== "categoria") { novos[item.campo] = item.valor; continue; }
      const canonica = resolverCategoria(item.valor, "");
      if (canonica) novos.categoria = canonica;
      else marcarCategoriaPendente(item.valor.trim());
    }
    const aplicados = Object.keys(novos);
    setBarcodeSuggestionApplication((antes) => ({
      aplicadoEm: antes?.aplicadoEm ?? new Date().toISOString(),
      camposAplicados: [...new Set([...(antes?.camposAplicados ?? []), ...aplicados])],
    }));
    if (aplicados.length > 0) preencher(novos, `Preenchi ${quantos(aplicados.length, "campo", "campos")} pelo código.`, "Confira os azuis antes de salvar. Preço, custo e estoque são com você.");
    else setResultado({ titulo: "Nada mudou.", detalhe: "Os campos que a consulta trouxe já estavam preenchidos." });
  };

  // CAD-R2-016 — preenche só o que está vazio; trocar um valor pede um pedido claro ("muda o preço").
  const aplicarSugestao = (sugestao: SugestaoTextoLivre, frase: string) => {
    const atual = camposRef.current;
    const { aplicacoes, ignorados } = calcularAplicacaoTextoLivre(
      sugestao,
      { ...atual, estoque: atual.estoque === "0" && !estoqueTocadoRef.current ? "" : atual.estoque },
      { modoEdicao: Boolean(productId) },
    );
    const novos: Partial<Campos> = {};
    for (const item of aplicacoes) novos[item.campo] = valorParaCampo(item.campo, item.valor);
    // Sem IA, o interpretador devolve a frase inteira como nome: fica só o começo dela.
    if (novos.nome && (sugestao.proveniencia.degradadoLocal || novos.nome.length >= frase.length)) novos.nome = nomeDaFala(frase);
    if (!novos.nome) delete novos.nome;
    if (!atual.categoria) {
      const dita = novos.categoria ?? "";
      const canonica = resolverCategoria(dita, frase);
      if (canonica) novos.categoria = canonica;
      else { delete novos.categoria; if (dita) marcarCategoriaPendente(dita); }
    }
    if (novos.marca) novos.marca = marcaOpts.find((o) => chaveNomeCadastro(o) === chaveNomeCadastro(novos.marca ?? "")) ?? novos.marca;

    const mantidos = ignorados.filter(({ campo, motivo }) => motivo === "ja-preenchido" && CAMPOS_SENSIVEIS_TEXTO_LIVRE.includes(campo)
      && valorParaCampo(campo, String(sugestao.campos[campo].valor)) !== atual[campo]).map(({ campo }) => ROTULO_CAMPO[campo]);
    const avisos = [
      ...(mantidos.length ? [`Mantive o que já estava em ${lista(mantidos)}. Para trocar, diga “muda”.`] : []),
      ...sugestao.avisos.filter((a) => a !== AVISO_IA_INDISPONIVEL && !/^(Nome aproveitado|IA sugeriu|IA divergiu)/.test(a)),
    ];
    const total = Object.keys(novos).length;
    if (total > 0) preencher(novos, `Preenchi ${quantos(total, "campo", "campos")}.`, ["Confira os azuis antes de salvar.", ...(avisos.length ? avisos : [COMO_CORRIGIR])].join(" "));
    else setResultado({ titulo: "Nada mudou na ficha.", detalhe: avisos.length ? avisos.join(" ") : `Diga nome, custo, venda e quantidade. ${COMO_CORRIGIR}` });
  };

  const aplicarCorrecoes = (correcoes: ReturnType<typeof lerCorrecaoFalada>) => {
    const novos: Partial<Campos> = {};
    const avisos: string[] = [];
    for (const { campo, valor } of correcoes) {
      if (campo === "estoque" && productId) { avisos.push("O estoque deste produto muda em Movimentar estoque."); continue; }
      const canonico = campo === "categoria" ? resolverCategoria(valor, "") : valor;
      if (canonico) novos[campo] = canonico;
      else { marcarCategoriaPendente(valor); avisos.push(`A categoria “${valor}” não está na lista da loja.`); }
    }
    const trocados = (Object.keys(novos) as NomeCampoTextoLivre[]).map((c) => ROTULO_CAMPO[c]);
    if (trocados.length) preencher(novos, `Troquei ${lista(trocados)}.`, ["Confira antes de salvar.", ...avisos].join(" "));
    else setResultado({ titulo: "Nada mudou na ficha.", detalhe: avisos.join(" ") });
  };

  const interpretar = (dito: string, origem: CaptureSourceTextoLivre) => {
    const pedido = ++falaRef.current;
    const encerrar = () => {
      setVoz((prev) => reduceVoiceCapture(prev, { type: "reset" }));
      setTela("ficha");
      depoisDeDesenhar(() => { if (!janelaRef.current?.contains(document.activeElement)) focar(null); });
    };
    const frase = normalizarNumerosFalados(dito).trim();
    const correcoes = lerCorrecaoFalada(frase);
    setEscrevendoFrase(false);
    setResultado(null);
    if (correcoes.length > 0) { aplicarCorrecoes(correcoes); setTextoLivre(""); encerrar(); return; }
    const falhou = (message: string) => {
      // A frase volta para a tela: a pessoa corrige ou tenta de novo sem falar tudo outra vez.
      setTextoLivre(dito); setEscrevendoFrase(true); setResultado({ titulo: message, detalhe: "" });
    };
    startInterpretacaoTexto(async () => {
      try {
        const result = await interpretarProdutoTextoLivre(storeId, frase, { captureSource: origem });
        if (pedido !== falaRef.current) return;
        if (result.ok) { aplicarSugestao(result.sugestao, frase); setTextoLivre(""); } else falhou(result.message);
      } catch {
        if (pedido !== falaRef.current) return;
        falhou("Não foi possível entender agora. Tente de novo ou preencha à mão.");
      }
      encerrar();
    });
  };

  const emitirEventoVoz = (event: VoiceCaptureEvent) => setVoz((prev) => reduceVoiceCapture(prev, event));

  const iniciarVoz = () => {
    if (interpretandoTexto || ouvindo) return;
    if (!vozDisponivel) { setEscrevendoFrase(true); irParaFicha(); return; }
    abriuRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setEscrevendoFrase(false);
    setResultado(null);
    emitirEventoVoz({ type: "start" });
    const session = startBrowserVoiceCapture({ emit: emitirEventoVoz, lang: "pt-BR" });
    if (!session.ok) {
      vozSessionRef.current = null;
      emitirEventoVoz(session.reason === "unavailable" ? { type: "capability", available: false } : { type: "error", code: "start-failed" });
      return;
    }
    vozSessionRef.current = session;
  };
  const pararVoz = () => { vozSessionRef.current?.stop(); vozSessionRef.current = null; };
  const cancelarVoz = () => {
    falaRef.current += 1;
    vozSessionRef.current?.cancel();
    vozSessionRef.current = null;
    emitirEventoVoz({ type: "cancel" });
    depoisDeDesenhar(() => focar(abriuRef.current));
  };

  // O navegador terminou de ouvir (botão Pronto ou silêncio longo): agora interpreta.
  useEffect(() => {
    if (voz.status === "completed") interpretar(voz.sessionTranscript, "voice");
    else if (voz.status === "error" && voz.sessionTranscript) { setTextoLivre(voz.sessionTranscript); setEscrevendoFrase(true); setTela("ficha"); }
    // Só a troca de estado dispara; as funções abaixo sempre leem o estado atual.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [voz.status]);

  const descreverComIa = () => {
    startDescricao(async () => {
      try {
        const result = await escreverDescricaoProduto(storeId, {
          nome: camposRef.current.nome, categoria, marca, modelo: anuncio.modelo, condicao: anuncio.condicao,
          compativel: catalogoValue.models.map((m) => m.canonicalName).join(", ") || modeloCompativel,
        });
        if (!mountedRef.current) return;
        if (result.ok) preencher({ descricao: result.descricao }, "Escrevi a descrição.", "Leia e ajuste antes de salvar.");
        else setResultado({ titulo: result.message, detalhe: "" });
      } catch {
        if (mountedRef.current) setResultado({ titulo: "A IA não respondeu agora.", detalhe: "Tente de novo ou escreva à mão." });
      }
    });
  };

  const concluir = (nome: string, another: boolean) => { if (another) onCreateAnother(nome); else onClose(); };

  /** O produto já está gravado. Fotos que falharem não desfazem nada e podem ser tentadas de novo. */
  const guardarFotos = async (id: string, nome: string, another: boolean) => {
    setGuardandoFotos(true);
    const { estado, erro } = await sincronizarFotos(storeId, id, fotos.fichaRef.current);
    if (!mountedRef.current) return;
    fotos.trocar(estado);
    setGuardandoFotos(false);
    if (erro) setSalvoSemFotos({ id, nome, another, erro });
    else concluir(nome, another);
  };
  const tentarFotosDeNovo = () => {
    if (!salvoSemFotos || saveLockRef.current) return;
    saveLockRef.current = true;
    startSaving(async () => {
      try { await guardarFotos(salvoSemFotos.id, salvoSemFotos.nome, salvoSemFotos.another); } finally { saveLockRef.current = false; }
    });
  };

  const saveProduct = (another: boolean) => {
    if (saveLockRef.current || !storeReady || uncertain || repetido || ouvindo || salvoSemFotos) return;
    saveLockRef.current = true;
    setSaveError(null);
    let dispatched = false;
    let unconfirmed = false;
    const report = (message: string, input?: HTMLElement | null) => {
      setSaveError(message); toast.error(message);
      for (let linha = input?.closest("details"); linha; linha = linha.parentElement?.closest("details")) linha.open = true;
      input?.focus();
    };
    startSaving(async () => {
      try {
        const name = campos.nome.trim();
        if (!name) { report("Informe o nome do produto.", nomeRef.current); return; }
        const changed = (value: string, previous: string | undefined) => value.trim() !== (previous ?? "").trim();
        const textPatch: Record<string, string> = {};
        const texts = [
          ["nome", name, initial?.nome], ["sku", campos.sku, initial?.sku],
          ["barras", campos.ean, initial?.barras], ["categoria", categoria, initial?.categoria],
          ["marca", marca, initial?.marca], ["fornecedor", campos.fornecedor, initial?.fornecedor],
        ] as const;
        for (const [key, value, previous] of texts) if (changed(value, previous)) textPatch[key] = value.trim();
        const numbers = [
          { key: "preco", label: "Preço", ref: precoRef, previous: manualProductNumberText(initial?.preco), kind: "money" },
          { key: "custo", label: "Custo", ref: custoRef, previous: manualProductNumberText(initial?.custo), kind: "money" },
          { key: "garantia", label: "Garantia", ref: garantiaRef, previous: initial?.garantia === undefined ? "" : String(initial.garantia), kind: "integer" },
          ...(!productId ? [{ key: "estoque" as const, label: "Estoque inicial", ref: estoqueRef, previous: "", kind: "integer" as const }] : []),
        ] as const;
        const numericPatch: Record<string, number> = {};
        for (const field of numbers) {
          const raw = campos[field.key];
          if (productId && !changed(raw, field.previous)) continue;
          const parsed = parseManualProductNumber(raw, field.kind);
          if (parsed.state === "invalid") {
            report(field.kind === "money" ? field.label + " inválido — use um valor não negativo com até 2 casas decimais (ex.: 1.234,56)." : field.label + " inválido — informe um número inteiro ≥ 0, sem separadores.", field.ref.current);
            return;
          }
          if (parsed.state === "valid") numericPatch[field.key] = parsed.value;
        }
        const originalMetadata = metadataRecord(initial?.metadata);
        const originalAttrs = metadataRecord(originalMetadata?.atributos);
        const attrs: Record<string, unknown> = {};
        if (changed(descricao, typeof originalAttrs?.descricao === "string" ? originalAttrs.descricao : "")) attrs.descricao = descricao.trim();
        const originalTags = Array.isArray(originalAttrs?.tags) ? originalAttrs.tags.filter((tag): tag is string => typeof tag === "string").join(", ") : "";
        if (changed(tags, originalTags)) attrs.tags = normalizeProdutoTags(tags);
        if (showCompatibility && changed(modeloCompativel, typeof originalAttrs?.modeloCompativel === "string" ? originalAttrs.modeloCompativel : "")) attrs.modeloCompativel = modeloCompativel.trim();
        const initialFiscal = getProdutoFiscal({ metadata: originalMetadata });
        const fiscalPatch: Record<string, string> = {};
        if (changed(ncmDisplay, initialFiscal.ncm || initial?.ncm)) {
          if (ncmInvalido) { report("NCM inválido — informe 8 dígitos ou deixe vazio.", ncmRef.current); return; }
          fiscalPatch.ncm = ncmDigitos;
        }
        if (changed(cestDisplay, initialFiscal.cest || initial?.cest)) {
          if (cestInvalido) { report("CEST inválido — informe 7 dígitos ou deixe vazio.", cestRef.current); return; }
          fiscalPatch.cest = cestDigitos;
        }
        const anuncioPatch = montarPatchAnuncio(anuncio, anuncioDoMetadata(originalMetadata));
        if (!anuncioPatch.ok) { report(anuncioPatch.message, document.getElementById(`ficha-anuncio-${anuncioPatch.campo}`)); return; }
        const catalogoModelKeys = catalogoValue.models.map((m) => m.modelKey);
        const catalogoAparelhos =
          catalogoModelKeys.length > 0
            ? sanitizeCatalogoAparelhos({
                deviceModelKeys: catalogoModelKeys,
                deviceAliases: catalogoValue.aliases,
                compatibilityStatus: catalogoValue.status,
                compatibilityTypes: catalogoValue.types,
                notes: catalogoValue.notes,
                source: "manual",
              })
            : null;
        const barcodeLookupMetadata = consulta
          ? construirProvenienciaBarcode({
              gtin: consulta.gtin,
              formato: consulta.formato,
              consultadoEm: consulta.consultadoEm,
              status: consulta.result.status,
              ...(consulta.result.status === "encontrado"
                ? {
                    provedor: consulta.result.provedor,
                    sugestoes: consulta.result.dados,
                  }
                : {}),
              tentativas: consulta.result.tentativas,
              aplicacao: barcodeSuggestionApplication,
            })
          : null;
        const applicabilityPatch = {
          ...(allowCompatibility && applicabilityTouched.compatibilidade ? { compatibilidade: applies.compatibilidade } : {}),
          ...(allowAccessories && applicabilityTouched.acessorios ? { acessorios: applies.acessorios } : {}),
        };
        const commercialPatch = { ...commercial };
        if (!allowVariants) delete commercialPatch.gradePlanejada;

        dispatched = true;
        const result = await upsertProduto(storeId, {
          ...(productId ? { id: productId } : { active: true }),
          ...textPatch, ...numericPatch,
          nome: name, // O adapter publicado exige nome também nos patches.
          ...(showAccessories && (accessoriesTouched || (applicabilityTouched.acessorios && applies.acessorios)) ? { accessoryConfig: produtoAcessoriosMetadataFromForm(acessoriosValue) } : {}),
          // Removeu o último modelo vinculado: `null` top-level limpa pelo contrato canônico.
          ...(showCompatibility && catalogoTouched && productId && !catalogoAparelhos && catalogoLoadedRef.current ? { catalogoAparelhos: null } : {}),
          metadata: {
            ...(showCompatibility && catalogoTouched && catalogoAparelhos ? { catalogoAparelhos } : {}),
            ...(commercialTouched && (!productId || allowVariants) ? { comercial: commercialPatch } : {}),
            ...(Object.keys(applicabilityPatch).length ? { cadastroRecursos: applicabilityPatch } : {}),
            ...(Object.keys(attrs).length ? { atributos: attrs } : {}),
            ...(Object.keys(fiscalPatch).length ? { fiscal: fiscalPatch } : {}),
            ...(Object.keys(anuncioPatch.patch).length ? { anuncio: anuncioPatch.patch } : {}),
            ...(barcodeLookupMetadata ? { barcodeLookup: barcodeLookupMetadata } : {}),
          },
        });
        if (!mountedRef.current) return;
        if (!result.ok) {
          if (result.type === "SAVE_ERROR") {
            unconfirmed = true; setUncertain(true);
            // Pode ter gravado: o PDV confere a versão do catálogo em vez de supor.
            notifyCatalogChanged(storeId);
            report("Não foi possível confirmar o salvamento. O produto pode ter sido gravado. Verifique o cadastro antes de iniciar outra tentativa.");
          } else report(result.message, result.type === "DUPLICATE_PRODUCT" ? (result.field === "sku" ? skuRef.current : barrasRef.current) : null);
          return;
        }
        toast.success("Produto salvo com sucesso.", { description: name });
        // PDV aberto nesta ou em outra aba atualiza o catálogo sem F5.
        notifyCatalogChanged(storeId);
        // Atualização da listagem não altera a confirmação já recebida do writer.
        void Promise.resolve().then(() => onSaved?.()).catch(() => {});
        if (fotosPendentes(fotos.fichaRef.current)) await guardarFotos(result.id, name, another);
        else concluir(name, another);
      } catch {
        if (!mountedRef.current) return;
        unconfirmed = dispatched;
        if (dispatched) {
          setUncertain(true);
          report("Não foi possível confirmar o salvamento. O produto pode ter sido gravado. Verifique o cadastro antes de iniciar outra tentativa.");
        } else report("Não foi possível preparar o cadastro. Revise os campos preenchidos.");
      } finally {
        if (!unconfirmed) saveLockRef.current = false;
      }
    });
  };

  const reconcileSave = async () => {
    if (reconciling) return;
    setReconciling(true);
    try {
      const q = campos.sku.trim() || campos.ean.trim() || campos.nome.trim() || initial?.nome || "";
      const result = await listProdutosPaginado(storeId, { q, pageSize: 10 });
      if (!mountedRef.current) return;
      if (result.erroFiltros) throw new Error("READ_FAILED");
      const names = result.produtos.map((product) => product.nome).join("; ");
      setReconciliation(result.total > 0
        ? "Consulta na loja encontrou: " + names + ". Confira o produto na listagem antes de editar ou cadastrar novamente; esta busca não identifica qual tentativa o gravou."
        : "Nenhum produto encontrado nesta consulta. Isso não confirma que a gravação falhou. Confira novamente a listagem antes de iniciar outra tentativa.");
      // Sem chave de idempotência cadastral no backend, a busca não autoriza retry automático.
      onSaved?.();
    } catch {
      if (mountedRef.current) setReconciliation("Não foi possível consultar a loja. Os campos foram preservados; o salvamento continua sem confirmação.");
    } finally { if (mountedRef.current) setReconciling(false); }
  };

  const title = productId ? "Editar produto" : "Novo produto";
  const travado = saving || uncertain || salvoSemFotos !== null;
  const salvarBloqueado = travado || !storeReady || repetido !== null || ouvindo || interpretandoTexto;

  // No computador a ficha se preenche enquanto a pessoa fala. É só vista: vale o que sai do "Pronto".
  const falaAgora = ouvindo ? `${voz.sessionTranscript} ${voz.interim}`.trim() : "";
  const previa = falaAgora ? previaDaFala(falaAgora, categoriaOpts) : [];
  const correcaoAgora = falaAgora && !celular ? lerCorrecaoFalada(normalizarNumerosFalados(falaAgora)) : [];
  const aoVivo: Partial<Campos> = {};
  if (!celular) {
    for (const { campo, valor } of correcaoAgora.length ? correcaoAgora : previa) {
      if (!valor || (campo === "estoque" && productId)) continue;
      const vazio = campo === "estoque" ? !estoqueTocadoRef.current && campos.estoque === "0" : !campos[campo];
      if (correcaoAgora.length || vazio) aoVivo[campo] = valor.replace(/^R\$ /, "");
    }
  }
  const vista: Campos = { ...campos, ...aoVivo };

  const precoLido = parseManualProductNumber(vista.preco, "money");
  const custoLido = parseManualProductNumber(vista.custo, "money");
  const preco = precoLido.state === "valid" ? precoLido.value : null;
  const custo = custoLido.state === "valid" ? custoLido.value : null;
  const lucro = preco !== null && preco > 0 && custo !== null ? preco - custo : null;
  const porUnidade = commercial.basePreco === "UN" ? "unidade" : commercial.basePreco;

  const fotosErro = apoioFalhou || apoio?.fotosErro === true;
  const fotosLigadas = apoio?.fotosLigadas === true && !fotosErro;
  const fotosIndisponiveis = fotosErro ? "Não foi possível abrir as fotos agora. O restante da ficha funciona; feche e abra de novo para tentar." : FOTOS_NAO_LIGADAS;
  const fotosNaTela = fotos.ficha.fotos;
  const fotosFaltando = fotosNaTela.filter((f) => !f.id).length;

  /** Da lista do Mercado Livre para o campo: abre as linhas recolhidas em volta dele. */
  const irParaCampo = (chave: ItemProntidao["chave"]) => {
    const alvo = chave === "codigo" ? barrasRef.current
      : chave === "fotos" ? janelaRef.current?.querySelector<HTMLElement>('[aria-label="Fotos do produto"] button:not(:disabled)')
        : document.getElementById({ nome: "ficha-nome", marca: "produto-marca", preco: "ficha-preco", modelo: "ficha-anuncio-modelo", condicao: "ficha-anuncio-condicao", embalagem: "ficha-anuncio-pesoG" }[chave]);
    if (!alvo) return;
    for (let linha = alvo.closest("details"); linha; linha = linha.parentElement?.closest("details") ?? null) linha.open = true;
    alvo.scrollIntoView?.({ block: "center" });
    alvo.focus({ preventScroll: true });
  };
  const prontidao = prontidaoMercadoLivre({ nome: vista.nome, fotos: fotosNaTela.length, preco, codigo: vista.ean, marca: vista.marca, anuncio });
  const exemploFala = bakery ? "Bolo de cenoura, custo 12, venda 25, 10 unidades"
    : business.branch === "assistencia" || business.branch === "acessorios" ? "Capinha iPhone 15 preta, custo 12, venda 39,90, 10 unidades"
      : "Caneca branca, custo 12, venda 39,90, 10 unidades";

  const campo = (nome: NomeCampoTextoLivre) => ({
    id: `ficha-${nome}`,
    value: vista[nome],
    azul: azuis.has(nome) || nome in aoVivo,
    onChange: (event: { target: { value: string } }) => editar(nome, event.target.value),
  });
  const campoAnuncio = (nome: Exclude<keyof AnuncioFormulario, "condicao">) => ({
    id: `ficha-anuncio-${nome}`,
    value: anuncio[nome],
    onChange: (event: { target: { value: string } }) => setAnuncio((atual) => ({ ...atual, [nome]: event.target.value })),
  });

  const codigoProps = {
    codigo: campos.ean, azul: azuis.has("ean"), estado: conferenciaCodigo.estado, desabilitado: travado, inputRef: barrasRef,
    onCodigo: mudarCodigo, onConfirmar: conferenciaCodigo.confirmar,
  };
  const capturaProps = {
    ...codigoProps, podeFalar: iaLiberada, vozDisponivel, ouvindo, ocupado: interpretandoTexto || repetido !== null, celular,
    onLer: () => abrirCamera("codigo"), onFalar: iniciarVoz, onEscrever: () => { setEscrevendoFrase(true); irParaFicha(); },
  };

  const avisosDaCaptura = (
    <>
      {interpretandoTexto && !ouvindo && <p aria-live="polite" className="flex items-center gap-2 px-[18px] pb-2.5 pt-3 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden />Entendendo o que você escreveu…</p>}
      {(voz.status === "permission-denied" || (voz.status === "error" && !escrevendoFrase)) && (
        <div role="status" className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-1 pb-1 pt-2 text-sm text-foreground sm:px-[18px]">
          <p className="min-w-0">{voz.message}</p>
          {!escrevendoFrase && <button type="button" onClick={() => { setEscrevendoFrase(true); irParaFicha(); }} className={cn(botao.leve, "h-10 px-3")}>Descrever por texto</button>}
        </div>
      )}
      {resultado && !ouvindo && (
        <div role="status" className="flex min-w-0 items-center justify-between gap-4 pt-2 text-sm leading-5 sm:px-[18px] sm:pb-1">
          <p className="min-w-0 text-muted-foreground"><strong className="font-semibold text-foreground">{resultado.titulo}</strong>{resultado.detalhe && ` ${resultado.detalhe}`}</p>
          {resultado.mudanca && <button type="button" disabled={travado} onClick={desfazer} className={cn(botao.leve, "h-10 shrink-0 px-3.5 max-sm:-mr-3.5")}>Desfazer</button>}
        </div>
      )}
      {escrevendoFrase && !interpretandoTexto && (
        <EscreverFrase valor={textoLivre} onMudar={setTextoLivre} onPreencher={() => interpretar(textoLivre, "text")} onCancelar={() => { setEscrevendoFrase(false); setResultado(null); depoisDeDesenhar(() => focar(nomeRef.current)); }} />
      )}
      {conferenciaCodigo.estado === "erro" && (
        <div role="status" className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 pt-2 text-sm text-muted-foreground sm:px-[18px]">
          <p className="min-w-0">{conferenciaCodigo.mensagem}</p>
          <button type="button" onClick={conferenciaCodigo.repetir} className={cn(botao.leve, "h-10 px-3")}>Conferir de novo</button>
        </div>
      )}
      {gtinConsultavel && !ouvindo && !escrevendoFrase && (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 pt-2 text-sm leading-5 text-muted-foreground sm:px-[18px] sm:pb-1">
          {consulta?.result.status === "encontrado" ? (
            <>
              <p className="min-w-0">{nomeProvedor(consulta.result.provedor)} conhece este código: <strong className="font-semibold text-foreground">{[consulta.result.dados.nome, consulta.result.dados.marca].filter(Boolean).join(" · ")}</strong></p>
              {!barcodeSuggestionApplication && <button type="button" disabled={travado} onClick={applyExternalBarcodeSuggestions} className={cn(botao.leve, "h-10 shrink-0 px-3.5")}>Usar estes dados</button>}
            </>
          ) : consulta || consultaErro ? (
            <p className="min-w-0 py-1.5">{consultaErro ?? CONSULTA_SEM_DADOS[consulta?.result.status ?? ""] ?? "Não foi possível consultar agora. Preencha à mão."}</p>
          ) : (
            <>
              <p className="min-w-0">Quer trazer nome e marca de uma base externa?</p>
              <button type="button" disabled={travado || lookingUpExternalBarcode} onClick={runExternalBarcodeLookup} className={cn(botao.leve, "h-10 shrink-0 px-3.5")}>
                {lookingUpExternalBarcode && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}Buscar pelo código
              </button>
            </>
          )}
        </div>
      )}
    </>
  );
  const semNovidade = !repetido && !ouvindo && !interpretandoTexto && !escrevendoFrase && !resultado && !gtinConsultavel
    && conferenciaCodigo.estado !== "erro" && voz.status !== "permission-denied" && voz.status !== "error";

  const falaAoVivo = (
    <Ouvindo
      titulo={title} falado={voz.sessionTranscript} interino={voz.interim} celular={celular} finalizando={voz.status !== "listening"}
      previa={previa.length ? previa : previaDaFala("")}
      onPronto={pararVoz} onDescartar={cancelarVoz}
    />
  );

  const secaoFotos = (
    <FotosDoProduto
      fotos={fotosNaTela} ligadas={fotosLigadas} indisponivel={fotosIndisponiveis} carregando={!apoio && !apoioFalhou}
      preparando={fotos.preparando} erro={fotos.erro} celular={celular}
      onArquivos={(arquivos) => void fotos.adicionarArquivos(arquivos)} onCamera={() => abrirCamera("fotos")}
      onCapa={fotos.usarComoCapa} onRemover={fotos.remover}
    />
  );

  const campoNome = (
    <Campo rotulo="Nome" htmlFor="ficha-nome">
      <Entrada
        {...campo("nome")} ref={nomeRef} aria-label="Nome" placeholder={business.presentation.productExample} className="font-medium"
        onKeyDown={(event) => {
          // Leitor USB com o foco no Nome: o código vai para o lugar dele.
          if (event.key !== "Enter" || !nomeEhCodigoBipado(event.currentTarget.value)) return;
          event.preventDefault();
          const lido = event.currentTarget.value.trim();
          editar("nome", "");
          receberCodigo(lido);
        }}
      />
    </Campo>
  );

  const campoCategoria = (
    <Campo rotulo="Categoria" htmlFor="produto-categoria">
      {explicitCategoryCreation ? (
        <>
          <div className="flex min-w-0 flex-wrap items-start gap-2">
            <div className="min-w-[9.5rem] flex-1">
              <CategoriaMarcaCombobox
                inputId="produto-categoria"
                inputLabel="Categoria"
                value={vista.categoria}
                azul={azuis.has("categoria") || "categoria" in aoVivo}
                onChange={(next) => { if (next !== categoria) editar("categoria", next); limparCategoriaPendente(); }}
                options={categoriaOpts}
                onCreate={async () => null}
                placeholder={celular ? "Escolha ou crie" : business.presentation.categoryExample}
                loading={optsLoading}
                explicitCreate={{
                  label: "Nova categoria",
                  onRequest: openNovaCategoria,
                  onUnmatched: marcarCategoriaPendente,
                  describedBy: "produto-categoria-ajuda",
                }}
              />
            </div>
            <button
              ref={novaCategoriaButtonRef}
              type="button"
              aria-haspopup="dialog"
              // Ref: o blur do campo (que registra o texto digitado) roda no mousedown, antes deste clique.
              onClick={() => openNovaCategoria(categoriaPendenteRef.current)}
              className={cn(botao.contorno, "h-[46px] shrink-0 gap-1.5 px-3 font-medium")}
            >
              <Plus className="h-4 w-4" aria-hidden /> Nova categoria
            </button>
          </div>
          <p id="produto-categoria-ajuda" className={cn("mt-1.5 text-[13px] leading-[18px] text-muted-foreground", !categoriaPendente && !categoriaLoadError && "sr-only")}>
            {categoriaPendente
              ? `"${categoriaPendente}" não está na lista desta loja. Escolha uma categoria existente ou use Nova categoria para criá-la.`
              : categoriaLoadError
                ? "Não foi possível carregar as categorias desta loja. Você ainda pode criar uma pela Nova categoria."
                : "Busque e escolha uma categoria da loja."}
          </p>
          {categoriaStatus && <p role="status" className="mt-1.5 text-[13px] font-medium text-foreground">{categoriaStatus}</p>}
        </>
      ) : (
        <CategoriaMarcaCombobox
          inputId="produto-categoria"
          inputLabel="Categoria"
          value={vista.categoria}
          azul={azuis.has("categoria") || "categoria" in aoVivo}
          onChange={(next) => { if (next !== categoria) editar("categoria", next); }}
          options={categoriaOpts}
          onCreate={createCategoria}
          placeholder={celular ? "Escolha ou crie" : business.presentation.categoryExample}
          loading={optsLoading}
        />
      )}
    </Campo>
  );

  const campoMarca = (
    <Campo rotulo="Marca" htmlFor="produto-marca">
      <CategoriaMarcaCombobox
        inputId="produto-marca"
        inputLabel="Marca"
        value={vista.marca}
        azul={azuis.has("marca") || "marca" in aoVivo}
        onChange={(next) => { if (next !== marca) editar("marca", next); }}
        options={marcaOpts}
        onCreate={createMarca}
        placeholder={business.presentation.brandExample}
        loading={optsLoading}
      />
    </Campo>
  );

  const campoCusto = (
    <Campo rotulo={`Custo (${priceBasisLabel})`} htmlFor="ficha-custo">
      <Entrada {...campo("custo")} ref={custoRef} aria-label={`Custo (${priceBasisLabel})`} inputMode="decimal" placeholder="0,00" className="tabular-nums" />
    </Campo>
  );
  const campoPreco = (
    <Campo rotulo={`Preço venda (${priceBasisLabel})`} htmlFor="ficha-preco">
      <Entrada {...campo("preco")} ref={precoRef} aria-label={`Preço venda (${priceBasisLabel})`} inputMode="decimal" placeholder="0,00" className="font-semibold tabular-nums" />
    </Campo>
  );
  // Estoque (Parte 13): em EDIÇÃO é somente leitura — saldo só muda por movimentação
  // auditada (MovimentacaoEstoque). Na CRIAÇÃO continua editável, rotulado como saldo inicial.
  const campoEstoque = productId ? (
    <Campo rotulo="Estoque atual" htmlFor="ficha-estoque-atual">
      <div className="relative">
        <Entrada
          id="ficha-estoque-atual" readOnly aria-label="Estoque atual"
          aria-describedby={`produto-estoque-unidade${stockMovement.disponivel ? "" : " produto-estoque-bloqueio"}`}
          value={String(estoqueAtual)}
          className={cn("cursor-default bg-muted/40 tabular-nums", stockMovement.unidade ? "pr-12" : "pr-32")}
        />
        <span
          id="produto-estoque-unidade"
          data-unidade={stockMovement.unidade ?? "revisar"}
          className={cn("pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-medium", stockMovement.unidade ? "text-muted-foreground" : "text-destructive")}
        >
          {stockMovement.unidade ?? "unidade a revisar"}
        </span>
      </div>
      <button
        type="button"
        disabled={!stockMovement.disponivel}
        aria-describedby={stockMovement.disponivel ? undefined : "produto-estoque-bloqueio"}
        onClick={() => { setEstoqueStatus(null); setMovimentacaoAberta(true); }}
        className={cn(botao.contorno, "mt-2 h-10 w-full gap-1.5 px-2 text-[13px] font-medium")}
      >
        <PackagePlus className="hidden h-4 w-4 shrink-0 sm:block" aria-hidden /> <span className="whitespace-nowrap">Movimentar estoque</span>
      </button>
    </Campo>
  ) : (
    <Campo rotulo="Estoque inicial" htmlFor="ficha-estoque">
      <div className="relative">
        <Entrada {...campo("estoque")} ref={estoqueRef} aria-label="Estoque inicial" aria-describedby="produto-estoque-inicial-unidade" inputMode="numeric" placeholder="0" className="pr-12 tabular-nums" />
        <span id="produto-estoque-inicial-unidade" data-unidade={commercial.unidade} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-medium text-muted-foreground">{commercial.unidade}</span>
      </div>
    </Campo>
  );
  const rotuloSku = bakery ? "Código interno (SKU)" : "SKU";
  const campoSku = (
    <Campo rotulo={rotuloSku} htmlFor="ficha-sku">
      <Entrada {...campo("sku")} ref={skuRef} aria-label={rotuloSku} aria-describedby={conferenciaSku.produto ? "ficha-sku-aviso" : undefined} placeholder="Opcional" />
      {conferenciaSku.produto && <p id="ficha-sku-aviso" className="mt-1.5 break-words text-[13px] leading-[18px] text-destructive">Já usado em {conferenciaSku.produto.nome}.</p>}
    </Campo>
  );

  const notaDoLucro = !invalidCommercial && (
    <p aria-live="polite" className={cn("min-w-0 text-[13px] leading-[19px]", lucro === null ? "text-muted-foreground" : lucro < 0 ? "font-medium text-destructive" : "font-medium text-foreground")}>
      {lucro === null
        ? "O lucro e a margem aparecem aqui quando você informar custo e venda."
        : lucro < 0
          ? `Prejuízo de ${reais(-lucro)} por ${porUnidade}: a venda está abaixo do custo.`
          : `Lucro de ${reais(lucro)} por ${porUnidade}, margem de ${((lucro / (preco ?? 1)) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%.`}
    </p>
  );
  const notasDePreco = (
    <div className="mt-2.5 min-w-0 space-y-2 text-[13px] leading-[19px] text-muted-foreground empty:hidden">
      {!celular && notaDoLucro}
      {productId && ((!campos.preco.trim() && Boolean(initial?.preco)) || (!campos.custo.trim() && Boolean(initial?.custo))) && <p>Em branco mantém o valor já salvo. Para zerar, informe 0.</p>}
      {productId && stockMovement.disponivel && <p>Salvar o produto não muda o saldo. Use Movimentar estoque para entrada ou ajuste.</p>}
      {!productId && commercial.modoVenda === "peso" && <p>Peso em preparação: mantenha o estoque em zero. Estoque fracionado indisponível.</p>}
      {productId && !stockMovement.disponivel && (
        <div
          id="produto-estoque-bloqueio"
          data-estoque-bloqueio={stockMovement.motivo}
          className={cn("flex min-w-0 items-start gap-2 rounded-[10px] border px-3 py-2.5 text-foreground", stockMovement.motivo === "declaracao_invalida" ? "border-destructive/40 bg-destructive/10" : "border-warning/50 bg-warning/10")}
        >
          <AlertCircle className={cn("mt-0.5 h-4 w-4 shrink-0", stockMovement.motivo === "declaracao_invalida" ? "text-destructive" : "text-warning")} aria-hidden />
          <p className="min-w-0"><strong className="font-semibold">{stockMovement.titulo}</strong> {stockMovement.orientacao}</p>
        </div>
      )}
      {estoqueStatus && <p role="status" className="font-medium text-foreground">{estoqueStatus}</p>}
    </div>
  );

  const formaDeVenda = invalidCommercial ? (
    <p role="alert" className="mb-4 text-sm text-destructive">Declaração comercial inválida. Venda bloqueada. Os dados existentes serão preservados; cadastre outro produto para definir unidade e preço sem reinterpretar saldos.</p>
  ) : (bakery || allowWeight || allowVariants || commercial.modoVenda === "peso") && (
    <div className="mb-4 min-w-0 space-y-3">
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <Campo rotulo="Forma de venda" htmlFor="ficha-forma-venda">
          <Seletor id="ficha-forma-venda" aria-label="Forma de venda" value={commercial.modoVenda} disabled={!!productId || !allowWeight}
            onChange={(event) => { const weight = event.target.value === "peso"; setCommercial((current) => ({ ...current, modoVenda: weight ? "peso" : "unidade", unidade: weight ? "KG" : "UN", basePreco: weight ? "KG" : "UN" })); setCommercialTouched(true); }}>
            <option value="unidade">Por unidade (UN)</option><option value="peso">Por peso — preparação</option>
          </Seletor>
        </Campo>
        {commercial.modoVenda === "peso" && (
          <Campo rotulo="Unidade comercial e base do preço" htmlFor="ficha-unidade">
            <Seletor id="ficha-unidade" aria-label="Unidade comercial e base do preço" value={commercial.unidade} disabled={!!productId || !allowWeight}
              onChange={(event) => { const unit = event.target.value as "KG" | "G"; setCommercial((current) => ({ ...current, unidade: unit, basePreco: unit })); setCommercialTouched(true); }}>
              <option value="KG">Quilograma (KG)</option><option value="G">Grama (G)</option>
            </Seletor>
          </Campo>
        )}
      </div>
      {commercial.modoVenda === "peso" && <p role="status" className="rounded-[10px] bg-warning/15 px-3 py-2.5 text-[13px] leading-[19px] text-foreground">Preparação: preço e custo por {commercial.basePreco}. Venda bloqueada até a integração de quantidade e estoque. Saldos existentes não serão convertidos.</p>}
      {allowVariants && <label className="flex min-h-10 items-center gap-2.5 text-sm">
        <input type="checkbox" className="h-4 w-4 shrink-0 accent-primary" checked={commercial.gradePlanejada ?? false} onChange={(event) => { setCommercial((current) => ({ ...current, gradePlanejada: event.target.checked })); setCommercialTouched(true); }} />
        <span className="min-w-0">Planejar grade para este produto — estoque e venda por variação ainda indisponíveis.</span>
      </label>}
    </div>
  );
  const baseARevisar = invalidCommercial && <p className="mb-3 text-[13px] font-medium text-destructive">Precificação · base comercial a revisar</p>;

  const campoDescricao = (
    <div className="relative min-w-0">
      <label htmlFor="ficha-descricao" className="mb-1.5 flex min-h-8 items-center text-[13px] font-medium text-foreground/80">Descrição</label>
      <div className="absolute right-0 top-0 flex h-8 items-center">
        {iaLiberada && apoio && (apoio.iaLigada
          ? <button type="button" disabled={descrevendo || campos.nome.trim().length < 3} title={campos.nome.trim().length < 3 ? "Informe o nome do produto primeiro" : undefined} onClick={descreverComIa} className="inline-flex h-8 items-center gap-1.5 rounded-md px-1.5 text-[13px] font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/70 disabled:font-medium disabled:text-muted-foreground disabled:hover:no-underline">
              {descrevendo && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}{descrevendo ? "Escrevendo…" : "Escrever com IA"}
            </button>
          : <span className="text-[13px] text-muted-foreground">IA ainda não ligada neste servidor</span>)}
      </div>
      <AreaTexto {...campo("descricao")} aria-label="Descrição" rows={2} readOnly={descrevendo} placeholder="Material, tamanho, o que vem na embalagem" />
    </div>
  );

  const modelosLigados = catalogoValue.models.map((m) => m.canonicalName);
  const linhas = (
    <div className="min-w-0 border-t border-border">
      {(allowCompatibility || allowAccessories) && (
        <Linha
          titulo="Compatibilidade" aberta={showCompatibility || showAccessories}
          resumo={modelosLigados.length ? `${modelosLigados.slice(0, 2).join(", ")}${modelosLigados.length > 2 ? ` e mais ${modelosLigados.length - 2}` : ""}` : (showCompatibility && modeloCompativel) || "Em quais aparelhos este produto serve"}
        >
          <div className="min-w-0 space-y-4">
            <div className="min-w-0 space-y-1">
              {allowCompatibility && <label className="flex min-h-10 items-center gap-2.5 text-sm"><input type="checkbox" className="h-4 w-4 accent-primary" checked={applies.compatibilidade} onChange={(event) => { setApplies((current) => ({ ...current, compatibilidade: event.target.checked })); setApplicabilityTouched((current) => ({ ...current, compatibilidade: true })); }} />Possui compatibilidade com aparelhos</label>}
              {allowAccessories && <label className="flex min-h-10 items-center gap-2.5 text-sm"><input type="checkbox" className="h-4 w-4 accent-primary" checked={applies.acessorios} onChange={(event) => { setApplies((current) => ({ ...current, acessorios: event.target.checked })); setApplicabilityTouched((current) => ({ ...current, acessorios: true })); }} />É um acessório para aparelhos</label>}
            </div>
            {showCompatibility && <Campo rotulo="Modelo compatível" htmlFor="ficha-modelo-compativel"><Entrada id="ficha-modelo-compativel" aria-label="Modelo compatível" value={modeloCompativel} onChange={(event) => setModeloCompativel(event.target.value)} placeholder="Nome ou referência do aparelho" /></Campo>}
            {/* CATALOGO-APARELHOS-UI-CADASTROSV2-002 — compatibilidade de aparelhos (reuso). */}
            {showCompatibility && <div className="min-w-0">
              <p className="mb-3 text-[13px] leading-[19px] text-muted-foreground">Use para capinhas, películas e acessórios. Não confirma encaixe físico automaticamente.</p>
              <ProdutoCompatibilidadeAparelhos
                value={catalogoValue}
                onChange={(value) => { setCatalogoValue(value); setCatalogoTouched(true); }}
                lojaHeader={storeId}
              />
            </div>}
            {showAccessories && <ProdutoAcessoriosConfig lojaHeader={storeId} value={acessoriosValue} onChange={(value) => { setAcessoriosValue(value); setAccessoriesTouched(true); }} />}
          </div>
        </Linha>
      )}
      {mostrarAnuncio && (
        <Linha titulo="Dados do anúncio" resumo={resumoAnuncio(anuncio)}>
          <div className="grid min-w-0 grid-cols-2 gap-4 sm:grid-cols-4">
            <Campo rotulo="Modelo" htmlFor="ficha-anuncio-modelo" className="col-span-2"><Entrada {...campoAnuncio("modelo")} maxLength={80} placeholder="Como vem na caixa" /></Campo>
            <Campo rotulo="Condição" htmlFor="ficha-anuncio-condicao" className="col-span-2">
              <Seletor id="ficha-anuncio-condicao" value={anuncio.condicao} onChange={(event) => setAnuncio((atual) => ({ ...atual, condicao: event.target.value as AnuncioFormulario["condicao"] }))}>
                <option value="">Escolha</option>{CONDICOES_ANUNCIO.map((c) => <option key={c.valor} value={c.valor}>{c.rotulo}</option>)}
              </Seletor>
            </Campo>
            <Campo rotulo="Peso (g)" htmlFor="ficha-anuncio-pesoG"><Entrada {...campoAnuncio("pesoG")} inputMode="numeric" placeholder="0" /></Campo>
            <Campo rotulo="Altura (cm)" htmlFor="ficha-anuncio-alturaCm"><Entrada {...campoAnuncio("alturaCm")} inputMode="decimal" placeholder="0" /></Campo>
            <Campo rotulo="Largura (cm)" htmlFor="ficha-anuncio-larguraCm"><Entrada {...campoAnuncio("larguraCm")} inputMode="decimal" placeholder="0" /></Campo>
            <Campo rotulo="Comprimento (cm)" htmlFor="ficha-anuncio-comprimentoCm"><Entrada {...campoAnuncio("comprimentoCm")} inputMode="decimal" placeholder="0" /></Campo>
          </div>
          <p className="mt-2.5 text-[13px] text-muted-foreground">Peso e medidas da embalagem fechada, como ela vai para o correio.</p>
        </Linha>
      )}
      {/* Identidade fiscal do produto — editável e revisável pelo operador; a gravação passa
          pelo mesmo write path canônico da Server Action. */}
      <Linha titulo="Dados fiscais do produto" preenchida={azuis.has("ncm") || azuis.has("cest")} resumo={[ncmDisplay && `NCM ${ncmDisplay}`, cestDisplay && `CEST ${cestDisplay}`].filter(Boolean).join(" · ") || "NCM e CEST"}>
        <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2">
          <Campo rotulo="NCM" htmlFor="ficha-ncm">
            <Entrada {...campo("ncm")} ref={ncmRef} aria-label="NCM" erro={ncmInvalido} inputMode="numeric" placeholder="8 dígitos — ex.: 85065010" className="tabular-nums" />
            {ncmInvalido && <p className="mt-1.5 text-[13px] text-destructive">NCM precisa ter 8 dígitos (ou ficar vazio).</p>}
          </Campo>
          <Campo rotulo="CEST" htmlFor="ficha-cest">
            <Entrada {...campo("cest")} ref={cestRef} aria-label="CEST" erro={cestInvalido} inputMode="numeric" placeholder="7 dígitos — ex.: 1700600" className="tabular-nums" />
            {cestInvalido && <p className="mt-1.5 text-[13px] text-destructive">CEST precisa ter 7 dígitos (ou ficar vazio).</p>}
          </Campo>
        </div>
        <p className="mt-2.5 text-[13px] text-muted-foreground">O regime tributário é da loja e fica na Identidade Fiscal.</p>
      </Linha>
      <Linha
        titulo="Fornecedor, garantia e tags" preenchida={azuis.has("fornecedor") || azuis.has("garantia")}
        resumo={[campos.fornecedor.trim(), campos.garantia.trim() && `${campos.garantia.trim()} dias`, tags.trim()].filter(Boolean).join(" · ") || "Opcional"}
      >
        <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <Campo rotulo="Fornecedor" htmlFor="ficha-fornecedor"><Entrada {...campo("fornecedor")} aria-label="Fornecedor" placeholder="Nome do fornecedor" /></Campo>
          <Campo rotulo="Garantia (dias)" htmlFor="ficha-garantia"><Entrada {...campo("garantia")} ref={garantiaRef} aria-label="Garantia (dias)" inputMode="numeric" placeholder="90" /></Campo>
          <Campo rotulo="Tags" htmlFor="ficha-tags" className="sm:col-span-2"><Entrada id="ficha-tags" aria-label="Tags" value={tags} onChange={(event) => setTags(event.target.value)} placeholder="Separadas por vírgula" /></Campo>
        </div>
      </Linha>
    </div>
  );

  const salvarOutro = (classe: string) => (
    <button type="button" disabled={salvarBloqueado} onClick={() => saveProduct(true)} className={cn(botao.contorno, classe)}>Salvar e cadastrar outro</button>
  );
  const avisoRepetido = repetido && (
    <AvisoRepetido produto={repetido} codigo={campos.ean} celular={celular} abrindo={abrindoProduto} onAbrir={onOpenProduct ? () => void abrirExistente() : undefined} onOutro={usarOutroCodigo} />
  );
  const noInicio = celular && tela === "inicio";
  const soRepetido = celular && repetido !== null;
  const captura = !noInicio && !soRepetido && (
    <BarraCaptura {...capturaProps}>
      {avisoRepetido}
      {ouvindo && !celular && falaAoVivo}
      {!repetido && avisosDaCaptura}
      {semNovidade && !celular && (
        <p className="px-[18px] pb-2 pt-3 text-sm leading-5 text-muted-foreground">
          {productId ? iaLiberada && COMO_CORRIGIR : <>{iaLiberada && <>Exemplo de fala: “{exemploFala}”. </>}Sem código? Preencha direto abaixo.</>}
        </p>
      )}
    </BarraCaptura>
  );
  const formulario = (
    <fieldset disabled={travado || repetido !== null} className={cn("min-w-0 transition-opacity motion-reduce:transition-none", repetido && "opacity-40")}>
      {celular ? (
        <div className="min-w-0 space-y-4">
          {secaoFotos}
          {captura}
          {campoNome}
          {formaDeVenda}
          {baseARevisar}
          <div className="grid min-w-0 grid-cols-1 gap-x-3 gap-y-4 min-[360px]:grid-cols-2">
            {campoCusto}{campoPreco}
            {notaDoLucro && <div className="-mt-1.5 min-w-0 min-[360px]:col-span-2">{notaDoLucro}</div>}
            {campoEstoque}{campoCategoria}
          </div>
          {notasDePreco}
          <div className="min-w-0 border-t border-border">
            {mostrarAnuncio && <ProntidaoLinha itens={prontidao} onIr={irParaCampo} />}
            <Linha titulo="Mais detalhes" resumo="Marca, SKU, descrição, fiscal e mais" preenchida={(["marca", "sku", "descricao", "fornecedor", "garantia", "ncm", "cest"] as const).some((c) => azuis.has(c))} aberta={showCompatibility || showAccessories}>
              <div className="min-w-0 space-y-4">{campoMarca}{campoSku}{campoDescricao}{linhas}</div>
            </Linha>
          </div>
          {salvarOutro("h-12 w-full")}
        </div>
      ) : (
        <div className="grid min-w-0 gap-x-8 gap-y-7 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="flex min-w-0 flex-col gap-[26px]">
            {secaoFotos}
            <div className="grid min-w-0 grid-cols-2 gap-4">
              <div className="col-span-2 min-w-0">{campoNome}</div>
              {campoCategoria}{campoMarca}
            </div>
            <section className="min-w-0">
              <TituloSecao className="mb-2.5">Preço e estoque</TituloSecao>
              {formaDeVenda}
              {baseARevisar}
              <div className="grid min-w-0 grid-cols-2 gap-4 md:grid-cols-4">{campoCusto}{campoPreco}{campoEstoque}{campoSku}</div>
              {notasDePreco}
            </section>
            {campoDescricao}
            {linhas}
          </div>
          {/* A coluna acompanha a rolagem: prévia e lista ficam à vista enquanto se preenche. */}
          <aside className="flex min-w-0 flex-col gap-4 lg:sticky lg:top-1 lg:self-start">
            <div className="hidden lg:block">
              <PreviaProduto nome={vista.nome.trim()} preco={preco} detalhe={`${productId ? estoqueAtual : vista.estoque.trim() || "0"} em estoque${vista.categoria ? ` · ${vista.categoria}` : ""}`} foto={fotosNaTela[0]?.url ?? null} />
            </div>
            {mostrarAnuncio && <ProntidaoLateral itens={prontidao} onIr={irParaCampo} />}
          </aside>
        </div>
      )}
    </fieldset>
  );

  const textoRodape = guardandoFotos ? "Produto salvo. Guardando as fotos…"
    : saving ? "Salvando…"
      : uncertain ? "Confira o cadastro antes de tentar de novo."
        : repetido ? "Abra o produto existente ou use outro código para continuar."
          : ouvindo ? "Termine ou descarte a fala para salvar."
            : productId ? "As mudanças só valem depois de salvar." : "Nada foi salvo ainda.";

  const rodape = salvoSemFotos ? (
    <div role="alert" className="flex min-w-0 flex-wrap items-center justify-end gap-2">
      <p className="mr-auto min-w-[220px] flex-1 text-sm text-foreground">
        <strong className="font-semibold">Produto salvo.</strong>{" "}
        {fotosFaltando ? `${quantos(fotosFaltando, "foto não foi enviada", "fotos não foram enviadas")}.` : "A mudança nas fotos não foi concluída."} {salvoSemFotos.erro}
      </p>
      <button type="button" disabled={saving} onClick={() => concluir(salvoSemFotos.nome, salvoSemFotos.another)} className={cn(botao.leve, "h-[46px] px-4")}>Concluir sem as fotos</button>
      <button type="button" disabled={saving} onClick={tentarFotosDeNovo} className={cn(botao.primario, "h-[46px] px-5")}>{saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}Tentar de novo</button>
    </div>
  ) : (
    <div className="min-w-0 space-y-3">
      {saveError && <p role="alert" className="rounded-[10px] border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-sm text-destructive">{saveError}</p>}
      {uncertain && <div className="min-w-0 space-y-2 text-sm">
        <button type="button" onClick={() => void reconcileSave()} disabled={reconciling} className={cn(botao.contorno, "h-11 px-4")}>{reconciling ? "Consultando…" : "Verificar cadastro na loja"}</button>
        {reconciliation && <p role="status">{reconciliation}</p>}
        <p className="text-[13px] text-muted-foreground">Nenhuma repetição automática foi feita. Feche esta ficha apenas depois de conferir a listagem.</p>
      </div>}
      {celular ? (
        <div aria-busy={saving} className="flex min-w-0 gap-2.5">
          {iaLiberada && (
            <button type="button" disabled={travado || interpretandoTexto} onClick={iniciarVoz} aria-label={vozDisponivel ? "Falar o produto" : "Descrever o produto"} className={cn(botao.contorno, "h-[52px] w-[52px] shrink-0 rounded-[14px]")}>
              {vozDisponivel ? <Mic className="h-5 w-5" aria-hidden /> : <MessageSquareText className="h-5 w-5" aria-hidden />}
            </button>
          )}
          <button type="button" disabled={salvarBloqueado} onClick={() => saveProduct(false)} className={cn(botao.primario, "h-[52px] flex-1 rounded-[14px] text-base")}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}Salvar produto
          </button>
        </div>
      ) : (
        <div aria-busy={saving} className="flex min-w-0 flex-wrap items-center justify-end gap-2.5">
          <p className="mr-auto min-w-0 text-[13px] text-muted-foreground">{textoRodape}</p>
          <button type="button" disabled={saving} onClick={requestClose} className={cn(botao.leve, "h-[46px] px-[18px]")}>Cancelar</button>
          {salvarOutro("h-[46px] px-[18px]")}
          <button type="button" disabled={salvarBloqueado} onClick={() => saveProduct(false)} className={cn(botao.primario, "h-[46px] px-[22px]")}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}Salvar produto
          </button>
        </div>
      )}
    </div>
  );

  const sobreposicao = camera === "codigo" ? (
    <LeitorCodigo onClose={fecharCamera} onLido={(codigo) => { receberCodigo(codigo); fecharCamera(); }} />
  ) : camera === "fotos" ? (
    <CameraFotos
      restantes={Math.max(0, FOTOS_MAX - fotosNaTela.length)} onClose={fecharCamera}
      onUsar={(novas) => { fotos.adicionar(novas); setTela("ficha"); fecharCamera(); }}
      onGaleria={(arquivos) => { void fotos.adicionarArquivos(arquivos); setTela("ficha"); fecharCamera(); }}
    />
  ) : celular && ouvindo ? falaAoVivo : null;

  return (
    <>
      <FichaJanela titulo={title} onClose={requestClose} janelaRef={janelaRef} sobreposicao={sobreposicao} rodape={noInicio || soRepetido ? undefined : rodape}>
        {lastSaved && !soRepetido && <p role="status" className="mb-3 rounded-[10px] bg-success/15 px-3.5 py-2.5 text-sm text-foreground">{lastSaved} foi salvo. Preencha o próximo produto.</p>}
        {soRepetido && avisoRepetido}
        {noInicio && !soRepetido && (
          <>
            <InicioCelular {...capturaProps} fotosLigadas={fotosLigadas} conferindoFotos={!apoio && !apoioFalhou} onFotos={() => abrirCamera("fotos")} onPular={() => irParaFicha(true)} />
            {avisosDaCaptura}
          </>
        )}
        {/* Fica montado, só escondido: o que já foi preenchido não se perde na troca de tela. */}
        <div hidden={noInicio || soRepetido} className="min-w-0">
          {!celular && <div className="mb-5 min-w-0">{captura}</div>}
          {formulario}
        </div>
      </FichaJanela>

      {/* Movimentação de estoque — reusa o modal já publicado (Parte 13). */}
      {productId && (
        <MovimentacaoEstoqueModal
          open={movimentacaoAberta}
          onClose={() => setMovimentacaoAberta(false)}
          storeId={storeId}
          produto={{
            id: productId,
            nome: initial?.nome ?? "",
            sku: initial?.sku,
            estoque: estoqueAtual,
            custo: initial?.custo,
            metadata: initial?.metadata,
          }}
          onSaved={(result) => {
            setMovimentacaoAberta(false);
            // Saldo devolvido pelo writer canônico na mesma transação; a lista relê do servidor.
            if (result && mountedRef.current) {
              setEstoqueAtual(result.estoqueDepois);
              setEstoqueStatus(`Movimentação registrada. Saldo atual: ${result.estoqueDepois} ${stockMovement.unidade ?? ""}`.trim() + ".");
            }
            onSaved?.();
          }}
        />
      )}
      {explicitCategoryCreation && (
        <NovaCategoriaDialog
          open={novaCategoriaOpen}
          initialName={novaCategoriaNome}
          onOpenChange={setNovaCategoriaOpen}
          onSubmit={submitNovaCategoria}
          returnFocusTo={() => novaCategoriaButtonRef.current}
        />
      )}
    </>
  );
}

/* ── Quality score ring for product cards ── */
export function QualityScore({ value }: { value: number }) {
  const tone = value >= 85 ? "success" : value >= 60 ? "warning" : "danger";
  return (
    <div className="flex items-center gap-1.5">
      <div className="relative h-7 w-7">
        <svg viewBox="0 0 36 36" className="h-7 w-7 -rotate-90">
          <circle cx="18" cy="18" r="15" fill="none" stroke="hsl(var(--muted-foreground)/0.2)" strokeWidth="3" />
          <circle
            cx="18" cy="18" r="15" fill="none"
            stroke={value >= 85 ? "var(--success)" : value >= 60 ? "var(--warning)" : "var(--destructive)"}
            strokeWidth="3" strokeLinecap="round"
            strokeDasharray={`${(value / 100) * 94.25} 94.25`}
          />
        </svg>
        <div className="absolute inset-0 grid place-items-center text-[9px] font-bold text-foreground">{value}</div>
      </div>
      <Badge tone={tone}>score</Badge>
    </div>
  );
}

/* ── Inteligência de Cadastros block for dashboard ── */
export function InteligenciaCadastros({
  stats,
}: {
  stats?: Partial<{
    produtosProntosMarketplace: number;
    cadastrosGeradosPorIa: number;
    produtosSemImagem: number;
    anunciosPendentes: number;
    duplicadosEncontrados: number;
    camposFiscaisFaltando: number;
  }>;
}) {
  const items = [
    { l: "Produtos prontos para marketplace", v: stats?.produtosProntosMarketplace ?? 0, t: "success" as const, i: Send },
    { l: "Cadastros gerados por IA", v: stats?.cadastrosGeradosPorIa ?? 0, t: "primary" as const, i: Sparkles },
    { l: "Produtos sem imagem", v: stats?.produtosSemImagem ?? 0, t: "warning" as const, i: ImageIcon },
    { l: "Anúncios pendentes", v: stats?.anunciosPendentes ?? 0, t: "info" as const, i: Store },
    { l: "Duplicados encontrados", v: stats?.duplicadosEncontrados ?? 0, t: "danger" as const, i: AlertCircle },
    { l: "Campos fiscais faltando", v: stats?.camposFiscaisFaltando ?? 0, t: "warning" as const, i: TagIcon },
  ];
  return (
    <Card className="p-6">
      <div className="mb-4 flex items-center gap-2">
        <Sparkles className="h-5 w-5 text-primary" />
        <SectionTitle title="Inteligência de Cadastros" subtitle="Status do que a IA já analisou e o que precisa de atenção." />
      </div>
      <div className="grid min-w-0 grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
        {items.map((it) => {
          const Ic = it.i;
          return (
            <div key={it.l} className="rounded-xl border border-border bg-background p-4">
              <div className="flex items-center justify-between">
                <div className="grid h-8 w-8 place-items-center rounded-lg bg-primary/10 text-primary"><Ic className="h-4 w-4" /></div>
                <Badge tone={it.t}>•</Badge>
              </div>
              <div className="mt-3 text-2xl font-bold text-foreground">{it.v}</div>
              <div className="text-[11px] text-muted-foreground">{it.l}</div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}

/* ── IA Importação extras ── */
export function ImportIAActions() {
  const acts = [
    { l: "IA corrige planilha", i: Wand2 },
    { l: "Detectar duplicados", i: Layers },
    { l: "Sugerir categorias", i: TagIcon },
    { l: "Completar campos ausentes", i: Sparkles },
    { l: "Padronizar nomes", i: Type },
    { l: "Validar SKU/código de barras", i: Barcode },
  ];
  return (
    <Card className="p-5 border-primary/30 bg-primary/5">
      <div className="mb-3 flex items-center gap-2">
        <Sparkles className="h-4 w-4 text-primary" />
        <h3 className="text-sm font-semibold text-foreground">Correção Inteligente</h3>
        <Badge tone="primary">IA</Badge>
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
        {acts.map((a) => {
          const Ic = a.i;
          return (
            <button key={a.l} className="flex items-center gap-2 rounded-lg border border-border bg-background p-3 text-left text-sm text-foreground hover:border-primary">
              <Ic className="h-4 w-4 text-primary" /> {a.l}
            </button>
          );
        })}
      </div>
    </Card>
  );
}
