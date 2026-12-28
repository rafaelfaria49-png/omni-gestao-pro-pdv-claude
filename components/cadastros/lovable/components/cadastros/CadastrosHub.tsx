import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import {
  Plus, Upload, Users, Package, Wrench, Truck, HardHat, Smartphone,
  AlertTriangle, RefreshCw, ChevronRight, CheckCircle2, ArrowUpRight, ArrowRight,
  Sparkles, History, Check, MoreHorizontal, Trash2, Workflow, X,
} from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { Badge, Card, Field, Input, Modal, SectionTitle, Select, Textarea, useToggle } from "./ui-kit";
import {
  BarraLista, BarraSelecao, BotaoAbrir, botaoSelecao, contagem, contarFiltrosAtivos, corTexto, DuasLinhas, FILTRO_TODOS, fmtBRL, fmtPorcento, FotoProduto,
  ItemCelular, LinhaLista, ListaCarregando, ListaCelular, ListaErro, ListaVazia, Marcador, RodapeLista, Selo, semTraco, Tabela, Td, Th, useBuscaComEspera, VAZIO,
  type FiltroLista, type NomeLista, type OpcaoOrdem, type Ordem,
} from "./listas";
import { botao, useCelular } from "./produto-ficha/estrutura";
import { ClientesPanel } from "./ClientesLista";
import { FornecedoresPanel } from "./FornecedoresLista";
import { ServicosPanel } from "./ServicosLista";
import {
  baixarPlanilha, COLUNAS_EQUIPAMENTOS, COLUNAS_PRODUTOS, juntarPaginas,
} from "@/lib/cadastros/planilha-cadastros";
import { ProductAIModal, InteligenciaCadastros } from "./produto-ia";
import { NomesRepetidosCartao, useNomesDaLoja } from "./NomesRepetidos";
import { SugestoesNomes } from "./sugestoes-nomes";
import { ESCOLHA_O_GRUPO, GRUPO_NO_CLUBE, OpcoesDoClube, PerguntaClube, precisaDeGrupo, SEM_CASHBACK } from "./clube-categoria";
import { grupoDoNome } from "@/lib/loyalty/category-groups";
import { ligarCategoriaAoClube } from "@/app/actions/cadastro-clube";
import { juntarNomesDaLoja } from "@/app/actions/cadastro-nomes";
import type { ProdutoExistenteResumo } from "@/lib/cadastros/produto-ficha/conferencia";
import { MovimentacaoEstoqueModal, HistoricoEstoqueGeralModal } from "./MovimentacaoEstoqueModal";
import { getEstoqueResumo, type EstoqueResumo } from "@/app/actions/estoque";
import { ImportacaoHub } from "./ImportacaoHub";
import { AparelhosPanel } from "@/components/aparelhos/AparelhosPanel";
import { VestuarioCatalogoPanel } from "@/components/vestuario/VestuarioCatalogoPanel";
import { CoresPanel } from "@/components/dashboard/compat/ajustes-panels";
import { getVestuarioCatalogoStatus } from "@/app/actions/vestuario-catalogo";
import dynamic from "next/dynamic";
import { getIdentificacaoStatus } from "@/app/actions/identificacao-etiquetas";
import { Shirt } from "lucide-react";
import { useLojaAtiva } from "@/lib/loja-ativa";
import { useStoreBusiness } from "@/lib/use-store-business";
import { BUSINESS_BRANCHES, BUSINESS_SETTINGS_HREF } from "@/lib/store-business-capabilities";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  contarOrdensPorTecnico,
  getCadastrosDashboardStats,
  listCategorias,
  listEquipamentosModelos,
  listFornecedores,
  listMarcas,
  listProdutosPaginado,
  listTecnicos,
  listLogsAuditoriaCadastros,
  type AuditoriaItemDTO,
  type CategoriaCadastroDTO,
  type EquipamentoModeloDTO,
  type MarcaCadastroDTO,
  type ProdutoDTO,
  type TecnicoDTO,
  upsertCategoria,
  upsertEquipamentoModelo,
  upsertMarca,
  upsertTecnico,
  upsertProduto,
  deleteProduto,
  getUltimoBatchProdutos,
  type DeleteProdutoResult,
} from "@/app/actions/cadastros";
import { getProdutoFiscal } from "@/lib/produto-fiscal";
import { hasInvalidProductCommercial, productCommercialFromMetadata } from "@/lib/cadastros/product-commercial-contract";
import { usesClientExperience } from "@/lib/navigation/client-experience";
import { notifyCatalogChanged } from "@/lib/estoque/catalog-sync";
import { faltasDoProduto, textoFaltas } from "@/lib/cadastros/produto-faltas";
import {
  chaveNomeCadastro,
  correspondeBuscaCadastro,
  encontrarNomeDuplicado,
  mensagemErroCadastro,
  ordenarPorNome,
  unirNomesCadastro,
} from "@/lib/cadastros/nome-cadastro";

const ICONS: Record<string, any> = {
  Users, Package, Wrench, Truck, HardHat, Smartphone, AlertTriangle, RefreshCw,
};
const PrecosTelasPanel = dynamic(() => import("@/components/telas-precos/PrecosTelasPanel").then(m => m.PrecosTelasPanel));
const IdentificacaoEtiquetasPanel = dynamic(() => import("@/components/vestuario/IdentificacaoEtiquetasPanel").then(m => m.IdentificacaoEtiquetasPanel));

const TABS = [
  { id: "dashboard", label: "Painel" },
  { id: "clientes", label: "Clientes" },
  { id: "produtos", label: "Produtos" },
  { id: "grades", label: "Grades e variações" },
  { id: "etiquetas", label: "Etiquetas" },
  { id: "servicos", label: "Serviços" },
  { id: "fornecedores", label: "Fornecedores" },
  { id: "tecnicos", label: "Técnicos" },
  { id: "aparelhos", label: "Aparelhos" },
  { id: "equipamentos", label: "Equipamentos" },
  { id: "categorias", label: "Categorias e marcas" },
  { id: "importacao", label: "Importação" },
  { id: "auditoria", label: "Auditoria" },
] as const;

type TabId = (typeof TABS)[number]["id"];

/** O botão do topo cria o que a aba mostra; nas outras abas ele pergunta o tipo. */
const NOVO: Partial<Record<TabId, readonly [completo: string, curto: string]>> = {
  clientes: ["Novo cliente", "Cliente"],
  produtos: ["Novo produto", "Produto"],
  servicos: ["Novo serviço", "Serviço"],
  fornecedores: ["Novo fornecedor", "Fornecedor"],
  tecnicos: ["Novo técnico", "Técnico"],
  equipamentos: ["Novo equipamento", "Equipamento"],
};

function useCadastrosAvailability() {
  const business = useStoreBusiness();
  const p = business.permissions;
  return (id: string) => {
    if (["importacao", "auditoria"].includes(id)) return p?.platformAuthority === true;
    // Aparelhos por IMEI: recurso explícito da loja (desligado por padrão) + módulo de catálogo de aparelhos.
    if (id === "aparelhos") return business.resource("catalog.serializedDevices").operational;
    if (id === "equipamentos") return business.resource("service.technical").operational && p?.modules?.deviceCatalog === true;
    if (["servicos", "tecnicos"].includes(id)) return business.resource("service.technical").operational;
    return true;
  };
}


export function CadastrosHub() {
  // `?aba=<tab>&novo=1`: atalhos "Novo …" abrem a aba e o editor pedidos.
  const searchParams = useSearchParams();
  const linkTab = TABS.find((t) => t.id === searchParams?.get("aba"))?.id;
  const linkNew = searchParams?.get("novo") === "1";
  const [tab, setTab] = useState<TabId>(linkTab ?? "dashboard");
  const [autoOpenNew, setAutoOpenNew] = useState<string | null>(null);
  useEffect(() => {
    if (!linkTab) return;
    setTab(linkTab);
    if (!linkNew || linkTab === "dashboard") return;
    setAutoOpenNew(linkTab);
    // Recarregar a página não reabre o editor.
    const url = new URL(window.location.href);
    url.searchParams.delete("novo");
    window.history.replaceState(window.history.state, "", url.toString());
  }, [linkTab, linkNew]);
  const novo = useToggle();
  const { lojaAtivaId } = useLojaAtiva();
  const storeId = (lojaAtivaId ?? "").trim();
  const business = useStoreBusiness();
  const technical = business.resource("service.technical").operational;
  const baseVisibleTab = useCadastrosAvailability();
  // Vestuário P02: a aba só existe quando o SERVIDOR habilita o catálogo para a loja (flag + allowlist).
  const [vestuarioEnabled, setVestuarioEnabled] = useState(false);
  useEffect(() => {
    let alive = true;
    setVestuarioEnabled(false);
    if (!storeId) return;
    getVestuarioCatalogoStatus(storeId).then((r) => { if (alive) setVestuarioEnabled(r.enabled); }, () => {});
    return () => { alive = false; };
  }, [storeId]);
  const [etiquetasStoreId, setEtiquetasStoreId] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    setEtiquetasStoreId(null);
    if (!storeId) return;
    getIdentificacaoStatus(storeId).then(r => {
      if (alive && r.enabled) setEtiquetasStoreId(storeId);
    }, () => {});
    return () => { alive = false; };
  }, [storeId]);
  const etiquetasEnabled = !!storeId && etiquetasStoreId === storeId;
  const visibleTab = (id: string) => id === "etiquetas" ? etiquetasEnabled : id === "grades" ? vestuarioEnabled && !!storeId : baseVisibleTab(id);
  const loadingAparelhos = tab === "aparelhos" && (!storeId || !business.hydrated);
  // Quem vende sem operar OS entra em Serviços só para consultar os preços de telas.
  const somenteTelas = !technical && business.ready && business.permissions?.hubs.cadastros === true && business.resource("service.technical").requested;
  const abaVisivel = (id: string) => visibleTab(id) || (id === "servicos" && somenteTelas);
  const selectedTab = abaVisivel(tab) ? tab : "dashboard";
  // Aberta direto pelo endereço, a aba espera a loja: pedido sem loja é recusado pelo servidor.
  const esperandoLoja = !storeId && ["dashboard", "clientes", "produtos", "fornecedores", "categorias"].includes(selectedTab);
  const celular = useCelular();
  // A ficha do cliente ocupa a tela toda: o topo com as abas volta ao fechar.
  const naFichaDoCliente = selectedTab === "clientes" && !!searchParams?.get("cliente");
  // Quem só consulta preços de telas não cadastra serviço: o botão do topo volta a perguntar o que criar.
  const novoDaAba = selectedTab === "servicos" && somenteTelas ? undefined : NOVO[selectedTab];
  const rotuloNovo = novoDaAba ?? ["Novo cadastro", "Novo"];
  const abaRef = useRef<HTMLButtonElement | null>(null);
  // No celular as abas rolam para o lado: a escolhida fica sempre à vista.
  useEffect(() => { abaRef.current?.scrollIntoView?.({ inline: "center", block: "nearest" }); }, [selectedTab]);
  return (
    <div className="w-full min-w-0 max-w-full bg-background text-foreground transition-smooth">
      <header className={cn("min-w-0", naFichaDoCliente && "hidden")}>
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-3 max-sm:gap-x-2">
          <h1 className="font-display text-[28px]! font-semibold leading-9! tracking-tight text-foreground max-sm:text-[26px]!">Cadastros</h1>
          <div className={cn("min-w-0 flex-1 text-sm text-muted-foreground", business.ready && "max-sm:invisible max-sm:h-0")}>
            {!business.ready ? <span role="status">Carregando a unidade…</span>
              : business.canConfigure
                ? <Link href={BUSINESS_SETTINGS_HREF} aria-label={`${BUSINESS_BRANCHES[business.branch]}: configurar ramo e recursos`} title="Configurar ramo e recursos" className="rounded-sm underline decoration-muted-foreground/50 underline-offset-[3px] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/70">{BUSINESS_BRANCHES[business.branch]}</Link>
                : <span>{BUSINESS_BRANCHES[business.branch]}</span>}
          </div>
          <button
            type="button" aria-label={rotuloNovo[0]}
            onClick={() => { if (novoDaAba) setAutoOpenNew(selectedTab); else novo.openIt(); }}
            className={cn(botao.primario, "h-11 shrink-0 px-[18px] max-sm:px-3.5")}
          >
            <Plus className="h-5 w-5" aria-hidden />{celular ? rotuloNovo[1] : rotuloNovo[0]}
          </button>
        </div>

        <nav aria-label="Tipos de cadastro" className="mt-3.5 flex min-w-0 gap-6! overflow-x-auto border-b border-border [scrollbar-width:none] max-sm:mt-2 max-sm:gap-[22px]! [&::-webkit-scrollbar]:hidden">
          {TABS.filter((t) => abaVisivel(t.id)).map((t) => {
            const active = selectedTab === t.id;
            return (
              <button
                key={t.id} type="button" ref={active ? abaRef : undefined} aria-current={active ? "page" : undefined}
                onClick={() => {
                  setTab(t.id);
                  setAutoOpenNew(null);
                }}
                className={cn(
                  "inline-flex h-[46px] shrink-0 items-center text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-foreground/70 max-sm:text-[15px]",
                  active ? "font-semibold text-foreground shadow-[inset_0_-3px_0_var(--primary)]" : "font-medium text-muted-foreground hover:text-foreground",
                )}
              >
                {t.label}
              </button>
            );
          })}
        </nav>
      </header>

      {/* CONTENT */}
      <main className={cn("w-full min-w-0", !naFichaDoCliente && "pt-5")}>
        {(loadingAparelhos || esperandoLoja) && (
          <p role="status" className="text-sm text-muted-foreground">Carregando dados da unidade…</p>
        )}
        {selectedTab === "dashboard" && storeId && !loadingAparelhos && (
          <DashboardPanel
            key={storeId}
            storeId={storeId}
            onAction={(targetTab, openNew) => {
              setTab(targetTab);
              if (openNew) {
                setAutoOpenNew(targetTab);
              } else {
                setAutoOpenNew(null);
              }
            }}
          />
        )}
        {selectedTab === "clientes" && !esperandoLoja && (
          <ClientesPanel
            key={storeId}
            storeId={storeId}
            autoOpen={autoOpenNew === "clientes" && !!storeId}
            onAutoOpenConsumed={() => setAutoOpenNew(null)}
          />
        )}
        {selectedTab === "produtos" && !esperandoLoja && (
          <ProdutosPanel
            key={storeId}
            storeId={storeId}
            autoOpen={autoOpenNew === "produtos" && !!storeId}
            onAutoOpenConsumed={() => setAutoOpenNew(null)}
            onNewWithGrade={vestuarioEnabled ? () => { setTab("grades"); setAutoOpenNew("grades"); } : undefined}
          />
        )}
        {selectedTab === "grades" && vestuarioEnabled && storeId && (
          <VestuarioCatalogoPanel
            key={storeId}
            storeId={storeId}
            openNewProduct={autoOpenNew === "grades"}
            onNewProductConsumed={() => setAutoOpenNew(null)}
          />
        )}
        {selectedTab === "etiquetas" && etiquetasEnabled && storeId && <IdentificacaoEtiquetasPanel key={storeId} storeId={storeId}/>}
        {selectedTab === "servicos" && (
          <ServicosSecao
            storeId={storeId}
            somenteTelas={somenteTelas}
            autoOpen={autoOpenNew === "servicos"}
            onAutoOpenConsumed={() => setAutoOpenNew(null)}
          />
        )}
        {selectedTab === "fornecedores" && !esperandoLoja && (
          <FornecedoresPanel
            storeId={storeId}
            autoOpen={autoOpenNew === "fornecedores"}
            onAutoOpenConsumed={() => setAutoOpenNew(null)}
          />
        )}
        {selectedTab === "tecnicos" && technical && (
          <TecnicosPanel
            storeId={storeId}
            autoOpen={autoOpenNew === "tecnicos"}
            onAutoOpenConsumed={() => setAutoOpenNew(null)}
          />
        )}
        {selectedTab === "equipamentos" && visibleTab("equipamentos") && (
          <EquipamentosPanel
            storeId={storeId}
            autoOpen={autoOpenNew === "equipamentos"}
            onAutoOpenConsumed={() => setAutoOpenNew(null)}
          />
        )}
        {selectedTab === "aparelhos" && visibleTab("aparelhos") && storeId && <AparelhosPanel key={storeId} storeId={storeId} />}
        {selectedTab === "categorias" && !esperandoLoja && <CategoriasPanel storeId={storeId} />}
        {selectedTab === "importacao" && <ImportacaoPanel />}
        {selectedTab === "auditoria" && <AuditoriaPanel />}
      </main>

      <Modal open={novo.open} onClose={novo.close} title="Novo cadastro" subtitle="Selecione o tipo de registro que deseja criar.">
        <div className="grid grid-cols-2 gap-2.5 md:grid-cols-3">
          {[
            { l: "Cliente", i: Users, tab: "clientes" as TabId, desc: "PF ou PJ" },
            { l: "Produto", i: Package, tab: "produtos" as TabId, desc: "Mercadorias" },
            { l: "Serviço", i: Wrench, tab: "servicos" as TabId, desc: "Mão de obra" },
            { l: "Fornecedor", i: Truck, tab: "fornecedores" as TabId, desc: "Empresa ou autônomo" },
            { l: "Técnico", i: HardHat, tab: "tecnicos" as TabId, desc: "Membro da equipe" },
            { l: "Equipamento", i: Smartphone, tab: "equipamentos" as TabId, desc: "Modelo para OS" },
          ].filter((x) => visibleTab(x.tab)).map((x) => (
            <button
              key={x.l}
              onClick={() => {
                setTab(x.tab);
                setAutoOpenNew(x.tab);
                novo.close();
              }}
              className="group flex items-center gap-3 rounded-xl border border-border bg-background p-3.5 text-left transition-all hover:border-primary/60 hover:bg-primary/5 hover:shadow-sm active:scale-[0.98]"
            >
              <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary transition-colors group-hover:bg-primary/20">
                <x.i className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold text-foreground">{x.l}</div>
                <div className="truncate text-[11px] text-muted-foreground">{x.desc}</div>
              </div>
              <ArrowRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/40 transition-all group-hover:translate-x-0.5 group-hover:text-primary/60" />
            </button>
          ))}
        </div>
      </Modal>

    </div>
  );
}

