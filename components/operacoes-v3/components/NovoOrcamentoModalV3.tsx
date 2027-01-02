"use client";

// ============================================================================
// Operações V3 — GOAL OMNI-ORCAMENTO-RAPIDO-UX-CORRECAO-002
// Modal dedicado e enxuto de ORÇAMENTO (criar · editar · duplicar).
// ----------------------------------------------------------------------------
// Estrutura definitiva: SERVIÇO → OPÇÕES DO SERVIÇO.
// • Cada serviço fica em UM ÚNICO cartão com dois modos:
//   - "Preço único" (padrão — 1 opção vinculada ao serviço);
//   - "Oferecer alternativas" (2 a 4 opções — cliente escolhe 1).
// • Selecionar um serviço do catálogo funciona APENAS como identificação
//   (valor inicial = R$ 0,00, nunca gera cobrança automática nem duplicada).
// • Trocar entre "Preço único" e "Oferecer alternativas" reaproveita os dados
//   sem deixar cobrança fixa duplicada.
// • Mão de obra separada / peças avulsas do estoque, custos internos,
//   diferenciais/selos, desconto geral e nota interna ficam RECOLHIDOS por
//   padrão para manter a tela limpa e rápida.
// • Garantia legal CDC irredutível: ZERO opção "Sem garantia" / 0 dias.
// • Lucro bruto estimado exibido POR OPÇÃO (apenas `operacoes.verCustos`),
//   sinalizando custos não preenchidos — nunca um lucro único enganoso antes
//   da escolha do cliente.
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
  Percent,
  Plus,
  Search,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  User,
  UserPlus,
  Wallet,
  Wrench,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { listClientes } from "@/api/clientes";
