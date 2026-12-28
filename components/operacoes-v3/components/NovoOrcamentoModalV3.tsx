"use client";

// ============================================================================
// Operações V3 — GOAL OMNI-OPERACOES-ORCAMENTO-RAPIDO-PREMIUM-001
// Modal dedicado e enxuto de ORÇAMENTO (criar · editar · duplicar).
// ----------------------------------------------------------------------------
// • Tela única (sem wizard de 5 etapas, sem IMEI/cor/senha/acessórios/recebimento).
// • Layout desktop 2 colunas: formulário enxuto à esquerda + prévia ao vivo da
//   mensagem client-safe à direita (no mobile, alternador "Formulário / Prévia").
// • Garantia legal CDC irredutível: ZERO opção "Sem garantia" / 0 dias.
// • Itens complementares somam; grupos de escolha (alternativas) NUNCA somam
//   entre si (faixa "de X a Y" até o cliente escolher).
// • Custos internos visíveis apenas para perfis com `operacoes.verCustos`.
// ============================================================================

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  FileText,
  Layers,
  Loader2,
  Package,
  Plus,
  Search,
  ShieldCheck,
  Smartphone,
  Trash2,
  User,
  UserPlus,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { listClientes } from "@/api/clientes";
import type { OrdemServico } from "@/types/os";
import { useLojaAtiva } from "@/lib/loja-ativa";
import {
  aplicarDescricaoComGarantiaV3,
  chipsGarantiaLegaisV3,
  formFromOrcamentoV3,
  formToOrcamentoDiretoInputV3,
  montarPreviaClienteOrcamentoDiretoV3,
  novaVarianteDiretaV3,
  novoGrupoDiretoV3,
  novoServicoItemDiretoV3,
  orcamentoDiretoFormVazioV3,
  ORIGENS_ORCAMENTO_V3,
  PRAZO_CHIPS_ORCAMENTO_V3,
  previaTotaisOrcamentoDiretoV3,
  uidOrcamentoV3,
  VALIDADE_CHIPS_DIAS_V3,
  validarOrcamentoDiretoInputV3,
  type OrcamentoDiretoFormV3,
  type OrcamentoDiretoGrupoFormV3,
  type OrcamentoDiretoServicoItemFormV3,
  type OrcamentoDiretoVarianteFormV3,
} from "@/lib/operacoes-v3/orcamento-direto-model";
import {
  atualizarOrcamentoDiretoV3,
  criarOrcamentoDiretoV3,
} from "@/lib/operacoes-v3/orcamento-direto-actions";
import {
  GARANTIA_NAO_DEFINIDA_ID,
  naturezaEfetivaGarantiaV3,
  pisoLegalNaturezaV3,
  type NaturezaReparoV3,
} from "@/lib/operacoes-v3/garantia-padrao-model";
import { MAX_LINHAS_POR_GRUPO_V3, orcamentoRealV3 } from "@/lib/operacoes-v3/orcamento-model";
import type { ProdutoCatalogoV3 } from "@/lib/operacoes-v3/produto-link";
import { montarMensagemOrcamentoV4 } from "@/lib/operacoes-v4/orcamento-mensagem";
import { useOperacoesV3 } from "../context/OperacoesV3Context";
import { formatBRL } from "../lib/format";
import { MoneyInputBRL } from "./MoneyInputBRL";
import { ProductPickerV3 } from "./ProductPickerV3";
import { ButtonV3 } from "./UiV3";
import styles from "../operacoes-v3-skin.module.css";

interface ClienteOpcao {
  id: string;
  nome: string;
  telefone?: string;
}

interface CatalogoServico {
  id: string;
  nome: string;
  preco: number;
  custo?: number;
  garantia: number;
  tempo?: string;
}

interface Props {
  open: boolean;
  storeId: string | null;
  modo: "criar" | "editar" | "duplicar";
  /** OS base quando `modo` é "editar" ou "duplicar". */
  osBase?: OrdemServico | null;
  onClose: () => void;
  onSaved: (osId: string, modo: "criar" | "editar" | "duplicar", osAtualizada?: OrdemServico) => void;
}

const inputCls =
  "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30";

export function NovoOrcamentoModalV3({ open, storeId, modo, osBase, onClose, onSaved }: Props) {
  if (!open) return null;
  const key = `${storeId ?? ""}:${modo}:${osBase?.id ?? "novo"}`;
  return (
    <NovoOrcamentoModalConteudo
      key={key}
      storeId={storeId}
      modo={modo}
      osBase={osBase}
      onClose={onClose}
      onSaved={onSaved}
    />
  );
}