/* ───── DASHBOARD ───── */
function DashboardPanel({ storeId, onAction }: { storeId: string; onAction: (tabId: TabId, autoOpen?: boolean) => void }) {
  const visibleTab = useCadastrosAvailability();
  const business = useStoreBusiness();
  const technical = business.resource("service.technical").operational;
  const quick = [
    { l: "Novo cliente", i: Users, tab: "clientes" as TabId, autoOpen: true },
    { l: "Novo produto", i: Package, tab: "produtos" as TabId, autoOpen: true },
    { l: "Novo serviço", i: Wrench, tab: "servicos" as TabId, autoOpen: true },
    { l: "Novo fornecedor", i: Truck, tab: "fornecedores" as TabId, autoOpen: true },
    { l: "Novo técnico", i: HardHat, tab: "tecnicos" as TabId, autoOpen: true },
    { l: "Importar planilha", i: Upload, tab: "importacao" as TabId, autoOpen: false },
    { l: "Revisar incompletos", i: AlertTriangle, tab: "produtos" as TabId, autoOpen: false },
  ];
  const [stats, setStats] = useState<Awaited<ReturnType<typeof getCadastrosDashboardStats>> | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setErr(null);
    void (async () => {
      try {
        const s = await getCadastrosDashboardStats(storeId);
        if (!alive) return;
        setStats(s);
      } catch (e) {
        if (!alive) return;
        setErr(e instanceof Error ? e.message : "Falha ao carregar indicadores");
      } finally {
        if (!alive) return;
        setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [storeId]);

  return (
    <div className="w-full min-w-0 space-y-8">
      {loading && <div className="text-sm text-muted-foreground">Carregando indicadores…</div>}
      {err && <div className="text-sm text-destructive">{err}</div>}
      {/* KPIs */}
      <div className="grid min-w-0 grid-cols-2 gap-4 md:grid-cols-4">
        {(stats?.kpis ?? []).filter((k) => visibleTab(({ Wrench: "servicos", HardHat: "tecnicos", Smartphone: "equipamentos", RefreshCw: "auditoria" } as Record<string, string>)[k.icon] || "produtos")).map((k) => {
          const Icon = ICONS[k.icon] ?? Package;
          const mapIconToTab = (icon: string): TabId | null => {
            switch (icon) {
              case "Users": return "clientes";
              case "Package": return "produtos";
              case "Wrench": return "servicos";
              case "Truck": return "fornecedores";
              case "HardHat": return "tecnicos";
              case "Smartphone": return "equipamentos";
              case "AlertTriangle": return "produtos";
              case "RefreshCw": return "auditoria";
              default: return null;
            }
          };
          const targetTab = mapIconToTab(k.icon);
          return (
            <Card
              key={k.label}
              className={`p-5 ${targetTab ? "cursor-pointer hover:border-primary hover:shadow-md transition" : ""}`}
              onClick={targetTab ? () => onAction(targetTab) : undefined}
            >
              <div className="flex items-center justify-between">
                <div className="grid h-10 w-10 place-items-center rounded-lg bg-primary/10 text-primary">
                  <Icon className="h-5 w-5" />
                </div>
              </div>
              <div className="mt-4 text-3xl font-bold text-foreground">{k.value.toLocaleString("pt-BR")}</div>
              <div className="text-xs text-muted-foreground">{k.label}</div>
            </Card>
          );
        })}
      </div>

      {/* Quick actions */}
      <div>
        <SectionTitle title="Cards rápidos" subtitle="Operações mais usadas em um clique." />
        <div className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-7">
          {quick.filter((q) => visibleTab(q.tab)).map((q) => (
            <button
              key={q.l}
              onClick={() => onAction(q.tab, q.autoOpen)}
              className="group flex flex-col items-start gap-3 rounded-xl border border-border bg-card p-4 text-left transition hover:border-primary hover:ring-primary-glow w-full"
            >
              <div className="grid h-9 w-9 place-items-center rounded-lg bg-primary/10 text-primary">
                <q.i className="h-4 w-4" />
              </div>
              <div className="text-sm font-medium text-foreground">{q.l}</div>
              <ArrowUpRight className="ml-auto h-4 w-4 text-muted-foreground group-hover:text-primary" />
            </button>
          ))}
        </div>
      </div>

      <div className="grid min-w-0 gap-6 lg:grid-cols-3">
        {/* Saúde */}
        <Card className="p-6 lg:col-span-2">
          <SectionTitle title="Saúde dos cadastros" subtitle="Indicadores de completude por entidade." />
          <div className="space-y-4">
            {(stats?.saude ?? []).filter((s) => technical || !/técnic|equipamento/i.test(s.label)).map((s) => (
              <div key={s.label}>
                <div className="mb-1.5 flex items-center justify-between text-sm">
                  <span className="text-foreground">{s.label}</span>
                  <span className="font-semibold text-foreground">{s.value}%</span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${s.value}%`,
                      background: s.value >= 90
                        ? "var(--success)"
                        : s.value >= 75
                        ? "var(--primary)"
                        : "var(--warning)",
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </Card>

        {/* Sugestões reais derivadas do banco (sem dados fake) */}
        <Card className="p-6">
          <div className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-primary" />
            <h3 className="text-lg font-semibold text-foreground">Sugestões de melhoria</h3>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">Itens reais da base que precisam de atenção.</p>
          {(() => {
            const a = stats?.produtoAlerts;
            const ia = stats?.ia;
            const insights: string[] = [];
            if (a) {
              if (a.semPreco > 0) insights.push(`${a.semPreco} produto(s) sem preço de venda`);
              if (a.semFornecedor > 0) insights.push(`${a.semFornecedor} produto(s) sem fornecedor`);
              if (a.margemBaixa > 0) insights.push(`${a.margemBaixa} produto(s) com margem abaixo de 20%`);
              if (a.estoqueBaixo > 0) insights.push(`${a.estoqueBaixo} produto(s) com estoque baixo (1–5 un)`);
            }
            if (ia) {
              if (ia.duplicadosEncontrados > 0) insights.push(`${ia.duplicadosEncontrados} possível(is) duplicado(s) por documento/SKU`);
              if (ia.produtosSemImagem > 0) insights.push(`${ia.produtosSemImagem} produto(s) sem imagem`);
            }
            if (loading) {
              return <div className="mt-4 text-sm text-muted-foreground">Analisando base…</div>;
            }
            if (insights.length === 0) {
              return (
                <div className="mt-4 flex items-start gap-2 text-sm">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[color:var(--success)]" />
                  <span className="text-foreground">Base de cadastros saudável — nenhum item pendente.</span>
                </div>
              );
            }
            return (
              <ul className="mt-4 space-y-3 text-sm">
                {insights.slice(0, 5).map((t) => (
                  <li key={t} className="flex items-start gap-2">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[color:var(--warning)]" />
                    <span className="text-foreground">{t}</span>
                  </li>
                ))}
              </ul>
            );
          })()}
          <button
            onClick={() => onAction("produtos")}
            className="mt-5 w-full rounded-lg bg-primary py-2.5 text-sm font-medium text-primary-foreground hover:opacity-90"
          >
            Revisar produtos
          </button>
        </Card>
      </div>

      {business.permissions?.workspace.iaMestre && <InteligenciaCadastros stats={stats?.ia} />}
      <VinculosSistema />
    </div>
  );
}

function VinculosSistema() {
  const technical = useStoreBusiness().resource("service.technical").operational;
  const flows = [
    { l: "Cliente → Venda → Garantia", c: "info" as const },
    { l: "Produto → Estoque → PDV → Financeiro", c: "primary" as const },
    ...(technical ? [{ l: "Serviço → OS → Garantia", c: "success" as const }] : []),
    { l: "Fornecedor → Produto → Compra → Custo", c: "warning" as const },
    ...(technical ? [{ l: "Modelo → Peça compatível → Diagnóstico IA", c: "info" as const }] : []),
  ];
  return (
    <Card className="p-6">
      <div className="flex items-center gap-2">
        <Workflow className="h-5 w-5 text-primary" />
        <SectionTitle title="Vínculos do sistema" subtitle="Como os cadastros se conectam entre os módulos." />
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        {flows.map((f) => (
          <div key={f.l} className="flex min-w-0 items-center gap-3 rounded-xl border border-border bg-background p-4">
            <Badge tone={f.c}>Fluxo</Badge>
            <span className="min-w-0 truncate text-sm text-foreground">{f.l}</span>
            <ChevronRight className="ml-auto h-4 w-4 shrink-0 text-muted-foreground" />
          </div>
        ))}
      </div>
    </Card>
  );
}

/* ───── PRODUTOS ───── */

const PRODUTOS: NomeLista = ["produto", "produtos"];

/** Alinhado ao backend: estoque baixo = 1–5 unidades (stock > 0 e < 6). */
const ESTOQUE_BAIXO_LIMITE = 6;

/**
 * Remove prefixos automáticos de importador (gc-, imp-, etc.) para exibição amigável.
 * O SKU bruto no banco é preservado; isto é só camada visual.
 */
const SKU_DISPLAY_PREFIX_RE = /^(?:gc-|imp-|prod-|id-)+/i;
function displaySku(sku: string | undefined | null): string {
  const s = semTraco(String(sku ?? "").trim());
  return s.replace(SKU_DISPLAY_PREFIX_RE, "") || s;
}

function EstoqueSelo({ estoque }: { estoque: number }) {
  if (estoque <= 0) return <Selo tom="rubro" title="Produto sem unidades disponíveis">Sem saldo</Selo>;
  if (estoque < ESTOQUE_BAIXO_LIMITE) return <Selo tom="ambar" title="De 1 a 5 unidades: considere repor">{estoque} · baixo</Selo>;
  return <>{estoque.toLocaleString("pt-BR")}</>;
}

const ORDENS_PRODUTO: readonly OpcaoOrdem[] = [
  { label: "Alterado por último" },
  { label: "Nome de A a Z", ordem: { field: "nome", direction: "asc" } },
  { label: "Menor estoque", ordem: { field: "estoque", direction: "asc" } },
  { label: "Maior preço", ordem: { field: "preco", direction: "desc" } },
];

/** Prefixo do valor do filtro quando a escolha é um fornecedor pelo nome. */
const POR_NOME = "nome:";

/** Unidade do contrato comercial vigente; o saldo exibido não é convertido. */
function EstoqueUnidade({ metadata }: { metadata?: Record<string, unknown> | null }) {
  if (hasInvalidProductCommercial(metadata)) {
    return <span className="ml-1.5 text-[11px] text-destructive" data-unidade="revisar">unidade a revisar</span>;
  }
  const commercial = productCommercialFromMetadata(metadata);
  return (
    <span className="ml-1.5 text-[11px] text-muted-foreground" data-unidade={commercial.unidade}>
      {commercial.unidade}
      {commercial.modoVenda === "peso" && " · venda por peso em preparação"}
    </span>
  );
}

/** O que pede atenção no catálogo. Cada número é um atalho para a lista já filtrada. */
function PilulasRevisar<T extends { label: string; total?: number; ativo: boolean }>({ itens, onAlternar }: { itens: readonly T[]; onAlternar: (item: T) => void }) {
  return (
    <div role="group" aria-label="Produtos para revisar" className="flex min-w-0 items-center gap-2 max-sm:-mx-1 max-sm:overflow-x-auto max-sm:px-1 max-sm:py-1 max-sm:[scrollbar-width:none] sm:flex-wrap">
      <span className="mr-1.5 text-sm font-semibold text-foreground max-sm:sr-only">Para revisar</span>
      {itens.map((r) => (
        <button
          key={r.label} type="button" aria-pressed={r.ativo} onClick={() => onAlternar(r)}
          className={cn(
            "inline-flex h-11 shrink-0 items-center gap-2 rounded-full border px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/70 focus-visible:ring-offset-2 focus-visible:ring-offset-background",
            r.ativo ? "border-foreground bg-foreground text-background" : "border-foreground/15 bg-card text-foreground hover:bg-accent hover:text-accent-foreground",
          )}
        >
          {r.label}
          {r.total !== undefined && <strong className={cn("font-semibold tabular-nums", !r.ativo && corTexto("ambar"))}>{r.total.toLocaleString("pt-BR")}</strong>}
          {r.ativo && <X className="h-4 w-4" strokeWidth={2.2} aria-hidden />}
        </button>
      ))}
    </div>
  );
}

/**
 * Lista canônica de produtos (reader `listProdutosPaginado`, editor `ProductAIModal`,
 * movimentação `MovimentacaoEstoqueModal`). `variant="estoque"` é a mesma tela vista
 * a partir de /dashboard/estoque na experiência do cliente: acrescenta a unidade
 * comercial ao saldo, sem converter quantidade nem criar outro formulário.
 */
export function ProdutosPanel({
  storeId,
  autoOpen,
  onAutoOpenConsumed,
  variant = "cadastros",
  onNewWithGrade,
}: {
  storeId: string;
  autoOpen?: boolean;
  onAutoOpenConsumed?: () => void;
  variant?: "cadastros" | "estoque";
  /** Vestuário P02: presente só quando o catálogo de grade está habilitado para a loja. */
  onNewWithGrade?: () => void;
}) {
  const business = useStoreBusiness();
  const perms = business.permissions;
  // Recursos não liberados à loja não aparecem como promessa (valores e motores intactos).
  const importFiltersOffered = usesClientExperience(perms) === false;
  const m = useToggle();
  const modalidade = useToggle();
  const openNewProduct = onNewWithGrade ? modalidade.openIt : m.openIt;
  const [editing, setEditing] = useState<ProdutoDTO | null>(null);
  // Código repetido na ficha: troca a ficha nova pela do produto já cadastrado.
  const lojaAtualRef = useRef(storeId);
  lojaAtualRef.current = storeId;
  const abrirProdutoExistente = async (existente: ProdutoExistenteResumo) => {
    const loja = storeId;
    try {
      const { produtos } = await listProdutosPaginado(loja, { q: existente.barras || existente.sku || existente.nome, pageSize: 50 });
      if (lojaAtualRef.current !== loja) return;
      const produto = produtos.find((p) => p.id === existente.id);
      if (produto) setEditing(produto);
      else toast.error("Não encontramos este produto na lista. Procure por ele em Produtos.");
    } catch {
      toast.error("Não foi possível abrir o produto agora. Tente de novo.");
    }
  };
  const [deleting, setDeleting] = useState<ProdutoDTO | null>(null);
  const [deleteResult, setDeleteResult] = useState<DeleteProdutoResult | null>(null);
  const [estoqueProduto, setEstoqueProduto] = useState<ProdutoDTO | null>(null);
  const [histGeralOpen, setHistGeralOpen] = useState(false);
  const [resumo, setResumo] = useState<EstoqueResumo | null>(null);
  const PAGE_SIZE = 100;
  const [rows, setRows] = useState<ProdutoDTO[]>([]);
  const [totalRows, setTotalRows] = useState(0);
  const [page, setPage] = useState(1);
  const celular = useCelular();
  const { texto, setTexto, busca } = useBuscaComEspera(() => { setPage(1); setSelectedProductIds(new Set()); });

  const [statusFilter, setStatusFilter] = useState("todos");
  const [estoqueFilter, setEstoqueFilter] = useState("todos");
  const [precoFilter, setPrecoFilter] = useState("todos"); // "todos" | "semPreco"
  const [margemFilter, setMargemFilter] = useState("todos"); // "todos" | "baixa"
  const [fornecedorFilter, setFornecedorFilter] = useState("todos"); // "todos" | "semFornecedor" | "nome:<fornecedor>"
  const [categoriaFilter, setCategoriaFilter] = useState("todos");
  const [marcaFilter, setMarcaFilter] = useState("todos");
  // Filtros de importação (Parte 11) — todos resolvidos no servidor.
  const [importacaoFilter, setImportacaoFilter] = useState("todos");

  const [categorias, setCategorias] = useState<string[]>([]);
  const [marcas, setMarcas] = useState<string[]>([]);
  const [fornecedores, setFornecedores] = useState<string[]>([]);
  /** Lote mais recente da loja — base do destaque "Novo da importação". */
  const [ultimoBatchId, setUltimoBatchId] = useState<string | null>(null);

  // Estado de ordenação
  const [sortConfig, setSortConfig] = useState<Ordem | undefined>(undefined);

  // Estados de seleção em lote
  const [selectedProductIds, setSelectedProductIds] = useState<Set<string>>(new Set());
  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [bulkCheckResults, setBulkCheckResults] = useState<any[]>([]);
  const [bulkChecking, setBulkChecking] = useState(false);
  const [bulkActionLoading, setBulkActionLoading] = useState(false);
  const [bulkActionSelected, setBulkActionSelected] = useState<"delete" | "inactivate">("inactivate");
  const [bulkConfirmText, setBulkConfirmText] = useState("");

  useEffect(() => {
    if (autoOpen) {
      openNewProduct();
      onAutoOpenConsumed?.();
    }
  }, [autoOpen, onAutoOpenConsumed, openNewProduct]);

  // Carrega categorias, marcas e fornecedores para os filtros
  useEffect(() => {
    listCategorias(storeId)
      .then((cats) => {
        setCategorias(cats.filter((c) => c.active && c.type === "produto").map((c) => c.name));
      })
      .catch(console.error);

    listMarcas(storeId)
      .then((mrcs) => {
        setMarcas(mrcs.filter((m) => m.active).map((m) => m.name));
      })
      .catch(console.error);

    listFornecedores(storeId)
      .then((lista) => setFornecedores(unirNomesCadastro(lista.map((f) => f.nome))))
      .catch(console.error);

    getUltimoBatchProdutos(storeId)
      .then(setUltimoBatchId)
      .catch(() => setUltimoBatchId(null));
  }, [storeId]);

  // Reseta página quando os filtros ou ordenação mudam
  useEffect(() => {
    setPage(1);
    setSelectedProductIds(new Set());
  }, [statusFilter, estoqueFilter, precoFilter, margemFilter, fornecedorFilter, categoriaFilter, marcaFilter, importacaoFilter, sortConfig]);

  const [loadingRows, setLoadingRows] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  /** Quantos produtos da loja inteira pedem revisão. `null` enquanto não carregou. */
  const [alerts, setAlerts] = useState<Awaited<ReturnType<typeof getCadastrosDashboardStats>>["produtoAlerts"] | null>(null);

  /** Busca e filtros em uso: a lista e a planilha partem do mesmo recorte. */
  const consulta = useMemo(
    () => ({
      q: busca || undefined,
      filters: {
        status: statusFilter,
        estoque: estoqueFilter,
        preco: precoFilter,
        margem: margemFilter,
        fornecedor: fornecedorFilter.startsWith(POR_NOME) ? "todos" : fornecedorFilter,
        fornecedorNome: fornecedorFilter.startsWith(POR_NOME) ? fornecedorFilter.slice(POR_NOME.length) : undefined,
        categoria: categoriaFilter,
        marca: marcaFilter,
        importacao: importacaoFilter !== "todos" ? importacaoFilter : undefined,
      },
    }),
    [busca, statusFilter, estoqueFilter, precoFilter, margemFilter, fornecedorFilter, categoriaFilter, marcaFilter, importacaoFilter]
  );

  // Carrega a página atual — server-side para suportar 5000+ produtos sem travar.
  // Só a resposta do último pedido vale: quem digita rápido não vê resultado antigo.
  const pedidoRef = useRef(0);
  const refreshRows = useMemo(
    () => async () => {
      const pedido = ++pedidoRef.current;
      setLoadingRows(true);
      setErr(null);
      try {
        const { produtos, total, erroFiltros } = await listProdutosPaginado(storeId, {
          ...consulta,
          page,
          pageSize: PAGE_SIZE,
          orderBy: sortConfig,
          comFoto: true,
        });
        if (pedido !== pedidoRef.current) return;
        // Filtro que não pôde ser aplicado: erro explícito e tabela VAZIA. Mostrar o
        // catálogo inteiro aqui faria o operador concluir que "não há pendência".
        // Os filtros selecionados continuam na tela para permitir nova tentativa.
        if (erroFiltros) {
          setRows([]);
          setTotalRows(0);
          setErr(erroFiltros.mensagem);
          return;
        }
        // A página pedida deixou de existir (ex.: excluiu os últimos da lista filtrada).
        if (produtos.length === 0 && page > 1) {
          setPage(1);
          return;
        }
        setRows(produtos);
        setTotalRows(total);
      } catch (e) {
        if (pedido !== pedidoRef.current) return;
        // Mesma regra da falha de filtro: sem resposta confiável, a tabela esvazia.
        // Deixar a página anterior na tela junto de um erro faz o operador ler os
        // números antigos como se fossem o resultado do filtro que acabou de escolher.
        setRows([]);
        setTotalRows(0);
        setErr(mensagemErroCadastro(e, "Não foi possível carregar os produtos. Tente novamente."));
      } finally {
        if (pedido === pedidoRef.current) setLoadingRows(false);
      }
    },
    [storeId, consulta, page, sortConfig]
  );

  // Números do topo — pesados (>15 queries), não seguram a tabela nem a busca.
  const refreshAlerts = useMemo(
    () => async () => {
      try {
        const [dash, resumoEstoque] = await Promise.all([
          getCadastrosDashboardStats(storeId),
          getEstoqueResumo(storeId),
        ]);
        setAlerts(dash.produtoAlerts);
        setResumo(resumoEstoque);
      } catch {
        // Apoio visual: sem resposta, ficam os números anteriores.
      }
    },
    [storeId]
  );

  // refresh completo: usado pelo ProductAIModal após salvar um produto
  const refresh = useMemo(
    () => async () => {
      void refreshAlerts();
      await refreshRows();
    },
    [refreshRows, refreshAlerts]
  );
  // A confirmação pode chegar depois de a ficha fechar: relê com a loja e os filtros de agora.
  const refreshAtualRef = useRef(refresh);
  useEffect(() => { refreshAtualRef.current = refresh; }, [refresh]);

  // Rows: dispara sempre que loja, busca, filtros, ordem ou página mudam
  useEffect(() => { void refreshRows(); }, [refreshRows]);
  // Alertas: dispara apenas na montagem e troca de loja (não em cada página)
  useEffect(() => { void refreshAlerts(); }, [refreshAlerts]);

  const handleBulkInactivate = async () => {
    if (selectedProductIds.size === 0) return;
    if (!window.confirm(`Tem certeza que deseja inativar os ${selectedProductIds.size} produtos selecionados?`)) return;

    setBulkActionLoading(true);
    try {
      const res = await fetch("/api/produtos/bulk-action", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-assistec-loja-id": storeId,
        },
        body: JSON.stringify({
          ids: Array.from(selectedProductIds),
          action: "inactivate",
          userLabel: "Administrador",
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao inativar produtos");

      toast.success(`${data.inactivated} produto(s) inativados com sucesso.`);
      notifyCatalogChanged(storeId);
      setSelectedProductIds(new Set());
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro desconhecido");
    } finally {
      setBulkActionLoading(false);
    }
  };

  const handleBulkDelete = async () => {
    if (selectedProductIds.size === 0) return;
    setBulkChecking(true);
    setBulkModalOpen(true);
    setBulkConfirmText("");
    setBulkActionSelected("inactivate");
    try {
      const res = await fetch("/api/produtos/bulk-check-dependencies", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-assistec-loja-id": storeId,
        },
        body: JSON.stringify({
          ids: Array.from(selectedProductIds),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao verificar dependências");
      setBulkCheckResults(data.results || []);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao verificar vínculos");
      setBulkModalOpen(false);
    } finally {
      setBulkChecking(false);
    }
  };

  const executeBulkAction = async () => {
    if (bulkConfirmText.toUpperCase() !== "EXCLUIR") {
      toast.error("Por favor, digite EXCLUIR para confirmar");
      return;
    }
    setBulkActionLoading(true);
    try {
      let idsToProcess = Array.from(selectedProductIds);
      if (bulkActionSelected === "inactivate") {
        // Envia todos os ids. Os vinculados serão inativados e os livres deletados
      } else {
        // Ignora os vinculados (mantém ativos) e deleta os livres
        const linkedIds = bulkCheckResults.filter((r) => r.isLinked).map((r) => r.id);
        idsToProcess = idsToProcess.filter((id) => !linkedIds.includes(id));
      }

      if (idsToProcess.length === 0) {
        toast.info("Nenhum produto livre para exclusão");
        setBulkModalOpen(false);
        return;
      }

      const res = await fetch("/api/produtos/bulk-action", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-assistec-loja-id": storeId,
        },
        body: JSON.stringify({
          ids: idsToProcess,
          action: "delete",
          userLabel: "Administrador",
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Erro ao executar ação em lote");

      toast.success(
        `Sucesso: ${data.deleted} produto(s) excluídos permanentemente e ${data.inactivated} produto(s) inativados.`
      );
      notifyCatalogChanged(storeId);
      setSelectedProductIds(new Set());
      setBulkModalOpen(false);
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao executar lote");
    } finally {
      setBulkActionLoading(false);
    }
  };

  const filtros: FiltroLista[] = [
    { label: "Categoria", value: categoriaFilter, onChange: setCategoriaFilter, todos: "Todas", opcoes: categorias },
    { label: "Marca", value: marcaFilter, onChange: setMarcaFilter, todos: "Todas", opcoes: marcas },
    {
      label: "Fornecedor", value: fornecedorFilter, onChange: setFornecedorFilter,
      opcoes: [{ value: "semFornecedor", label: "Sem fornecedor" }, ...fornecedores.map((f) => ({ value: POR_NOME + f, label: f }))],
    },
  ];
  const maisFiltros: FiltroLista[] = [
    {
      label: "Situação", value: statusFilter, onChange: setStatusFilter, todos: "Todas",
      opcoes: [{ value: "Ativo", label: "Ativos" }, { value: "Inativo", label: "Inativos" }, { value: "Incompleto", label: "Incompletos" }],
    },
    {
      label: "Estoque", value: estoqueFilter, onChange: setEstoqueFilter,
      opcoes: [{ value: "com", label: "Com estoque" }, { value: "sem", label: "Sem saldo" }, { value: "baixo", label: "Baixo (1 a 5)" }],
    },
    { label: "Preço", value: precoFilter, onChange: setPrecoFilter, opcoes: [{ value: "semPreco", label: "Sem preço" }] },
    { label: "Margem", value: margemFilter, onChange: setMargemFilter, todos: "Todas", opcoes: [{ value: "baixa", label: "Abaixo de 20%" }] },
    // Resolvidos no servidor, sobre `metadata.importacao` / `metadata.fiscal`.
    ...(importFiltersOffered ? [{
      label: "Importação", value: importacaoFilter, onChange: setImportacaoFilter, todos: "Todas",
      opcoes: [
        { value: "ultimoLote", label: "Última importação" },
        { value: "hoje", label: "Importados hoje" },
        { value: "pendenteRevisao", label: "Pendentes de revisão" },
        { value: "revisado", label: "Revisados" },
        { value: "semBarcode", label: "Sem código de barras" },
        { value: "skuSintetico", label: "SKU provisório" },
        { value: "semNcm", label: "Sem NCM" },
        { value: "semCest", label: "Sem CEST" },
      ],
    }] : []),
  ];
  const filtrando = busca !== "" || contarFiltrosAtivos([...filtros, ...maisFiltros]) > 0;

  // Um toque mostra só os produtos daquela pendência; outro toque volta para todos.
  const revisar = [
    { label: "Sem preço", total: alerts?.semPreco, ativo: precoFilter === "semPreco", ligar: () => setPrecoFilter("semPreco") },
    { label: "Estoque baixo", total: alerts?.estoqueBaixo, ativo: estoqueFilter === "baixo", ligar: () => setEstoqueFilter("baixo") },
    { label: "Sem fornecedor", total: alerts?.semFornecedor, ativo: fornecedorFilter === "semFornecedor", ligar: () => setFornecedorFilter("semFornecedor") },
    { label: "Margem baixa", total: alerts?.margemBaixa, ativo: margemFilter === "baixa", ligar: () => setMargemFilter("baixa") },
  ].filter((r) => r.ativo || (r.total ?? 0) > 0);
  const alternarRevisao = (r: (typeof revisar)[number]) => {
    if (precoFilter === "semPreco") setPrecoFilter("todos");
    if (estoqueFilter === "baixo") setEstoqueFilter("todos");
    if (fornecedorFilter === "semFornecedor") setFornecedorFilter("todos");
    if (margemFilter === "baixa") setMargemFilter("todos");
    if (!r.ativo) r.ligar();
  };

  const abrirProduto = (p: ProdutoDTO) => { setEditing(p); m.openIt(); };
  const alternarSituacao = (p: ProdutoDTO) => startSaving(async () => {
    try {
      const result = await upsertProduto(storeId, {
        id: p.id,
        nome: p.nome,
        sku: p.sku === "—" ? "" : p.sku,
        barras: p.barras,
        categoria: p.categoria === "—" ? "" : p.categoria,
        marca: p.marca === "—" ? "" : p.marca,
        fornecedor: p.fornecedor === "—" ? "" : p.fornecedor,
        // CAD-R2-006: mudar a situação nunca move saldo. `estoque` omitido = intenção
        // explícita de não tocar (saldo só muda por Movimentar estoque/ledger).
        custo: p.custo,
        preco: p.preco,
        garantia: p.garantia,
        active: p.status === "Inativo",
      });
      if (!result.ok) {
        toast.error(result.message);
        return;
      }
      toast.success(p.status === "Inativo" ? "Produto reativado." : "Produto inativado.");
      notifyCatalogChanged(storeId);
      await refresh();
    } catch {
      toast.error("Não foi possível atualizar a situação do produto.");
    }
  });

  // A planilha leva TODOS os produtos do recorte, não só a página aberta.
  const exportar = async () => {
    const produtos = await juntarPaginas(async (pagina) => {
      const r = await listProdutosPaginado(storeId, {
        ...consulta,
        page: pagina,
        pageSize: 200,
        orderBy: sortConfig ?? { field: "nome", direction: "asc" },
      });
      if (r.erroFiltros) throw new Error(r.erroFiltros.mensagem);
      return { linhas: r.produtos, total: r.total };
    });
    await baixarPlanilha("produtos", "Produtos", COLUNAS_PRODUTOS, produtos);
  };

  const acoesDoProduto = (p: ProdutoDTO) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" disabled={saving} aria-label={`Mais ações de ${p.nome}`} className={cn(botao.leve, "h-11 w-11 shrink-0 text-muted-foreground")}><MoreHorizontal className="h-5 w-5" aria-hidden /></button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[13rem] rounded-xl p-1.5">
        {celular && <DropdownMenuItem className="min-h-11 rounded-lg px-3" onSelect={() => setEstoqueProduto(p)}><Package aria-hidden /> Mexer no estoque</DropdownMenuItem>}
        <DropdownMenuItem className="min-h-11 rounded-lg px-3" onSelect={() => alternarSituacao(p)}><RefreshCw aria-hidden /> {p.status === "Inativo" ? "Reativar" : "Inativar"}</DropdownMenuItem>
        <DropdownMenuItem variant="destructive" className="min-h-11 rounded-lg px-3" onSelect={() => { setDeleting(p); setDeleteResult(null); }}><Trash2 aria-hidden /> Excluir</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  /** Selos que só existem para produto vindo de planilha. */
  const selosDaImportacao = (p: ProdutoDTO) => {
    const doUltimoLote = !!ultimoBatchId && p.importacao?.batchId === ultimoBatchId;
    if (!doUltimoLote && !(p.importacao && p.skuSintetico)) return null;
    return (
      <div className="mt-1 flex min-w-0 flex-wrap gap-1">
        {doUltimoLote && <Selo tom={p.importacao?.statusRevisao === "revisado" ? "verde" : "ambar"} title={`Lote ${p.importacao?.batchId}${p.importacao?.fornecedor ? ` · ${p.importacao.fornecedor}` : ""}`}>{p.importacao?.statusRevisao === "revisado" ? "Importação revisada" : "Novo da importação"}</Selo>}
        {p.skuSintetico && <Selo title="SKU gerado pela importação, sem valor comercial">SKU provisório</Selo>}
      </div>
    );
  };

  const rodape = <RodapeLista page={page} pageSize={PAGE_SIZE} total={totalRows} nome={PRODUTOS} onPage={(p) => { setPage(p); setSelectedProductIds(new Set()); }} />;
  const botaoHistorico = (
    <button type="button" onClick={() => setHistGeralOpen(true)} className={cn(botao.contorno, "h-11 shrink-0 px-4 max-sm:w-full")}><History className="h-5 w-5" aria-hidden /> Histórico de estoque</button>
  );

  return (
    <div className="flex w-full min-w-0 flex-col gap-4">
      {!celular && (
        <section aria-label="Resumo do estoque" className="flex min-w-0 flex-wrap items-center gap-x-9 gap-y-3.5 rounded-[14px] border border-border bg-card px-5 py-4 text-card-foreground">
          {([["Estoque a preço de custo", resumo?.valorCusto], ["Se vender tudo", resumo?.valorVenda], ["Lucro possível", resumo?.margemPotencial]] as const).map(([rotulo, valor]) => (
            <div key={rotulo} className="min-w-0">
              <p className="text-[13px] leading-[18px] text-muted-foreground">{rotulo}</p>
              <p className="font-display mt-0.5 text-xl font-semibold leading-[26px] tabular-nums">{valor === undefined ? <span className="text-muted-foreground">—</span> : fmtBRL(valor)}</p>
            </div>
          ))}
          <div className="ml-auto">{botaoHistorico}</div>
        </section>
      )}

      {!celular && revisar.length > 0 && <PilulasRevisar itens={revisar} onAlternar={alternarRevisao} />}

      <BarraLista
        busca={texto} onBusca={setTexto} placeholder={celular ? "Nome ou código" : "Nome, SKU ou código de barras"}
        filtros={filtros} maisFiltros={maisFiltros} ordens={ORDENS_PRODUTO} ordem={sortConfig} onOrdem={setSortConfig}
        total={totalRows} nome={PRODUTOS} onExport={exportar}
        acao={variant === "estoque" && (
          <button type="button" onClick={openNewProduct} aria-label="Novo produto" className={cn(botao.primario, "h-[46px] shrink-0 px-4 max-sm:h-12 max-sm:w-12 max-sm:rounded-xl max-sm:px-0")}><Plus className="h-5 w-5" aria-hidden /><span className="max-sm:hidden">Novo produto</span></button>
        )}
      />

      {celular && revisar.length > 0 && <PilulasRevisar itens={revisar} onAlternar={alternarRevisao} />}

      {err && <ListaErro testId="produtos-erro-filtros" onTentar={() => void refreshRows()} ocupado={loadingRows}>{err}</ListaErro>}
      {loadingRows && !err && rows.length === 0 && <ListaCarregando nome={PRODUTOS} />}
      {!loadingRows && !err && rows.length === 0 && (
        <ListaVazia nome={PRODUTOS} filtrando={filtrando}>
          {!filtrando && (
            <button type="button" onClick={openNewProduct} className={cn(botao.primario, "mt-4 h-11 px-5")}><Plus className="h-5 w-5" aria-hidden /> Cadastrar o primeiro produto</button>
          )}
        </ListaVazia>
      )}

      {!err && rows.length > 0 && (celular ? (
        <div className={cn("min-w-0", loadingRows && "opacity-60")}>
          <p className="text-[13px] leading-[18px] text-muted-foreground">{contagem(totalRows, PRODUTOS)}</p>
          <ListaCelular rodape={totalRows > PAGE_SIZE ? rodape : null}>
            {rows.map((p) => (
              <ItemCelular
                key={p.id} titulo={p.nome} onAbrir={() => abrirProduto(p)}
                figura={<FotoProduto nome={p.nome} foto={p.foto} grande onColocar={() => abrirProduto(p)} />}
                apoio={(
                  <>
                    <span className={cn(p.estoque <= 0 ? corTexto("rubro") : p.estoque < ESTOQUE_BAIXO_LIMITE ? corTexto("ambar") : "", p.estoque < ESTOQUE_BAIXO_LIMITE && "font-semibold")}>{p.estoque <= 0 ? "sem saldo" : `${p.estoque.toLocaleString("pt-BR")} em estoque`}</span>
                    {variant === "estoque" && <EstoqueUnidade metadata={p.metadata} />}
                    {p.status === "Inativo" && " · Inativo"}
                  </>
                )}
                direita={(
                  <div className="flex shrink-0 items-center">
                    {p.preco > 0
                      ? <span className="font-display whitespace-nowrap text-base font-semibold tabular-nums">{fmtBRL(p.preco)}</span>
                      : <button type="button" onClick={() => abrirProduto(p)} aria-label={`Pôr preço em ${p.nome}`} className={cn(botao.contorno, "h-11 px-3")}>Pôr preço</button>}
                    <span className="-mr-2.5">{acoesDoProduto(p)}</span>
                  </div>
                )}
              />
            ))}
          </ListaCelular>
        </div>
      ) : (
        <Tabela apagada={loadingRows} rodape={rodape}>
          <thead>
            <tr>
              <Th largura="3%">
                <Marcador
                  rotulo="Marcar todos desta página" marcado={rows.every((p) => selectedProductIds.has(p.id))}
                  onMudar={(checked) => setSelectedProductIds(checked ? new Set(rows.map((p) => p.id)) : new Set())}
                />
              </Th>
              <Th largura="29%" campo="nome" ordem={sortConfig} onOrdem={setSortConfig}>Produto</Th>
              <Th largura="12%" campo="sku" ordem={sortConfig} onOrdem={setSortConfig}>Código</Th>
              <Th largura="11%" campo="categoria" ordem={sortConfig} onOrdem={setSortConfig}>Categoria</Th>
              <Th largura="9%" direita campo="estoque" ordem={sortConfig} onOrdem={setSortConfig}>Estoque</Th>
              <Th largura="11%" direita campo="preco" primeira="desc" ordem={sortConfig} onOrdem={setSortConfig}>Preço</Th>
              <Th largura="12%">Cadastro</Th>
              <Th largura="13%"><span className="sr-only">Ações</span></Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => {
              const sku = displaySku(p.sku);
              const barras = semTraco(p.barras);
              const faltas = faltasDoProduto(p);
              return (
                <LinhaLista key={p.id} onAbrir={() => abrirProduto(p)} marcada={selectedProductIds.has(p.id)} apagada={p.status === "Inativo"}>
                  <Td>
                    <Marcador
                      rotulo={`Marcar ${p.nome}`} marcado={selectedProductIds.has(p.id)}
                      onMudar={(checked) => {
                        const next = new Set(selectedProductIds);
                        if (checked) next.add(p.id);
                        else next.delete(p.id);
                        setSelectedProductIds(next);
                      }}
                    />
                  </Td>
                  <Td>
                    <div className="flex min-w-0 items-center gap-3">
                      <FotoProduto nome={p.nome} foto={p.foto} onColocar={() => abrirProduto(p)} />
                      <div className="min-w-0">
                        <DuasLinhas titulo={p.nome} apoio={[semTraco(p.marca) || "Sem marca", p.status === "Inativo" ? "Inativo" : ""].filter(Boolean).join(" · ")} />
                        {selosDaImportacao(p)}
                      </div>
                    </div>
                  </Td>
                  <Td>
                    <div className="min-w-0 break-all" title={sku && sku !== (p.sku ?? "").trim() ? `Código no banco: ${p.sku}` : undefined}>{sku || VAZIO}</div>
                    {barras && barras !== p.sku && <div className={cn("text-[13px] leading-[18px] text-muted-foreground", barras.length > 14 ? "break-all" : "whitespace-nowrap")} title="Código de barras">{barras}</div>}
                  </Td>
                  <Td>{semTraco(p.categoria) || VAZIO}</Td>
                  <Td direita className="whitespace-nowrap">
                    <EstoqueSelo estoque={p.estoque} />
                    {variant === "estoque" && <EstoqueUnidade metadata={p.metadata} />}
                  </Td>
                  <Td direita className="whitespace-nowrap">
                    {p.preco > 0
                      ? <DuasLinhas titulo={fmtBRL(p.preco)} apoio={p.custo > 0 ? `margem ${fmtPorcento(p.margem)}` : <span title="Informe o custo para calcular a margem">sem custo</span>} />
                      : <button type="button" onClick={() => abrirProduto(p)} aria-label={`Pôr preço em ${p.nome}`} className={cn(botao.contorno, "h-10 px-3")}>Pôr preço</button>}
                  </Td>
                  <Td>
                    {faltas.length === 0
                      ? <span className={cn("inline-flex items-center gap-1.5", corTexto("verde"))}><Check className="h-4 w-4" strokeWidth={2.4} aria-hidden />Completo</span>
                      : <Selo tom={faltas.length === 1 && faltas[0] === "foto" ? "neutro" : "ambar"}>{textoFaltas(faltas)}</Selo>}
                  </Td>
                  <Td>
                    <div className="flex items-center justify-end">
                      <button type="button" onClick={() => setEstoqueProduto(p)} aria-label={`Mexer no estoque de ${p.nome}`} title="Mexer no estoque" className={cn(botao.leve, "h-11 w-11 shrink-0 text-muted-foreground")}><Package className="h-5 w-5" aria-hidden /></button>
                      <BotaoAbrir nome={p.nome} onClick={() => abrirProduto(p)} />
                      {acoesDoProduto(p)}
                    </div>
                  </Td>
                </LinhaLista>
              );
            })}
          </tbody>
        </Tabela>
      ))}
      {celular && botaoHistorico}

      <BarraSelecao quantos={selectedProductIds.size} onLimpar={() => setSelectedProductIds(new Set())}>
        <button type="button" onClick={handleBulkInactivate} disabled={bulkActionLoading} className={botaoSelecao}>Inativar</button>
        <button type="button" onClick={handleBulkDelete} disabled={bulkActionLoading} className={botaoSelecao}>Excluir</button>
      </BarraSelecao>

      {/* Modal de Exclusão Segura em Lote */}
      {bulkModalOpen && (
        <Modal
          open={true}
          onClose={() => !bulkActionLoading && setBulkModalOpen(false)}
          title="Confirmar Exclusão em Lote"
          subtitle="Validação de integridade e dependências"
          size="lg"
        >
          <div className="space-y-4 text-sm">
            {bulkChecking ? (
              <div className="py-8 text-center text-muted-foreground animate-pulse">
                Analisando dependências contábeis e operacionais...
              </div>
            ) : (
              <>
                <div className="rounded-lg border border-warning/30 bg-warning/5 p-4 text-xs space-y-2">
                  <div className="font-semibold text-warning flex items-center gap-1.5">
                    <AlertTriangle className="h-4 w-4" /> Alerta de Integridade Contábil
                  </div>
                  <p className="text-muted-foreground">
                    O sistema analisou os {selectedProductIds.size} itens selecionados e identificou o seguinte status:
                  </p>
                  <ul className="list-disc pl-5 space-y-1 mt-2 text-foreground font-medium">
                    <li>
                      {bulkCheckResults.filter((r) => r.isLinked).length} produto(s) possuem vendas ou OS vinculadas (exclusão física bloqueada).
                    </li>
                    <li>
                      {bulkCheckResults.filter((r) => !r.isLinked).length} produto(s) estão livres e podem ser excluídos permanentemente.
                    </li>
                  </ul>
                </div>

                {bulkCheckResults.filter((r) => r.isLinked).length > 0 && (
                  <div className="space-y-2">
                    <label className="block text-xs font-semibold text-muted-foreground">
                      Escolha a ação para os itens vinculados/bloqueados:
                    </label>
                    <div className="space-y-2">
                      <label className="flex items-start gap-2.5 rounded-lg border border-border bg-background p-3 text-xs text-foreground cursor-pointer select-none">
                        <input
                          type="radio"
                          name="bulkActionSelect"
                          className="mt-0.5"
                          checked={bulkActionSelected === "inactivate"}
                          onChange={() => setBulkActionSelected("inactivate")}
                        />
                        <div>
                          <span className="font-medium block text-foreground">Inativar os vinculados (Recomendado)</span>
                          <span className="text-[10px] text-muted-foreground">
                            Preserva relatórios de faturamento, histórico de movimentação de caixa e Ordens de Serviço.
                          </span>
                        </div>
                      </label>
                      <label className="flex items-start gap-2.5 rounded-lg border border-border bg-background p-3 text-xs text-foreground cursor-pointer select-none">
                        <input
                          type="radio"
                          name="bulkActionSelect"
                          className="mt-0.5"
                          checked={bulkActionSelected === "delete"}
                          onChange={() => setBulkActionSelected("delete")}
                        />
                        <div>
                          <span className="font-medium block text-foreground">Manter vinculados ativos e ignorá-los</span>
                          <span className="text-[10px] text-muted-foreground">
                            Apenas os produtos sem histórico serão excluídos. Os demais permanecem ativos como estão.
                          </span>
                        </div>
                      </label>
                    </div>
                  </div>
                )}

                <div className="space-y-2 pt-2">
                  <label className="block text-xs font-semibold text-muted-foreground">
                    Para confirmar a exclusão dos produtos livres e a ação desejada para os vinculados, digite a palavra <span className="font-bold text-destructive">EXCLUIR</span> abaixo:
                  </label>
                  <Input
                    value={bulkConfirmText}
                    onChange={(e: any) => setBulkConfirmText(e.target.value)}
                    placeholder="EXCLUIR"
                    className="border-destructive/30 focus:ring-destructive"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-4">
                  <button
                    disabled={bulkActionLoading}
                    onClick={() => setBulkModalOpen(false)}
                    className="rounded-lg border border-border px-4 py-2 text-sm"
                  >
                    Cancelar
                  </button>
                  <button
                    disabled={bulkActionLoading || bulkConfirmText.toUpperCase() !== "EXCLUIR"}
                    onClick={executeBulkAction}
                    className="rounded-lg bg-destructive px-4 py-2 text-sm font-semibold text-destructive-foreground hover:bg-destructive/90 disabled:opacity-60 transition"
                  >
                    {bulkActionLoading ? "Processando..." : "Confirmar Lote"}
                  </button>
                </div>
              </>
            )}
          </div>
        </Modal>
      )}

      <ProductAIModal
        open={m.open}
        onClose={() => {
          setEditing(null);
          m.close();
        }}
        storeId={storeId}
        onSaved={() => refreshAtualRef.current()}
        onOpenProduct={abrirProdutoExistente}
        productId={editing?.id}
        initial={
          editing
            ? {
                nome: editing.nome,
                sku: editing.sku === "—" ? "" : editing.sku,
                barras: editing.barras,
                categoria: editing.categoria === "—" ? "" : editing.categoria,
                marca: editing.marca === "—" ? "" : editing.marca,
                fornecedor: editing.fornecedor === "—" ? "" : editing.fornecedor,
                estoque: editing.estoque,
                custo: editing.custo,
                preco: editing.preco,
                garantia: editing.garantia,
                metadata: editing.metadata,
                // Leitura pelo helper canônico: `metadata.fiscal` primeiro, legado
                // `metadata.ncm`/`metadata.cest` como fallback (antes só o legado era lido,
                // então NCM/CEST vindos do importador novo não apareciam na ficha).
                ncm: getProdutoFiscal({ metadata: editing.metadata }).ncm || undefined,
                cest: getProdutoFiscal({ metadata: editing.metadata }).cest || undefined,
              }
            : undefined
        }
      />

      <MovimentacaoEstoqueModal
        open={estoqueProduto !== null}
        onClose={() => setEstoqueProduto(null)}
        storeId={storeId}
        produto={
          estoqueProduto
            ? {
                id: estoqueProduto.id,
                nome: estoqueProduto.nome,
                sku: estoqueProduto.sku,
                estoque: estoqueProduto.estoque,
                custo: estoqueProduto.custo,
                metadata: estoqueProduto.metadata,
              }
            : null
        }
        onSaved={() => {
          void refreshRows();
          void refreshAlerts();
        }}
      />

      <HistoricoEstoqueGeralModal open={histGeralOpen} onClose={() => setHistGeralOpen(false)} storeId={storeId} />

      {deleting && (
        <Modal
          open={true}
          onClose={() => {
            if (saving) return;
            setDeleting(null);
            setDeleteResult(null);
          }}
          title="Excluir produto?"
          subtitle="Ação destrutiva — não pode ser desfeita"
          size="md"
        >
          <div className="space-y-3 text-sm">
            <div className="rounded-lg border border-border bg-secondary/30 p-3">
              <div className="text-[11px] uppercase tracking-wide text-muted-foreground">Produto</div>
              <div className="mt-1 line-clamp-3 font-medium text-foreground">{deleting.nome}</div>
              <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
                <div>
                  <span className="block text-[10px] uppercase text-muted-foreground">SKU</span>
                  <span className="text-foreground">{deleting.sku && deleting.sku !== "—" ? deleting.sku : "—"}</span>
                </div>
                <div>
                  <span className="block text-[10px] uppercase text-muted-foreground">Estoque</span>
                  <span className="text-foreground">{deleting.estoque}</span>
                </div>
                <div>
                  <span className="block text-[10px] uppercase text-muted-foreground">Preço</span>
                  <span className="text-foreground">{deleting.preco ? fmtBRL(deleting.preco) : "—"}</span>
                </div>
              </div>
            </div>

            {deleting.estoque > 0 && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-950 dark:text-amber-100">
                Atenção: produto com estoque {deleting.estoque}. A exclusão remove o cadastro e o saldo registrado.
                Para só esconder da venda, use Inativar em “Mais ações”.
              </div>
            )}

            {deleteResult && !deleteResult.ok && (
              <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                <div className="font-medium">{deleteResult.reason}</div>
                {deleteResult.vinculos && (
                  <div className="mt-1 text-[11px]">
                    Vínculos encontrados: {deleteResult.vinculos.osItens} item(ns) de OS ·{" "}
                    {deleteResult.vinculos.listings} anúncio(s) · {deleteResult.vinculos.links} integração(ões) marketplace.
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                className="rounded-md border border-border bg-background px-3 py-1.5 text-sm text-foreground hover:bg-accent"
                onClick={() => {
                  setDeleting(null);
                  setDeleteResult(null);
                }}
                disabled={saving}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="rounded-md bg-destructive px-3 py-1.5 text-sm font-medium text-destructive-foreground hover:bg-destructive/90 disabled:opacity-60"
                disabled={saving || (deleteResult !== null && !deleteResult.ok)}
                onClick={() => {
                  if (!deleting) return;
                  startSaving(async () => {
                    try {
                      const res = await deleteProduto(storeId, deleting.id);
                      setDeleteResult(res);
                      if (res.ok) {
                        notifyCatalogChanged(storeId);
                        await refreshRows();
                        void refreshAlerts();
                        setDeleting(null);
                        setDeleteResult(null);
                      }
                    } catch (e) {
                      setDeleteResult({
                        ok: false,
                        reason: e instanceof Error ? e.message : "Falha ao excluir produto",
                      });
                    }
                  });
                }}
              >
                {saving ? "Excluindo…" : "Confirmar exclusão"}
              </button>
            </div>
          </div>
        </Modal>
      )}
      {onNewWithGrade && (
        <Modal open={modalidade.open} onClose={modalidade.close} accessible title="Novo produto" subtitle="Escolha a modalidade do cadastro.">
          <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
            <button type="button" onClick={() => { modalidade.close(); m.openIt(); }} className="min-w-0 rounded-xl border border-border bg-card p-4 text-left hover:border-primary/30 hover:bg-primary/5">
              <Package className="mb-2 h-5 w-5 text-primary" />
              <p className="text-sm font-semibold text-foreground">Produto simples</p>
              <p className="mt-1 text-xs text-muted-foreground">Um único item, com estoque e venda como hoje.</p>
            </button>
            <button type="button" onClick={() => { modalidade.close(); onNewWithGrade(); }} className="min-w-0 rounded-xl border border-border bg-card p-4 text-left hover:border-primary/30 hover:bg-primary/5">
              <Shirt className="mb-2 h-5 w-5 text-primary" />
              <p className="text-sm font-semibold text-foreground">Produto com grade</p>
              <p className="mt-1 text-xs text-muted-foreground">Cores × tamanhos. Somente cadastro nesta etapa: estoque e venda por variação ainda não disponíveis.</p>
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

/* ───── SERVIÇOS ───── */
/** Serviços em duas partes: a lista de sempre e a tabela de preços de telas. */
function ServicosSecao({ somenteTelas, ...props }: { storeId: string; somenteTelas: boolean; autoOpen?: boolean; onAutoOpenConsumed?: () => void }) {
  // `?aba=servicos&parte=telas`: o WhatsApp HUB abre direto na tabela de preços.
  const [parte, setParte] = useState<"lista" | "telas">(useSearchParams()?.get("parte") === "telas" ? "telas" : "lista");
  // "Novo serviço" sempre abre na lista, mesmo com a tabela de telas na frente.
  const atual = props.autoOpen ? "lista" : parte;
  useEffect(() => {
    if (props.autoOpen) setParte("lista");
  }, [props.autoOpen]);
  if (somenteTelas) return props.storeId ? <PrecosTelasPanel key={props.storeId} storeId={props.storeId} /> : null;
  return (
    <div className="w-full min-w-0">
      <div className="mb-5 flex min-w-0 gap-6 border-b border-border" role="group" aria-label="Partes de Serviços">
        {([["lista", "Lista de serviços"], ["telas", "Preços de telas"]] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={atual === id}
            onClick={() => setParte(id)}
            className={[
              "-mb-px min-h-10 border-b-2 px-0.5 text-sm font-semibold transition-smooth focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
              atual === id ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            ].join(" ")}
          >
            {label}
          </button>
        ))}
      </div>
      {atual === "lista" ? <ServicosPanel {...props} /> : props.storeId ? <PrecosTelasPanel key={props.storeId} storeId={props.storeId} /> : null}
    </div>
  );
}

/* ───── TÉCNICOS ───── */
const TECNICOS: NomeLista = ["técnico ou funcionário", "técnicos e funcionários"];
const EQUIPAMENTOS: NomeLista = ["equipamento", "equipamentos"];
function TecnicosPanel({
  storeId,
  autoOpen,
  onAutoOpenConsumed,
}: {
  storeId: string;
  autoOpen?: boolean;
  onAutoOpenConsumed?: () => void;
}) {
  const m = useToggle();
  const [rows, setRows] = useState<TecnicoDTO[]>([]);
  /** Ordens reais por técnico; `null` enquanto não carregou (ou se a leitura falhou). */
  const [ordens, setOrdens] = useState<Awaited<ReturnType<typeof contarOrdensPorTecnico>> | null>(null);
  const [filterQuery, setFilterQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState(FILTRO_TODOS);
  const [cargoFilter, setCargoFilter] = useState(FILTRO_TODOS);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  const [editing, setEditing] = useState<TecnicoDTO | null>(null);
  const [cargo, setCargo] = useState("");

  const nomeRef = useRef<HTMLInputElement | null>(null);
  const emailRef = useRef<HTMLInputElement | null>(null);
  const telRef = useRef<HTMLInputElement | null>(null);
  const especialidadeRef = useRef<HTMLInputElement | null>(null);
  const comissaoRef = useRef<HTMLInputElement | null>(null);
  const permissaoRef = useRef<HTMLSelectElement | null>(null);
  const statusRef = useRef<HTMLSelectElement | null>(null);

  useEffect(() => { if (m.open) setCargo(editing?.role ?? ""); }, [m.open, editing]);

  useEffect(() => {
    if (autoOpen) {
      m.openIt();
      onAutoOpenConsumed?.();
    }
  }, [autoOpen, onAutoOpenConsumed, m]);

  const refresh = useMemo(
    () => async () => {
      setLoading(true);
      setErr(null);
      try {
        const data = await listTecnicos(storeId);
        setRows(data);
        // Contagem à parte: se ela falhar, a lista de técnicos continua na tela.
        contarOrdensPorTecnico(storeId).then(setOrdens).catch(() => setOrdens(null));
      } catch (e) {
        setErr(e instanceof Error ? e.message : "Falha ao carregar técnicos");
      } finally {
        setLoading(false);
      }
    },
    [storeId]
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const visibleRows = useMemo(
    () =>
      ordenarPorNome(rows, (t) => t.name).filter(
        (t) =>
          (statusFilter === FILTRO_TODOS || t.active === (statusFilter === "Ativo")) &&
          (cargoFilter === FILTRO_TODOS || chaveNomeCadastro(t.role) === chaveNomeCadastro(cargoFilter)) &&
          correspondeBuscaCadastro([t.name, t.email, t.phone, t.role, t.specialty], filterQuery)
      ),
    [rows, filterQuery, statusFilter, cargoFilter]
  );

  const filtros: FiltroLista[] = [
    { label: "Situação", value: statusFilter, onChange: setStatusFilter, todos: "Todas", opcoes: [{ value: "Ativo", label: "Ativos" }, { value: "Inativo", label: "Inativos" }] },
    { label: "Cargo", value: cargoFilter, onChange: setCargoFilter, opcoes: unirNomesCadastro(rows.map((t) => t.role)) },
  ];

  return (
    <div className="flex w-full min-w-0 flex-col gap-4">
      <BarraLista
        busca={filterQuery} onBusca={setFilterQuery} placeholder="Nome, telefone ou cargo" filtros={filtros} total={visibleRows.length} nome={TECNICOS}
      />
      {loading && <div className="mb-3 text-sm text-muted-foreground">Carregando técnicos…</div>}
      {err && <div className="mb-3 text-sm text-destructive">{err}</div>}
      {!loading && !err && visibleRows.length === 0 && <ListaVazia nome={TECNICOS} filtrando={rows.length > 0} />}
      <div className="grid min-w-0 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {visibleRows.map((t) => (
          <Card
            key={t.id}
            className="p-5"
            onClick={() => {
              setEditing(t);
              m.openIt();
            }}
          >
            <div className="flex min-w-0 items-center gap-3">
              <div className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-primary/10 text-primary text-base font-semibold">
                {t.name.split(" ").map((n) => n[0]).slice(0, 2).join("")}
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold text-foreground">{t.name}</div>
                <div className="truncate text-xs text-muted-foreground">{t.role || "—"}</div>
              </div>
              <button
                disabled={saving}
                className="inline-flex"
                title="Ativar/Inativar"
                onClick={(e) => {
                  e.stopPropagation();
                  startSaving(async () => {
                    try {
                      await upsertTecnico(storeId, {
                        id: t.id,
                        name: t.name,
                        email: t.email,
                        phone: t.phone,
                        role: t.role,
                        specialty: t.specialty,
                        commissionPercent: t.commissionPercent,
                        active: !t.active,
                      });
                      await refresh();
                    } catch (e2) {
                      toast.error(mensagemErroCadastro(e2, "Não foi possível atualizar o status do técnico."));
                    }
                  });
                }}
              >
                <Badge tone={t.active ? "success" : "default"}>{t.active ? "Ativo" : "Inativo"}</Badge>
              </button>
            </div>
            <div className="mt-4 text-xs text-muted-foreground">Especialidade</div>
            <div className="text-sm text-foreground">{t.specialty || "—"}</div>
            <div className="mt-4 grid grid-cols-2 gap-2 text-center">
              <div className="rounded-lg bg-surface py-2">
                <div className="text-[10px] uppercase text-muted-foreground">OS abertas</div>
                <div className="text-sm font-bold text-foreground">{ordens?.[t.id]?.abertas ?? "—"}</div>
              </div>
              <div className="rounded-lg bg-surface py-2">
                <div className="text-[10px] uppercase text-muted-foreground">OS entregues</div>
                <div className="text-sm font-bold text-foreground">{ordens?.[t.id]?.entregues ?? "—"}</div>
              </div>
            </div>
            <div className="mt-3 flex items-center justify-between text-xs">
              <Badge tone="primary">{t.role || "Técnico"}</Badge>
              <span className="text-muted-foreground">Comissão {Number(t.commissionPercent || 0).toLocaleString("pt-BR")}%</span>
            </div>
          </Card>
        ))}
      </div>

      <Modal
        open={m.open}
        onClose={() => {
          setEditing(null);
          m.close();
        }}
        title={editing ? "Editar técnico / funcionário" : "Novo técnico / funcionário"}
        size="lg"
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2" key={m.open ? "open" : "closed"}>
          <Field label="Nome" span={2} required><Input ref={nomeRef} defaultValue={editing?.name ?? ""} /></Field>
          <Field label="Email"><Input ref={emailRef} defaultValue={editing?.email ?? ""} /></Field>
          <Field label="Telefone"><Input ref={telRef} defaultValue={editing?.phone ?? ""} /></Field>
          <Field label="Cargo">
            <Input value={cargo} onChange={(e) => setCargo(e.target.value)} placeholder="Técnico Sênior" />
            <SugestoesNomes nome="Cargos já usados" opcoes={rows.map((t) => t.role)} valor={cargo} onChange={setCargo} />
          </Field>
          <Field label="Especialidades"><Input ref={especialidadeRef} defaultValue={editing?.specialty ?? ""} placeholder="Microsoldagem, Telas…" /></Field>
          <Field label="Comissão (%)"><Input ref={comissaoRef} defaultValue={editing ? String(editing.commissionPercent) : ""} placeholder="10" /></Field>
          <Field label="Permissão">
            <Select ref={permissaoRef} defaultValue={editing?.role || "Técnico"}>
              <option>Técnico</option>
              <option>Atendente</option>
              <option>Caixa</option>
              <option>Gerente</option>
              <option>Administrador</option>
            </Select>
          </Field>
          <Field label="Status" span={2}>
            <Select ref={statusRef} defaultValue={editing?.active === false ? "Inativo" : "Ativo"}>
              <option>Ativo</option>
              <option>Inativo</option>
            </Select>
          </Field>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <button
            onClick={() => {
              setEditing(null);
              m.close();
            }}
            className="rounded-lg border border-border px-4 py-2 text-sm"
          >
            Cancelar
          </button>
          <button
            disabled={saving}
            onClick={() => {
              startSaving(async () => {
                try {
                  const commission = Number(String(comissaoRef.current?.value ?? "").replace(",", "."));
                  const role =
                    cargo.trim() ||
                    (permissaoRef.current?.value ?? "").trim();
                  const name = (nomeRef.current?.value ?? "").trim();
                  if (!name) {
                    toast.error("Informe o nome do técnico.");
                    nomeRef.current?.focus();
                    return;
                  }
                  const mudou = !editing || chaveNomeCadastro(editing.name) !== chaveNomeCadastro(name);
                  const conflito = mudou ? encontrarNomeDuplicado(name, rows, (t) => t.name, editing?.id) : null;
                  if (conflito) {
                    toast.error(`Já existe o técnico “${conflito.name}” nesta loja. Abra o cadastro existente para editar.`);
                    nomeRef.current?.focus();
                    return;
                  }

                  await upsertTecnico(storeId, {
                    id: editing?.id,
                    name,
                    email: (emailRef.current?.value ?? "").trim(),
                    phone: (telRef.current?.value ?? "").trim(),
                    role,
                    specialty: (especialidadeRef.current?.value ?? "").trim(),
                    commissionPercent: Number.isFinite(commission) ? commission : 0,
                    active: (statusRef.current?.value ?? "Ativo") !== "Inativo",
                  });
                  await refresh();
                  setEditing(null);
                  m.close();
                  toast.success(editing ? "Técnico atualizado." : "Técnico cadastrado.");
                } catch (e) {
                  toast.error(mensagemErroCadastro(e, "Não foi possível salvar o técnico. Confira se ele já está cadastrado e tente de novo."));
                }
              });
            }}
            className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-60"
          >
            {saving ? "Salvando…" : "Salvar"}
          </button>
        </div>
      </Modal>
    </div>
  );
}

/* ───── EQUIPAMENTOS ───── */
function EquipamentosPanel({
  storeId,
  autoOpen,
  onAutoOpenConsumed,
}: {
  storeId: string;
  autoOpen?: boolean;
  onAutoOpenConsumed?: () => void;
}) {
  const m = useToggle();
  const [rows, setRows] = useState<EquipamentoModeloDTO[]>([]);
  const [filterQuery, setFilterQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState(FILTRO_TODOS);
  const [marcaFilter, setMarcaFilter] = useState(FILTRO_TODOS);
  const [tipoFilter, setTipoFilter] = useState(FILTRO_TODOS);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  const [editing, setEditing] = useState<EquipamentoModeloDTO | null>(null);
  const [marca, setMarca] = useState("");
  const [tipo, setTipo] = useState("");

  const nameRef = useRef<HTMLInputElement | null>(null);
  const yearRef = useRef<HTMLInputElement | null>(null);
  const tempoRef = useRef<HTMLInputElement | null>(null);
  const partsRef = useRef<HTMLTextAreaElement | null>(null);
  const defectsRef = useRef<HTMLTextAreaElement | null>(null);
  const checklistRef = useRef<HTMLTextAreaElement | null>(null);
  const statusRef = useRef<HTMLSelectElement | null>(null);

  useEffect(() => { if (m.open) { setMarca(editing?.brand ?? ""); setTipo(editing?.type ?? ""); } }, [m.open, editing]);

  useEffect(() => {
    if (autoOpen) {
      m.openIt();
      onAutoOpenConsumed?.();
    }
  }, [autoOpen, onAutoOpenConsumed, m]);

  const refresh = useMemo(
    () => async () => {
      setLoading(true);
      setErr(null);
      try {
        const data = await listEquipamentosModelos(storeId);
        setRows(data);
      } catch (e) {
        setErr(e instanceof Error ? e.message : "Falha ao carregar equipamentos");
      } finally {
        setLoading(false);
      }
    },
    [storeId]
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const visibleRows = useMemo(
    () =>
      ordenarPorNome(rows, (e) => `${e.brand} ${e.name}`).filter(
        (e) =>
          (statusFilter === FILTRO_TODOS || e.active === (statusFilter === "Ativo")) &&
          (marcaFilter === FILTRO_TODOS || chaveNomeCadastro(e.brand) === chaveNomeCadastro(marcaFilter)) &&
          (tipoFilter === FILTRO_TODOS || chaveNomeCadastro(e.type) === chaveNomeCadastro(tipoFilter)) &&
          correspondeBuscaCadastro([e.name, e.brand, e.type], filterQuery)
      ),
    [rows, filterQuery, statusFilter, marcaFilter, tipoFilter]
  );

  const filtros: FiltroLista[] = [
    { label: "Situação", value: statusFilter, onChange: setStatusFilter, todos: "Todas", opcoes: [{ value: "Ativo", label: "Ativos" }, { value: "Inativo", label: "Inativos" }] },
    { label: "Marca", value: marcaFilter, onChange: setMarcaFilter, todos: "Todas", opcoes: unirNomesCadastro(rows.map((e) => e.brand)) },
    { label: "Tipo", value: tipoFilter, onChange: setTipoFilter, opcoes: unirNomesCadastro(rows.map((e) => e.type)) },
  ];

  return (
    <div className="flex w-full min-w-0 flex-col gap-4">
      <BarraLista
        busca={filterQuery} onBusca={setFilterQuery} placeholder="Modelo, marca ou tipo" filtros={filtros} total={visibleRows.length} nome={EQUIPAMENTOS}
        onExport={() => baixarPlanilha("equipamentos", "Equipamentos", COLUNAS_EQUIPAMENTOS, visibleRows)}
      />
      {loading && <div className="mb-3 text-sm text-muted-foreground">Carregando equipamentos…</div>}
      {err && <div className="mb-3 text-sm text-destructive">{err}</div>}
      {!loading && !err && visibleRows.length === 0 && <ListaVazia nome={EQUIPAMENTOS} filtrando={rows.length > 0} />}
      <div className="grid min-w-0 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {visibleRows.map((e) => (
          <Card
            key={e.id}
            className="overflow-hidden"
            onClick={() => {
              setEditing(e);
              m.openIt();
            }}
          >
            <div className="flex min-w-0 items-center gap-3 border-b border-border bg-surface p-4">
              <div className="grid h-11 w-11 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                <Smartphone className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate font-semibold text-foreground">{e.name}</div>
                <div className="truncate text-xs text-muted-foreground">{e.brand} • {e.type} • {e.year || "—"}</div>
              </div>
              <button
                disabled={saving}
                className="inline-flex"
                title="Ativar/Inativar"
                onClick={(ev) => {
                  ev.stopPropagation();
                  startSaving(async () => {
                    try {
                      await upsertEquipamentoModelo(storeId, {
                        id: e.id,
                        name: e.name,
                        brand: e.brand,
                        type: e.type,
                        year: e.year,
                        averageRepairTime: e.averageRepairTime,
                        compatibleParts: e.compatibleParts,
                        commonDefects: e.commonDefects,
                        recommendedChecklist: e.recommendedChecklist,
                        active: !e.active,
                      });
                      await refresh();
                    } catch (e2) {
                      toast.error(mensagemErroCadastro(e2, "Não foi possível atualizar o status do modelo."));
                    }
                  });
                }}
              >
                <Badge tone={e.active ? "info" : "default"}>{e.active ? (e.averageRepairTime || "—") : "Inativo"}</Badge>
              </button>
            </div>
            <div className="space-y-3 p-4 text-sm">
              <div>
                <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Peças compatíveis</div>
                <div className="mt-1 flex flex-wrap gap-1">{(e.compatibleParts || []).map((p) => <Badge key={p}>{p}</Badge>)}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Defeitos comuns</div>
                <div className="mt-1 flex flex-wrap gap-1">{(e.commonDefects || []).map((p) => <Badge key={p} tone="warning">{p}</Badge>)}</div>
              </div>
              <div>
                <div className="text-[10px] uppercase tracking-wide text-muted-foreground">Checklist recomendado</div>
                <div className="mt-1 flex flex-wrap gap-1">{(e.recommendedChecklist || []).map((p) => <Badge key={p} tone="success">{p}</Badge>)}</div>
              </div>
            </div>
          </Card>
        ))}
      </div>

      <Modal
        open={m.open}
        onClose={() => {
          setEditing(null);
          m.close();
        }}
        title={editing ? "Editar equipamento / modelo" : "Novo equipamento / modelo"}
        subtitle="Cadastro de modelos e base de diagnóstico."
        size="lg"
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2" key={m.open ? "open" : "closed"}>
          <Field label="Nome / Modelo" span={2} required><Input ref={nameRef} defaultValue={editing?.name ?? ""} placeholder="iPhone 11" /></Field>
          <Field label="Marca">
            <Input value={marca} onChange={(e) => setMarca(e.target.value)} placeholder="Apple" />
            <SugestoesNomes nome="Marcas já usadas" opcoes={rows.map((r) => r.brand)} valor={marca} onChange={setMarca} />
          </Field>
          <Field label="Tipo">
            <Input value={tipo} onChange={(e) => setTipo(e.target.value)} placeholder="Smartphone" />
            <SugestoesNomes nome="Tipos já usados" opcoes={rows.map((r) => r.type)} valor={tipo} onChange={setTipo} />
          </Field>
          <Field label="Ano"><Input ref={yearRef} defaultValue={editing ? String(editing.year || "") : ""} placeholder="2019" /></Field>
          <Field label="Tempo médio"><Input ref={tempoRef} defaultValue={editing?.averageRepairTime ?? ""} placeholder="1h" /></Field>
          <Field label="Status"><Select ref={statusRef} defaultValue={editing?.active === false ? "Inativo" : "Ativo"}><option>Ativo</option><option>Inativo</option></Select></Field>
          <Field label="Peças compatíveis" span={2}><Textarea ref={partsRef} rows={3} defaultValue={(editing?.compatibleParts ?? []).join(", ")} placeholder="Tela, Bateria, Conector..." /></Field>
          <Field label="Defeitos comuns" span={2}><Textarea ref={defectsRef} rows={3} defaultValue={(editing?.commonDefects ?? []).join(", ")} placeholder="Não carrega, Tela quebrada..." /></Field>
          <Field label="Checklist recomendado" span={2}><Textarea ref={checklistRef} rows={3} defaultValue={(editing?.recommendedChecklist ?? []).join(", ")} placeholder="Testar touch, Testar carga..." /></Field>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <button
            onClick={() => {
              setEditing(null);
              m.close();
            }}
            className="rounded-lg border border-border px-4 py-2 text-sm"
          >
            Cancelar
          </button>
          <button
            disabled={saving}
            onClick={() => {
              startSaving(async () => {
                try {
                  const year = Number(String(yearRef.current?.value ?? "").replace(/[^\d]/g, ""));
                  const parts = (partsRef.current?.value ?? "")
                    .split(",")
                    .map((s) => s.trim())
                    .filter(Boolean);
                  const defects = (defectsRef.current?.value ?? "")
                    .split(",")
                    .map((s) => s.trim())
                    .filter(Boolean);
                  const checklist = (checklistRef.current?.value ?? "")
                    .split(",")
                    .map((s) => s.trim())
                    .filter(Boolean);
                  const name = (nameRef.current?.value ?? "").trim();
                  const brand = marca.trim();
                  if (!name) {
                    toast.error("Informe o nome do modelo.");
                    nameRef.current?.focus();
                    return;
                  }
                  const chaveModelo = (n: string, b: string) => `${chaveNomeCadastro(b)}|${chaveNomeCadastro(n)}`;
                  const mudou = !editing || chaveModelo(editing.name, editing.brand) !== chaveModelo(name, brand);
                  const conflito = mudou
                    ? rows.find((r) => r.id !== editing?.id && chaveModelo(r.name, r.brand) === chaveModelo(name, brand))
                    : undefined;
                  if (conflito) {
                    toast.error(`Já existe o modelo “${[conflito.brand, conflito.name].filter(Boolean).join(" ")}” nesta loja. Abra o cadastro existente para editar.`);
                    nameRef.current?.focus();
                    return;
                  }

                  await upsertEquipamentoModelo(storeId, {
                    id: editing?.id,
                    name,
                    brand,
                    type: tipo.trim(),
                    year: Number.isFinite(year) ? year : 0,
                    averageRepairTime: (tempoRef.current?.value ?? "").trim(),
                    compatibleParts: parts,
                    commonDefects: defects,
                    recommendedChecklist: checklist,
                    active: (statusRef.current?.value ?? "Ativo") !== "Inativo",
                  });
                  await refresh();
                  setEditing(null);
                  m.close();
                  toast.success(editing ? "Modelo atualizado." : "Modelo cadastrado.");
                } catch (e) {
                  toast.error(mensagemErroCadastro(e, "Não foi possível salvar o modelo. Confira se ele já está cadastrado e tente de novo."));
                }
              });
            }}
            className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-60"
          >
            {saving ? "Salvando…" : "Salvar"}
          </button>
        </div>
      </Modal>
    </div>
  );
}

/* ───── CATEGORIAS ───── */
function CategoriasPanel({ storeId }: { storeId: string }) {
  const business = useStoreBusiness();
  const technical = business.resource("service.technical").operational;
  const allowAccessories = business.ready && business.resource("pdv.accessoryModelColor").operational;
  const allowCompatibility = business.ready && business.resource("catalog.deviceCompatibility").operational;
  const m = useToggle();
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  const [cats, setCats] = useState<CategoriaCadastroDTO[]>([]);
  const [brands, setBrands] = useState<MarcaCadastroDTO[]>([]);
  const nomes = useNomesDaLoja(storeId);
  const [mode, setMode] = useState<"categoria" | "marca">("categoria");
  const [catType, setCatType] = useState<"produto" | "servico" | "equipamento" | "geral">("produto");
  const [editingId, setEditingId] = useState<string | null>(null);
  /** O que já foi mexido na janela aberta; `undefined` = continua como abriu. */
  const [rascunho, setRascunho] = useState<{ nome?: string; tipo?: string; grupo?: string }>({});

  const nomeRef = useRef<HTMLInputElement | null>(null);
  const typeRef = useRef<HTMLSelectElement | null>(null);
  const statusRef = useRef<HTMLSelectElement | null>(null);

  const editingCategoria = useMemo(
    () => (editingId ? cats.find((c) => c.id === editingId) ?? null : null),
    [cats, editingId]
  );
  const editingMarca = useMemo(
    () => (editingId ? brands.find((b) => b.id === editingId) ?? null : null),
    [brands, editingId]
  );

  const modalNameDefault = mode === "marca" ? (editingMarca?.name ?? "") : (editingCategoria?.name ?? "");
  const modalTypeDefault = editingCategoria?.type ?? catType;
  const modalStatusDefault =
    mode === "marca"
      ? (editingMarca?.active === false ? "Inativo" : "Ativo")
      : (editingCategoria?.active === false ? "Inativo" : "Ativo");

  const abrir = (kind: "categoria" | "marca", tipo: typeof catType, id: string | null) => {
    setMode(kind);
    setCatType(tipo);
    setEditingId(id);
    setRascunho({});
    m.openIt();
  };

  // Clube: categoria de produto fora de um grupo deixa os produtos sem cashback.
  const clube = nomes.dados?.clube;
  const tipoNaJanela = rascunho.tipo ?? modalTypeDefault;
  const nomeNaJanela = (rascunho.nome ?? modalNameDefault).trim();
  /** Repetir um nome da lista reativa a categoria que já existe, com a grafia dela. */
  const nomeQueFica = (nome: string) => (editingId ? nome : encontrarNomeDuplicado(nome, cats.filter((c) => c.type === "produto"), (c) => c.name)?.name ?? nome);
  // Categoria que já é de produto abre na situação de hoje; nova abre sem escolha.
  const grupoDeHoje = clube && editingCategoria?.type === "produto" ? grupoDoNome(clube, editingCategoria.name)?.code ?? SEM_CASHBACK : "";
  const grupoEscolhido = rascunho.grupo ?? grupoDeHoje;

  const refresh = useMemo(
    () => async () => {
      setLoading(true);
      setErr(null);
      try {
        const [c, b] = await Promise.all([listCategorias(storeId), listMarcas(storeId)]);
        setCats(c);
        setBrands(b);
      } catch (e) {
        setErr(e instanceof Error ? e.message : "Falha ao carregar categorias/marcas");
      } finally {
        setLoading(false);
      }
    },
    [storeId]
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // Chips por id (nomes legados podem repetir) e em ordem alfabética pt-BR.
  const itemsFor = (kind: "produto" | "servico" | "equipamento" | "geral") =>
    ordenarPorNome(cats.filter((c) => c.active && c.type === kind), (c) => c.name).map((c) => ({ id: c.id, name: c.name }));

  const groups = [
    { l: "Categorias de produtos", items: itemsFor("produto"), t: "primary" as const, kind: "categoria" as const, catType: "produto" as const },
    { l: "Categorias de serviços", items: itemsFor("servico"), t: "info" as const, kind: "categoria" as const, catType: "servico" as const },
    { l: "Marcas", items: ordenarPorNome(brands.filter((b) => b.active), (b) => b.name).map((b) => ({ id: b.id, name: b.name })), t: "success" as const, kind: "marca" as const, catType: "geral" as const },
    { l: "Linhas de equipamentos", items: itemsFor("equipamento"), t: "warning" as const, kind: "categoria" as const, catType: "equipamento" as const },
    { l: "Tags globais", items: itemsFor("geral"), t: "default" as const, kind: "categoria" as const, catType: "geral" as const },
  ];
  return (
    <div className="grid w-full min-w-0 gap-6 md:grid-cols-2">
      {loading && <div className="text-sm text-muted-foreground">Carregando categorias…</div>}
      {err && <div className="text-sm text-destructive">{err}</div>}
      <NomesRepetidosCartao storeId={storeId} {...nomes} onMudou={refresh} />
      {groups.filter((g) => technical || g.catType !== "equipamento").map((g) => (
        <Card key={g.l} className="p-6">
          <SectionTitle
            title={g.l}
            action={
              <button
                className="flex items-center gap-1 rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground"
                onClick={() => abrir(g.kind, g.catType, null)}
              >
                <Plus className="h-3 w-3" /> Novo
              </button>
            }
          />
          {g.items.length === 0 && !loading && (
            <p className="text-sm text-muted-foreground">Nenhum item ativo. Use “Novo” para cadastrar.</p>
          )}
          <div className="flex min-w-0 flex-wrap gap-2">
            {g.items.map((i) => (
              <span
                key={i.id}
                className="group flex min-w-0 max-w-full items-center gap-1 rounded-lg border border-border bg-background text-sm text-foreground"
              >
                <button
                  type="button"
                  className="flex min-h-9 min-w-0 items-center gap-1 rounded-l-lg py-1.5 pl-3 pr-1 text-left hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  title={`Editar ${i.name}`}
                  onClick={() => abrir(g.kind, g.catType, i.id)}
                >
                  <Badge tone={g.t}>•</Badge>
                  <span className="truncate">{i.name}</span>
                </button>
                <button
                  type="button"
                  disabled={saving}
                  className="mr-1 grid h-8 w-8 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
                  title="Inativar"
                  aria-label={`Inativar ${i.name}`}
                  onClick={() => {
                    startSaving(async () => {
                      try {
                        if (g.kind === "marca") {
                          const b = brands.find((x) => x.id === i.id);
                          if (!b) return;
                          await upsertMarca(storeId, { id: b.id, name: b.name, type: b.type, active: false });
                        } else {
                          const c = cats.find((x) => x.id === i.id);
                          if (!c) return;
                          await upsertCategoria(storeId, { id: c.id, name: c.name, type: c.type, active: false });
                        }
                        await refresh();
                        toast.success(`“${i.name}” inativado. Para reativar, cadastre de novo com o mesmo nome.`);
                      } catch (e2) {
                        toast.error(mensagemErroCadastro(e2, "Não foi possível inativar."));
                      }
                    });
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </span>
            ))}
          </div>
        </Card>
      ))}

      {(allowAccessories || allowCompatibility) && (
        <Card className="p-6 md:col-span-2">
          <SectionTitle
            title="Cores e compatibilidade de acessórios"
            subtitle="Fonte oficial de cores da loja e acesso ao catálogo de aparelhos e compatibilidades."
            action={
              allowCompatibility ? (
                <Link
                  href="/dashboard/catalogo-aparelhos"
                  className="inline-flex items-center gap-1 rounded-lg border border-primary/40 bg-background px-3 py-1.5 text-xs font-medium text-primary hover:bg-primary/10"
                >
                  Abrir Compat <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
              ) : undefined
            }
          />
          {allowAccessories && <CoresPanel lojaHeader={storeId || null} />}
        </Card>
      )}

      <Modal
        open={m.open}
        onClose={() => {
          setEditingId(null);
          m.close();
        }}
        title={mode === "marca" ? (editingId ? "Editar marca" : "Nova marca") : (editingId ? "Editar categoria" : "Nova categoria")}
        size="md"
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2" key={m.open ? "open" : "closed"}>
          <Field label="Nome" span={2} required>
            <Input ref={nomeRef} defaultValue={modalNameDefault} onChange={(e) => { const nome = e.target.value; setRascunho((r) => ({ ...r, nome })); }} />
          </Field>
          {mode === "categoria" && (
            <Field label="Tipo" span={2}>
              <Select ref={typeRef} defaultValue={modalTypeDefault} onChange={(e) => { const tipo = e.target.value; setRascunho((r) => ({ ...r, tipo })); }}>
                <option value="produto">Produto</option>
                <option value="servico">Serviço</option>
                {technical && <option value="equipamento">Linha de equipamento</option>}
                <option value="geral">Tag geral</option>
              </Select>
            </Field>
          )}
          {mode === "categoria" && tipoNaJanela === "produto" && clube && (
            grupoDoNome(clube, nomeQueFica(nomeNaJanela)) || !clube.podeLigar ? (
              <div className="col-span-full min-w-0"><PerguntaClube clube={clube} nome={nomeQueFica(nomeNaJanela)} valor="" onMudar={() => {}} /></div>
            ) : (
              <Field label={GRUPO_NO_CLUBE} span={2}>
                <Select value={grupoEscolhido} disabled={saving} onChange={(e) => { const grupo = e.target.value; setRascunho((r) => ({ ...r, grupo })); }}><OpcoesDoClube clube={clube} /></Select>
              </Field>
            )
          )}
          <Field label="Status" span={2}>
            <Select ref={statusRef} defaultValue={modalStatusDefault}>
              <option>Ativo</option>
              <option>Inativo</option>
            </Select>
          </Field>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <button
            onClick={() => {
              setEditingId(null);
              m.close();
            }}
            className="rounded-lg border border-border px-4 py-2 text-sm"
          >
            Cancelar
          </button>
          <button
            disabled={saving}
            onClick={() => {
              startSaving(async () => {
                try {
                  const name = (nomeRef.current?.value ?? "").trim();
                  const active = (statusRef.current?.value ?? "Ativo") !== "Inativo";
                  if (!name) {
                    toast.error(mode === "marca" ? "Informe o nome da marca." : "Informe o nome da categoria.");
                    nomeRef.current?.focus();
                    return;
                  }
                  // Duplicidade sem caixa/acento/espaço, no mesmo tipo (mesmo critério do servidor).
                  const tipoAlvo = mode === "marca" ? (editingMarca?.type ?? "") : (typeRef.current?.value ?? catType);
                  const atualNome = mode === "marca" ? editingMarca?.name : editingCategoria?.name;
                  const mesmoTipo =
                    mode === "marca"
                      ? brands.filter((b) => b.type === tipoAlvo)
                      : cats.filter((c) => c.type === tipoAlvo);
                  const mudou =
                    !editingId || chaveNomeCadastro(atualNome) !== chaveNomeCadastro(name) ||
                    (mode === "categoria" && editingCategoria?.type !== tipoAlvo);
                  const dup = mudou ? encontrarNomeDuplicado(name, mesmoTipo, (x) => x.name, editingId) : null;
                  const rotulo = mode === "marca" ? "a marca" : "a categoria";
                  if (dup && (editingId || dup.active)) {
                    toast.error(`Já existe ${rotulo} “${dup.name}”. Abra o cadastro existente para editar.`);
                    nomeRef.current?.focus();
                    return;
                  }
                  // Salvou antes de o Clube responder: espera, e a pergunta aparece se for preciso.
                  const doProduto = mode === "categoria" && tipoAlvo === "produto";
                  const noClube = doProduto ? (nomes.dados ?? (await nomes.recarregar()))?.clube : null;
                  const faltaGrupo = active && precisaDeGrupo(noClube, nomeQueFica(name));
                  if (faltaGrupo && !grupoEscolhido) {
                    toast.error(ESCOLHA_O_GRUPO);
                    return;
                  }
                  // Só o nome mudou: os produtos que o usam mudam junto, na mesma gravação.
                  const emUso = mode === "marca" ? "marca" : tipoAlvo === "produto" ? "categoria" : tipoAlvo === "servico" ? "servico" : null;
                  const eraAtivo = mode === "marca" ? editingMarca?.active : editingCategoria?.active;
                  if (editingId && atualNome && emUso && nomes.dados?.podeMudar && atualNome !== name && active && eraAtivo && (mode === "marca" || editingCategoria?.type === tipoAlvo)) {
                    const r = await juntarNomesDaLoja(storeId, { tipo: emUso, trocas: [{ de: [atualNome], para: name, ...(faltaGrupo ? { grupo: grupoEscolhido === SEM_CASHBACK ? null : grupoEscolhido } : {}) }] });
                    if (!r.ok) { toast.error(r.message); return; }
                    notifyCatalogChanged(storeId);
                    await Promise.all([refresh(), nomes.recarregar()]);
                    setEditingId(null);
                    m.close();
                    const item = emUso === "servico" ? "serviço" : "produto";
                    toast.success(r.registros === 0 ? "Alterações salvas." : `Nome corrigido também em ${r.registros} ${item}${r.registros === 1 ? "" : "s"}.`);
                    return;
                  }
                  if (mode === "marca") {
                    await upsertMarca(storeId, {
                      id: editingMarca?.id,
                      name,
                      type: editingMarca?.type ?? "",
                      active,
                    });
                  } else {
                    const rawType = (typeRef.current?.value ?? catType).trim();
                    const t =
                      rawType === "produto" || rawType === "servico" || rawType === "equipamento" || rawType === "geral"
                        ? rawType
                        : "geral";
                    const salva = await upsertCategoria(storeId, {
                      id: editingCategoria?.id,
                      name,
                      type: t,
                      active,
                    });
                    if (faltaGrupo && grupoEscolhido !== SEM_CASHBACK) {
                      const r = await ligarCategoriaAoClube(storeId, { nome: salva.name, grupo: grupoEscolhido });
                      if (!r.ok) {
                        await Promise.all([refresh(), nomes.recarregar()]);
                        setEditingId(null);
                        m.close();
                        toast.error(`A categoria foi salva, mas não entrou no Clube. ${r.message} Depois, abra a categoria e escolha o grupo.`);
                        return;
                      }
                    }
                  }
                  await Promise.all([refresh(), nomes.recarregar()]);
                  setEditingId(null);
                  m.close();
                  toast.success(
                    dup
                      ? `${rotulo === "a marca" ? "Marca" : "Categoria"} “${dup.name}” reativada.`
                      : editingId
                        ? "Alterações salvas."
                        : `${rotulo === "a marca" ? "Marca cadastrada" : "Categoria cadastrada"}.`
                  );
                } catch (e) {
                  toast.error(mensagemErroCadastro(e, "Não foi possível salvar. Confira se o nome já está cadastrado e tente de novo."));
                }
              });
            }}
            className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-60"
          >
            {saving ? "Salvando…" : "Salvar"}
          </button>
        </div>
      </Modal>
    </div>
  );
}

/* ───── IMPORTAÇÃO ───── */
// Hub completo: Planilhas (real) + XML NF-e (preparatório) + Histórico.
// Implementação em ./ImportacaoHub.tsx — substitui o ImportFlow mock antigo.
function ImportacaoPanel() {
  return <ImportacaoHub />;
}

/* ───── AUDITORIA ───── */
function AuditoriaPanel() {
  const [logs, setLogs] = useState<AuditoriaItemDTO[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    listLogsAuditoriaCadastros()
      .then(setLogs)
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="w-full min-w-0">
      {!loading && logs.length > 0 && <p className="mb-3 text-sm text-muted-foreground">{contagem(logs.length, ["evento", "eventos"])}</p>}
      <Card className="p-6">
        {loading && <div className="text-sm text-muted-foreground">Carregando auditoria…</div>}
        {!loading && logs.length === 0 && <div className="text-sm text-muted-foreground">Nenhum evento registrado.</div>}
        <ol className="relative ml-3 space-y-6 border-l border-border pl-6">
          {logs.map((a) => (
            <li key={a.id} className="relative">
              <span className="absolute -left-[31px] top-1 grid h-5 w-5 place-items-center rounded-full bg-primary text-primary-foreground">
                <span className="h-2 w-2 rounded-full bg-primary-foreground" />
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone="primary">{a.acao}</Badge>
                <span className="font-medium text-foreground">{a.entidade}</span>
                <span className="text-xs text-muted-foreground">por {a.usuario}</span>
                <span className="ml-auto text-xs text-muted-foreground">{a.data}</span>
              </div>
              <div className="mt-2 grid gap-2 rounded-xl border border-border bg-background p-3 text-xs md:grid-cols-2">
                {a.antes && <div><span className="text-muted-foreground">Antes:</span> <span className="text-foreground">{a.antes}</span></div>}
                <div className={a.antes ? "" : "md:col-span-2"}><span className="text-muted-foreground">Detalhe:</span> <span className="text-foreground">{a.depois}</span></div>
                <div className="md:col-span-2 text-muted-foreground">Origem: <span className="font-mono">{a.ip}</span></div>
              </div>
            </li>
          ))}
        </ol>
      </Card>
    </div>
  );
}