import type { OrdemServico } from "@/types/os";
import { useLojaAtiva } from "@/lib/loja-ativa";
import {
  alternarModoServicoBlocoV3,
  aplicarDescricaoComGarantiaV3,
  aplicarNomeServicoBlocoV3,
  calcularResumoInternoOrcamentoDiretoV3,
  chipsGarantiaLegaisV3,
  formFromOrcamentoV3,
  formToOrcamentoDiretoInputV3,
  montarPreviaClienteOrcamentoDiretoV3,
  novaOpcaoServicoDiretoV3,
  novoServicoBlocoDiretoV3,
  novoServicoItemDiretoV3,
  orcamentoDiretoFormVazioV3,
  ORIGENS_ORCAMENTO_V3,
  PRAZO_CHIPS_ORCAMENTO_V3,
  previaTotaisOrcamentoDiretoV3,
  uidOrcamentoV3,
  VALIDADE_CHIPS_DIAS_V3,
  validarOrcamentoDiretoFormV3,
  type OrcamentoDiretoFormV3,
  type OrcamentoDiretoOpcaoFormV3,
  type OrcamentoDiretoServicoBlocoFormV3,
  type OrcamentoDiretoServicoItemFormV3,
} from "@/lib/operacoes-v3/orcamento-direto-model";
import { useStoreSettings } from "@/lib/store-settings-provider";
import { atualizarOrcamentoDiretoV3ComResultado, criarOrcamentoDiretoV3ComResultado } from "@/lib/operacoes-v3/acoes-tela-resultado-actions";
import { montarMensagemOrcamentoDiretoV3 } from "@/lib/operacoes-v3/orcamento-mensagem-v3";
import {
  GARANTIA_NAO_DEFINIDA_ID,
  naturezaEfetivaGarantiaV3,
  pisoLegalNaturezaV3,
  type NaturezaReparoV3,
} from "@/lib/operacoes-v3/garantia-padrao-model";
import { MAX_LINHAS_POR_GRUPO_V3, orcamentoRealV3, validadeConfiguradaDiasV3 } from "@/lib/operacoes-v3/orcamento-model";
import type { ProdutoCatalogoV3 } from "@/lib/operacoes-v3/produto-link";
import { mensagemErroCadastro } from "@/lib/cadastros/nome-cadastro";
import { useOperacoesV3 } from "../context/OperacoesV3Context";
import { formatBRL } from "../lib/format";
import { valorOuErroV3 } from "../lib/resultado";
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
  const { pdvParams } = useStoreSettings();

  const [form, setForm] = useState<OrcamentoDiretoFormV3>(() =>
    osBase && (modo === "editar" || modo === "duplicar")
      ? formFromOrcamentoV3(osBase, { podeVerCustos, modo })
      : orcamentoDiretoFormVazioV3(undefined, validadeConfiguradaDiasV3(pdvParams.validadeOrcamentoDias)),
  );
  const [abaMobile, setAbaMobile] = useState<"form" | "previa">("form");
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [productPickerOpen, setProductPickerOpen] = useState(false);
  const [copiadoPrevia, setCopiadoPrevia] = useState(false);

  // Controles recolhidos por padrão (auto-abrem apenas se já existirem dados na edição)
  const [custosAbertosPorBloco, setCustosAbertosPorBloco] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    for (const b of form.blocos) {
      if (b.opcoes.some((o) => typeof o.custoV3 === "number" && o.custoV3 >= 0)) {
        init[b.id] = true;
      }
    }
    return init;
  });
  const [avancadosAbertosPorBloco, setAvancadosAbertosPorBloco] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    for (const b of form.blocos) {
      if (b.opcoes.some((o) => o.descricaoCurta.trim() || o.badge.trim() || o.kindV3 === "brinde" || (o.desconto ?? 0) > 0)) {
        init[b.id] = true;
      }
    }
    return init;
  });
  const [separadosOpen, setSeparadosOpen] = useState(() => form.pecas.length > 0 || form.extrasSeparados.length > 0);
  const [descontoOpen, setDescontoOpen] = useState(() => form.desconto > 0);
  const [obsInternaOpen, setObsInternaOpen] = useState(() => Boolean(form.observacaoInterna.trim()));

  // Busca de clientes reais da loja
  const [buscaCliente, setBuscaCliente] = useState("");
  const [clientesLista, setClientesLista] = useState<ClienteOpcao[]>([]);
  const [loadingClientes, setLoadingClientes] = useState(false);

  // Catálogo rápido de serviços da loja (somente identificação — zero cobrança automática)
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

  // Carrega catálogo de serviços da loja (somente identificação + garantia/tempo)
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
          list
            .map((s: Record<string, unknown>) => ({
              id: String(s.id ?? ""),
              nome: String(s.nome ?? s.descricao ?? ""),
              garantia: Number(s.garantia ?? s.garantiaDias ?? 0) || 0,
              tempo: typeof s.tempo === "string" ? s.tempo : undefined,
            }))
            .filter((s: CatalogoServico) => s.nome),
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
            const model =
              brand && canonical.toLowerCase().startsWith(brand.toLowerCase())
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
  const resumoInterno = useMemo(
    () => (podeVerCustos ? calcularResumoInternoOrcamentoDiretoV3(form) : null),
    [form, podeVerCustos],
  );
  const previaView = useMemo(
    () => montarPreviaClienteOrcamentoDiretoV3(form, empresaInput, editando ? osBase?.codigo || "ORC" : "PRÉVIA"),
    [form, empresaInput, editando, osBase?.codigo],
  );
  const temItensNaPrevia = previaView.itensFixosVisiveis.length > 0 || previaView.grupos.length > 0;
  const mensagemPrevia = useMemo(() => montarMensagemOrcamentoDiretoV3(previaView), [previaView]);

  // Handlers de cartões unificados SERVIÇO → OPÇÕES DO SERVIÇO
  const addServicoCatalogo = (s: CatalogoServico) => {
    // REGRA DEFINITIVA: catálogo serve APENAS como identificação do serviço (valor = 0).
    // Os valores são informados exclusivamente nas opções vinculadas ao serviço.
    const novo = novoServicoBlocoDiretoV3({
      nome: s.nome,
      catalogoServicoId: s.id,
      garantiaCatalogoDias: s.garantia,
      prazoPadrao: s.tempo ?? "",
    });
    setForm((f) => {
      const primeiro = f.blocos[0];
      const vazioInicial =
        f.blocos.length === 1 &&
        primeiro &&
        !primeiro.nome.trim() &&
        primeiro.opcoes.every((o) => !o.rotulo.trim() && o.valor === 0);
      return { ...f, blocos: vazioInicial ? [novo] : [...f.blocos, novo] };
    });
    setBuscaServico("");
    setCatalogoAberto(false);
  };

  const addServicoBloco = () => {
    setForm((f) => ({ ...f, blocos: [...f.blocos, novoServicoBlocoDiretoV3()] }));
  };

  const updateBloco = (
    blocoId: string,
    fn: (bloco: OrcamentoDiretoServicoBlocoFormV3) => OrcamentoDiretoServicoBlocoFormV3,
  ) => {
    setForm((f) => ({ ...f, blocos: f.blocos.map((b) => (b.id === blocoId ? fn(b) : b)) }));
  };

  const updateOpcao = (
    blocoId: string,
    opcaoId: string,
    fn: (op: OrcamentoDiretoOpcaoFormV3) => OrcamentoDiretoOpcaoFormV3,
  ) => {
    updateBloco(blocoId, (b) => ({
      ...b,
      opcoes: b.opcoes.map((o) => (o.id === opcaoId ? fn(o) : o)),
    }));
  };

  const removeBloco = (blocoId: string) => {
    setForm((f) => {
      const restantes = f.blocos.filter((b) => b.id !== blocoId);
      return { ...f, blocos: restantes.length > 0 ? restantes : [novoServicoBlocoDiretoV3()] };
    });
  };

  // Mão de obra separada e peças do estoque (seção opcional recolhida)
  const onSelectProduto = (produto: ProdutoCatalogoV3) => {
    setSeparadosOpen(true);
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

  const addExtraSeparado = () => {
    setSeparadosOpen(true);
    setForm((f) => ({
      ...f,
      extrasSeparados: [...f.extrasSeparados, novoServicoItemDiretoV3({ descricao: "Mão de obra" })],
    }));
  };

  const updateExtraSeparado = (
    id: string,
    fn: (item: OrcamentoDiretoServicoItemFormV3) => OrcamentoDiretoServicoItemFormV3,
  ) => {
    setForm((f) => ({ ...f, extrasSeparados: f.extrasSeparados.map((s) => (s.id === id ? fn(s) : s)) }));
  };

  const removeExtraSeparado = (id: string) => {
    setForm((f) => ({ ...f, extrasSeparados: f.extrasSeparados.filter((s) => s.id !== id) }));
  };

  const copiarPrevia = async () => {
    if (!temItensNaPrevia) return;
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
    const invalido = validarOrcamentoDiretoFormV3(form, { modo: editando ? "editar" : "criar" });
    if (invalido) {
      setErro(invalido);
      setAbaMobile("form");
      return;
    }
    const input = formToOrcamentoDiretoInputV3(form);
    setErro(null);
    setBusy(true);
    try {
      if (editando && osBase) {
        const res = valorOuErroV3(await atualizarOrcamentoDiretoV3ComResultado(storeId, osBase.id, input));
        onSaved(osBase.id, "editar", res.os);
      } else {
        const res = valorOuErroV3(await criarOrcamentoDiretoV3ComResultado(storeId, input));
        onSaved(res.osId, modo, res.os);
      }
    } catch (e) {
      setErro(mensagemErroCadastro(e, "Não foi possível salvar o orçamento."));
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
      <button
        type="button"
        aria-label="Fechar"
        tabIndex={-1}
        className="absolute inset-0 bg-foreground/45 backdrop-blur-sm"
        onClick={() => !busy && onClose()}
      />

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
                : "Cadastre cada serviço em um cartão com preço único ou alternativas. IMEI, senha e checklist ficam para quando virar OS."}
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
        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[minmax(0,1fr)_380px]">
          {/* Coluna esquerda: formulário enxuto */}
          <div className={cn("min-h-0 overflow-y-auto px-4 py-4 sm:px-5", abaMobile === "previa" && "hidden lg:block")}>
            <div className="space-y-4">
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
                    {osBase?.cliente?.whatsapp || osBase?.cliente?.telefone ? (
                      <span className="ml-2 text-xs text-muted-foreground">
                        {osBase?.cliente?.whatsapp || osBase?.cliente?.telefone}
                      </span>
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
                          <p className="text-xs text-warning">
                            Sem telefone cadastrado — WhatsApp manual/API precisará do número.
                          </p>
                        )}
                      </div>
                      <ButtonV3
                        variant="outline"
                        className="h-7 px-2.5 text-xs"
                        onClick={() => setForm((f) => ({ ...f, clienteExistente: null }))}
                      >
                        Trocar
                      </ButtonV3>
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <div className="relative">
                        <Search
                          className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                          aria-hidden
                        />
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
                            onClick={() =>
                              setForm((f) => ({ ...f, clienteModo: "novo", clienteNovoNome: buscaCliente.trim() }))
                            }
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
                      placeholder="Ex.: iPhone 15, Galaxy A54"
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
                              setForm((f) => ({
                                ...f,
                                aparelhoMarca: m.brand || f.aparelhoMarca,
                                aparelhoModelo: m.model,
                              }));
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
                    placeholder="Ex.: Tela trincada após queda, bateria descarregando rápido"
                    className={inputCls}
                  />
                </div>
              </section>

              {/* 3. SERVIÇOS DO ORÇAMENTO (ESTRUTURA DEFINITIVA: SERVIÇO → OPÇÕES DO SERVIÇO) */}
              <section className="space-y-3 rounded-xl border border-border bg-background/50 p-3.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                      <ShieldCheck className="h-3.5 w-3.5 text-primary" aria-hidden />
                      3. Serviços do orçamento
                    </h3>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      Cada serviço é independente e soma apenas 1 opção escolhida. Informe o <strong>preço final</strong> (com mão de obra) nas opções abaixo.
                    </p>
                  </div>
                  <ButtonV3 variant="outline" className="h-7 px-2.5 text-xs" onClick={addServicoBloco}>
                    <Plus className="h-3.5 w-3.5" aria-hidden /> Adicionar serviço
                  </ButtonV3>
                </div>

                {/* Busca rápida no catálogo de serviços — identificação apenas, ZERO cobrança automática */}
                {servicosCatalogo.length > 0 ? (
                  <div className="relative">
                    <Search
                      className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
                      aria-hidden
                    />
                    <input
                      value={buscaServico}
                      onFocus={() => setCatalogoAberto(true)}
                      onBlur={() => window.setTimeout(() => setCatalogoAberto(false), 180)}
                      onChange={(e) => {
                        setBuscaServico(e.target.value);
                        setCatalogoAberto(true);
                      }}
                      placeholder="Buscar serviço no catálogo (só identifica — preço definido nas opções)…"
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
                            <span className="shrink-0 text-[11px] text-muted-foreground">
                              {s.garantia > 0 ? `Garantia ${s.garantia}d · ` : ""}
                              Definir preço nas opções
                            </span>
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {/* Cartões SERVIÇO → OPÇÕES DO SERVIÇO */}
                <div className="space-y-3">
                  {form.blocos.map((bloco, blocoIdx) => {
                    const natEfetiva = naturezaEfetivaGarantiaV3({
                      descricoes: [bloco.nome, ...bloco.opcoes.map((o) => o.rotulo)],
                      modeloId: bloco.garantiaModeloId,
                      declarada: bloco.garantiaNaturezaV3,
                    });
                    const piso = natEfetiva ? pisoLegalNaturezaV3(natEfetiva) : 90;
                    const chipsGarantia = chipsGarantiaLegaisV3(natEfetiva);
                    const exigeDeclararNatureza = !natEfetiva && bloco.nome.trim().length > 0;
                    const custosAberto = Boolean(custosAbertosPorBloco[bloco.id]);
                    const avancadoAberto = Boolean(avancadosAbertosPorBloco[bloco.id]);
                    const semCustoNoBloco = bloco.opcoes.filter(
                      (o) =>
                        (o.kindV3 === "brinde" || o.valor > 0) &&
                        !(typeof o.custoV3 === "number" && o.custoV3 >= 0),
                    ).length;

                    return (
                      <div
                        key={bloco.id}
                        data-testid={`servico-bloco-${blocoIdx}`}
                        className="space-y-3 rounded-xl border border-border bg-card p-3.5 shadow-xs"
                      >
                        {/* Cabeçalho do cartão: identificação + seletor Preço único / Alternativas */}
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/70 pb-2.5">
                          <span className="inline-flex items-center gap-1.5 text-xs font-bold text-foreground">
                            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary/10 text-[11px] font-bold text-primary">
                              {blocoIdx + 1}
                            </span>
                            Serviço {blocoIdx + 1}
                          </span>

                          <div className="flex flex-wrap items-center gap-1.5">
                            <div
                              role="group"
                              aria-label={`Modo de precificação do serviço ${blocoIdx + 1}`}
                              className="inline-flex rounded-lg bg-muted p-0.5 text-[11px] font-semibold"
                            >
                              <button
                                type="button"
                                onClick={() => {
                                  if (bloco.modo === "alternativas" && bloco.opcoes.length > 1) {
                                    const manter = bloco.opcoes.find((o) => o.selecionadaV3) ?? bloco.opcoes[0];
                                    if (!window.confirm(`Trocar para preço único? Será mantida a opção "${manter?.rotulo.trim() || "Opção 1"}". As outras alternativas serão descartadas.`)) return;
                                  }
                                  updateBloco(bloco.id, (cur) => alternarModoServicoBlocoV3(cur, "unico"));
                                }}
                                className={cn(
                                  "rounded-md px-2.5 py-1 transition-colors",
                                  bloco.modo === "unico"
                                    ? "bg-card text-foreground shadow-sm"
                                    : "text-muted-foreground hover:text-foreground",
                                )}
                              >
                                Preço único
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  updateBloco(bloco.id, (cur) => alternarModoServicoBlocoV3(cur, "alternativas"))
                                }
                                className={cn(
                                  "inline-flex items-center gap-1 rounded-md px-2.5 py-1 transition-colors",
                                  bloco.modo === "alternativas"
                                    ? "bg-card text-primary shadow-sm"
                                    : "text-muted-foreground hover:text-foreground",
                                )}
                              >
                                <Layers className="h-3 w-3" aria-hidden />
                                Oferecer alternativas
                              </button>
                            </div>

                            {form.blocos.length > 1 ? (
                              <button
                                type="button"
                                onClick={() => removeBloco(bloco.id)}
                                aria-label={`Remover serviço ${blocoIdx + 1}`}
                                className="flex h-7 w-7 items-center justify-center rounded-lg border border-border text-muted-foreground hover:border-destructive/40 hover:text-destructive"
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden />
                              </button>
                            ) : null}
                          </div>
                        </div>

                        {/* Nome do serviço (identificação apenas — sem campo de preço aqui!) */}
                        <div>
                          <label
                            htmlFor={`orc-bloco-nome-${bloco.id}`}
                            className="mb-1 block text-xs font-medium text-muted-foreground"
                          >
                            Nome do serviço *
                          </label>
                          <input
                            id={`orc-bloco-nome-${bloco.id}`}
                            value={bloco.nome}
                            onChange={(e) => updateBloco(bloco.id, (cur) => aplicarNomeServicoBlocoV3(cur, e.target.value))}
                            placeholder="Ex.: Troca de tela, Troca de bateria, Limpeza de conector"
                            className={inputCls}
                          />
                        </div>

                        {exigeDeclararNatureza ? (
                          <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-warning/35 bg-warning/10 px-2.5 py-1.5 text-[11px]">
                            <span className="font-semibold text-foreground">Classifique a garantia legal (CDC):</span>
                            {(
                              [
                                { id: "duravel" as NaturezaReparoV3, label: "Reparo / peça durável (mín. 90d)" },
                                { id: "nao_duravel" as NaturezaReparoV3, label: "Serviço não durável (mín. 30d)" },
                              ] as const
                            ).map((n) => (
                              <button
                                key={n.id}
                                type="button"
                                onClick={() =>
                                  updateBloco(bloco.id, (cur) => {
                                    const pisoNovo = pisoLegalNaturezaV3(n.id);
                                    return {
                                      ...cur,
                                      garantiaNaturezaV3: n.id,
                                      garantiaModeloId:
                                        cur.garantiaModeloId === GARANTIA_NAO_DEFINIDA_ID
                                          ? "personalizado"
                                          : cur.garantiaModeloId,
                                      opcoes: cur.opcoes.map((o) => ({
                                        ...o,
                                        garantiaDias: Math.max(o.garantiaDias || 0, pisoNovo),
                                      })),
                                    };
                                  })
                                }
                                className="rounded-md border border-border bg-card px-2 py-0.5 font-medium text-foreground hover:border-primary"
                              >
                                {n.label}
                              </button>
                            ))}
                          </div>
                        ) : null}

                        {/* ── OPÇÕES DO SERVIÇO ── */}
                        {bloco.modo === "unico" ? (
                          (() => {
                            const op = bloco.opcoes[0] ?? novaOpcaoServicoDiretoV3({ garantiaDias: piso });
                            const isBrinde = op.kindV3 === "brinde";
                            return (
                              <div className="space-y-2.5 rounded-lg border border-border/80 bg-background/60 p-3">
                                <div className="grid gap-2.5 sm:grid-cols-[minmax(0,1fr)_160px]">
                                  <div>
                                    <label
                                      htmlFor={`orc-op-rotulo-${op.id}`}
                                      className="mb-1 block text-[11px] font-medium text-muted-foreground"
                                    >
                                      Qualidade / especificação (opcional)
                                    </label>
                                    <input
                                      id={`orc-op-rotulo-${op.id}`}
                                      value={op.rotulo}
                                      onChange={(e) =>
                                        updateOpcao(bloco.id, op.id, (cur) => ({ ...cur, rotulo: e.target.value }))
                                      }
                                      placeholder="Ex.: Premium, Original, Padrão"
                                      className={inputCls}
                                    />
                                  </div>
                                  <div>
                                    <label
                                      htmlFor={`orc-op-valor-${op.id}`}
                                      className="mb-1 block text-[11px] font-medium text-muted-foreground"
                                    >
                                      {isBrinde ? "Cortesia (R$)" : "Preço final (R$) *"}
                                    </label>
                                    <MoneyInputBRL
                                      id={`orc-op-valor-${op.id}`}
                                      value={isBrinde ? 0 : op.valor}
                                      disabled={isBrinde}
                                      onChange={(v) => updateOpcao(bloco.id, op.id, (cur) => ({ ...cur, valor: v ?? 0 }))}
                                      aria-label={`Preço final de ${bloco.nome || `serviço ${blocoIdx + 1}`}`}
                                    />
                                  </div>
                                </div>

                                {/* Garantia legal CDC (ZERO opção "Sem garantia") */}
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-[11px] font-medium text-muted-foreground">Garantia (dias):</span>
                                  {chipsGarantia.map((d) => (
                                    <button
                                      key={d}
                                      type="button"
                                      onClick={() =>
                                        updateOpcao(bloco.id, op.id, (cur) => ({ ...cur, garantiaDias: d }))
                                      }
                                      className={cn(
                                        "rounded-full border px-2 py-0.5 text-[11px] font-medium tabular-nums transition-colors",
                                        op.garantiaDias === d
                                          ? "border-primary bg-primary text-primary-foreground"
                                          : "border-border bg-card text-foreground hover:border-primary/50",
                                      )}
                                    >
                                      {d}d{d === piso ? " (legal)" : ""}
                                    </button>
                                  ))}
                                  <input
                                    type="number"
                                    min={piso}
                                    max={730}
                                    value={op.garantiaDias || piso}
                                    onChange={(e) => {
                                      const n = Math.max(piso, Math.min(730, Math.trunc(Number(e.target.value) || piso)));
                                      updateOpcao(bloco.id, op.id, (cur) => ({ ...cur, garantiaDias: n }));
                                    }}
                                    aria-label="Garantia em dias"
                                    className="w-16 rounded-md border border-border bg-card px-2 py-0.5 text-xs tabular-nums"
                                  />
                                  <span className="text-[10.5px] font-medium text-success">Piso CDC: {piso}d</span>
                                </div>

                                {/* Prazo estimado */}
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-[11px] font-medium text-muted-foreground">Prazo:</span>
                                  {PRAZO_CHIPS_ORCAMENTO_V3.map((pz) => (
                                    <button
                                      key={pz}
                                      type="button"
                                      onClick={() =>
                                        updateOpcao(bloco.id, op.id, (cur) => ({
                                          ...cur,
                                          prazoTexto: cur.prazoTexto === pz ? "" : pz,
                                        }))
                                      }
                                      className={cn(
                                        "rounded-full border px-2 py-0.5 text-[11px] transition-colors",
                                        op.prazoTexto === pz
                                          ? "border-primary bg-primary/10 font-semibold text-primary"
                                          : "border-border bg-card text-muted-foreground hover:text-foreground",
                                      )}
                                    >
                                      {pz}
                                    </button>
                                  ))}
                                  <input
                                    value={op.prazoTexto}
                                    onChange={(e) =>
                                      updateOpcao(bloco.id, op.id, (cur) => ({ ...cur, prazoTexto: e.target.value }))
                                    }
                                    placeholder="Outro prazo…"
                                    className="min-w-[115px] flex-1 rounded-md border border-border bg-card px-2 py-0.5 text-xs"
                                  />
                                </div>
                              </div>
                            );
                          })()
                        ) : (
                          <div className="space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <p className="text-[11px] font-medium text-primary">
                                O cliente escolherá <strong>1 opção</strong> abaixo (elas não somam entre si).
                              </p>
                              <span className="text-[11px] text-muted-foreground">
                                {bloco.opcoes.length}/{MAX_LINHAS_POR_GRUPO_V3} opções
                              </span>
                            </div>

                            {bloco.opcoes.map((op, opIdx) => (
                              <div
                                key={op.id}
                                data-testid={`servico-bloco-${blocoIdx}-opcao-${opIdx}`}
                                className="space-y-2 rounded-lg border border-primary/20 bg-primary/[0.02] p-3"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-[11px] font-bold uppercase tracking-wider text-primary">
                                    Opção {opIdx + 1}
                                  </span>
                                  <div className="flex items-center gap-2">
                                    {podeVerCustos && op.valor > 0 ? (
                                      typeof op.custoV3 === "number" && op.custoV3 >= 0 ? (
                                        <span
                                          className={cn(
                                            "rounded-full px-2 py-0.5 text-[10.5px] font-semibold tabular-nums",
                                            Math.max(0, op.valor - (op.desconto ?? 0)) - op.custoV3 >= 0
                                              ? "bg-success/15 text-success"
                                              : "bg-destructive/15 text-destructive",
                                          )}
                                        >
                                          Lucro bruto est.: {formatBRL(Math.max(0, op.valor - (op.desconto ?? 0)) - op.custoV3)}
                                        </span>
                                      ) : (
                                        <span className="rounded-full bg-warning/15 px-2 py-0.5 text-[10.5px] font-medium text-warning">
                                          Custo não preenchido
                                        </span>
                                      )
                                    ) : null}
                                    {bloco.opcoes.length > 2 ? (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          updateBloco(bloco.id, (cur) => ({
                                            ...cur,
                                            opcoes: cur.opcoes.filter((x) => x.id !== op.id),
                                          }))
                                        }
                                        aria-label={`Remover opção ${opIdx + 1} de ${bloco.nome || `serviço ${blocoIdx + 1}`}`}
                                        className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" aria-hidden />
                                      </button>
                                    ) : null}
                                  </div>
                                </div>

                                <div className="grid gap-2 sm:grid-cols-[minmax(0,1.2fr)_140px_92px_minmax(0,0.8fr)]">
                                  <div>
                                    <label
                                      htmlFor={`orc-alt-nome-${op.id}`}
                                      className="mb-1 block text-[11px] font-medium text-muted-foreground"
                                    >
                                      Nome da opção *
                                    </label>
                                    <input
                                      id={`orc-alt-nome-${op.id}`}
                                      value={op.rotulo}
                                      onChange={(e) =>
                                        updateOpcao(bloco.id, op.id, (cur) => ({ ...cur, rotulo: e.target.value }))
                                      }
                                      placeholder={
                                        opIdx === 0
                                          ? "Ex.: Incell"
                                          : opIdx === 1
                                            ? "Ex.: Premium"
                                            : "Ex.: Original"
                                      }
                                      className={cn(inputCls, "py-1.5 text-xs font-medium")}
                                    />
                                  </div>
                                  <div>
                                    <label
                                      htmlFor={`orc-alt-valor-${op.id}`}
                                      className="mb-1 block text-[11px] font-medium text-muted-foreground"
                                    >
                                      Preço final (R$) *
                                    </label>
                                    <MoneyInputBRL
                                      id={`orc-alt-valor-${op.id}`}
                                      value={op.valor}
                                      onChange={(v) => updateOpcao(bloco.id, op.id, (cur) => ({ ...cur, valor: v ?? 0 }))}
                                      aria-label={`Preço final da opção ${opIdx + 1}`}
                                      className="h-[34px] text-xs"
                                    />
                                  </div>
                                  <div>
                                    <label
                                      htmlFor={`orc-alt-garantia-${op.id}`}
                                      className="mb-1 block text-[11px] font-medium text-muted-foreground"
                                    >
                                      Garantia (d) *
                                    </label>
                                    <input
                                      id={`orc-alt-garantia-${op.id}`}
                                      type="number"
                                      min={piso}
                                      max={730}
                                      value={op.garantiaDias || piso}
                                      onChange={(e) => {
                                        const n = Math.max(
                                          piso,
                                          Math.min(730, Math.trunc(Number(e.target.value) || piso)),
                                        );
                                        updateOpcao(bloco.id, op.id, (cur) => ({ ...cur, garantiaDias: n }));
                                      }}
                                      className={cn(inputCls, "py-1.5 text-xs tabular-nums")}
                                    />
                                  </div>
                                  <div>
                                    <label
                                      htmlFor={`orc-alt-prazo-${op.id}`}
                                      className="mb-1 block text-[11px] font-medium text-muted-foreground"
                                    >
                                      Prazo
                                    </label>
                                    <input
                                      id={`orc-alt-prazo-${op.id}`}
                                      value={op.prazoTexto}
                                      onChange={(e) =>
                                        updateOpcao(bloco.id, op.id, (cur) => ({ ...cur, prazoTexto: e.target.value }))
                                      }
                                      placeholder="Ex.: 2 horas"
                                      className={cn(inputCls, "py-1.5 text-xs")}
                                    />
                                  </div>
                                </div>

                                <div className="flex flex-wrap items-center gap-1">
                                  <span className="text-[10.5px] text-muted-foreground">Garantia CDC:</span>
                                  {chipsGarantia.map((d) => (
                                    <button
                                      key={d}
                                      type="button"
                                      onClick={() =>
                                        updateOpcao(bloco.id, op.id, (cur) => ({ ...cur, garantiaDias: d }))
                                      }
                                      className={cn(
                                        "rounded-full border px-1.5 py-0.5 text-[10.5px] tabular-nums transition-colors",
                                        op.garantiaDias === d
                                          ? "border-primary bg-primary text-primary-foreground"
                                          : "border-border bg-card text-muted-foreground hover:text-foreground",
                                      )}
                                    >
                                      {d}d
                                    </button>
                                  ))}
                                </div>
                              </div>
                            ))}

                            {bloco.opcoes.length < MAX_LINHAS_POR_GRUPO_V3 ? (
                              <ButtonV3
                                variant="outline"
                                className="h-8 w-full border-dashed text-xs"
                                onClick={() =>
                                  updateBloco(bloco.id, (cur) => ({
                                    ...cur,
                                    opcoes: [
                                      ...cur.opcoes,
                                      novaOpcaoServicoDiretoV3({
                                        garantiaDias: cur.opcoes[0]?.garantiaDias || piso,
                                        prazoTexto: cur.opcoes[0]?.prazoTexto || "",
                                      }),
                                    ],
                                  }))
                                }
                              >
                                <Plus className="h-3.5 w-3.5" aria-hidden />
                                Adicionar opção ({bloco.opcoes.length}/{MAX_LINHAS_POR_GRUPO_V3})
                              </ButtonV3>
                            ) : null}
                          </div>
                        )}

                        {/* Controles recolhidos por cartão: Custos internos + Diferencial/Selo/Cortesia */}
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-dashed border-border pt-2">
                          {podeVerCustos ? (
                            <button
                              type="button"
                              onClick={() =>
                                setCustosAbertosPorBloco((prev) => ({ ...prev, [bloco.id]: !prev[bloco.id] }))
                              }
                              className="inline-flex items-center gap-1 text-[11.5px] font-medium text-muted-foreground hover:text-foreground"
                            >
                              {custosAberto ? (
                                <ChevronUp className="h-3.5 w-3.5" aria-hidden />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5" aria-hidden />
                              )}
                              <Wallet className="h-3 w-3" aria-hidden />
                              Custos internos e lucro
                              {semCustoNoBloco > 0 ? (
                                <span className="ml-1 rounded-full bg-warning/15 px-1.5 py-0.2 text-[10px] text-warning">
                                  {semCustoNoBloco} sem custo
                                </span>
                              ) : null}
                            </button>
                          ) : null}

                          <button
                            type="button"
                            onClick={() =>
                              setAvancadosAbertosPorBloco((prev) => ({ ...prev, [bloco.id]: !prev[bloco.id] }))
                            }
                            className="inline-flex items-center gap-1 text-[11.5px] font-medium text-muted-foreground hover:text-foreground"
                          >
                            {avancadoAberto ? (
                              <ChevronUp className="h-3.5 w-3.5" aria-hidden />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" aria-hidden />
                            )}
                            <Sparkles className="h-3 w-3" aria-hidden />
                            {bloco.modo === "alternativas"
                              ? "Diferencial, selo e desconto (opcional)"
                              : "Cortesia / brinde e desconto (opcional)"}
                          </button>
                        </div>

                        {/* Painel recolhível de Custos internos por opção */}
                        {podeVerCustos && custosAberto ? (
                          <div className="space-y-2 rounded-lg border border-dashed border-border bg-muted/30 p-2.5">
                            <p className="text-[11px] font-medium text-muted-foreground">
                              Privado — nunca aparece para o cliente. Lucro bruto estimado calculado por opção:
                            </p>
                            {bloco.opcoes.map((op, opIdx) => {
                              const temCusto = typeof op.custoV3 === "number" && op.custoV3 >= 0;
                              const lucroEst = temCusto ? (op.kindV3 === "brinde" ? 0 : Math.max(0, op.valor - (op.desconto ?? 0))) - op.custoV3! : null;
                              const nomeOp =
                                bloco.modo === "alternativas"
                                  ? op.rotulo.trim() || `Opção ${opIdx + 1}`
                                  : op.rotulo.trim() || bloco.nome.trim() || "Preço único";
                              return (
                                <div
                                  key={`custo-${op.id}`}
                                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/70 bg-card px-2.5 py-1.5"
                                >
                                  <span className="text-xs font-semibold text-foreground">{nomeOp}</span>
                                  <div className="flex flex-wrap items-center gap-2">
                                    <label
                                      htmlFor={`orc-custo-${op.id}`}
                                      className="text-[11px] text-muted-foreground"
                                    >
                                      Custo (R$):
                                    </label>
                                    <MoneyInputBRL
                                      id={`orc-custo-${op.id}`}
                                      value={op.custoV3 ?? 0}
                                      onChange={(v) =>
                                        updateOpcao(bloco.id, op.id, (cur) => ({
                                          ...cur,
                                          custoV3: v !== null && v > 0 ? v : undefined,
                                        }))
                                      }
                                      aria-label={`Custo interno de ${nomeOp}`}
                                      className="h-7 w-28 text-xs"
                                    />
                                    {op.valor > 0 ? (
                                      lucroEst !== null ? (
                                        <span
                                          className={cn(
                                            "rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums",
                                            lucroEst >= 0
                                              ? "bg-success/15 text-success"
                                              : "bg-destructive/15 text-destructive",
                                          )}
                                        >
                                          Lucro bruto est.: {formatBRL(lucroEst)}
                                        </span>
                                      ) : (
                                        <span className="rounded-full bg-warning/15 px-2 py-0.5 text-[11px] text-warning">
                                          Custo não preenchido
                                        </span>
                                      )
                                    ) : null}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        ) : null}

                        {/* Painel recolhível de Diferencial / Selo / Cortesia */}
                        {avancadoAberto ? (
                          <div className="space-y-2 rounded-lg border border-dashed border-border bg-muted/20 p-2.5">
                            {bloco.opcoes.filter((op) => op.kindV3 !== "brinde").map((op, idx) => (
                              <div key={`desconto-${op.id}`} className="grid items-center gap-1 sm:grid-cols-2">
                                <label htmlFor={`orc-op-desconto-${op.id}`} className="text-xs text-muted-foreground">
                                  Desconto individual — {op.rotulo.trim() || `Opção ${idx + 1}`} (R$)
                                </label>
                                <MoneyInputBRL id={`orc-op-desconto-${op.id}`} value={op.desconto ?? 0}
                                  onChange={(v) => updateOpcao(bloco.id, op.id, (cur) => ({ ...cur, desconto: v ?? 0 }))} />
                                {(op.desconto ?? 0) > 0 ? (
                                  <p className="text-xs text-muted-foreground sm:col-span-2">
                                    Líquido ao cliente: {formatBRL(Math.max(0, op.valor - (op.desconto ?? 0)))}
                                  </p>
                                ) : null}
                              </div>
                            ))}
                            {bloco.modo === "unico" ? (
                              (() => {
                                const op = bloco.opcoes[0];
                                if (!op) return null;
                                return (
                                  <label className="flex cursor-pointer items-center gap-2 text-xs text-foreground">
                                    <input
                                      type="checkbox"
                                      checked={op.kindV3 === "brinde"}
                                      onChange={(e) =>
                                        updateOpcao(bloco.id, op.id, (cur) => ({
                                          ...cur,
                                          kindV3: e.target.checked ? "brinde" : "cobrado",
                                          valor: e.target.checked ? 0 : cur.valor,
                                        }))
                                      }
                                      className="h-4 w-4 rounded border-border accent-primary"
                                    />
                                    <span>Oferecer este serviço como <strong>cortesia / brinde</strong> (grátis ao cliente)</span>
                                  </label>
                                );
                              })()
                            ) : (
                              bloco.opcoes.map((op, opIdx) => (
                                <div
                                  key={`av-${op.id}`}
                                  className="grid gap-2 rounded-md border border-border/60 bg-card p-2 sm:grid-cols-[minmax(0,1fr)_160px]"
                                >
                                  <div>
                                    <label
                                      htmlFor={`orc-dif-${op.id}`}
                                      className="mb-1 block text-[11px] font-medium text-muted-foreground"
                                    >
                                      Diferencial — {op.rotulo.trim() || `Opção ${opIdx + 1}`}
                                    </label>
                                    <input
                                      id={`orc-dif-${op.id}`}
                                      value={op.descricaoCurta}
                                      onChange={(e) =>
                                        updateOpcao(bloco.id, op.id, (cur) => ({
                                          ...cur,
                                          descricaoCurta: e.target.value,
                                        }))
                                      }
                                      placeholder="Ex.: Brilho original, touch 120Hz"
                                      className={cn(inputCls, "py-1.5 text-xs")}
                                    />
                                  </div>
                                  <div>
                                    <label
                                      htmlFor={`orc-selo-${op.id}`}
                                      className="mb-1 block text-[11px] font-medium text-muted-foreground"
                                    >
                                      Selo (máx. 1 por serviço)
                                    </label>
                                    <input
                                      id={`orc-selo-${op.id}`}
                                      value={op.badge}
                                      onChange={(e) =>
                                        updateOpcao(bloco.id, op.id, (cur) => ({ ...cur, badge: e.target.value }))
                                      }
                                      placeholder="Ex.: Mais escolhido"
                                      className={cn(inputCls, "py-1.5 text-xs")}
                                    />
                                  </div>
                                </div>
                              ))
                            )}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>

                {/* Seção opcional recolhida: Mão de obra separada e peças do estoque */}
                <div className="rounded-xl border border-dashed border-border bg-card/60 p-3">
                  <button
                    type="button"
                    onClick={() => setSeparadosOpen((o) => !o)}
                    className="flex w-full items-center justify-between gap-2 text-left text-xs font-semibold text-muted-foreground hover:text-foreground"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <Wrench className="h-3.5 w-3.5" aria-hidden />
                      Mão de obra separada e peças do estoque (opcional)
                      {form.pecas.length + form.extrasSeparados.length > 0 ? (
                        <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[10.5px] font-semibold text-primary">
                          {form.pecas.length + form.extrasSeparados.length}
                        </span>
                      ) : null}
                    </span>
                    {separadosOpen ? (
                      <ChevronUp className="h-4 w-4 shrink-0" aria-hidden />
                    ) : (
                      <ChevronDown className="h-4 w-4 shrink-0" aria-hidden />
                    )}
                  </button>

                  {separadosOpen ? (
                    <div className="mt-3 space-y-2.5 border-t border-border/70 pt-3">
                      <p className="text-[11px] text-muted-foreground">
                        Por padrão, os serviços acima já trazem o preço final completo. Use esta seção apenas quando quiser cobrar{" "}
                        <strong>mão de obra separada</strong> ou <strong>peças avulsas do estoque</strong> somadas ao orçamento.
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        <ButtonV3
                          variant="outline"
                          className="h-7 px-2.5 text-xs"
                          onClick={() => setProductPickerOpen(true)}
                        >
                          <Package className="h-3.5 w-3.5" aria-hidden /> + Peça do estoque
                        </ButtonV3>
                        <ButtonV3 variant="outline" className="h-7 px-2.5 text-xs" onClick={addExtraSeparado}>
                          <Plus className="h-3.5 w-3.5" aria-hidden /> + Mão de obra / item separado
                        </ButtonV3>
                      </div>

                      {form.extrasSeparados.map((ex, idx) => {
                        const nat = naturezaEfetivaGarantiaV3({
                          descricoes: [ex.descricao],
                          modeloId: ex.garantiaModeloId,
                          declarada: ex.garantiaNaturezaV3,
                        });
                        const pisoEx = nat ? pisoLegalNaturezaV3(nat) : 90;
                        return (
                          <div key={ex.id} className="space-y-2 rounded-lg border border-border bg-card p-2.5">
                            <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_130px_90px_auto]">
                              <div>
                                <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                                  Mão de obra / item separado {idx + 1} *
                                </label>
                                <input
                                  value={ex.descricao}
                                  onChange={(e) =>
                                    updateExtraSeparado(ex.id, (cur) =>
                                      aplicarDescricaoComGarantiaV3(cur, e.target.value),
                                    )
                                  }
                                  placeholder="Ex.: Mão de obra técnica, Película 3D"
                                  className={cn(inputCls, "py-1.5 text-xs")}
                                />
                              </div>
                              <div>
                                <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                                  Valor (R$) *
                                </label>
                                <MoneyInputBRL
                                  value={ex.valor}
                                  onChange={(v) => updateExtraSeparado(ex.id, (cur) => ({ ...cur, valor: v ?? 0 }))}
                                  aria-label={`Valor do item separado ${idx + 1}`}
                                  className="h-[34px] text-xs"
                                />
                              </div>
                              <div>
                                <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                                  Garantia (d)
                                </label>
                                <input
                                  type="number"
                                  min={pisoEx}
                                  max={730}
                                  value={ex.garantiaDiasV3 || pisoEx}
                                  onChange={(e) => {
                                    const n = Math.max(
                                      pisoEx,
                                      Math.min(730, Math.trunc(Number(e.target.value) || pisoEx)),
                                    );
                                    updateExtraSeparado(ex.id, (cur) => ({ ...cur, garantiaDiasV3: n }));
                                  }}
                                  className={cn(inputCls, "py-1.5 text-xs tabular-nums")}
                                />
                              </div>
                              <div className="flex items-end">
                                <button
                                  type="button"
                                  onClick={() => removeExtraSeparado(ex.id)}
                                  aria-label="Remover item separado"
                                  className="flex h-[34px] w-8 items-center justify-center rounded-lg border border-border text-muted-foreground hover:border-destructive/40 hover:text-destructive"
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}

                      {form.pecas.map((p) => (
                        <div
                          key={p.id}
                          className="grid gap-2 rounded-lg border border-border bg-card p-2.5 sm:grid-cols-[minmax(0,1fr)_68px_130px_auto]"
                        >
                          <div>
                            <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                              Peça do estoque
                            </label>
                            <input
                              value={p.nome}
                              onChange={(e) =>
                                setForm((f) => ({
                                  ...f,
                                  pecas: f.pecas.map((x) => (x.id === p.id ? { ...x, nome: e.target.value } : x)),
                                }))
                              }
                              className={cn(inputCls, "py-1.5 text-xs")}
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Qtd</label>
                            <input
                              type="number"
                              min={1}
                              value={p.quantidade}
                              onChange={(e) =>
                                setForm((f) => ({
                                  ...f,
                                  pecas: f.pecas.map((x) =>
                                    x.id === p.id
                                      ? { ...x, quantidade: Math.max(1, Math.trunc(Number(e.target.value) || 1)) }
                                      : x,
                                  ),
                                }))
                              }
                              className={cn(inputCls, "py-1.5 text-xs tabular-nums")}
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                              Unit. (R$)
                            </label>
                            <MoneyInputBRL
                              value={p.valorUnitario}
                              onChange={(v) =>
                                setForm((f) => ({
                                  ...f,
                                  pecas: f.pecas.map((x) => (x.id === p.id ? { ...x, valorUnitario: v ?? 0 } : x)),
                                }))
                              }
                              className="h-[34px] text-xs"
                            />
                          </div>
                          <div className="flex items-end">
                            <button
                              type="button"
                              onClick={() =>
                                setForm((f) => ({ ...f, pecas: f.pecas.filter((x) => x.id !== p.id) }))
                              }
                              aria-label="Remover peça"
                              className="flex h-[34px] w-8 items-center justify-center rounded-lg border border-border text-muted-foreground hover:border-destructive/40 hover:text-destructive"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              </section>

              {/* 4. CONDIÇÕES COMERCIAIS */}
              <section className="space-y-3 rounded-xl border border-border bg-background/50 p-3.5">
                <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  4. Condições comerciais
                </h3>

                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">
                    Validade da proposta
                  </label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {VALIDADE_CHIPS_DIAS_V3.map((d) => (
                      <button
                        key={d}
                        type="button"
                        disabled={validadeBloqueada}
                        onClick={() => setForm((f) => ({ ...f, validadeDias: d }))}
                        className={cn(
                          "rounded-full border px-2.5 py-1 text-xs font-medium tabular-nums transition-colors disabled:opacity-50",
                          form.validadeDias === d
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border bg-card text-foreground hover:border-primary/50",
                        )}
                      >
                        {d} dias
                      </button>
                    ))}
                    <input
                      type="number"
                      min={1}
                      max={90}
                      disabled={validadeBloqueada}
                      value={form.validadeDias}
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          validadeDias: Math.max(1, Math.min(90, Math.trunc(Number(e.target.value) || 7))),
                        }))
                      }
                      aria-label="Validade em dias"
                      className="w-16 rounded-lg border border-border bg-card px-2 py-1 text-xs tabular-nums disabled:opacity-50"
                    />
                  </div>
                  {validadeBloqueada ? (
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      Validade preservada na edição (para alterar, use “Corrigir datas” na ficha).
                    </p>
                  ) : null}
                </div>

                <div>
                  <label htmlFor="orc-obs-cli" className="mb-1 block text-xs font-medium text-muted-foreground">
                    Observação para o cliente (opcional — ex.: parcelamento, entrega)
                  </label>
                  <textarea
                    id="orc-obs-cli"
                    rows={2}
                    value={form.observacaoCliente}
                    onChange={(e) => setForm((f) => ({ ...f, observacaoCliente: e.target.value }))}
                    placeholder="Ex.: Parcelamos em até 3× sem juros no cartão."
                    className={inputCls}
                  />
                </div>

                {/* Desconto geral recolhido por padrão */}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-dashed border-border pt-2">
                  <button
                    type="button"
                    onClick={() => setDescontoOpen((o) => !o)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
                  >
                    {descontoOpen ? (
                      <ChevronUp className="h-3.5 w-3.5" aria-hidden />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" aria-hidden />
                    )}
                    <Percent className="h-3 w-3" aria-hidden />
                    Desconto geral (opcional)
                    {form.desconto > 0 ? (
                      <span className="ml-1 rounded-full bg-primary/10 px-1.5 py-0.2 text-[10.5px] font-semibold text-primary">
                        − {formatBRL(form.desconto)}
                      </span>
                    ) : null}
                  </button>

                  {podeVerCustos ? (
                    <button
                      type="button"
                      onClick={() => setObsInternaOpen((o) => !o)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground"
                    >
                      {obsInternaOpen ? (
                        <ChevronUp className="h-3.5 w-3.5" aria-hidden />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" aria-hidden />
                      )}
                      Observação interna (privada)
                    </button>
                  ) : null}
                </div>

                {descontoOpen ? (
                  <div className="max-w-xs">
                    <label htmlFor="orc-desconto" className="mb-1 block text-xs font-medium text-muted-foreground">
                      Desconto geral sobre o total (R$)
                    </label>
                    <MoneyInputBRL
                      id="orc-desconto"
                      value={form.desconto}
                      onChange={(v) => setForm((f) => ({ ...f, desconto: v ?? 0 }))}
                      aria-label="Desconto geral em reais"
                    />
                  </div>
                ) : null}

                {podeVerCustos && obsInternaOpen ? (
                  <div>
                    <label htmlFor="orc-obs-int" className="mb-1 block text-xs font-medium text-muted-foreground">
                      Observação interna (nunca aparece para o cliente)
                    </label>
                    <textarea
                      id="orc-obs-int"
                      rows={2}
                      value={form.observacaoInterna}
                      onChange={(e) => setForm((f) => ({ ...f, observacaoInterna: e.target.value }))}
                      placeholder="Ex.: Fornecedor X tem peça pronta entrega; margem negociável até R$ 30."
                      className={inputCls}
                    />
                  </div>
                ) : null}
              </section>
            </div>
          </div>

          {/* Coluna direita: Prévia ao vivo da mensagem client-safe */}
          <aside
            className={cn(
              "flex min-h-0 flex-col border-l border-border bg-muted/20",
              abaMobile === "form" && "hidden lg:flex",
            )}
          >
            <div className="flex flex-none items-center justify-between gap-2 border-b border-border px-4 py-2.5">
              <div>
                <p className="text-xs font-bold text-foreground">Prévia ao vivo do cliente</p>
                <p className="text-[11px] text-muted-foreground">Sem custos, margens ou notas internas</p>
              </div>
              <ButtonV3
                variant="outline"
                className="h-7 px-2.5 text-xs"
                disabled={!temItensNaPrevia}
                onClick={() => void copiarPrevia()}
              >
                {copiadoPrevia ? <Check className="h-3.5 w-3.5 text-success" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
                {copiadoPrevia ? "Copiado" : "Copiar"}
              </ButtonV3>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {temItensNaPrevia ? (
                <div className="rounded-xl border border-border bg-card p-3.5 shadow-sm">
                  <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-foreground">
                    {mensagemPrevia}
                  </pre>
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-border bg-card/60 p-4 text-center">
                  <p className="text-xs font-semibold text-foreground">Prévia aguardando valores</p>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                    Preencha o nome do serviço e o preço final de pelo menos uma opção para ver exatamente a mensagem que o cliente receberá.
                  </p>
                </div>
              )}
            </div>

            {/* Resumo financeiro ao cliente + visão interna honesta por opção */}
            <div className="flex-none space-y-2 border-t border-border bg-card px-4 py-3">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-xs font-medium text-muted-foreground">
                  {totais.faixa ? "Investimento ao cliente" : "Total ao cliente"}
                </span>
                <span className="text-base font-bold tabular-nums text-foreground">
                  {totais.faixa
                    ? `${formatBRL(totais.faixa.min)} a ${formatBRL(totais.faixa.max)}`
                    : formatBRL(totais.total)}
                </span>
              </div>

              {podeVerCustos && resumoInterno ? (
                <div className="space-y-1 border-t border-dashed border-border pt-2 text-[11px]">
                  {resumoInterno.exato ? (
                    <p className="tabular-nums text-muted-foreground">
                      Visão interna: custo {formatBRL(resumoInterno.exato.custo)} ·{" "}
                      <span
                        className={cn(
                          "font-semibold",
                          resumoInterno.exato.lucroBruto >= 0 ? "text-success" : "text-destructive",
                        )}
                      >
                        lucro bruto est. {formatBRL(resumoInterno.exato.lucroBruto)}
                      </span>
                    </p>
                  ) : resumoInterno.faixaLucro ? (
                    <p className="tabular-nums text-muted-foreground">
                      Lucro bruto est. (conforme escolha):{" "}
                      <strong className="text-success">
                        {formatBRL(resumoInterno.faixaLucro.min)} a {formatBRL(resumoInterno.faixaLucro.max)}
                      </strong>
                    </p>
                  ) : resumoInterno.porOpcao.length > 0 || resumoInterno.itensSemCusto > 0 ? (
                    <div className="space-y-1">
                      {resumoInterno.temAlternativas ? (
                        <div className="flex flex-wrap gap-1">
                          {resumoInterno.porOpcao.slice(0, 6).map((item) => {
                            const rotuloRepetido =
                              resumoInterno.porOpcao.filter(
                                (x) => x.rotuloOpcao.toLowerCase() === item.rotuloOpcao.toLowerCase(),
                              ).length > 1;
                            const etiqueta =
                              rotuloRepetido && item.nomeServico
                                ? `${item.nomeServico} · ${item.rotuloOpcao}`
                                : item.rotuloOpcao;
                            return (
                              <span
                                key={item.opcaoId}
                                className={cn(
                                  "rounded-md border px-1.5 py-0.5 text-[10.5px] tabular-nums",
                                  item.custoNaoInformado
                                    ? "border-warning/35 bg-warning/10 text-warning"
                                    : (item.lucroBruto ?? 0) >= 0
                                      ? "border-success/30 bg-success/10 text-success"
                                      : "border-destructive/30 bg-destructive/10 text-destructive",
                                )}
                              >
                                {etiqueta}:{" "}
                                {item.custoNaoInformado
                                  ? "sem custo"
                                  : `lucro ${formatBRL(item.lucroBruto ?? 0)}`}
                              </span>
                            );
                          })}
                        </div>
                      ) : null}
                      {resumoInterno.itensSemCusto > 0 ? (
                        <p className="text-warning">
                          Visão interna: {resumoInterno.itensSemCusto}{" "}
                          {resumoInterno.itensSemCusto === 1 ? "opção/item sem custo preenchido" : "opções/itens sem custo preenchido"}.
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          </aside>
        </div>

        {/* ── Rodapé ────────────────────────────────────────────────────── */}
        <footer className="flex flex-none flex-wrap items-center justify-between gap-2 border-t border-border bg-background/80 px-4 py-3 sm:px-5">
          <div className="text-xs text-muted-foreground">
            {totais.faixa ? (
              <span>
                Alternativas não somam:{" "}
                <strong className="tabular-nums text-foreground">
                  {formatBRL(totais.faixa.min)} – {formatBRL(totais.faixa.max)}
                </strong>
              </span>
            ) : (
              <span>
                Total:{" "}
                <strong className="tabular-nums text-foreground">{formatBRL(totais.total)}</strong>
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <ButtonV3 variant="outline" onClick={onClose} disabled={busy}>
              Cancelar
            </ButtonV3>
            <ButtonV3 variant="primary" onClick={() => void salvar()} disabled={busy}>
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
      </div>

      {/* Picker oficial de peças do estoque */}
      {productPickerOpen && storeId ? (
        <ProductPickerV3
          open={productPickerOpen}
          storeId={storeId}
          onSelect={onSelectProduto}
          onClose={() => setProductPickerOpen(false)}
        />
      ) : null}
    </div>
  );
}