function NovoOrcamentoModalConteudo({
  storeId,
  modo,
  osBase,
  onClose,
  onSaved,
}: Omit<Props, "open">) {
  const { podeVerCustos, notificar } = useOperacoesV3();
  const { empresaDocumentos } = useLojaAtiva();

  const [form, setForm] = useState<OrcamentoDiretoFormV3>(() =>
    osBase && (modo === "editar" || modo === "duplicar")
      ? formFromOrcamentoV3(osBase, { podeVerCustos, modo })
      : orcamentoDiretoFormVazioV3(),
  );
  const [abaMobile, setAbaMobile] = useState<"form" | "previa">("form");
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [obsInternaOpen, setObsInternaOpen] = useState(false);
  const [productPickerOpen, setProductPickerOpen] = useState(false);
  const [copiadoPrevia, setCopiadoPrevia] = useState(false);

  // Busca de clientes reais da loja
  const [buscaCliente, setBuscaCliente] = useState("");
  const [clientesLista, setClientesLista] = useState<ClienteOpcao[]>([]);
  const [loadingClientes, setLoadingClientes] = useState(false);

  // Catálogo rápido de serviços da loja
  const [buscaServico, setBuscaServico] = useState("");
  const [servicosCatalogo, setServicosCatalogo] = useState<CatalogoServico[]>([]);
  const [catalogoAberto, setCatalogoAberto] = useState(false);

  // Autocomplete rápido de aparelhos (sem mostrar cor/IMEI/senha)
  const [modelosSugeridos, setModelosSugeridos] = useState<Array<{ brand: string; model: string }>>([]);
  const [modeloSugeridoOpen, setModeloSugeridoOpen] = useState(false);
  const modeloReqRef = useRef(0);

  const editando = modo === "editar" && !!osBase;
  const orcBase = editando ? orcamentoRealV3(osBase) : null;
  const validadeBloqueada = Boolean(editando && orcBase?.validoAte);
  const orcJaEnviado = editando && orcBase?.status === "enviado";

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy && !productPickerOpen) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, productPickerOpen, onClose]);

  // Carrega clientes da loja para busca instantânea
  useEffect(() => {
    if (!storeId) return;
    let ativo = true;
    setLoadingClientes(true);
    void listClientes(storeId)
      .then((rows) => {
        if (!ativo) return;
        const mapeados: ClienteOpcao[] = (rows ?? []).map((c) => ({
          id: c.id,
          nome: c.nome || "Cliente",
          telefone: c.whatsapp || c.telefone || undefined,
        }));
        setClientesLista(mapeados);
      })
      .catch(() => {
        if (ativo) setClientesLista([]);
      })
      .finally(() => {
        if (ativo) setLoadingClientes(false);
      });
    return () => {
      ativo = false;
    };
  }, [storeId]);

  // Carrega catálogo de serviços da loja
  useEffect(() => {
    if (!storeId) return;
    let ativo = true;
    const params = new URLSearchParams({ storeId });
    void fetch(`/api/ops/servicos?${params.toString()}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!ativo) return;
        const list = Array.isArray(data?.servicos) ? data.servicos : Array.isArray(data) ? data : [];
        setServicosCatalogo(
          list.map((s: Record<string, unknown>) => ({
            id: String(s.id ?? ""),
            nome: String(s.nome ?? s.descricao ?? ""),
            preco: Number(s.preco ?? s.valor ?? 0) || 0,
            ...(typeof s.custo === "number" ? { custo: s.custo } : {}),
            garantia: Number(s.garantia ?? s.garantiaDias ?? 0) || 0,
            tempo: typeof s.tempo === "string" ? s.tempo : undefined,
          })).filter((s: CatalogoServico) => s.nome),
        );
      })
      .catch(() => {
        if (ativo) setServicosCatalogo([]);
      });
    return () => {
      ativo = false;
    };
  }, [storeId]);

  // Autocomplete natural de aparelhos
  useEffect(() => {
    const q = form.aparelhoModelo.trim();
    if (!modeloSugeridoOpen || q.length < 2) {
      setModelosSugeridos([]);
      return;
    }
    const reqId = ++modeloReqRef.current;
    const t = window.setTimeout(() => {
      const params = new URLSearchParams({ q, limit: "8" });
      if (form.aparelhoMarca.trim()) params.set("brand", form.aparelhoMarca.trim());
      if (storeId) params.set("storeId", storeId);
      void fetch(`/api/catalogo/aparelhos/search?${params.toString()}`, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (modeloReqRef.current !== reqId) return;
          const raw = Array.isArray(data?.results) ? data.results : [];
          const out: Array<{ brand: string; model: string }> = [];
          for (const item of raw) {
            const m = item?.model ?? item;
            const brand = String(m?.brand ?? "").trim();
            const canonical = String(m?.canonicalName ?? "").trim();
            if (!canonical) continue;
            const model = brand && canonical.toLowerCase().startsWith(brand.toLowerCase())
              ? canonical.slice(brand.length).trim()
              : canonical;
            out.push({ brand, model: model || canonical });
          }
          setModelosSugeridos(out);
        })
        .catch(() => {
          if (modeloReqRef.current === reqId) setModelosSugeridos([]);
        });
    }, 200);
    return () => window.clearTimeout(t);
  }, [form.aparelhoModelo, form.aparelhoMarca, modeloSugeridoOpen, storeId]);

  const clientesFiltrados = useMemo(() => {
    const q = buscaCliente.trim().toLowerCase();
    const base = q
      ? clientesLista.filter((c) => c.nome.toLowerCase().includes(q) || (c.telefone ?? "").includes(q))
      : clientesLista;
    return base.slice(0, 8);
  }, [clientesLista, buscaCliente]);

  const servicosFiltrados = useMemo(() => {
    const q = buscaServico.trim().toLowerCase();
    const base = q ? servicosCatalogo.filter((s) => s.nome.toLowerCase().includes(q)) : servicosCatalogo;
    return base.slice(0, 8);
  }, [servicosCatalogo, buscaServico]);

  const empresaInput = useMemo(
    () => ({
      nomeFantasia: empresaDocumentos?.nomeFantasia,
      razaoSocial: empresaDocumentos?.razaoSocial,
      cnpj: empresaDocumentos?.cnpj,
      contato: empresaDocumentos?.contato,
    }),
    [empresaDocumentos],
  );

  const totais = useMemo(() => previaTotaisOrcamentoDiretoV3(form), [form]);
  const previaView = useMemo(
    () => montarPreviaClienteOrcamentoDiretoV3(form, empresaInput, editando ? osBase?.codigo || "ORC" : "PRÉVIA"),
    [form, empresaInput, editando, osBase?.codigo],
  );
  const mensagemPrevia = useMemo(() => montarMensagemOrcamentoV4(previaView), [previaView]);

  // Handlers de serviços complementares
  const addServicoCatalogo = (s: CatalogoServico) => {
    const novo = novoServicoItemDiretoV3({
      descricao: s.nome,
      valor: s.preco,
      ...(podeVerCustos && s.custo !== undefined ? { custoV3: s.custo } : {}),
      garantiaCatalogoDias: s.garantia,
      prazoTextoV3: s.tempo ?? "",
      catalogoServicoId: s.id,
    });
    setForm((f) => {
      const vazioInicial = f.servicos.length === 1 && !f.servicos[0]!.descricao.trim() && f.servicos[0]!.valor === 0;
      return { ...f, servicos: vazioInicial ? [novo] : [...f.servicos, novo] };
    });
    setBuscaServico("");
    setCatalogoAberto(false);
  };

  const addServicoLivre = () => {
    setForm((f) => ({ ...f, servicos: [...f.servicos, novoServicoItemDiretoV3()] }));
  };

  const updateServico = (id: string, fn: (item: OrcamentoDiretoServicoItemFormV3) => OrcamentoDiretoServicoItemFormV3) => {
    setForm((f) => ({ ...f, servicos: f.servicos.map((s) => (s.id === id ? fn(s) : s)) }));
  };

  const removeServico = (id: string) => {
    setForm((f) => ({ ...f, servicos: f.servicos.filter((s) => s.id !== id) }));
  };

  // Peça do estoque oficial
  const onSelectProduto = (produto: ProdutoCatalogoV3) => {
    setForm((f) => ({
      ...f,
      pecas: [
        ...f.pecas,
        {
          id: uidOrcamentoV3("pec"),
          produtoId: produto.id,
          nome: produto.nome,
          quantidade: 1,
          valorUnitario: produto.preco,
          ...(podeVerCustos && typeof produto.custo === "number" ? { custoUnitario: produto.custo } : {}),
          kindV3: "cobrado",
          movimentaEstoqueV3: "nao",
        },
      ],
    }));
    setProductPickerOpen(false);
  };

  // Grupos de escolha (alternativas que NÃO somam entre si)
  const addGrupo = () => {
    setForm((f) => ({ ...f, grupos: [...f.grupos, novoGrupoDiretoV3("Escolha a opção")] }));
  };

  const updateGrupo = (gid: string, fn: (g: OrcamentoDiretoGrupoFormV3) => OrcamentoDiretoGrupoFormV3) => {
    setForm((f) => ({ ...f, grupos: f.grupos.map((g) => (g.id === gid ? fn(g) : g)) }));
  };

  const removeGrupo = (gid: string) => {
    setForm((f) => ({ ...f, grupos: f.grupos.filter((g) => g.id !== gid) }));
  };

  const copiarPrevia = async () => {
    try {
      await navigator.clipboard.writeText(mensagemPrevia);
      setCopiadoPrevia(true);
      window.setTimeout(() => setCopiadoPrevia(false), 1800);
      notificar("Prévia da mensagem copiada (isso não altera o status do orçamento).");
    } catch {
      notificar("Não foi possível copiar automaticamente.");
    }
  };

  const salvar = async () => {
    if (!storeId) {
      setErro("Selecione uma unidade ativa para salvar o orçamento.");
      return;
    }
    const input = formToOrcamentoDiretoInputV3(form);
    const invalido = validarOrcamentoDiretoInputV3(input, { modo: editando ? "editar" : "criar" });
    if (invalido) {
      setErro(invalido);
      setAbaMobile("form");
      return;
    }
    setErro(null);
    setBusy(true);
    try {
      if (editando && osBase) {
        const res = await atualizarOrcamentoDiretoV3(storeId, osBase.id, input);
        onSaved(osBase.id, "editar", res.os);
      } else {
        const res = await criarOrcamentoDiretoV3(storeId, input);
        onSaved(res.osId, modo, res.os);
      }
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível salvar o orçamento.");
    } finally {
      setBusy(false);
    }
  };

  const titulo =
    modo === "editar"
      ? `Editar orçamento ${osBase?.codigo ?? ""}`
      : modo === "duplicar"
        ? "Duplicar orçamento"
        : "Novo orçamento";

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center sm:items-center sm:p-4">
      <button type="button" aria-label="Fechar" tabIndex={-1} className="absolute inset-0 bg-foreground/45 backdrop-blur-sm" onClick={() => !busy && onClose()} />

      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="novo-orc-v3-titulo"
        className={`${styles.popIn} relative flex h-[95dvh] w-full max-w-6xl flex-col overflow-hidden rounded-t-2xl border border-border bg-card shadow-2xl sm:h-[90dvh] sm:rounded-2xl`}
      >
        {/* ── Cabeçalho ─────────────────────────────────────────────────── */}
        <header className="flex flex-none items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 id="novo-orc-v3-titulo" className="flex items-center gap-2 text-base font-bold tracking-tight text-foreground">
                <FileText className="h-4 w-4 text-primary" aria-hidden />
                {titulo}
              </h2>
              <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10.5px] font-semibold text-primary">
                Proposta rápida · sem entrada física
              </span>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {modo === "duplicar"
                ? `Cópia de ${osBase?.codigo ?? "orçamento"} — será salvo como novo rascunho independente.`
                : "Preencha só o essencial para enviar ao cliente. IMEI, senha, fotos e checklist ficam para quando virar OS."}
            </p>
          </div>
          <button
            type="button"
            onClick={() => !busy && onClose()}
            disabled={busy}
            aria-label="Fechar modal de orçamento"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground hover:text-foreground"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </header>

        {/* Alternador mobile Formulário / Prévia */}
        <div className="flex flex-none border-b border-border bg-muted/20 px-3 py-1.5 lg:hidden">
          <div className="grid w-full grid-cols-2 gap-1 rounded-lg bg-muted p-0.5">
            <button
              type="button"
              onClick={() => setAbaMobile("form")}
              className={cn(
                "rounded-md py-1.5 text-xs font-semibold transition-colors",
                abaMobile === "form" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground",
              )}
            >
              Formulário
            </button>
            <button
              type="button"
              onClick={() => setAbaMobile("previa")}
              className={cn(
                "flex items-center justify-center gap-1 rounded-md py-1.5 text-xs font-semibold transition-colors",
                abaMobile === "previa" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground",
              )}
            >
              <Eye className="h-3.5 w-3.5" aria-hidden />
              Prévia do cliente
            </button>
          </div>
        </div>

        {/* ── Corpo 2 colunas ───────────────────────────────────────────── */}
        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[minmax(0,1fr)_370px]">
          {/* Coluna esquerda: formulário enxuto */}
          <div className={cn("min-h-0 overflow-y-auto px-4 py-4 sm:px-5", abaMobile === "previa" && "hidden lg:block")}>
            <div className="space-y-5">
              {orcJaEnviado ? (
                <div className="flex items-start gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3.5 py-2.5 text-xs text-foreground">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
                  <span>
                    Este orçamento já foi enviado. Ao salvar, uma <strong>nova versão</strong> será registrada e a versão anterior ficará preservada no histórico.
                  </span>
                </div>
              ) : null}

              {erro ? (
                <div role="alert" className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                  <span>{erro}</span>
                </div>
              ) : null}

              {/* 1. CLIENTE */}
              <section className="space-y-2.5 rounded-xl border border-border bg-background/50 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    <User className="h-3.5 w-3.5 text-primary" aria-hidden />
                    1. Cliente
                  </h3>
                  {!editando ? (
                    <div className="inline-flex rounded-lg bg-muted p-0.5 text-[11px] font-semibold">
                      <button
                        type="button"
                        onClick={() => setForm((f) => ({ ...f, clienteModo: "existente" }))}
                        className={cn(
                          "rounded-md px-2.5 py-1 transition-colors",
                          form.clienteModo === "existente" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground",
                        )}
                      >
                        Já cadastrado
                      </button>
                      <button
                        type="button"
                        onClick={() => setForm((f) => ({ ...f, clienteModo: "novo", clienteExistente: null }))}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition-colors",
                          form.clienteModo === "novo" ? "bg-card text-foreground shadow-sm" : "text-muted-foreground",
                        )}
                      >
                        <UserPlus className="h-3 w-3" aria-hidden />
                        Novo rápido
                      </button>
                    </div>
                  ) : null}
                </div>

                {editando ? (
                  <div className="rounded-lg border border-border bg-card px-3 py-2 text-sm">
                    <span className="font-semibold text-foreground">{osBase?.cliente?.nome || "Cliente"}</span>
                    {(osBase?.cliente?.whatsapp || osBase?.cliente?.telefone) ? (
                      <span className="ml-2 text-xs text-muted-foreground">{osBase?.cliente?.whatsapp || osBase?.cliente?.telefone}</span>
                    ) : null}
                  </div>
                ) : form.clienteModo === "existente" ? (
                  form.clienteExistente ? (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-foreground">{form.clienteExistente.nome}</p>
                        {form.clienteExistente.telefone ? (
                          <p className="text-xs text-muted-foreground">{form.clienteExistente.telefone}</p>
                        ) : (
                          <p className="text-xs text-warning">Sem telefone cadastrado — WhatsApp manual/API precisará do número.</p>
                        )}
                      </div>
                      <ButtonV3 variant="outline" className="h-7 px-2.5 text-xs" onClick={() => setForm((f) => ({ ...f, clienteExistente: null }))}>
                        Trocar
                      </ButtonV3>
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
                        <input
                          value={buscaCliente}
                          onChange={(e) => setBuscaCliente(e.target.value)}
                          placeholder="Buscar cliente por nome ou WhatsApp…"
                          className={cn(inputCls, "pl-9")}
                        />
                      </div>
                      {loadingClientes ? (
                        <p className="px-1 text-xs text-muted-foreground">Carregando clientes…</p>
                      ) : clientesFiltrados.length > 0 ? (
                        <div className="max-h-36 overflow-y-auto rounded-lg border border-border bg-card">
                          {clientesFiltrados.map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() => {
                                setForm((f) => ({ ...f, clienteExistente: c }));
                                setBuscaCliente("");
                              }}
                              className="flex w-full items-center justify-between gap-2 border-b border-border/60 px-3 py-2 text-left text-xs last:border-b-0 hover:bg-primary/5"
                            >
                              <span className="truncate font-semibold text-foreground">{c.nome}</span>
                              <span className="shrink-0 text-muted-foreground">{c.telefone || "Sem telefone"}</span>
                            </button>
                          ))}
                        </div>
                      ) : (
                        <p className="px-1 text-xs text-muted-foreground">
                          Nenhum cliente encontrado.{" "}
                          <button
                            type="button"
                            className="font-semibold text-primary underline"
                            onClick={() => setForm((f) => ({ ...f, clienteModo: "novo", clienteNovoNome: buscaCliente.trim() }))}
                          >
                            Cadastrar “{buscaCliente.trim() || "novo cliente"}”
                          </button>
                        </p>
                      )}
                    </div>
                  )
                ) : (
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <div>
                      <label htmlFor="orc-cli-nome" className="mb-1 block text-xs font-medium text-muted-foreground">
                        Nome *
                      </label>
                      <input
                        id="orc-cli-nome"
                        value={form.clienteNovoNome}
                        onChange={(e) => setForm((f) => ({ ...f, clienteNovoNome: e.target.value }))}
                        placeholder="Ex.: Maria Silva"
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label htmlFor="orc-cli-tel" className="mb-1 block text-xs font-medium text-muted-foreground">
                        WhatsApp / Telefone *
                      </label>
                      <input
                        id="orc-cli-tel"
                        value={form.clienteNovoTelefone}
                        onChange={(e) => setForm((f) => ({ ...f, clienteNovoTelefone: e.target.value }))}
                        placeholder="(11) 99999-9999"
                        className={inputCls}
                      />
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <span className="mr-1 text-[11px] font-medium text-muted-foreground">Origem:</span>
                  {ORIGENS_ORCAMENTO_V3.map((o) => (
                    <button
                      key={o.value}
                      type="button"
                      onClick={() => setForm((f) => ({ ...f, origemAtendimento: o.value }))}
                      className={cn(
                        "rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors",
                        form.origemAtendimento === o.value
                          ? "border-primary bg-primary/10 text-primary"
                          : "border-border bg-card text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
              </section>

              {/* 2. APARELHO */}
              <section className="space-y-2.5 rounded-xl border border-border bg-background/50 p-3.5">
                <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  <Smartphone className="h-3.5 w-3.5 text-primary" aria-hidden />
                  2. Aparelho
                </h3>
                <div className="grid gap-2.5 sm:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
                  <div>
                    <label htmlFor="orc-ap-marca" className="mb-1 block text-xs font-medium text-muted-foreground">
                      Marca *
                    </label>
                    <input
                      id="orc-ap-marca"
                      value={form.aparelhoMarca}
                      onChange={(e) => setForm((f) => ({ ...f, aparelhoMarca: e.target.value }))}
                      placeholder="Ex.: Apple, Samsung, Motorola"
                      className={inputCls}
                    />
                  </div>
                  <div className="relative">
                    <label htmlFor="orc-ap-modelo" className="mb-1 block text-xs font-medium text-muted-foreground">
                      Modelo *
                    </label>
                    <input
                      id="orc-ap-modelo"
                      value={form.aparelhoModelo}
                      onFocus={() => setModeloSugeridoOpen(true)}
                      onBlur={() => window.setTimeout(() => setModeloSugeridoOpen(false), 180)}
                      onChange={(e) => {
                        setForm((f) => ({ ...f, aparelhoModelo: e.target.value }));
                        setModeloSugeridoOpen(true);
                      }}
                      placeholder="Ex.: iPhone 13, Galaxy A54"
                      className={inputCls}
                    />
                    {modeloSugeridoOpen && modelosSugeridos.length > 0 ? (
                      <div className="absolute inset-x-0 top-full z-20 mt-1 max-h-44 overflow-y-auto rounded-lg border border-border bg-card shadow-lg">
                        {modelosSugeridos.map((m, idx) => (
                          <button
                            key={`${m.brand}-${m.model}-${idx}`}
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                              setForm((f) => ({ ...f, aparelhoMarca: m.brand || f.aparelhoMarca, aparelhoModelo: m.model }));
                              setModeloSugeridoOpen(false);
                            }}
                            className="flex w-full items-center justify-between gap-2 border-b border-border/50 px-3 py-1.5 text-left text-xs last:border-b-0 hover:bg-primary/5"
                          >
                            <span className="font-semibold text-foreground">{m.model}</span>
                            <span className="text-muted-foreground">{m.brand}</span>
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </div>
                <div>
                  <label htmlFor="orc-defeito" className="mb-1 block text-xs font-medium text-muted-foreground">
                    O que o cliente relatou (opcional)
                  </label>
                  <input
                    id="orc-defeito"
                    value={form.defeitoRelatado}
                    onChange={(e) => setForm((f) => ({ ...f, defeitoRelatado: e.target.value }))}
                    placeholder="Ex.: Tela trincada após queda, touch falhando"
                    className={inputCls}
                  />
                </div>
              </section>

              {/* 3. SERVIÇOS E PEÇAS COMPLEMENTARES (SOMAM) */}
              <section className="space-y-3 rounded-xl border border-border bg-background/50 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      <ShieldCheck className="h-3.5 w-3.5 text-primary" aria-hidden />
                      3. Serviços e itens complementares
                    </h3>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      Itens desta seção somam entre si. A garantia legal (CDC) é respeitada automaticamente.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <ButtonV3 variant="outline" className="h-7 px-2.5 text-xs" onClick={addServicoLivre}>
                      <Plus className="h-3.5 w-3.5" aria-hidden /> Serviço
                    </ButtonV3>
                    <ButtonV3 variant="outline" className="h-7 px-2.5 text-xs" onClick={() => setProductPickerOpen(true)}>
                      <Package className="h-3.5 w-3.5" aria-hidden /> Peça estoque
                    </ButtonV3>
                  </div>
                </div>

                {/* Busca rápida no catálogo de serviços */}
                {servicosCatalogo.length > 0 ? (
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
                    <input
                      value={buscaServico}
                      onFocus={() => setCatalogoAberto(true)}
                      onBlur={() => window.setTimeout(() => setCatalogoAberto(false), 180)}
                      onChange={(e) => {
                        setBuscaServico(e.target.value);
                        setCatalogoAberto(true);
                      }}
                      placeholder="Adicionar rápido do catálogo de serviços…"
                      className={cn(inputCls, "pl-9 text-xs")}
                    />
                    {catalogoAberto && servicosFiltrados.length > 0 ? (
                      <div className="absolute inset-x-0 top-full z-20 mt-1 max-h-44 overflow-y-auto rounded-lg border border-border bg-card shadow-lg">
                        {servicosFiltrados.map((s) => (
                          <button
                            key={s.id}
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => addServicoCatalogo(s)}
                            className="flex w-full items-center justify-between gap-2 border-b border-border/50 px-3 py-2 text-left text-xs last:border-b-0 hover:bg-primary/5"
                          >
                            <span className="truncate font-semibold text-foreground">{s.nome}</span>
                            <span className="shrink-0 tabular-nums text-muted-foreground">
                              {s.preco > 0 ? formatBRL(s.preco) : "Orçar"}
                              {s.garantia > 0 ? ` · ${s.garantia}d` : ""}
                            </span>
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {/* Lista de serviços */}
                <div className="space-y-2.5">
                  {form.servicos.map((s, idx) => {
                    const natEfetiva = naturezaEfetivaGarantiaV3({
                      descricoes: [s.descricao],
                      modeloId: s.garantiaModeloId,
                      declarada: s.garantiaNaturezaV3,
                    });
                    const piso = natEfetiva ? pisoLegalNaturezaV3(natEfetiva) : null;
                    const chipsGarantia = chipsGarantiaLegaisV3(natEfetiva);
                    const exigeDeclararNatureza = !natEfetiva && s.descricao.trim().length > 0 && s.kindV3 === "cobrado";

                    return (
                      <div key={s.id} className="space-y-2 rounded-xl border border-border bg-card p-3">
                        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_130px_auto]">
                          <div>
                            <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                              Serviço {idx + 1} *
                            </label>
                            <input
                              value={s.descricao}
                              onChange={(e) => updateServico(s.id, (cur) => aplicarDescricaoComGarantiaV3(cur, e.target.value))}
                              placeholder="Ex.: Troca de tela, Troca de bateria"
                              className={inputCls}
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                              Valor (R$)
                            </label>
                            <MoneyInputBRL
                              value={s.kindV3 === "brinde" ? 0 : s.valor}
                              disabled={s.kindV3 === "brinde"}
                              emptyWhenZero
                              onChange={(v) => updateServico(s.id, (cur) => ({ ...cur, valor: v ?? 0 }))}
                              aria-label={`Valor do serviço ${idx + 1}`}
                            />
                          </div>
                          <div className="flex items-end gap-1">
                            <select
                              value={s.kindV3}
                              aria-label={`Tipo do serviço ${idx + 1}`}
                              onChange={(e) =>
                                updateServico(s.id, (cur) => ({
                                  ...cur,
                                  kindV3: e.target.value as "cobrado" | "brinde",
                                  valor: e.target.value === "brinde" ? 0 : cur.valor,
                                }))
                              }
                              className="h-[38px] rounded-lg border border-border bg-background px-2 text-xs text-foreground"
                            >
                              <option value="cobrado">Cobrado</option>
                              <option value="brinde">Brinde</option>
                            </select>
                            <button
                              type="button"
                              onClick={() => removeServico(s.id)}
                              aria-label={`Remover serviço ${idx + 1}`}
                              className="flex h-[38px] w-9 items-center justify-center rounded-lg border border-border text-muted-foreground hover:border-destructive/40 hover:text-destructive"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden />
                            </button>
                          </div>
                        </div>

                        {/* Garantia legal + prazo */}
                        {s.kindV3 === "cobrado" ? (
                          <div className="space-y-2 border-t border-border/60 pt-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-[11px] font-semibold text-foreground">Garantia (dias):</span>
                              {chipsGarantia.map((dias) => (
                                <button
                                  key={dias}
                                  type="button"
                                  onClick={() =>
                                    updateServico(s.id, (cur) => ({
                                      ...cur,
                                      garantiaDiasV3: dias,
                                      garantiaModeloId: cur.garantiaModeloId === GARANTIA_NAO_DEFINIDA_ID ? "personalizado" : cur.garantiaModeloId,
                                    }))
                                  }
                                  className={cn(
                                    "rounded-full border px-2 py-0.5 text-[11px] font-medium tabular-nums transition-colors",
                                    s.garantiaDiasV3 === dias
                                      ? "border-primary bg-primary text-primary-foreground"
                                      : "border-border bg-background text-muted-foreground hover:text-foreground",
                                  )}
                                >
                                  {dias}d{piso === dias ? " (legal)" : ""}
                                </button>
                              ))}
                              <input
                                type="number"
                                min={piso ?? 30}
                                value={s.garantiaDiasV3 || ""}
                                aria-label={`Dias de garantia do serviço ${idx + 1}`}
                                onChange={(e) =>
                                  updateServico(s.id, (cur) => ({
                                    ...cur,
                                    garantiaDiasV3: Math.max(0, Math.trunc(Number(e.target.value) || 0)),
                                    garantiaModeloId: cur.garantiaModeloId === GARANTIA_NAO_DEFINIDA_ID ? "personalizado" : cur.garantiaModeloId,
                                  }))
                                }
                                placeholder="dias"
                                className="h-6 w-16 rounded-md border border-border bg-background px-1.5 text-center text-xs tabular-nums"
                              />
                              {piso ? (
                                <span className="text-[10.5px] font-medium text-success">
                                  Piso legal CDC: {piso}d
                                </span>
                              ) : null}
                            </div>

                            {exigeDeclararNatureza ? (
                              <div className="flex flex-wrap items-center gap-1.5 rounded-lg bg-warning/10 px-2.5 py-1.5 text-[11px]">
                                <span className="font-medium text-foreground">Classifique o serviço para definir o piso legal:</span>
                                {(["duravel", "nao_duravel"] as NaturezaReparoV3[]).map((nat) => (
                                  <button
                                    key={nat}
                                    type="button"
                                    onClick={() =>
                                      updateServico(s.id, (cur) => ({
                                        ...cur,
                                        garantiaNaturezaV3: nat,
                                        garantiaModeloId: "personalizado",
                                        garantiaDiasV3: Math.max(cur.garantiaDiasV3, pisoLegalNaturezaV3(nat)),
                                      }))
                                    }
                                    className="rounded-md border border-border bg-card px-2 py-0.5 font-semibold text-foreground hover:border-primary"
                                  >
                                    {nat === "duravel" ? "Durável (90d)" : "Não durável (30d)"}
                                  </button>
                                ))}
                              </div>
                            ) : null}

                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-[11px] font-medium text-muted-foreground">Prazo:</span>
                              {PRAZO_CHIPS_ORCAMENTO_V3.map((pz) => (
                                <button
                                  key={pz}
                                  type="button"
                                  onClick={() => updateServico(s.id, (cur) => ({ ...cur, prazoTextoV3: pz }))}
                                  className={cn(
                                    "rounded-full border px-2 py-0.5 text-[10.5px] font-medium transition-colors",
                                    s.prazoTextoV3 === pz
                                      ? "border-primary bg-primary/10 text-primary"
                                      : "border-border bg-background text-muted-foreground hover:text-foreground",
                                  )}
                                >
                                  {pz}
                                </button>
                              ))}
                              <input
                                value={s.prazoTextoV3}
                                onChange={(e) => updateServico(s.id, (cur) => ({ ...cur, prazoTextoV3: e.target.value }))}
                                placeholder="Outro prazo…"
                                className="h-6 min-w-[110px] flex-1 rounded-md border border-border bg-background px-2 text-xs"
                              />
                            </div>
                          </div>
                        ) : null}

                        {podeVerCustos ? (
                          <div className="flex items-center justify-end gap-2 border-t border-dashed border-border/70 pt-2">
                            <span className="text-[11px] text-muted-foreground">Custo interno (privado):</span>
                            <MoneyInputBRL
                              value={s.custoV3 ?? null}
                              allowNull
                              className="h-7 w-28 text-xs"
                              aria-label={`Custo interno do serviço ${idx + 1}`}
                              onChange={(v) => updateServico(s.id, (cur) => ({ ...cur, custoV3: v ?? undefined }))}
                            />
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>

                {/* Lista de peças do estoque */}
                {form.pecas.length > 0 ? (
                  <div className="space-y-2 pt-1">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">Peças complementares</p>
                    {form.pecas.map((p) => (
                      <div key={p.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card p-2.5 text-xs">
                        <span className="min-w-[140px] flex-1 font-semibold text-foreground">{p.nome}</span>
                        <input
                          type="number"
                          min={1}
                          value={p.quantidade}
                          aria-label={`Quantidade de ${p.nome}`}
                          onChange={(e) =>
                            setForm((f) => ({
                              ...f,
                              pecas: f.pecas.map((x) => (x.id === p.id ? { ...x, quantidade: Math.max(1, Math.trunc(Number(e.target.value) || 1)) } : x)),
                            }))
                          }
                          className="h-8 w-14 rounded-md border border-border bg-background px-2 text-center tabular-nums"
                        />
                        <MoneyInputBRL
                          value={p.kindV3 === "brinde" ? 0 : p.valorUnitario}
                          disabled={p.kindV3 === "brinde"}
                          className="h-8 w-28 text-xs"
                          onChange={(v) =>
                            setForm((f) => ({
                              ...f,
                              pecas: f.pecas.map((x) => (x.id === p.id ? { ...x, valorUnitario: v ?? 0 } : x)),
                            }))
                          }
                        />
                        <button
                          type="button"
                          onClick={() => setForm((f) => ({ ...f, pecas: f.pecas.filter((x) => x.id !== p.id) }))}
                          aria-label={`Remover peça ${p.nome}`}
                          className="flex h-8 w-8 items-center justify-center rounded-md border border-border text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden />
                        </button>
                      </div>
                    ))}
                  </div>
                ) : null}
              </section>

              {/* 4. OPÇÕES ALTERNATIVAS (OPCIONAL — NUNCA SOMAM ENTRE SI) */}
              <section className="space-y-2.5 rounded-xl border border-dashed border-primary/35 bg-primary/[0.02] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-foreground">
                      <Layers className="h-3.5 w-3.5 text-primary" aria-hidden />
                      Opções para o cliente escolher (opcional)
                    </h3>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      Ex.: Tela Incell vs OLED vs Original. Alternativas <strong>não somam</strong> entre si — o cliente escolhe 1.
                    </p>
                  </div>
                  <ButtonV3 variant="outline" className="h-7 px-2.5 text-xs" onClick={addGrupo}>
                    <Plus className="h-3.5 w-3.5" aria-hidden /> Oferecer opções
                  </ButtonV3>
                </div>

                {form.grupos.map((g) => (
                  <div key={g.id} className="space-y-2.5 rounded-xl border border-border bg-card p-3">
                    <div className="flex items-center gap-2">
                      <input
                        value={g.rotulo}
                        onChange={(e) => updateGrupo(g.id, (cur) => ({ ...cur, rotulo: e.target.value }))}
                        placeholder="Ex.: Escolha a qualidade da tela"
                        className={cn(inputCls, "font-semibold")}
                      />
                      <ButtonV3
                        variant="outline"
                        className="h-9 shrink-0 px-2.5 text-xs"
                        disabled={g.variantes.length >= MAX_LINHAS_POR_GRUPO_V3}
                        onClick={() => updateGrupo(g.id, (cur) => ({ ...cur, variantes: [...cur.variantes, novaVarianteDiretaV3()] }))}
                      >
                        + Opção ({g.variantes.length}/{MAX_LINHAS_POR_GRUPO_V3})
                      </ButtonV3>
                      <button
                        type="button"
                        onClick={() => removeGrupo(g.id)}
                        aria-label={`Remover grupo ${g.rotulo}`}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border text-muted-foreground hover:text-destructive"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden />
                      </button>
                    </div>

                    <div className="space-y-2">
                      {g.variantes.map((v, vi) => (
                        <VarianteRow
                          key={v.id}
                          index={vi}
                          grupoRotulo={g.rotulo}
                          variante={v}
                          podeVerCustos={podeVerCustos}
                          canRemove={g.variantes.length > 2}
                          onChange={(next) =>
                            updateGrupo(g.id, (cur) => ({
                              ...cur,
                              variantes: cur.variantes.map((x) => (x.id === v.id ? next : x)),
                            }))
                          }
                          onRemove={() =>
                            updateGrupo(g.id, (cur) => ({
                              ...cur,
                              variantes: cur.variantes.filter((x) => x.id !== v.id),
                            }))
                          }
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </section>

              {/* 5. CONDIÇÕES E OBSERVAÇÕES */}
              <section className="space-y-3 rounded-xl border border-border bg-background/50 p-3.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  4. Condições comerciais
                </h3>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-muted-foreground">
                      Validade da proposta {validadeBloqueada ? "(já definida)" : ""}
                    </label>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {VALIDADE_CHIPS_DIAS_V3.map((dias) => (
                        <button
                          key={dias}
                          type="button"
                          disabled={validadeBloqueada}
                          onClick={() => setForm((f) => ({ ...f, validadeDias: dias }))}
                          className={cn(
                            "rounded-full border px-2.5 py-1 text-xs font-medium tabular-nums transition-colors disabled:opacity-50",
                            form.validadeDias === dias
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border bg-card text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {dias} dias
                        </button>
                      ))}
                      <input
                        type="number"
                        min={1}
                        max={90}
                        disabled={validadeBloqueada}
                        value={form.validadeDias}
                        onChange={(e) => setForm((f) => ({ ...f, validadeDias: Math.max(1, Math.min(90, Math.trunc(Number(e.target.value) || 7))) }))}
                        className="h-7 w-16 rounded-md border border-border bg-background px-2 text-center text-xs tabular-nums disabled:opacity-50"
                      />
                    </div>
                    {validadeBloqueada ? (
                      <p className="mt-1 text-[11px] text-muted-foreground">
                        Para alterar uma validade já gravada, use “Corrigir datas” na ficha.
                      </p>
                    ) : null}
                  </div>
                  <div>
                    <label htmlFor="orc-desconto" className="mb-1 block text-xs font-medium text-muted-foreground">
                      Desconto geral (R$)
                    </label>
                    <MoneyInputBRL
                      id="orc-desconto"
                      value={form.desconto}
                      emptyWhenZero
                      onChange={(v) => setForm((f) => ({ ...f, desconto: v ?? 0 }))}
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="orc-obs-cli" className="mb-1 block text-xs font-medium text-muted-foreground">
                    Observação para o cliente (ex.: parcelamento, entrega)
                  </label>
                  <textarea
                    id="orc-obs-cli"
                    rows={2}
                    value={form.observacaoCliente}
                    onChange={(e) => setForm((f) => ({ ...f, observacaoCliente: e.target.value }))}
                    placeholder="Ex.: Parcelamos em até 3x sem juros no cartão."
                    className={inputCls}
                  />
                </div>

                {podeVerCustos ? (
                  <div>
                    <button
                      type="button"
                      onClick={() => setObsInternaOpen((o) => !o)}
                      className="flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
                    >
                      {obsInternaOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                      Observação interna (nunca aparece para o cliente)
                    </button>
                    {obsInternaOpen ? (
                      <textarea
                        rows={2}
                        value={form.observacaoInterna}
                        onChange={(e) => setForm((f) => ({ ...f, observacaoInterna: e.target.value }))}
                        placeholder="Anotação privada da equipe (fornecedor, margem, alerta)…"
                        className={cn(inputCls, "mt-1.5 bg-muted/40")}
                      />
                    ) : null}
                  </div>
                ) : null}
              </section>
            </div>
          </div>

          {/* Coluna direita: prévia ao vivo do cliente */}
          <aside className={cn("flex min-h-0 flex-col border-l border-border bg-muted/25", abaMobile === "form" && "hidden lg:flex")}>
            <div className="flex flex-none items-center justify-between border-b border-border bg-card px-4 py-2.5">
              <div className="min-w-0">
                <p className="text-xs font-bold text-foreground">Prévia ao vivo do cliente</p>
                <p className="text-[10.5px] text-muted-foreground">Sem custos, margens ou notas internas</p>
              </div>
              <ButtonV3 variant="outline" className="h-7 px-2.5 text-xs" onClick={() => void copiarPrevia()}>
                {copiadoPrevia ? <Check className="h-3.5 w-3.5 text-success" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
                {copiadoPrevia ? "Copiado" : "Copiar"}
              </ButtonV3>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-3.5">
              <div className="rounded-2xl border border-border bg-card p-3.5 shadow-sm">
                <pre className="whitespace-pre-wrap break-words font-sans text-[12.5px] leading-relaxed text-foreground">
                  {mensagemPrevia}
                </pre>
              </div>
            </div>

            <div className="flex-none border-t border-border bg-card px-4 py-3">
              {totais.faixa ? (
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs font-medium text-muted-foreground">Faixa ao cliente</span>
                  <span className="text-sm font-bold tabular-nums text-foreground">
                    {formatBRL(totais.faixa.min)} a {formatBRL(totais.faixa.max)}
                  </span>
                </div>
              ) : (
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs font-medium text-muted-foreground">Total ao cliente</span>
                  <span className="text-base font-bold tabular-nums text-foreground">{formatBRL(totais.total)}</span>
                </div>
              )}
              {podeVerCustos && totais.custo > 0 ? (
                <p className="mt-1 text-[11px] tabular-nums text-muted-foreground">
                  Interno: custo {formatBRL(totais.custo)} · lucro {formatBRL(totais.lucro)}
                </p>
              ) : null}
            </div>
          </aside>
        </div>

        {/* ── Rodapé ────────────────────────────────────────────────────── */}
        <footer className="flex flex-none flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/20 px-4 py-3 sm:px-5">
          <div className="text-xs text-muted-foreground">
            {totais.faixa ? (
              <span>Alternativas não somam: <strong className="tabular-nums text-foreground">{formatBRL(totais.faixa.min)} – {formatBRL(totais.faixa.max)}</strong></span>
            ) : (
              <span>Total: <strong className="tabular-nums text-foreground">{formatBRL(totais.total)}</strong></span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ButtonV3 variant="outline" onClick={onClose} disabled={busy}>
              Cancelar
            </ButtonV3>
            <ButtonV3 variant="primary" onClick={() => void salvar()} disabled={busy || !storeId}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Check className="h-4 w-4" aria-hidden />}
              {busy
                ? "Salvando…"
                : editando
                  ? orcJaEnviado
                    ? "Salvar nova versão"
                    : "Salvar alterações"
                  : "Salvar e abrir envio"}
            </ButtonV3>
          </div>
        </footer>

        <ProductPickerV3
          open={productPickerOpen}
          storeId={storeId}
          onSelect={onSelectProduto}
          onClose={() => setProductPickerOpen(false)}
          titulo="Adicionar peça complementar do estoque"
        />
      </div>
    </div>
  );
}

function VarianteRow({
  index,
  grupoRotulo,
  variante,
  podeVerCustos,
  canRemove,
  onChange,
  onRemove,
}: {
  index: number;
  grupoRotulo: string;
  variante: OrcamentoDiretoVarianteFormV3;
  podeVerCustos: boolean;
  canRemove: boolean;
  onChange: (next: OrcamentoDiretoVarianteFormV3) => void;
  onRemove: () => void;
}) {
  const nat = naturezaEfetivaGarantiaV3({
    descricoes: [grupoRotulo, variante.rotulo, variante.descricaoCurta],
    modeloId: variante.garantiaModeloId,
    declarada: variante.garantiaNaturezaV3,
  });
  const piso = pisoLegalNaturezaV3(nat ?? "duravel");

  return (
    <div className="space-y-2 rounded-lg border border-border/80 bg-background/60 p-2.5">
      <div className="grid gap-2 sm:grid-cols-[minmax(0,1.2fr)_110px_90px_auto]">
        <input
          value={variante.rotulo}
          onChange={(e) => onChange({ ...variante, rotulo: e.target.value })}
          placeholder={`Opção ${index + 1} (ex.: Tela Original)`}
          className={cn(inputCls, "py-1.5 text-xs font-semibold")}
        />
        <MoneyInputBRL
          value={variante.valor}
          emptyWhenZero
          className="h-8 text-xs"
          aria-label={`Valor da opção ${index + 1}`}
          onChange={(v) => onChange({ ...variante, valor: v ?? 0 })}
        />
        <input
          type="number"
          min={piso}
          value={variante.garantiaDias || ""}
          aria-label={`Garantia em dias da opção ${index + 1}`}
          onChange={(e) => onChange({ ...variante, garantiaDias: Math.max(0, Math.trunc(Number(e.target.value) || 0)) })}
          placeholder={`${piso}d`}
          title={`Garantia (mínimo legal ${piso} dias)`}
          className="h-8 rounded-lg border border-border bg-background px-2 text-center text-xs tabular-nums"
        />
        <button
          type="button"
          onClick={onRemove}
          disabled={!canRemove}
          aria-label={`Remover opção ${index + 1}`}
          className="flex h-8 w-8 items-center justify-center rounded-lg border border-border text-muted-foreground hover:text-destructive disabled:opacity-35"
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden />
        </button>
      </div>

      <div className="grid gap-2 sm:grid-cols-[minmax(0,1.2fr)_120px_110px]">
        <input
          value={variante.descricaoCurta}
          onChange={(e) => onChange({ ...variante, descricaoCurta: e.target.value })}
          placeholder="Diferencial (ex.: brilho original, touch 120Hz)"
          className="h-7 rounded-md border border-border bg-background px-2 text-[11.5px]"
        />
        <input
          value={variante.prazoTexto}
          onChange={(e) => onChange({ ...variante, prazoTexto: e.target.value })}
          placeholder="Prazo (ex.: 2h)"
          className="h-7 rounded-md border border-border bg-background px-2 text-[11.5px]"
        />
        <input
          value={variante.badge}
          onChange={(e) => onChange({ ...variante, badge: e.target.value })}
          placeholder="Selo (ex.: Popular)"
          className="h-7 rounded-md border border-border bg-background px-2 text-[11.5px]"
        />
      </div>

      {podeVerCustos ? (
        <div className="flex items-center justify-end gap-2">
          <span className="text-[10.5px] text-muted-foreground">Custo interno:</span>
          <MoneyInputBRL
            value={variante.custoV3 ?? null}
            allowNull
            className="h-6 w-24 text-[11px]"
            onChange={(v) => onChange({ ...variante, custoV3: v ?? undefined })}
          />
        </div>
      ) : null}
    </div>
  );
}
