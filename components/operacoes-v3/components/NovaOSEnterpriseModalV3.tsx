"use client";

// ============================================================================
// Operações V3 — Nova OS Enterprise (5 Etapas Homologadas · 005 / C2)
// ----------------------------------------------------------------------------
// Consolida as 8 etapas originais nas 5 etapas homologadas pelo Founder:
//   1. Cliente
//   2. Equipamento
//   3. Recepção e diagnóstico
//   4. Serviços e valores
//   5. Garantia e conclusão
//
// Preserva 100% dos recursos produtivos:
//   • Busca de cliente existente, cadastro rápido PF/PJ, endereço expansível e
//     alerta de duplicidade.
//   • Autocomplete canônico de marca/modelo/cor (`DeviceCatalogAutocompleteV3`),
//     PIN/Senha/PatternPad 3×3 sem pulo de scroll, acessórios padrão e avulsos.
//   • Datas operacionais no fuso da loja (com entrada retroativa e guarda futura).
//   • Lançador 3 modos (`ServiceItemLauncherV3`) + seletor real de brindes/combo
//     (`GiftPickerV3`), `MoneyInputBRL`, triestado PR #437 (`movimentaEstoque`),
//     e sigilo RBAC (`podeVerCustos` oculta custo/lucro/margem).
//   • Garantias individuais por serviço (sugestão assistida + termo protegido)
//     e resumo final completo.
//   • Auto-save de rascunho SEM credenciais + proteção anti-perda ao fechar.
//   • Abertura rápida preservada (apenas mínimos obrigatórios) + modo "orcamento".
// ============================================================================

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Gift,
  KeyRound,
  Layers,
  Loader2,
  Package,
  Plus,
  Save,
  Search,
  ShieldCheck,
  Smartphone,
  Trash2,
  User,
  UserPlus,
  Wallet,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { listClientes } from "@/api/clientes";
import { useStoreSettings } from "@/lib/store-settings-provider";
import { criarOSComRecebimentoInicialV3ComResultado, criarOSPreOrcamentoV3ComResultado } from "@/lib/operacoes-v3/acoes-tela-resultado-actions";
import {
  extrairSplitsConfirmadosV3,
  modoExigeLancamentoFinanceiroAberturaV3,
  montarConfirmacaoRecebimentoInicialV3,
  splitInicialVazioV3,
  validarRecebimentoInicialV3,
  type RecebimentoInicialModoV3,
  type SplitInicialDraftV3,
} from "@/lib/operacoes-v3/recebimento-abertura-model";
import { formatarVencimentoV3, hojeLojaV3 } from "@/lib/operacoes-v3/recebimento-misto-model";
import { getCaixaSessaoAbertaV3, type CaixaSessaoV3 } from "@/lib/operacoes-v3/pdv-servico-actions";
import {
  formaLabelRecebimentoV3,
  somaSplitV3,
  type FormaRecebimentoV3,
} from "@/lib/operacoes-v3/payment-model";
import { datasOrcamentoRapidoPadraoV3 } from "@/lib/operacoes-v3/orcamento-rapido-model";
import { validadeConfiguradaDiasV3, type OrcamentoLinhaKindV3 } from "@/lib/operacoes-v3/orcamento-model";
import { preencherGarantiaPorTemplateV3 } from "@/lib/operacoes-v3/garantia-templates";
import { GARANTIA_CATALOGO_V3 } from "@/lib/operacoes-v3/garantia-textos";
import {
  GARANTIA_NAO_DEFINIDA_ID,
  classificarCoberturaGarantiaV3,
  escolherGarantiaGeralV3,
  exigeJustificativaGarantiaV3,
  normalizarGarantiaGeralRascunhoV3,
  normalizarGarantiaItemServicoV3,
  prazoModeloGarantiaV3,
  erroGarantiaLegalServicoV3,
  naturezaEfetivaGarantiaV3,
  NATUREZA_REPARO_ROTULO_V3,
  semCoberturaModeloGarantiaV3,
  type NaturezaReparoV3,
  opcoesGarantiaGeralV3,
  padraoGarantiaServicoV3,
  termoGarantiaEditadoManualV3,
  type PadraoGarantiaServicoV3,
} from "@/lib/operacoes-v3/garantia-padrao-model";
import {
  ACESSORIOS_PADRAO_V3,
  computeTotaisNovaOSV3,
  FORMA_PAGAMENTO_V3,
  LOCAL_FISICO_V3,
  novaOSDraftVazioV3,
  ORIGEM_V3,
  pagamentoFormaLabelV3,
  PRIORIDADE_V3,
  resolverDatasRecepcaoFormV3,
  TIPO_EQUIPAMENTO_V3,
  validarNovaOSDraftV3,
  type NovaOSClienteV3,
  type NovaOSDiagnosticoV3,
  type NovaOSDraftV3,
  type NovaOSEquipamentoV3,
  type NovaOSItemV3,
  type NovaOSPagamentoPrevistoV3,
  type NovaOSProblemaV3,
  type NovaOSRecepcaoV3,
} from "@/lib/operacoes-v3/nova-os-model";
import {
  clearNovaOSDraftV3,
  isNovaOSDraftMeaningfulV3,
  readNovaOSDraftV3,
  writeNovaOSDraftV3,
  type NovaOSDraftSnapshotV3,
} from "@/lib/operacoes-v3/nova-os-draft-storage";
import type { MovimentaEstoqueV3 } from "@/lib/operacoes-v3/movimenta-estoque-model";
import type { ProdutoCatalogoV3 } from "@/lib/operacoes-v3/produto-link";
import {
  ancoraDiaIsoV3,
  campoAgoraV3,
  campoDeDataLidaV3,
  campoVazioV3,
  diaNaLojaV3,
  diasAtrasV3,
  formatarDataOperacionalV3,
  hojeNaLojaV3,
  lerDataOperacionalV3,
  montarDataOperacionalOpcionalV3,
  previsaoVencidaV3,
  type CampoDataOperacionalV3,
} from "@/lib/operacoes-v3/datas-operacionais-model";
import { useOperacoesV3 } from "../context/OperacoesV3Context";
import { ParcelasCreditoSelect } from "@/components/dashboard/vendas/parcelas-credito-select";
import { ButtonV3 } from "./UiV3";
import { DataOperacionalCampoV3 } from "./DataOperacionalCampoV3";
import { DeviceCatalogAutocompleteV3 } from "./DeviceCatalogAutocompleteV3";
import { GiftPickerV3, type GiftPickerModeV3, type SelectedGiftProductV3 } from "./GiftPickerV3";
import { MoneyInputBRL } from "./MoneyInputBRL";
import { mensagemErroCadastro } from "@/lib/cadastros/nome-cadastro";
import { SenhaDescontoV3 } from "./SenhaDescontoV3";
import { PatternPadV3 } from "./PatternPadV3";
import { ProductPickerV3 } from "./ProductPickerV3";
import {
  CHARGE_KIND_OPTIONS_V3,
  ServiceItemLauncherV3,
  type CatalogoServicoItemV3,
  type ManualItemDraftV3,
} from "./ServiceItemLauncherV3";
import { formatBRL } from "../lib/format";
import { valorOuErroV3 } from "../lib/resultado";
import { OsLoyaltyReceptionLive } from "@/components/fidelizacao/os/OsLoyaltyLiveMount";
import styles from "../operacoes-v3-skin.module.css";

interface ClienteOpcao {
  id: string;
  nome: string;
  telefone?: string;
  documento?: string;
}

/** `os` = Nova OS completa (padrão); `orcamento` = orçamento pré-OS pelo mesmo formulário. */
export type NovaOSModoV3 = "os" | "orcamento";

interface Props {
  open: boolean;
  storeId: string | null;
  onClose: () => void;
  onCreated: (osId: string) => void;
  modo?: NovaOSModoV3;
  /** Cliente já escolhido na ficha: entra preenchido quando a lista da loja carrega. */
  clienteId?: string | null;
}

type StepId = "cliente" | "equipamento" | "recepcao" | "itens" | "garantia";

const STEPS_V3: { id: StepId; numero: number; label: string; curto: string; icon: typeof User }[] = [
  { id: "cliente", numero: 1, label: "Cliente", curto: "Cliente", icon: User },
  { id: "equipamento", numero: 2, label: "Equipamento", curto: "Equipamento", icon: Smartphone },
  { id: "recepcao", numero: 3, label: "Recepção e diagnóstico", curto: "Recepção", icon: ClipboardList },
  { id: "itens", numero: 4, label: "Serviços e valores", curto: "Serviços", icon: Package },
  { id: "garantia", numero: 5, label: "Garantia e conclusão", curto: "Garantia", icon: ShieldCheck },
];

function chaveRascunhoV3(storeId: string | null, modo: NovaOSModoV3): string {
  const sid = (storeId ?? "").trim();
  return sid && modo === "orcamento" ? `${sid}::orcamento` : sid;
}

const inputCls =
  "w-full rounded-lg border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40";

function Campo({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-xs font-medium text-muted-foreground">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-[11px] text-muted-foreground">{hint}</span> : null}
    </label>
  );
}

/** Padrão canônico do serviço (mesmo do servidor). Rascunho antigo sem o prazo cru do cadastro usa o salvo. */
function padraoServico(srv: NovaOSItemV3): PadraoGarantiaServicoV3 {
  return padraoGarantiaServicoV3({
    descricao: srv.catalogoServicoId ? (srv.garantiaCatalogoNome ?? srv.descricao) : srv.descricao,
    prazoCatalogoDias: srv.catalogoServicoId ? (srv.garantiaCatalogoDias ?? srv.garantiaDias ?? 0) : undefined,
    natureza: srv.garantiaNatureza,
    ...(srv.catalogoServicoId ? { descricoesExtras: [srv.descricao] } : {}),
  });
}

/** Descrições que o servidor usa para a natureza (nome do cadastro + descrição da linha). */
function descricoesServico(srv: NovaOSItemV3): string[] {
  return srv.catalogoServicoId && srv.garantiaCatalogoNome ? [srv.garantiaCatalogoNome, srv.descricao] : [srv.descricao];
}

/** Escolha efetiva do serviço (o que vai ao servidor). */
function escolhaServico(srv: NovaOSItemV3): { modeloId: string; prazoDias: number } {
  return { modeloId: srv.garantiaModeloId ?? padraoServico(srv).modeloId, prazoDias: srv.garantiaDias ?? 0 };
}

/** Mesma trava do servidor: a garantia legal não é reduzida por permissão, PIN ou motivo. */
function erroLegalServico(srv: NovaOSItemV3): string | null {
  const e = escolhaServico(srv);
  return erroGarantiaLegalServicoV3({ descricoes: descricoesServico(srv), modeloId: e.modeloId, prazoDias: e.prazoDias, natureza: srv.garantiaNatureza });
}

/** Natureza da garantia escolhida + aviso do padrão + motivo quando a escolha reduz/diverge. */
function GarantiaServicoStatusV3({
  padrao,
  escolha,
  doCatalogo,
  padraoIncerto,
  natureza,
  descricoes,
  erroLegal,
  motivo,
  onMotivo,
}: {
  padrao: PadraoGarantiaServicoV3;
  escolha: { modeloId: string; prazoDias: number };
  natureza?: NaturezaReparoV3;
  descricoes?: string[];
  /** Bloqueio da garantia legal (irredutível — nenhum motivo o contorna). */
  erroLegal?: string | null;
  doCatalogo: boolean;
  /** Rascunho antigo sem o snapshot do cadastro: o servidor pode divergir; o motivo fica disponível. */
  padraoIncerto?: boolean;
  motivo: string;
  onMotivo: (v: string) => void;
}) {
  const classe = classificarCoberturaGarantiaV3({ ...escolha, natureza, descricao: descricoes?.join(" ") });
  const noPadrao = escolha.modeloId === padrao.modeloId && escolha.prazoDias === padrao.prazoDias;
  const exige = exigeJustificativaGarantiaV3(padrao, escolha, { doCatalogo });
  return (
    <div className="space-y-1.5" data-garantia-natureza={classe.tipo}>
      <p className="text-[11px] text-muted-foreground">
        <span className="font-semibold text-foreground">{classe.rotulo}</span>
        {classe.tipo === "a_definir" ? " · nenhuma cobertura é presumida; defina o modelo do serviço" : null}
      </p>
      {noPadrao && padrao.aviso ? (
        <p role="status" className="text-[11px] text-warning">
          {padrao.aviso}
        </p>
      ) : null}
      {erroLegal ? (
        <p role="alert" className="text-[11px] font-medium text-destructive">
          {erroLegal}
        </p>
      ) : null}
      {!erroLegal && (exige || (padraoIncerto && !noPadrao)) ? (
        <Campo label={exige ? "Motivo da alteração da garantia (obrigatório)" : "Motivo, se alterou o padrão do cadastro"}>
          <input
            className={cn(inputCls, "py-1.5 text-xs")}
            value={motivo}
            onChange={(e) => onMotivo(e.target.value)}
            placeholder="Altera o padrão cadastrado — exige permissão de garantia"
          />
        </Campo>
      ) : null}
    </div>
  );
}

function comDatasRecepcao(
  d: NovaOSDraftV3,
  entrada: CampoDataOperacionalV3,
  previsao: CampoDataOperacionalV3,
): NovaOSDraftV3 {
  const e = montarDataOperacionalOpcionalV3(entrada);
  const p = montarDataOperacionalOpcionalV3(previsao);
  return {
    ...d,
    recepcao: {
      ...d.recepcao,
      dataEntrada: e?.ok ? e.valor.iso : "",
      dataEntradaMeta: e?.ok ? e.valor.meta : undefined,
      previsaoEntrega: p?.ok ? p.valor.iso : undefined,
      previsaoEntregaMeta: p?.ok ? p.valor.meta : undefined,
    },
  };
}

function normalizeCmp(s?: string): string {
  return (s ?? "").replace(/\D+/g, "").trim();
}

export function NovaOSEnterpriseModalV3({ open, storeId, onClose, onCreated, modo = "os", clienteId = null }: Props) {
  // operadorAtual: mesmo rótulo que o servidor grava quando "Recebido por" fica em branco.
  const { podeVerCustos, operadorAtual = "" } = useOperacoesV3();
  const { pdvParams } = useStoreSettings();
  const orcamento = modo === "orcamento";
  const rascunhoId = chaveRascunhoV3(storeId, modo);

  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState<NovaOSDraftV3>(() => novaOSDraftVazioV3());
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  // Chave canônica do modelo escolhido no autocomplete (usada pelo GiftPickerV3)
  const [deviceModelKey, setDeviceModelKey] = useState<string | undefined>(undefined);
  // Acessório personalizado
  const [acessorioExtra, setAcessorioExtra] = useState("");
  // Seções expansíveis progressivas
  const [mostrarEndereco, setMostrarEndereco] = useState(false);
  const [mostrarDiagnostico, setMostrarDiagnostico] = useState(false);
  // Recebimento na abertura: padrão seguro = "posterior" (Receber na retirada),
  // sem forma pré-selecionada e com confirmação explícita obrigatória para lançamento real.
  const [recebimentoModo, setRecebimentoModo] = useState<RecebimentoInicialModoV3>("posterior");
  const [caixaSessao, setCaixaSessao] = useState<CaixaSessaoV3 | null>(null);
  const [splitsIniciais, setSplitsIniciais] = useState<SplitInicialDraftV3[]>(() => [splitInicialVazioV3()]);
  const [valorAPrazoInicial, setValorAPrazoInicial] = useState<number | null>(null);
  const [vencimentoAPrazoInicial, setVencimentoAPrazoInicial] = useState("");
  const [obsAPrazoInicial, setObsAPrazoInicial] = useState("");
  const [confirmacaoRecebimentoOpen, setConfirmacaoRecebimentoOpen] = useState(false);
  const [osCriadaPendentePag, setOsCriadaPendentePag] = useState<string | null>(null);
  const operacaoPagRef = useRef<string>("");

  // Datas e prazos (fuso oficial da loja)
  const [entradaCampo, setEntradaCampo] = useState<CampoDataOperacionalV3>(() =>
    modo === "orcamento" ? campoVazioV3() : campoAgoraV3(),
  );
  const [previsaoCampo, setPrevisaoCampo] = useState<CampoDataOperacionalV3>(() => campoVazioV3());
  const [errosDatas, setErrosDatas] = useState<Record<string, string>>({});
  const entradaRef = useRef<HTMLInputElement>(null);
  const previsaoRef = useRef<HTMLInputElement>(null);
  const bodyScrollRef = useRef<HTMLDivElement>(null);

  // Cliente
  const [clienteBusca, setClienteBusca] = useState("");
  const [clientes, setClientes] = useState<ClienteOpcao[]>([]);
  const [clientesLoading, setClientesLoading] = useState(false);

  // Pickers (Estoque & Brindes)
  const [productPickerOpen, setProductPickerOpen] = useState(false);
  const [giftPickerMode, setGiftPickerMode] = useState<GiftPickerModeV3 | null>(null);

  // Rascunho anti-perda
  const [restoreState, setRestoreState] = useState<NovaOSDraftSnapshotV3 | null>(null);
  const [closeConfirm, setCloseConfirm] = useState(false);
  const [pendingDiscard, setPendingDiscard] = useState<null | "reset" | "close">(null);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  // Garantia: protege termo editado manualmente contra sobrescrita
  const [garantiaTermoEditado, setGarantiaTermoEditado] = useState(false);
  const [termosServicosEditados, setTermosServicosEditados] = useState<Record<string, boolean>>({});

  const [pedirSenhaDesconto, setPedirSenhaDesconto] = useState(false);
  const descontoLiberadoRef = useRef(0);
  useEffect(() => {
    if (!open) return;
    setPedirSenhaDesconto(false);
    descontoLiberadoRef.current = 0;
    setSalvando(false);
    setErro(null);
    setClienteBusca("");
    setDeviceModelKey(undefined);
    setAcessorioExtra("");
    setMostrarEndereco(false);
    setMostrarDiagnostico(false);
    setRecebimentoModo("posterior");
    setSplitsIniciais([splitInicialVazioV3()]);
    setValorAPrazoInicial(null);
    setVencimentoAPrazoInicial("");
    setObsAPrazoInicial("");
    setConfirmacaoRecebimentoOpen(false);
    setOsCriadaPendentePag(null);
    operacaoPagRef.current = crypto.randomUUID();
    setProductPickerOpen(false);
    setGiftPickerMode(null);
    setGarantiaTermoEditado(false);
    setTermosServicosEditados({});
    setCloseConfirm(false);
    setPendingDiscard(null);

    setStep(0);
    const entradaInicial = orcamento ? campoVazioV3() : campoAgoraV3();
    setEntradaCampo(entradaInicial);
    setPrevisaoCampo(campoVazioV3());
    setErrosDatas({});
    setDraft(comDatasRecepcao(novaOSDraftVazioV3(), entradaInicial, campoVazioV3()));

    const sid = rascunhoId;
    const saved = sid ? readNovaOSDraftV3(sid) : null;
    if (saved && isNovaOSDraftMeaningfulV3(saved.draft)) {
      setRestoreState(saved);
      setSavedAt(saved.savedAt);
    } else {
      setRestoreState(null);
      setSavedAt(null);
    }
  }, [open, rascunhoId, orcamento]);

  // Auto-save (sempre sanitizado: senha nunca vai ao localStorage)
  useEffect(() => {
    if (!open || restoreState || salvando) return;
    const sid = rascunhoId;
    if (!sid || !isNovaOSDraftMeaningfulV3(draft)) return;
    const t = setTimeout(() => {
      const at = writeNovaOSDraftV3(sid, draft, step);
      if (at) setSavedAt(at);
    }, 600);
    return () => clearTimeout(t);
  }, [open, restoreState, salvando, rascunhoId, draft, step]);

  const requestClose = useCallback(() => {
    if (salvando) return;
    if (restoreState) {
      onClose();
      return;
    }
    if (isNovaOSDraftMeaningfulV3(draft)) {
      setCloseConfirm(true);
      return;
    }
    onClose();
  }, [salvando, restoreState, draft, onClose]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (productPickerOpen || giftPickerMode !== null || pedirSenhaDesconto) return;
      e.preventDefault();
      e.stopPropagation();
      if (confirmacaoRecebimentoOpen) {
        setConfirmacaoRecebimentoOpen(false);
        return;
      }
      if (pendingDiscard) {
        setPendingDiscard(null);
        return;
      }
      if (closeConfirm) {
        setCloseConfirm(false);
        return;
      }
      requestClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, productPickerOpen, giftPickerMode, pedirSenhaDesconto, confirmacaoRecebimentoOpen, pendingDiscard, closeConfirm, requestClose]);

  const continuarRascunho = useCallback(() => {
    if (!restoreState) return;
    // Rascunho antigo pode trazer modelo de serviço inexistente (ex.: `padrao_90`): normaliza.
    // Rascunho antigo: estado inicial `sem_garantia` (nunca escolhido) vira "a definir".
    setDraft({
      ...restoreState.draft,
      itens: restoreState.draft.itens.map(normalizarGarantiaItemServicoV3),
      garantia: normalizarGarantiaGeralRascunhoV3(restoreState.draft.garantia),
    });
    const r = restoreState.draft.recepcao;
    setEntradaCampo(campoDeDataLidaV3(lerDataOperacionalV3(r?.dataEntrada, r?.dataEntradaMeta)));
    setPrevisaoCampo(campoDeDataLidaV3(lerDataOperacionalV3(r?.previsaoEntrega, r?.previsaoEntregaMeta)));
    // Termo igual ao texto do modelo não é "edição manual" (senão a troca de modelo deixaria o termo antigo).
    setGarantiaTermoEditado(
      termoGarantiaEditadoManualV3(restoreState.draft.garantia?.modelo, restoreState.draft.garantia?.termo),
    );
    setMostrarEndereco(
      Boolean(restoreState.draft.cliente.endereco || restoreState.draft.cliente.cidade || restoreState.draft.cliente.cep),
    );
    setMostrarDiagnostico(
      Boolean(
        restoreState.draft.diagnostico.diagnosticoTecnico ||
          restoreState.draft.diagnostico.solucaoPrevista ||
          restoreState.draft.problema.observacoesInternas,
      ),
    );
    setStep(Math.min(Math.max(0, restoreState.step), STEPS_V3.length - 1));
    setRestoreState(null);
  }, [restoreState]);

  const confirmarDescarte = useCallback(() => {
    const sid = rascunhoId;
    if (sid) clearNovaOSDraftV3(sid);
    setSavedAt(null);
    if (pendingDiscard === "close") {
      onClose();
    } else {
      const entradaInicial = orcamento ? campoVazioV3() : campoAgoraV3();
      setEntradaCampo(entradaInicial);
      setPrevisaoCampo(campoVazioV3());
      setErrosDatas({});
      setDraft(comDatasRecepcao(novaOSDraftVazioV3(), entradaInicial, campoVazioV3()));
      setDeviceModelKey(undefined);
      setStep(0);
    }
    setRestoreState(null);
    setCloseConfirm(false);
    setPendingDiscard(null);
  }, [rascunhoId, orcamento, pendingDiscard, onClose]);

  // Carrega clientes reais e sessão de caixa aberta da unidade
  useEffect(() => {
    if (!open) return;
    const sid = (storeId ?? "").trim();
    if (!sid) {
      setClientes([]);
      setCaixaSessao(null);
      return;
    }
    let vivo = true;
    setClientesLoading(true);
    listClientes(sid)
      .then((rows) => {
        if (!vivo) return;
        setClientes(
          rows.map((c) => ({
            id: c.id,
            nome: c.nome,
            telefone: c.telefone ?? undefined,
            documento: c.documento ?? undefined,
          })),
        );
      })
      .catch(() => {
        if (vivo) setClientes([]);
      })
      .finally(() => {
        if (vivo) setClientesLoading(false);
      });
    if (!orcamento) {
      void getCaixaSessaoAbertaV3(sid)
        .then((s) => {
          if (vivo) setCaixaSessao(s);
        })
        .catch(() => {
          if (vivo) setCaixaSessao({ aberta: false });
        });
    }
    return () => {
      vivo = false;
    };
  }, [open, storeId, orcamento]);

  useEffect(() => {
    if (!open || !clienteId || restoreState) return;
    const c = clientes.find((x) => x.id === clienteId);
    if (c) setDraft((d) => (d.cliente.id || d.cliente.nome.trim() ? d : { ...d, cliente: { ...d.cliente, id: c.id, nome: c.nome, telefone: c.telefone, documento: c.documento } }));
  }, [open, clienteId, clientes, restoreState]);

  const setCliente = useCallback(
    (patch: Partial<NovaOSClienteV3>) => setDraft((d) => ({ ...d, cliente: { ...d.cliente, ...patch } })),
    [],
  );
  const setEquip = useCallback(
    (patch: Partial<NovaOSEquipamentoV3>) => setDraft((d) => ({ ...d, equipamento: { ...d.equipamento, ...patch } })),
    [],
  );
  const setRecepcao = useCallback(
    (patch: Partial<NovaOSRecepcaoV3>) => setDraft((d) => ({ ...d, recepcao: { ...d.recepcao, ...patch } })),
    [],
  );
  const setProblema = useCallback(
    (patch: Partial<NovaOSProblemaV3>) => setDraft((d) => ({ ...d, problema: { ...d.problema, ...patch } })),
    [],
  );
  const setDiagnostico = useCallback(
    (patch: Partial<NovaOSDiagnosticoV3>) => setDraft((d) => ({ ...d, diagnostico: { ...d.diagnostico, ...patch } })),
    [],
  );
  const setPagamento = useCallback(
    (patch: Partial<NovaOSPagamentoPrevistoV3>) => setDraft((d) => ({ ...d, pagamento: { ...d.pagamento, ...patch } })),
    [],
  );

  const clientesFiltrados = useMemo(() => {
    const q = clienteBusca.trim().toLowerCase();
    const base = q
      ? clientes.filter(
          (c) =>
            c.nome.toLowerCase().includes(q) ||
            (c.telefone ?? "").toLowerCase().includes(q) ||
            (c.documento ?? "").toLowerCase().includes(q),
        )
      : clientes;
    return base.slice(0, 25);
  }, [clientes, clienteBusca]);

  // Proteção contra duplicidade ao digitar novo cliente
  const possivelDuplicado = useMemo(() => {
    if (draft.cliente.id) return null;
    const docNum = normalizeCmp(draft.cliente.documento);
    const telNum = normalizeCmp(draft.cliente.telefone);
    const nomeLow = draft.cliente.nome.trim().toLowerCase();
    if (!docNum && !telNum && nomeLow.length < 4) return null;
    return (
      clientes.find((c) => {
        if (docNum.length >= 11 && normalizeCmp(c.documento) === docNum) return true;
        if (telNum.length >= 10 && normalizeCmp(c.telefone) === telNum) return true;
        if (nomeLow.length >= 4 && c.nome.trim().toLowerCase() === nomeLow) return true;
        return false;
      }) ?? null
    );
  }, [clientes, draft.cliente.id, draft.cliente.documento, draft.cliente.telefone, draft.cliente.nome]);

  const totais = useMemo(() => computeTotaisNovaOSV3(draft.itens, draft.desconto), [draft.itens, draft.desconto]);
  const brindesCusto = useMemo(
    () =>
      draft.itens
        .filter((i) => i.kind === "brinde")
        .reduce((acc, i) => acc + Math.max(0, i.quantidade || 0) * Math.max(0, i.custoUnitario || 0), 0),
    [draft.itens],
  );

  // Validação real por etapa (NUNCA mostra check verde em etapa incompleta!)
  const stepStatus = useMemo(() => {
    const clienteOk = draft.cliente.nome.trim().length > 0;
    const equipOk = draft.equipamento.marca.trim().length > 0 && draft.equipamento.modelo.trim().length > 0;
    const dataOk = orcamento || Boolean(montarDataOperacionalOpcionalV3(entradaCampo)?.ok);
    const recepcaoOk = draft.problema.defeitoRelatado.trim().length > 0 && dataOk;
    const itensOk = draft.itens.length > 0;
    const prontoCriarBase = clienteOk && equipOk && recepcaoOk;

    const pendencias: string[] = [];
    if (!clienteOk) pendencias.push("Cliente");
    if (!equipOk) pendencias.push("Marca/Modelo");
    if (!draft.problema.defeitoRelatado.trim()) pendencias.push("Defeito");
    if (!dataOk) pendencias.push("Data de entrada");
    const garantiaLegalOk = draft.itens.every((it) => it.categoria !== "servico" || !erroLegalServico(it));
    if (!garantiaLegalOk) pendencias.push("Garantia legal dos serviços");

    const prontoCriar = prontoCriarBase && garantiaLegalOk;
    return {
      byId: {
        cliente: clienteOk,
        equipamento: equipOk,
        recepcao: recepcaoOk,
        itens: itensOk,
        garantia: prontoCriar,
      } as Record<StepId, boolean>,
      prontoCriar,
      pendencias,
    };
  }, [draft, entradaCampo, orcamento]);

  const toggleAcessorio = (a: string) => {
    setEquip({
      acessorios: draft.equipamento.acessorios.includes(a)
        ? draft.equipamento.acessorios.filter((x) => x !== a)
        : [...draft.equipamento.acessorios, a],
    });
  };

  const adicionarAcessorioExtra = () => {
    const v = acessorioExtra.trim();
    if (!v) return;
    if (!draft.equipamento.acessorios.includes(v)) {
      setEquip({ acessorios: [...draft.equipamento.acessorios, v] });
    }
    setAcessorioExtra("");
  };

  // ---- Adição de itens (3 modos + brindes específicos) ----
  const onAddServicoCatalogo = (s: CatalogoServicoItemV3) => {
    // Mesmo padrão do servidor (prepararGarantiasAberturaV3): sem divergência = sem motivo exigido.
    const padrao = padraoGarantiaServicoV3({ descricao: s.nome, prazoCatalogoDias: s.garantia });
    const novo: NovaOSItemV3 = {
      id: `srv_${Date.now()}_${Math.round(Math.random() * 1e4)}`,
      categoria: "servico",
      descricao: s.nome,
      quantidade: 1,
      custoUnitario: podeVerCustos && typeof s.custo === "number" ? Math.max(0, s.custo) : 0,
      valorUnitario: Math.max(0, s.preco),
      kind: "cobrado",
      baixaEstoque: false,
      garantiaDias: padrao.prazoDias,
      garantiaModeloId: padrao.modeloId,
      garantiaCatalogoDias: Math.max(0, Math.trunc(s.garantia) || 0),
      garantiaCatalogoNome: s.nome,
      garantiaTermo: s.termo || undefined,
      prazoTexto: s.tempo && s.tempo !== "—" ? s.tempo : undefined,
      catalogoServicoId: s.id,
    };
    setDraft((d) => ({ ...d, itens: [...d.itens, novo] }));
    setErro(null);
  };

  const onAddProdutoEstoque = (p: ProdutoCatalogoV3) => {
    const novo: NovaOSItemV3 = {
      id: `pec_${Date.now()}_${Math.round(Math.random() * 1e4)}`,
      categoria: "peca",
      descricao: p.nome,
      quantidade: 1,
      custoUnitario: podeVerCustos ? Math.max(0, p.custo) : 0,
      valorUnitario: Math.max(0, p.preco),
      kind: "cobrado",
      baixaEstoque: true,
      movimentaEstoque: "sim",
      produtoId: p.id,
      sku: p.sku || undefined,
      barcode: p.barcode || undefined,
    };
    setDraft((d) => ({ ...d, itens: [...d.itens, novo] }));
    setErro(null);
  };

  const onAddManual = (m: ManualItemDraftV3) => {
    const padrao = m.categoria === "servico" ? padraoGarantiaServicoV3({ descricao: m.descricao }) : null;
    const novo: NovaOSItemV3 = {
      id: `man_${Date.now()}_${Math.round(Math.random() * 1e4)}`,
      categoria: m.categoria,
      descricao: m.descricao,
      quantidade: m.quantidade,
      custoUnitario: m.custoUnitario,
      valorUnitario: m.kind === "cobrado" ? m.valorUnitario : 0,
      kind: m.kind,
      baixaEstoque: false,
      ...(padrao ? { garantiaDias: padrao.prazoDias, garantiaModeloId: padrao.modeloId } : {}),
    };
    setDraft((d) => ({ ...d, itens: [...d.itens, novo] }));
    setErro(null);
  };

  const onConfirmGifts = (selected: SelectedGiftProductV3[]) => {
    const novos: NovaOSItemV3[] = selected.map((sel) => ({
      id: `gft_${Date.now()}_${Math.round(Math.random() * 1e5)}`,
      categoria: "peca",
      descricao: sel.produto.nome,
      quantidade: sel.quantidade,
      custoUnitario: podeVerCustos ? Math.max(0, sel.produto.custo) : 0,
      valorUnitario: 0,
      kind: "brinde",
      baixaEstoque: sel.movimentaEstoque === "sim",
      movimentaEstoque: sel.movimentaEstoque,
      produtoId: sel.produto.id,
      sku: sel.produto.sku || undefined,
      barcode: sel.produto.barcode || undefined,
    }));
    setDraft((d) => ({ ...d, itens: [...d.itens, ...novos] }));
    setErro(null);
  };

  const removeItem = (id: string) => setDraft((d) => ({ ...d, itens: d.itens.filter((i) => i.id !== id) }));
  const updItem = (id: string, patch: Partial<NovaOSItemV3>) =>
    setDraft((d) => ({ ...d, itens: d.itens.map((i) => (i.id === id ? { ...i, ...patch } : i)) }));

  const escolherCliente = (c: ClienteOpcao) => {
    setCliente({ id: c.id, nome: c.nome, telefone: c.telefone, documento: c.documento });
    setClienteBusca("");
  };
  const limparCliente = () => setCliente({ id: undefined, nome: "", telefone: undefined, documento: undefined });

  const escolherGarantia = (id: string) => {
    setDraft((d) => ({ ...d, garantia: escolherGarantiaGeralV3(id, d.garantia, garantiaTermoEditado) }));
  };

  const restaurarTextoModelo = () => {
    setDraft((d) => {
      const p = preencherGarantiaPorTemplateV3(d.garantia.modelo, { termoEditadoManual: false });
      if (!p) return d;
      return { ...d, garantia: { ...d.garantia, prazoDias: p.prazoDias, termo: p.termo } };
    });
    setGarantiaTermoEditado(false);
  };

  const stepDoErro = (msg: string): number => {
    const idx = (id: StepId) => Math.max(0, STEPS_V3.findIndex((s) => s.id === id));
    if (/cliente/i.test(msg)) return idx("cliente");
    if (/marca e modelo/i.test(msg)) return idx("equipamento");
    if (/defeito|entrada|previs/i.test(msg)) return idx("recepcao");
    if (/item|quantidade/i.test(msg)) return idx("itens");
    return step;
  };

  const marcarErrosDatas = (erros: { campo: string; mensagem: string }[]): boolean => {
    if (erros.length === 0) {
      setErrosDatas({});
      return false;
    }
    setErrosDatas(Object.fromEntries(erros.map((e) => [e.campo, e.mensagem])));
    setStep(STEPS_V3.findIndex((s) => s.id === "recepcao"));
    const alvo = erros[0]!.campo === "previsaoEntrega" ? previsaoRef : entradaRef;
    requestAnimationFrame(() => alvo.current?.focus());
    return true;
  };

  const extracaoSplits = useMemo(
    () => extrairSplitsConfirmadosV3(splitsIniciais, { permitirVazio: recebimentoModo === "misto_agora" }),
    [splitsIniciais, recebimentoModo],
  );
  const splitsConfirmados = useMemo(
    () => (extracaoSplits.ok ? extracaoSplits.splits : []),
    [extracaoSplits],
  );
  const valorRecebidoAgora = useMemo(() => somaSplitV3(splitsConfirmados), [splitsConfirmados]);
  const valorAPrazoNum = useMemo(
    () => (recebimentoModo === "misto_agora" ? Math.round((Number(valorAPrazoInicial) || 0) * 100) / 100 : 0),
    [recebimentoModo, valorAPrazoInicial],
  );
  const exigeLancamentoAbertura = !orcamento && modoExigeLancamentoFinanceiroAberturaV3(recebimentoModo);
  const validacaoRecebimento = useMemo(() => {
    if (exigeLancamentoAbertura && !extracaoSplits.ok) {
      return { ok: false as const, erro: extracaoSplits.erro };
    }
    return validarRecebimentoInicialV3({
      recebimento: {
        modo: recebimentoModo,
        splits: splitsConfirmados,
        saldoAPrazo:
          recebimentoModo === "misto_agora" && valorAPrazoNum > 0
            ? {
                valor: valorAPrazoNum,
                vencimento: vencimentoAPrazoInicial.trim(),
                observacao: obsAPrazoInicial.trim() || undefined,
              }
            : undefined,
      },
      totalOS: totais.total,
      exigirConfirmacaoExplicita: false,
    });
  }, [
    exigeLancamentoAbertura,
    extracaoSplits,
    recebimentoModo,
    splitsConfirmados,
    valorAPrazoNum,
    vencimentoAPrazoInicial,
    obsAPrazoInicial,
    totais.total,
  ]);
  const hojeIsoLoja = useMemo(() => hojeLojaV3(), []);

  const executarCriacaoOS = async (confirmadoExplicitamente: boolean) => {
    setErro(null);
    const sid = (storeId ?? "").trim();
    if (!sid) {
      setErro("Selecione uma unidade ativa para abrir a OS.");
      return;
    }
    const datas = resolverDatasRecepcaoFormV3(
      { entrada: entradaCampo, previsao: previsaoCampo },
      { entradaObrigatoria: !orcamento },
    );
    if (marcarErrosDatas(datas.erros)) {
      setErro("Revise as datas da recepção.");
      return;
    }
    const comDatas = comDatasRecepcao(draft, entradaCampo, previsaoCampo);
    const invalido = validarNovaOSDraftV3(comDatas);
    if (invalido) {
      setErro(invalido);
      setStep(stepDoErro(invalido));
      return;
    }
    // A senha vale para este desconto, nesta abertura; aumentar o desconto pede de novo.
    if (totais.desconto > descontoLiberadoRef.current + 0.009) {
      setPedirSenhaDesconto(true);
      return;
    }

    if (exigeLancamentoAbertura) {
      if (!validacaoRecebimento.ok) {
        setErro(validacaoRecebimento.erro);
        setStep(STEPS_V3.findIndex((s) => s.id === "itens"));
        return;
      }
      if (validacaoRecebimento.exigeCaixaAberto && !caixaSessao?.aberta) {
        setErro("Abra o caixa na unidade para registrar recebimento em dinheiro, PIX ou cartão na abertura.");
        setStep(STEPS_V3.findIndex((s) => s.id === "itens"));
        return;
      }
      if (!confirmadoExplicitamente) {
        setConfirmacaoRecebimentoOpen(true);
        return;
      }
    }

    setSalvando(true);
    try {
      if (orcamento) {
        const { os } = valorOuErroV3(
          await criarOSPreOrcamentoV3ComResultado(sid, comDatas, {
            dataProposta: datasOrcamentoRapidoPadraoV3().dataProposta,
            validadeDias: validadeConfiguradaDiasV3(pdvParams.validadeOrcamentoDias),
          }),
        );
        clearNovaOSDraftV3(rascunhoId);
        setSavedAt(null);
        onCreated(os.id);
        return;
      }

      const confirmacaoExplicita =
        exigeLancamentoAbertura && validacaoRecebimento.ok
          ? montarConfirmacaoRecebimentoInicialV3(
              validacaoRecebimento.splits,
              validacaoRecebimento.saldoAPrazo,
            )
          : undefined;

      const res = valorOuErroV3(await criarOSComRecebimentoInicialV3ComResultado(
        sid,
        comDatas,
        {
          modo: recebimentoModo,
          splits: exigeLancamentoAbertura ? splitsConfirmados : [],
          saldoAPrazo:
            recebimentoModo === "misto_agora" && valorAPrazoNum > 0
              ? {
                  valor: valorAPrazoNum,
                  vencimento: vencimentoAPrazoInicial.trim(),
                  observacao: obsAPrazoInicial.trim() || undefined,
                }
              : undefined,
          confirmacaoExplicita,
          operacaoId: operacaoPagRef.current || crypto.randomUUID(),
          observacao: draft.pagamento.observacao,
        },
        osCriadaPendentePag ? { osIdExistente: osCriadaPendentePag } : undefined,
      ));

      setConfirmacaoRecebimentoOpen(false);
      if (!res.recebimentoOk && res.osJaCriada) {
        // OS foi criada com sucesso; apenas o pagamento falhou — NÃO duplica OS!
        setOsCriadaPendentePag(res.os.id);
        setErro(
          `${res.recebimentoErro ?? "Falha ao registrar o recebimento."} A OS ${res.os.codigo} já foi criada — clique novamente para tentar só o recebimento ou abra a OS na aba Recebimento.`,
        );
        return;
      }

      clearNovaOSDraftV3(rascunhoId);
      setSavedAt(null);
      setOsCriadaPendentePag(null);
      onCreated(res.os.id);
    } catch (e) {
      setConfirmacaoRecebimentoOpen(false);
      setErro(mensagemErroCadastro(e, orcamento ? "Não foi possível registrar o orçamento." : "Não foi possível abrir a O.S."));
      marcarErrosDatas(
        resolverDatasRecepcaoFormV3(
          { entrada: entradaCampo, previsao: previsaoCampo },
          { entradaObrigatoria: !orcamento },
        ).erros,
      );
    } finally {
      setSalvando(false);
    }
  };

  const handleCriar = () => void executarCriacaoOS(false);

  const entradaLida = lerDataOperacionalV3(draft.recepcao.dataEntrada, draft.recepcao.dataEntradaMeta);
  const previsaoLida = lerDataOperacionalV3(draft.recepcao.previsaoEntrega, draft.recepcao.previsaoEntregaMeta);
  const diasRetroativo = diasAtrasV3(entradaLida);

  const servicosDoDraft = useMemo(() => draft.itens.filter((i) => i.categoria === "servico"), [draft.itens]);
  const deviceLabel = [draft.equipamento.marca, draft.equipamento.modelo].filter(Boolean).join(" ").trim();
  const currentStepId = STEPS_V3[step]?.id ?? "cliente";

  if (!open) return null;

  return (
    <div
      className={cn(styles.skin, "fixed inset-0 z-[60] flex items-center justify-center bg-black/55 p-2 sm:p-4")}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) requestClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={orcamento ? "Novo orçamento pré-OS" : "Nova Ordem de Serviço"}
        className="relative flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-2xl"
      >
        {/* CABEÇALHO COMPACTO */}
        <header className="flex flex-none items-center gap-3 border-b border-border bg-card px-4 py-3 sm:px-5">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="truncate text-base font-semibold text-foreground">
                {orcamento ? "Novo orçamento (Pré-OS)" : "Nova Ordem de Serviço"}
              </h2>
              <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                Etapa {step + 1} de {STEPS_V3.length}
              </span>
              {savedAt ? (
                <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                  <Save className="h-3 w-3" aria-hidden /> Rascunho {horaCurta(savedAt)}
                </span>
              ) : null}
            </div>
            <p className="text-xs text-muted-foreground">
              {orcamento
                ? "Proposta comercial sem entrada física obrigatória — converte para OS na aprovação."
                : "Preencha apenas Cliente, Aparelho e Defeito para abertura rápida, ou complete as 5 etapas."}
            </p>
          </div>
          <button
            type="button"
            onClick={requestClose}
            className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label="Fechar"
          >
            <X className="h-5 w-5" />
          </button>
        </header>

        {/* STEPPER 5 ETAPAS (1 LINHA LIMPA NO DESKTOP) */}
        <nav
          aria-label="Etapas da abertura"
          className="flex flex-none items-center gap-1.5 overflow-x-auto border-b border-border bg-muted/25 px-4 py-2 sm:px-5"
        >
          {STEPS_V3.map((s, idx) => {
            const active = idx === step;
            const complete = stepStatus.byId[s.id];
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  setStep(idx);
                  bodyScrollRef.current?.scrollTo({ top: 0 });
                }}
                aria-current={active ? "step" : undefined}
                // Protótipo 005: atual = fundo rebaixado + borda forte + número ink; concluída = sucesso
                // (só quando os obrigatórios da etapa são válidos); pendente = neutra. Nunca vermelho.
                className={cn(
                  "flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors",
                  active
                    ? "border-[var(--ops-v3-ink)] bg-[var(--ops-v3-muted-bg)] font-semibold text-[var(--ops-v3-ink)]"
                    : complete
                      ? "border-[var(--ops-v3-success-bd)] bg-[var(--ops-v3-success-bg)] text-[var(--ops-v3-success-fg)] hover:border-[var(--ops-v3-success)]"
                      : "border-[var(--ops-v3-line)] bg-[var(--ops-v3-surface)] text-[var(--ops-v3-muted)] hover:bg-[var(--ops-v3-muted-bg)] hover:text-[var(--ops-v3-ink)]",
                )}
              >
                <span
                  className={cn(
                    "inline-flex h-4 w-4 items-center justify-center rounded-full text-[10px] font-bold",
                    complete && !active
                      ? "bg-[var(--ops-v3-success)] text-[var(--ops-v3-surface)]"
                      : active
                        ? "bg-[var(--ops-v3-action)] text-[var(--ops-v3-action-fg)]"
                        : "bg-[var(--ops-v3-muted-bg)] text-[var(--ops-v3-muted)]",
                  )}
                >
                  {complete ? <Check className="h-2.5 w-2.5" /> : s.numero}
                </span>
                <span className="hidden md:inline">{s.label}</span>
                <span className="md:hidden">{s.curto}</span>
              </button>
            );
          })}
        </nav>

        {/* ALERTA DE ERRO */}
        {erro ? (
          <div
            role="alert"
            className="flex flex-none items-center gap-2 border-b border-destructive/30 bg-destructive/10 px-5 py-2 text-xs font-medium text-destructive"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span className="min-w-0 flex-1">{erro}</span>
          </div>
        ) : null}

        {/* CORPO COM SCROLL INTERNO */}
        <div ref={bodyScrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">
          {/* ================================================================
              ETAPA 1 — CLIENTE
              ================================================================ */}
          {currentStepId === "cliente" ? (
            <div className="space-y-4">
              {draft.cliente.id ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-success/40 bg-success/5 p-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-success">Cliente vinculado ao cadastro oficial</p>
                    <p className="truncate text-sm font-semibold text-foreground">{draft.cliente.nome}</p>
                    <p className="text-xs text-muted-foreground">
                      {[draft.cliente.telefone, draft.cliente.documento].filter(Boolean).join(" · ") || "Sem telefone/documento"}
                    </p>
                  </div>
                  <ButtonV3 variant="outline" onClick={limparCliente}>
                    Trocar cliente
                  </ButtonV3>
                </div>
              ) : (
                <div className="space-y-2 rounded-xl border border-border bg-muted/20 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold text-foreground">Buscar cliente já cadastrado</p>
                    {clientesLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" /> : null}
                  </div>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                    <input
                      className={cn(inputCls, "pl-9")}
                      value={clienteBusca}
                      onChange={(e) => setClienteBusca(e.target.value)}
                      placeholder="Nome, telefone ou CPF/CNPJ…"
                    />
                  </div>
                  {clienteBusca.trim() ? (
                    <div className="max-h-44 overflow-y-auto rounded-lg border border-border bg-background p-1">
                      {clientesFiltrados.length === 0 ? (
                        <p className="px-3 py-2 text-xs text-muted-foreground">
                          Nenhum cliente encontrado — preencha os campos abaixo para cadastrar automaticamente.
                        </p>
                      ) : (
                        clientesFiltrados.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => escolherCliente(c)}
                            className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left text-xs hover:bg-muted"
                          >
                            <span className="truncate font-medium text-foreground">{c.nome}</span>
                            <span className="shrink-0 text-muted-foreground">
                              {[c.telefone, c.documento].filter(Boolean).join(" · ") || "Sem contato"}
                            </span>
                          </button>
                        ))
                      )}
                    </div>
                  ) : null}
                </div>
              )}

              {/* Clube / Fidelização na Recepção (C8 · fail-closed quando loja desligada, nunca bloqueia a OS) */}
              {draft.cliente.id ? (
                <OsLoyaltyReceptionLive
                  storeId={storeId}
                  clienteId={draft.cliente.id}
                  customerName={draft.cliente.nome}
                  customerPhone={draft.cliente.telefone}
                  osTotalCentavos={Math.round((totais.total || 0) * 100)}
                  serviceDescription={draft.problema.defeitoRelatado || null}
                />
              ) : null}

              {/* Proteção contra duplicidade */}
              {possivelDuplicado ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/40 bg-warning/10 p-3 text-xs">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-warning">Possível cliente duplicado encontrado</p>
                    <p className="text-foreground">
                      {possivelDuplicado.nome}
                      {possivelDuplicado.telefone ? ` · ${possivelDuplicado.telefone}` : ""}
                      {possivelDuplicado.documento ? ` · ${possivelDuplicado.documento}` : ""}
                    </p>
                  </div>
                  <ButtonV3 variant="outline" onClick={() => escolherCliente(possivelDuplicado)}>
                    <UserPlus className="h-3.5 w-3.5" />
                    Vincular existente
                  </ButtonV3>
                </div>
              ) : null}

              {/* Dados do cliente (PF / PJ) */}
              <div className="space-y-3 rounded-xl border border-border bg-background/50 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-foreground">
                    {draft.cliente.id ? "Dados do cliente" : "Novo cliente rápido"}
                  </p>
                  <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5 text-xs">
                    {(["PF", "PJ"] as const).map((tipo) => (
                      <button
                        key={tipo}
                        type="button"
                        onClick={() => setCliente({ tipo })}
                        className={cn(
                          "rounded-md px-2.5 py-1 font-medium transition-colors",
                          draft.cliente.tipo === tipo
                            ? "bg-primary text-primary-foreground"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {tipo === "PF" ? "Pessoa Física" : "Pessoa Jurídica"}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <Campo label={draft.cliente.tipo === "PJ" ? "Razão social / Nome *" : "Nome completo *"}>
                    <input
                      className={inputCls}
                      value={draft.cliente.nome}
                      onChange={(e) => setCliente({ nome: e.target.value })}
                      placeholder={draft.cliente.tipo === "PJ" ? "Ex.: Empresa XYZ Ltda" : "Ex.: Maria da Silva"}
                    />
                  </Campo>
                  <Campo label="Telefone / WhatsApp">
                    <input
                      className={inputCls}
                      value={draft.cliente.telefone ?? ""}
                      onChange={(e) => setCliente({ telefone: e.target.value })}
                      placeholder="(11) 99999-9999"
                    />
                  </Campo>
                  <Campo label={draft.cliente.tipo === "PJ" ? "CNPJ" : "CPF"}>
                    <input
                      className={inputCls}
                      value={draft.cliente.documento ?? ""}
                      onChange={(e) => setCliente({ documento: e.target.value })}
                      placeholder={draft.cliente.tipo === "PJ" ? "00.000.000/0001-00" : "000.000.000-00"}
                    />
                  </Campo>
                  <Campo label="E-mail (opcional)">
                    <input
                      type="email"
                      className={inputCls}
                      value={draft.cliente.email ?? ""}
                      onChange={(e) => setCliente({ email: e.target.value })}
                      placeholder="cliente@email.com"
                    />
                  </Campo>
                </div>

                {/* Endereço e complemento expansível */}
                <div className="border-t border-border/60 pt-2">
                  <button
                    type="button"
                    onClick={() => setMostrarEndereco((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
                  >
                    <ChevronDown className={cn("h-3.5 w-3.5 transition-transform", mostrarEndereco && "rotate-180")} />
                    {mostrarEndereco ? "Ocultar endereço e complemento" : "Adicionar endereço e complemento (opcional)"}
                  </button>
                  {mostrarEndereco ? (
                    <div className="mt-3 grid gap-3 sm:grid-cols-3">
                      <Campo label="CEP">
                        <input
                          className={inputCls}
                          value={draft.cliente.cep ?? ""}
                          onChange={(e) => setCliente({ cep: e.target.value })}
                          placeholder="00000-000"
                        />
                      </Campo>
                      <Campo label="Cidade">
                        <input
                          className={inputCls}
                          value={draft.cliente.cidade ?? ""}
                          onChange={(e) => setCliente({ cidade: e.target.value })}
                          placeholder="São Paulo"
                        />
                      </Campo>
                      <Campo label="UF">
                        <input
                          className={inputCls}
                          maxLength={2}
                          value={draft.cliente.uf ?? ""}
                          onChange={(e) => setCliente({ uf: e.target.value.toUpperCase() })}
                          placeholder="SP"
                        />
                      </Campo>
                      <div className="sm:col-span-3">
                        <Campo label="Endereço completo">
                          <input
                            className={inputCls}
                            value={draft.cliente.endereco ?? ""}
                            onChange={(e) => setCliente({ endereco: e.target.value })}
                            placeholder="Rua, número, bairro, complemento"
                          />
                        </Campo>
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}

          {/* ================================================================
              ETAPA 2 — EQUIPAMENTO
              ================================================================ */}
          {currentStepId === "equipamento" ? (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <Campo label="Tipo de equipamento">
                  <select
                    className={inputCls}
                    value={draft.equipamento.tipo}
                    onChange={(e) => setEquip({ tipo: e.target.value })}
                  >
                    {TIPO_EQUIPAMENTO_V3.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </Campo>
                <Campo label="IMEI / Número de série (opcional)">
                  <input
                    className={inputCls}
                    value={draft.equipamento.imei ?? ""}
                    onChange={(e) => setEquip({ imei: e.target.value })}
                    placeholder="Ex.: 358912093847123"
                  />
                </Campo>
              </div>

              {/* Autocomplete canônico de Marca, Modelo e Cor */}
              <DeviceCatalogAutocompleteV3
                storeId={storeId}
                marca={draft.equipamento.marca}
                modelo={draft.equipamento.modelo}
                cor={draft.equipamento.cor ?? ""}
                onChange={(patch) => {
                  const equipPatch: Partial<NovaOSEquipamentoV3> = {};
                  if (patch.marca !== undefined) equipPatch.marca = patch.marca;
                  if (patch.modelo !== undefined) equipPatch.modelo = patch.modelo;
                  if (patch.cor !== undefined) equipPatch.cor = patch.cor;
                  setEquip(equipPatch);
                  if ("modelKey" in patch) setDeviceModelKey(patch.modelKey);
                }}
              />

              {/* Senha de desbloqueio (PIN / Alfanumérica / Padrão 3×3) */}
              <div className="space-y-3 rounded-xl border border-border bg-muted/15 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    <KeyRound className="h-3.5 w-3.5 text-primary" /> Senha de desbloqueio (opcional)
                  </span>
                  <div className="inline-flex rounded-lg border border-border bg-background p-0.5 text-xs">
                    {(
                      [
                        ["numerica", "PIN numérico"],
                        ["texto", "Alfanumérica"],
                        ["padrao", "Padrão 3×3"],
                      ] as const
                    ).map(([k, lbl]) => (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setEquip({ senhaTipo: k, senha: "" })}
                        className={cn(
                          "rounded-md px-2.5 py-1 font-medium transition-colors",
                          draft.equipamento.senhaTipo === k
                            ? "bg-primary text-primary-foreground"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>

                {draft.equipamento.senhaTipo === "padrao" ? (
                  <PatternPadV3
                    value={draft.equipamento.senha ?? ""}
                    onChange={(v) => setEquip({ senha: v })}
                  />
                ) : (
                  <input
                    className={inputCls}
                    type="text"
                    inputMode={draft.equipamento.senhaTipo === "numerica" ? "numeric" : "text"}
                    value={draft.equipamento.senha ?? ""}
                    onChange={(e) => setEquip({ senha: e.target.value })}
                    placeholder={
                      draft.equipamento.senhaTipo === "numerica" ? "Ex.: 2580" : "Digite a senha de tela"
                    }
                    autoComplete="off"
                  />
                )}
                <p className="text-[11px] text-muted-foreground">
                  Privacidade garantida: a senha nunca é gravada no rascunho local e nunca é impressa em documentos comerciais.
                </p>
              </div>

              {/* Acessórios recebidos do cliente (não confundir com brindes!) */}
              <div className="space-y-2.5 rounded-xl border border-border bg-background/50 p-3.5">
                <p className="text-xs font-semibold text-foreground">
                  Acessórios recebidos do cliente na entrada
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {ACESSORIOS_PADRAO_V3.map((ac) => {
                    const checked = draft.equipamento.acessorios.includes(ac);
                    return (
                      <button
                        key={ac}
                        type="button"
                        onClick={() => toggleAcessorio(ac)}
                        className={cn(
                          "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                          checked
                            ? "border-primary bg-primary/10 text-primary"
                            : "border-border bg-background text-muted-foreground hover:bg-muted",
                        )}
                      >
                        {checked ? "✓ " : "+ "}
                        {ac}
                      </button>
                    );
                  })}
                  {draft.equipamento.acessorios
                    .filter((a) => !ACESSORIOS_PADRAO_V3.includes(a))
                    .map((custom) => (
                      <button
                        key={custom}
                        type="button"
                        onClick={() => toggleAcessorio(custom)}
                        className="rounded-full border border-primary bg-primary/10 px-3 py-1 text-xs font-medium text-primary"
                      >
                        ✓ {custom} ×
                      </button>
                    ))}
                </div>
                <div className="flex gap-2">
                  <input
                    className={cn(inputCls, "py-1.5 text-xs")}
                    value={acessorioExtra}
                    onChange={(e) => setAcessorioExtra(e.target.value)}
                    placeholder="Outro acessório recebido (ex.: Caneta S-Pen, Case original)…"
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        adicionarAcessorioExtra();
                      }
                    }}
                  />
                  <ButtonV3 variant="outline" onClick={adicionarAcessorioExtra} disabled={!acessorioExtra.trim()}>
                    <Plus className="h-3.5 w-3.5" /> Incluir
                  </ButtonV3>
                </div>
              </div>
            </div>
          ) : null}

          {/* ================================================================
              ETAPA 3 — RECEPÇÃO E DIAGNÓSTICO
              ================================================================ */}
          {currentStepId === "recepcao" ? (
            <div className="space-y-4">
              {/* Defeito relatado (principal campo obrigatório) */}
              <Campo label="Defeito relatado pelo cliente *">
                <textarea
                  rows={3}
                  className={inputCls}
                  value={draft.problema.defeitoRelatado}
                  onChange={(e) => setProblema({ defeitoRelatado: e.target.value })}
                  placeholder="Descreva o problema informado pelo cliente no balcão…"
                />
              </Campo>

              {/* Condição física */}
              <Campo label="Condição física do aparelho na entrada (opcional)">
                <input
                  className={inputCls}
                  value={draft.problema.condicaoAparelho ?? ""}
                  onChange={(e) => setProblema({ condicaoAparelho: e.target.value })}
                  placeholder="Ex.: Riscos leves na lateral, tampa traseira intacta, película trincada…"
                />
              </Campo>

              {/* Datas operacionais (fuso da loja) */}
              <div className="grid gap-3 rounded-xl border border-border bg-muted/15 p-3.5 sm:grid-cols-2">
                <DataOperacionalCampoV3
                  id="nova-os-entrada"
                  rotulo={orcamento ? "Entrada do aparelho (opcional no orçamento)" : "Data de entrada do aparelho"}
                  valor={entradaCampo}
                  onChange={(v) => {
                    setEntradaCampo(v);
                    setDraft((d) => comDatasRecepcao(d, v, previsaoCampo));
                    setErrosDatas((prev) => ({ ...prev, dataEntrada: "" }));
                  }}
                  obrigatorio={!orcamento}
                  maxDia={hojeNaLojaV3()}
                  erro={errosDatas.dataEntrada || undefined}
                  ref={entradaRef}
                />
                <DataOperacionalCampoV3
                  id="nova-os-previsao"
                  rotulo="Previsão de entrega (opcional)"
                  valor={previsaoCampo}
                  onChange={(v) => {
                    setPrevisaoCampo(v);
                    setDraft((d) => comDatasRecepcao(d, entradaCampo, v));
                    setErrosDatas((prev) => ({ ...prev, previsaoEntrega: "" }));
                  }}
                  erro={errosDatas.previsaoEntrega || undefined}
                  ref={previsaoRef}
                />
                {diasRetroativo > 0 ? (
                  <p className="text-xs text-warning sm:col-span-2">
                    Entrada retroativa detectada ({diasRetroativo} dia(s) atrás) — será registrada com auditoria de data efetiva.
                  </p>
                ) : null}
                {previsaoVencidaV3(previsaoLida) ? (
                  <p className="text-xs text-warning sm:col-span-2">
                    Atenção: a previsão de entrega informada já está no passado.
                  </p>
                ) : null}
              </div>

              {/* Origem, Prioridade, Responsável, Local */}
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Campo label="Origem">
                  <select
                    className={inputCls}
                    value={draft.recepcao.origem}
                    onChange={(e) => setRecepcao({ origem: e.target.value as NovaOSRecepcaoV3["origem"] })}
                  >
                    {ORIGEM_V3.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </select>
                </Campo>
                <Campo label="Prioridade">
                  <select
                    className={inputCls}
                    value={draft.recepcao.prioridade}
                    onChange={(e) => setRecepcao({ prioridade: e.target.value as NovaOSRecepcaoV3["prioridade"] })}
                  >
                    {PRIORIDADE_V3.map((p) => (
                      <option key={p.value} value={p.value}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </Campo>
                <Campo label="Localização física">
                  <select
                    className={inputCls}
                    value={draft.recepcao.localFisico}
                    onChange={(e) => setRecepcao({ localFisico: e.target.value as NovaOSRecepcaoV3["localFisico"] })}
                  >
                    {LOCAL_FISICO_V3.map((l) => (
                      <option key={l.value} value={l.value}>
                        {l.label}
                      </option>
                    ))}
                  </select>
                </Campo>
                <Campo
                  label="Recebido por"
                  hint={
                    operadorAtual
                      ? `Em branco, a OS registra o usuário autenticado (${operadorAtual}). Preencha só se outra pessoa recebeu.`
                      : "Em branco, a OS registra o usuário autenticado."
                  }
                >
                  <input
                    className={inputCls}
                    value={draft.recepcao.recebidoPor ?? ""}
                    onChange={(e) => setRecepcao({ recebidoPor: e.target.value })}
                    placeholder={operadorAtual ? `${operadorAtual} (você)` : "Usuário autenticado"}
                  />
                </Campo>
              </div>

              {/* Diagnóstico preliminar e observações internas (expansível) */}
              <div className="rounded-xl border border-border bg-background/50 p-3.5">
                <button
                  type="button"
                  onClick={() => setMostrarDiagnostico((v) => !v)}
                  className="flex w-full items-center justify-between text-xs font-semibold text-foreground"
                >
                  <span>Diagnóstico preliminar e observações internas (opcional)</span>
                  <ChevronDown className={cn("h-4 w-4 transition-transform", mostrarDiagnostico && "rotate-180")} />
                </button>
                {mostrarDiagnostico ? (
                  <div className="mt-3 space-y-3">
                    <Campo label="Observações internas (nunca exibidas ao cliente)">
                      <textarea
                        rows={2}
                        className={inputCls}
                        value={draft.problema.observacoesInternas ?? ""}
                        onChange={(e) => setProblema({ observacoesInternas: e.target.value })}
                        placeholder="Notas técnicas restritas à equipe…"
                      />
                    </Campo>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Campo label="Diagnóstico inicial">
                        <textarea
                          rows={2}
                          className={inputCls}
                          value={draft.diagnostico.diagnosticoTecnico ?? ""}
                          onChange={(e) => setDiagnostico({ diagnosticoTecnico: e.target.value })}
                          placeholder="Achado inicial de bancada…"
                        />
                      </Campo>
                      <Campo label="Solução prevista">
                        <textarea
                          rows={2}
                          className={inputCls}
                          value={draft.diagnostico.solucaoPrevista ?? ""}
                          onChange={(e) => setDiagnostico({ solucaoPrevista: e.target.value })}
                          placeholder="Procedimento técnico previsto…"
                        />
                      </Campo>
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* ================================================================
              ETAPA 4 — SERVIÇOS, PEÇAS, BRINDES E VALORES
              ================================================================ */}
          {currentStepId === "itens" ? (
            <div className="space-y-4">
              {/* Lançador 3 modos */}
              <ServiceItemLauncherV3
                storeId={storeId}
                podeVerCustos={podeVerCustos}
                onAddServicoCatalogo={onAddServicoCatalogo}
                onOpenProductPicker={() => setProductPickerOpen(true)}
                onAddManual={onAddManual}
              />

              {/* Atalhos comerciais de Brindes (abrem catálogo real — NUNCA genéricos) */}
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-muted/20 px-3 py-2.5">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <Gift className="h-3.5 w-3.5 text-primary" /> Brindes do catálogo:
                </span>
                <ButtonV3 variant="outline" onClick={() => setGiftPickerMode("capinha")}>
                  + Capinha de brinde
                </ButtonV3>
                <ButtonV3 variant="outline" onClick={() => setGiftPickerMode("pelicula")}>
                  + Película de brinde
                </ButtonV3>
                <ButtonV3 variant="outline" onClick={() => setGiftPickerMode("combo")}>
                  <Layers className="h-3.5 w-3.5" /> Combo Capinha + Película
                </ButtonV3>
                <ButtonV3 variant="ghost" onClick={() => setGiftPickerMode("outro")}>
                  + Outro brinde
                </ButtonV3>
              </div>

              {/* Lista de itens adicionados */}
              {draft.itens.length > 0 ? (
                <div className="space-y-2">
                  {draft.itens.map((item) => {
                    const isPeca = item.categoria === "peca";
                    const isCobrado = item.kind === "cobrado";
                    return (
                      <div
                        key={item.id}
                        className="rounded-xl border border-border bg-background p-3 shadow-2xs"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-md bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase text-muted-foreground">
                            {isPeca ? "Peça" : "Serviço"}
                          </span>
                          {item.produtoId ? (
                            <span className="rounded-md bg-primary/10 px-2 py-0.5 text-[10px] font-medium text-primary">
                              Estoque{item.sku ? ` · ${item.sku}` : ""}
                            </span>
                          ) : null}
                          <input
                            aria-label="Descrição do item"
                            className="min-w-[180px] flex-1 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
                            value={item.descricao}
                            onChange={(e) => updItem(item.id, { descricao: e.target.value })}
                          />
                          <button
                            type="button"
                            onClick={() => removeItem(item.id)}
                            className="rounded-md p-1 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                            aria-label={`Remover ${item.descricao}`}
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>

                        <div className="mt-2.5 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
                          <label className="block">
                            <span className="mb-0.5 block text-[10px] font-medium text-muted-foreground">Classificação</span>
                            <select
                              className={cn(inputCls, "py-1.5 text-xs")}
                              value={item.kind}
                              onChange={(e) => {
                                const k = e.target.value as OrcamentoLinhaKindV3;
                                updItem(item.id, {
                                  kind: k,
                                  valorUnitario: k === "cobrado" ? item.valorUnitario : 0,
                                });
                              }}
                            >
                              {CHARGE_KIND_OPTIONS_V3.map((o) => (
                                <option key={o.value} value={o.value}>
                                  {o.label}
                                </option>
                              ))}
                            </select>
                          </label>

                          <label className="block">
                            <span className="mb-0.5 block text-[10px] font-medium text-muted-foreground">Qtd</span>
                            <input
                              type="number"
                              min={1}
                              className={cn(inputCls, "py-1.5 text-right text-xs tabular-nums")}
                              value={item.quantidade}
                              onChange={(e) =>
                                updItem(item.id, { quantidade: Math.max(1, Math.trunc(Number(e.target.value)) || 1) })
                              }
                            />
                          </label>

                          <label className="block">
                            <span className="mb-0.5 block text-[10px] font-medium text-muted-foreground">
                              {isCobrado ? "Valor unit." : "Valor cliente"}
                            </span>
                            <MoneyInputBRL
                              value={isCobrado ? item.valorUnitario : 0}
                              onChange={(v) => updItem(item.id, { valorUnitario: v ?? 0 })}
                              disabled={!isCobrado}
                              className="py-1.5 text-xs"
                            />
                          </label>

                          {podeVerCustos ? (
                            <label className="block">
                              <span className="mb-0.5 block text-[10px] font-medium text-muted-foreground">Custo unit.</span>
                              <MoneyInputBRL
                                value={item.custoUnitario}
                                onChange={(v) => updItem(item.id, { custoUnitario: v ?? 0 })}
                                className="py-1.5 text-xs"
                              />
                            </label>
                          ) : null}

                          {isPeca ? (
                            <label className="block">
                              <span className="mb-0.5 block text-[10px] font-medium text-muted-foreground">
                                Estoque
                              </span>
                              <select
                                className={cn(inputCls, "py-1.5 text-xs")}
                                value={item.movimentaEstoque ?? ""}
                                onChange={(e) => {
                                  const v = e.target.value as "" | MovimentaEstoqueV3;
                                  updItem(item.id, {
                                    movimentaEstoque: v === "" ? undefined : v,
                                    baixaEstoque: v === "sim",
                                  });
                                }}
                              >
                                <option value="sim">Sim — baixa estoque</option>
                                <option value="nao">Não — só custo</option>
                                <option value="">Padrão legado</option>
                              </select>
                            </label>
                          ) : (
                            <div className="flex items-end pb-1 text-right text-xs font-semibold tabular-nums text-foreground">
                              Subtotal: {isCobrado ? formatBRL(item.valorUnitario * item.quantidade) : "R$ 0,00"}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="rounded-xl border border-dashed border-border bg-muted/15 px-4 py-5 text-center text-xs text-muted-foreground">
                  Nenhum item lançado ainda — você pode abrir a OS sem orçamento fechado e preencher após o diagnóstico.
                </p>
              )}

              {/* Desconto + Totais comerciais (Custo/Lucro/Margem protegidos por podeVerCustos!) */}
              <div className="grid gap-3 rounded-xl border border-border bg-muted/15 p-3.5 sm:grid-cols-2 lg:grid-cols-4">
                <Campo label="Desconto comercial (R$)">
                  <MoneyInputBRL
                    value={draft.desconto}
                    onChange={(v) => setDraft((d) => ({ ...d, desconto: v ?? 0 }))}
                  />
                </Campo>
                <ResumoValor label="Total ao cliente" value={formatBRL(totais.total)} destaque />
                {podeVerCustos ? (
                  <>
                    <ResumoValor
                      label="Custo interno total"
                      value={formatBRL(totais.custo)}
                      hint={
                        brindesCusto > 0 ? `Inclui ${formatBRL(brindesCusto)} em brindes` : undefined
                      }
                    />
                    <ResumoValor
                      label="Lucro bruto estimado"
                      value={formatBRL(totais.lucro)}
                      hint={
                        totais.total > 0
                          ? `Margem ${((totais.lucro / totais.total) * 100).toFixed(1)}%`
                          : undefined
                      }
                      tone={totais.lucro >= 0 ? "ok" : "bad"}
                    />
                  </>
                ) : null}
              </div>

              {/* Recebimento na abertura da OS: padrão seguro = "Receber na retirada", sem forma pré-selecionada */}
              {!orcamento ? (
                <div className="space-y-3 rounded-xl border border-border bg-background/60 p-3.5" data-testid="recebimento-abertura-section">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      <Wallet className="h-3.5 w-3.5 text-primary" />
                      Recebimento na abertura da OS
                    </span>
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[11px] font-medium",
                        caixaSessao?.aberta
                          ? "bg-success/10 text-success"
                          : "bg-warning/10 text-warning",
                      )}
                    >
                      {caixaSessao?.aberta ? "Caixa aberto na unidade" : "Caixa fechado (receber na retirada ou 100% a prazo)"}
                    </span>
                  </div>

                  <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-5">
                    {(
                      [
                        ["posterior", "Receber na retirada", "Padrão · sem lançamento financeiro agora"],
                        ["previsao", "Registrar previsão", "Só forma prevista, sem cobrar agora"],
                        ["sinal_agora", "Receber sinal agora", "Entrada parcial real no caixa aberto"],
                        ["integral_agora", "Receber integral agora", "Quita agora com confirmação explícita"],
                        ["misto_agora", "Misto / Crediário", "Entrada + a prazo ou 100% a prazo"],
                      ] as const
                    ).map(([m, titulo, sub]) => {
                      const exigeCaixa = m === "sinal_agora" || m === "integral_agora";
                      const bloqueado = exigeCaixa && !caixaSessao?.aberta;
                      return (
                        <button
                          key={m}
                          type="button"
                          disabled={bloqueado}
                          aria-pressed={recebimentoModo === m}
                          data-testid={`modo-recebimento-${m}`}
                          onClick={() => {
                            setRecebimentoModo(m);
                            setErro(null);
                            if (m === "posterior" || m === "previsao") {
                              setSplitsIniciais([splitInicialVazioV3()]);
                              setValorAPrazoInicial(null);
                              setVencimentoAPrazoInicial("");
                              setObsAPrazoInicial("");
                            } else if (splitsIniciais.length === 0) {
                              setSplitsIniciais([splitInicialVazioV3()]);
                            }
                          }}
                          className={cn(
                            "rounded-lg border p-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45",
                            recebimentoModo === m
                              ? "border-primary bg-primary/10 text-foreground"
                              : "border-border bg-card text-muted-foreground hover:bg-muted/40",
                          )}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <p className="text-xs font-semibold text-foreground">{titulo}</p>
                            {m === "posterior" ? (
                              <span className="rounded bg-success/15 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-success">
                                Padrão
                              </span>
                            ) : null}
                          </div>
                          <p className="mt-0.5 text-[10px] text-muted-foreground">{sub}</p>
                        </button>
                      );
                    })}
                  </div>

                  {recebimentoModo === "posterior" ? (
                    <p className="text-[11px] text-muted-foreground">
                      A OS será aberta sem nenhum lançamento financeiro. O pagamento será registrado depois na etapa <strong>Recebimento</strong> ou no PDV de Serviço.
                    </p>
                  ) : null}

                  {recebimentoModo === "previsao" ? (
                    <div className="grid gap-3 sm:grid-cols-3">
                      <Campo label="Forma prevista (informativa)">
                        <select
                          className={inputCls}
                          value={draft.pagamento.forma}
                          onChange={(e) =>
                            setPagamento({ forma: e.target.value as NovaOSPagamentoPrevistoV3["forma"] })
                          }
                        >
                          {FORMA_PAGAMENTO_V3.map((f) => (
                            <option key={f.value} value={f.value}>
                              {f.label}
                            </option>
                          ))}
                        </select>
                      </Campo>
                      <Campo label="Sinal informado (não recebido)">
                        <MoneyInputBRL
                          value={draft.pagamento.sinal ?? null}
                          onChange={(v) => setPagamento({ sinal: v ?? undefined })}
                        />
                      </Campo>
                      <Campo label="Vencimento previsto">
                        <input
                          type="date"
                          className={inputCls}
                          value={toDateInput(draft.pagamento.vencimentoPrevisto)}
                          onChange={(e) =>
                            setPagamento({
                              vencimentoPrevisto: e.target.value ? ancoraDiaIsoV3(e.target.value) : undefined,
                            })
                          }
                        />
                      </Campo>
                    </div>
                  ) : null}

                  {recebimentoModo === "sinal_agora" ||
                  recebimentoModo === "integral_agora" ||
                  recebimentoModo === "misto_agora" ? (
                    <div className="space-y-3 rounded-lg border border-primary/30 bg-primary/5 p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs font-medium text-foreground">
                          {recebimentoModo === "misto_agora"
                            ? "Informe o valor recebido agora (opcional) e/ou o saldo a prazo (crediário). Nenhuma forma vem pré-selecionada."
                            : "Informe explicitamente a forma e o valor recebidos agora. A OS continua tecnicamente Aberta e só lança após a confirmação final."}
                        </p>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {totais.total > 0 && recebimentoModo === "integral_agora" ? (
                            <ButtonV3
                              variant="outline"
                              onClick={() =>
                                setSplitsIniciais((prev) => [
                                  { ...(prev[0] ?? splitInicialVazioV3()), valor: totais.total },
                                ])
                              }
                            >
                              Usar total ({formatBRL(totais.total)})
                            </ButtonV3>
                          ) : null}
                          {totais.total > 0 && recebimentoModo === "misto_agora" ? (
                            <ButtonV3
                              variant="outline"
                              onClick={() => {
                                setSplitsIniciais([splitInicialVazioV3()]);
                                setValorAPrazoInicial(totais.total);
                              }}
                            >
                              100% a prazo ({formatBRL(totais.total)})
                            </ButtonV3>
                          ) : null}
                          <ButtonV3
                            variant="outline"
                            disabled={recebimentoModo === "misto_agora" && !caixaSessao?.aberta}
                            onClick={() => setSplitsIniciais((prev) => [...prev, splitInicialVazioV3()])}
                          >
                            <Plus className="h-3.5 w-3.5" /> Dividir forma
                          </ButtonV3>
                        </div>
                      </div>

                      {recebimentoModo !== "misto_agora" || caixaSessao?.aberta ? (
                        <div className="space-y-2">
                          {recebimentoModo === "misto_agora" ? (
                            <p className="text-[11px] font-medium text-muted-foreground">
                              Entrada recebida agora (deixe em branco para 100% a prazo)
                            </p>
                          ) : null}
                          {splitsIniciais.map((sp, idx) => (
                            <div
                              key={idx}
                              className={cn(
                                "grid gap-2",
                                sp.forma === "credito"
                                  ? "sm:grid-cols-[1fr_auto_160px_auto]"
                                  : "sm:grid-cols-[1fr_160px_auto]",
                              )}
                            >
                              <select
                                aria-label={`Forma de pagamento ${idx + 1}`}
                                className={cn(inputCls, "py-1.5 text-xs")}
                                value={sp.forma}
                                onChange={(e) => {
                                  const novaForma = e.target.value as FormaRecebimentoV3 | "";
                                  setSplitsIniciais((prev) =>
                                    prev.map((l, i) =>
                                      i === idx
                                        ? {
                                            ...l,
                                            forma: novaForma,
                                            parcelasCartao: novaForma === "credito" ? l.parcelasCartao : undefined,
                                          }
                                        : l,
                                    ),
                                  );
                                }}
                              >
                                <option value="" disabled>
                                  Escolha a forma de pagamento…
                                </option>
                                {(["pix", "dinheiro", "debito", "credito"] as FormaRecebimentoV3[]).map((f) => (
                                  <option key={f} value={f}>
                                    {formaLabelRecebimentoV3(f)}
                                  </option>
                                ))}
                              </select>
                              {sp.forma === "credito" ? (
                                <ParcelasCreditoSelect
                                  value={sp.parcelasCartao}
                                  onChange={(v) =>
                                    setSplitsIniciais((prev) =>
                                      prev.map((l, i) => (i === idx ? { ...l, parcelasCartao: v } : l)),
                                    )
                                  }
                                  className="rounded-lg text-xs"
                                />
                              ) : null}
                              <MoneyInputBRL
                                value={sp.valor}
                                onChange={(v) =>
                                  setSplitsIniciais((prev) =>
                                    prev.map((l, i) => (i === idx ? { ...l, valor: v } : l)),
                                  )
                                }
                                placeholder="0,00"
                                className="py-1.5 text-xs"
                              />
                              {splitsIniciais.length > 1 ? (
                                <ButtonV3
                                  variant="ghost"
                                  onClick={() => setSplitsIniciais((prev) => prev.filter((_, i) => i !== idx))}
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </ButtonV3>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="rounded-md border border-warning/30 bg-warning/10 px-2.5 py-2 text-[11px] text-foreground">
                          Caixa fechado: informe apenas a parte <strong>a prazo / crediário</strong> abaixo (não usa caixa).
                        </p>
                      )}

                      {recebimentoModo === "misto_agora" ? (
                        <div className="space-y-2 rounded-lg border border-warning/40 bg-warning/5 p-3">
                          <p className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                            <CalendarClock className="h-3.5 w-3.5 text-warning" aria-hidden />
                            Saldo a prazo / crediário (NÃO recebido agora)
                          </p>
                          <div className="grid gap-2.5 sm:grid-cols-3">
                            <Campo label="Valor a prazo (R$)">
                              <MoneyInputBRL
                                value={valorAPrazoInicial}
                                onChange={setValorAPrazoInicial}
                                placeholder="0,00"
                                className="py-1.5 text-xs"
                              />
                            </Campo>
                            <Campo label="Vencimento (obrigatório)">
                              <input
                                type="date"
                                aria-label="Vencimento do saldo a prazo na abertura"
                                min={hojeIsoLoja}
                                className={cn(inputCls, "py-1.5 text-xs")}
                                value={vencimentoAPrazoInicial}
                                onChange={(e) => setVencimentoAPrazoInicial(e.target.value)}
                              />
                            </Campo>
                            <Campo label="Observação (opcional)">
                              <input
                                className={cn(inputCls, "py-1.5 text-xs")}
                                value={obsAPrazoInicial}
                                onChange={(e) => setObsAPrazoInicial(e.target.value)}
                                maxLength={500}
                                placeholder="Ex.: combinar pagamento dia 10"
                              />
                            </Campo>
                          </div>
                        </div>
                      ) : null}

                      <div className="grid grid-cols-3 gap-2 border-t border-border/60 pt-2 text-xs">
                        <div>
                          <span className="block text-[10px] text-muted-foreground">Total da OS</span>
                          <strong className="tabular-nums text-foreground">{formatBRL(totais.total)}</strong>
                        </div>
                        <div>
                          <span className="block text-[10px] text-muted-foreground">Recebido agora</span>
                          <strong className="tabular-nums text-success">{formatBRL(valorRecebidoAgora)}</strong>
                        </div>
                        <div>
                          <span className="block text-[10px] text-muted-foreground">
                            {recebimentoModo === "misto_agora" ? "A prazo / restante" : "Saldo restante"}
                          </span>
                          <strong className="tabular-nums text-foreground">
                            {recebimentoModo === "misto_agora"
                              ? `${formatBRL(valorAPrazoNum)} a prazo`
                              : formatBRL(Math.max(0, totais.total - valorRecebidoAgora))}
                          </strong>
                        </div>
                      </div>

                      {!validacaoRecebimento.ok ? (
                        <p className="flex items-start gap-1.5 text-[11px] font-medium text-warning">
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                          <span>{validacaoRecebimento.erro}</span>
                        </p>
                      ) : (
                        <p className="text-[11px] text-muted-foreground">
                          Nenhum valor será lançado antes da tela de <strong>confirmação explícita</strong> ao clicar no botão final.
                        </p>
                      )}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}

          {/* ================================================================
              ETAPA 5 — GARANTIA E CONCLUSÃO
              ================================================================ */}
          {currentStepId === "garantia" ? (
            <div className="space-y-4">
              {/* Garantias individuais por serviço lançado */}
              {servicosDoDraft.length > 0 ? (
                <div className="space-y-2.5 rounded-xl border border-border bg-background/60 p-3.5">
                  <p className="text-xs font-semibold text-foreground">
                    Coberturas individuais por serviço ({servicosDoDraft.length})
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    Cada serviço preserva seu próprio prazo e termo — nunca reduzidos a um único prazo geral incorreto.
                  </p>
                  {servicosDoDraft.map((srv) => (
                    <div key={srv.id} className="space-y-2 rounded-lg border border-border bg-card p-3">
                      <p className="text-xs font-semibold text-foreground">{srv.descricao}</p>
                      <div className="grid gap-2 sm:grid-cols-2">
                        <Campo label="Modelo de cobertura">
                          <select
                            className={cn(inputCls, "py-1.5 text-xs")}
                            value={escolhaServico(srv).modeloId}
                            onChange={(e) => {
                              const modeloId = e.target.value;
                              const prazo = prazoModeloGarantiaV3(modeloId, naturezaEfetivaGarantiaV3({ descricoes: descricoesServico(srv), modeloId, declarada: srv.garantiaNatureza }));
                              updItem(srv.id, {
                                garantiaModeloId: modeloId,
                                garantiaDias: prazo,
                                ...(termosServicosEditados[srv.id] ? {} : { garantiaTermo: undefined }),
                              });
                            }}
                          >
                            {(srv.garantiaModeloId ?? padraoServico(srv).modeloId) === GARANTIA_NAO_DEFINIDA_ID ? (
                              <option value={GARANTIA_NAO_DEFINIDA_ID}>A definir — escolha o modelo</option>
                            ) : null}
                            {/* Modelos sem cobertura eliminariam a garantia legal: não são oferecidos (só o valor atual aparece). */}
                            {GARANTIA_CATALOGO_V3.filter((g) => !semCoberturaModeloGarantiaV3(g.id) || g.id === escolhaServico(srv).modeloId).map((g) => (
                              <option key={g.id} value={g.id}>
                                {g.titulo} ({g.prazoDiasPadrao}d)
                              </option>
                            ))}
                          </select>
                        </Campo>
                        {!naturezaEfetivaGarantiaV3({ descricoes: descricoesServico(srv), modeloId: escolhaServico(srv).modeloId }) ? (
                          <Campo label="Natureza do serviço (garantia legal)">
                            <select
                              className={cn(inputCls, "py-1.5 text-xs")}
                              value={srv.garantiaNatureza ?? ""}
                              onChange={(e) => {
                                const natureza = (e.target.value || undefined) as NaturezaReparoV3 | undefined;
                                const atual = escolhaServico(srv);
                                if (!natureza) return updItem(srv.id, { garantiaNatureza: undefined });
                                const p = padraoServico({ ...srv, garantiaNatureza: natureza });
                                updItem(srv.id, atual.modeloId === GARANTIA_NAO_DEFINIDA_ID
                                  ? { garantiaNatureza: natureza, garantiaModeloId: p.modeloId, garantiaDias: p.prazoDias }
                                  : { garantiaNatureza: natureza, garantiaDias: Math.max(atual.prazoDias, p.prazoLegalDias ?? 0) });
                              }}
                            >
                              <option value="">Confirme a natureza…</option>
                              <option value="duravel">{NATUREZA_REPARO_ROTULO_V3.duravel}</option>
                              <option value="nao_duravel">{NATUREZA_REPARO_ROTULO_V3.nao_duravel}</option>
                            </select>
                          </Campo>
                        ) : null}
                        <Campo label="Prazo (dias)">
                          <input
                            type="number"
                            min={0}
                            className={cn(inputCls, "py-1.5 text-xs tabular-nums")}
                            disabled={prazoModeloGarantiaV3(escolhaServico(srv).modeloId) === 0}
                            value={srv.garantiaDias ?? 0}
                            onChange={(e) =>
                              updItem(srv.id, { garantiaDias: Math.max(0, Math.trunc(Number(e.target.value)) || 0) })
                            }
                          />
                        </Campo>
                      </div>
                      <GarantiaServicoStatusV3
                        padrao={padraoServico(srv)}
                        escolha={escolhaServico(srv)}
                        natureza={srv.garantiaNatureza}
                        descricoes={descricoesServico(srv)}
                        erroLegal={erroLegalServico(srv)}
                        doCatalogo={!!srv.catalogoServicoId}
                        padraoIncerto={!!srv.catalogoServicoId && (srv.garantiaCatalogoDias === undefined || srv.garantiaCatalogoNome === undefined)}
                        motivo={srv.garantiaMotivo ?? ""}
                        onMotivo={(v) => updItem(srv.id, { garantiaMotivo: v })}
                      />
                      <Campo label="Termo complementar deste serviço (opcional)">
                        <textarea
                          rows={2}
                          className={cn(inputCls, "py-1.5 text-xs")}
                          value={srv.garantiaTermo ?? ""}
                          onChange={(e) => {
                            setTermosServicosEditados((prev) => ({ ...prev, [srv.id]: true }));
                            updItem(srv.id, { garantiaTermo: e.target.value });
                          }}
                          placeholder="Personalize condições específicas deste serviço sem sobrescrever ao trocar de modelo…"
                        />
                      </Campo>
                    </div>
                  ))}
                </div>
              ) : null}

              {/* Garantia geral / padrão da OS */}
              <div className="space-y-3 rounded-xl border border-border bg-muted/15 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-foreground">Modelo de garantia geral da OS</p>
                  {garantiaTermoEditado ? (
                    <ButtonV3 variant="ghost" onClick={restaurarTextoModelo}>
                      Restaurar texto do modelo
                    </ButtonV3>
                  ) : null}
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Campo label="Modelo">
                    <select
                      className={inputCls}
                      value={draft.garantia.modelo}
                      onChange={(e) => escolherGarantia(e.target.value)}
                    >
                      {opcoesGarantiaGeralV3(draft.garantia).map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.nome}
                        </option>
                      ))}
                    </select>
                  </Campo>
                  <Campo label="Prazo geral (dias)">
                    <input
                      type="number"
                      min={0}
                      className={inputCls}
                      disabled={draft.garantia.modelo === GARANTIA_NAO_DEFINIDA_ID}
                      value={draft.garantia.prazoDias ?? 0}
                      onChange={(e) =>
                        setDraft((d) => ({
                          ...d,
                          garantia: { ...d.garantia, prazoDias: Math.max(0, Math.trunc(Number(e.target.value)) || 0) },
                        }))
                      }
                    />
                  </Campo>
                </div>
                <Campo label="Termo de garantia">
                  <textarea
                    rows={3}
                    className={inputCls}
                    // "A definir" não grava garantia geral: termo só depois de escolher o modelo (nada se perde).
                    disabled={draft.garantia.modelo === GARANTIA_NAO_DEFINIDA_ID}
                    value={draft.garantia.termo ?? ""}
                    onChange={(e) => {
                      setGarantiaTermoEditado(true);
                      setDraft((d) => ({ ...d, garantia: { ...d.garantia, termo: e.target.value } }));
                    }}
                    placeholder={draft.garantia.modelo === GARANTIA_NAO_DEFINIDA_ID ? "Escolha um modelo para editar o termo geral" : "Condições de garantia impressas no termo…"}
                  />
                </Campo>
              </div>

              {/* Resumo de conferência antes de criar */}
              <div className="grid gap-3 sm:grid-cols-2">
                <ResumoBloco titulo="Cliente e aparelho">
                  <p className="text-sm font-semibold text-foreground">{draft.cliente.nome || "Não informado"}</p>
                  <p className="text-xs text-muted-foreground">
                    {deviceLabel || "Equipamento não informado"}
                    {draft.equipamento.cor ? ` · ${draft.equipamento.cor}` : ""}
                  </p>
                  {draft.equipamento.acessorios.length > 0 ? (
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      Acessórios recebidos: {draft.equipamento.acessorios.join(", ")}
                    </p>
                  ) : null}
                </ResumoBloco>
                <ResumoBloco titulo="Recepção e valores">
                  <p className="text-xs text-foreground">
                    <strong>Defeito:</strong> {draft.problema.defeitoRelatado || "Não informado"}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Entrada: {entradaLida ? formatarDataOperacionalV3(entradaLida) : "Sem entrada física"}
                    {previsaoLida ? ` · Previsão: ${formatarDataOperacionalV3(previsaoLida)}` : ""}
                  </p>
                  <p className="mt-1 text-sm font-semibold text-primary">
                    Total cliente: {formatBRL(totais.total)}
                    {!orcamento && recebimentoModo === "posterior" ? " · Receber na retirada" : ""}
                    {!orcamento && recebimentoModo === "previsao" ? ` · Previsão: ${pagamentoFormaLabelV3(draft.pagamento.forma)}` : ""}
                  </p>
                  {exigeLancamentoAbertura ? (
                    <div
                      className="mt-2 rounded-lg border border-warning/40 bg-warning/10 px-2.5 py-2 text-[11px] text-foreground"
                      data-testid="resumo-lancamento-abertura"
                    >
                      <p className="font-semibold">
                        Atenção: lançamento financeiro armado na abertura (exigirá confirmação explícita)
                      </p>
                      {valorRecebidoAgora > 0 ? (
                        <p className="mt-0.5">
                          Receber agora:{" "}
                          <strong>
                            {formatBRL(valorRecebidoAgora)} ({splitsConfirmados.map((s) => formaLabelRecebimentoV3(s.forma)).join(" + ")})
                          </strong>
                        </p>
                      ) : null}
                      {valorAPrazoNum > 0 ? (
                        <p className="mt-0.5">
                          A prazo / crediário:{" "}
                          <strong>
                            {formatBRL(valorAPrazoNum)}
                            {vencimentoAPrazoInicial ? ` · vence ${formatarVencimentoV3(vencimentoAPrazoInicial)}` : ""}
                          </strong>
                        </p>
                      ) : null}
                      {!validacaoRecebimento.ok ? (
                        <p className="mt-0.5 font-medium text-destructive">{validacaoRecebimento.erro}</p>
                      ) : null}
                    </div>
                  ) : null}
                </ResumoBloco>
              </div>
            </div>
          ) : null}
        </div>

        {/* RODAPÉ FIXO EM LINHA ÚNICA NO DESKTOP (1366×768) */}
        <footer className="flex flex-none flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-t border-border bg-card px-4 py-2.5 sm:px-5 lg:flex-nowrap">
          {/* Pendências visíveis em qualquer largura (antes só ≥ lg): o operador sempre sabe o que falta. */}
          <div className="flex w-full min-w-0 items-center gap-2 lg:w-auto" aria-live="polite">
            <span className="hidden shrink-0 text-xs font-semibold tabular-nums text-foreground sm:inline">
              Total: {formatBRL(totais.total)}
            </span>
            {!stepStatus.prontoCriar ? (
              <span className="min-w-0 truncate text-[11px] text-warning">
                Faltam: {stepStatus.pendencias.join(", ")}
              </span>
            ) : (
              <span className="truncate text-[11px] text-success">Pronto para criar</span>
            )}
          </div>
          <div className="flex w-full items-center justify-end gap-2 whitespace-nowrap lg:w-auto">
            {/* No celular o "X" do cabeçalho e o Esc já fecham: Cancelar sai para os 3 botões caberem. */}
            <ButtonV3 variant="ghost" onClick={requestClose} disabled={salvando} className="hidden sm:inline-flex">
              Cancelar
            </ButtonV3>
            <ButtonV3
              variant="outline"
              onClick={() => setStep((s) => Math.max(0, s - 1))}
              disabled={step === 0 || salvando}
            >
              <ChevronLeft className="h-4 w-4" aria-hidden /> Voltar
            </ButtonV3>
            {step < STEPS_V3.length - 1 ? (
              <ButtonV3
                variant="outline"
                onClick={() => setStep((s) => Math.min(STEPS_V3.length - 1, s + 1))}
                disabled={salvando}
              >
                Próximo <ChevronRight className="h-4 w-4" aria-hidden />
              </ButtonV3>
            ) : null}
            <ButtonV3
              variant="primary"
              onClick={handleCriar}
              disabled={salvando}
              aria-disabled={!stepStatus.prontoCriar || salvando}
              title={
                stepStatus.prontoCriar
                  ? undefined
                  : `Preencha os campos obrigatórios: ${stepStatus.pendencias.join(", ")}`
              }
              // Protótipo 005 · .btn-primary-pending: visualmente pendente, mas clicável para levar à pendência.
              className={cn(!stepStatus.prontoCriar && "opacity-[0.56]")}
            >
              {salvando ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Check className="h-4 w-4" aria-hidden />}
              {salvando
                ? orcamento
                  ? "Registrando…"
                  : "Criando…"
                : orcamento
                  ? "Registrar orçamento"
                  : exigeLancamentoAbertura
                    ? "Revisar e confirmar recebimento"
                    : "Criar OS"}
            </ButtonV3>
          </div>
        </footer>

        {/* Confirmação explícita obrigatória antes de lançar recebimento real na abertura */}
        {confirmacaoRecebimentoOpen && exigeLancamentoAbertura ? (
          <DraftOverlayV3>
            <div data-testid="confirmacao-recebimento-abertura" className="space-y-3">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-warning" aria-hidden />
                <div>
                  <h3 className="text-sm font-semibold text-foreground">
                    Confirmar lançamento financeiro na abertura?
                  </h3>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Revise com atenção. Só confirme se o pagamento ou crediário realmente foi fechado agora com o cliente.
                  </p>
                </div>
              </div>

              <div className="space-y-1.5 rounded-lg border border-border bg-muted/30 p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Total da OS</span>
                  <strong className="tabular-nums text-foreground">{formatBRL(totais.total)}</strong>
                </div>
                {splitsConfirmados.map((sp, i) => (
                  <div key={`${sp.forma}-${i}`} className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">
                      Receber agora ({formaLabelRecebimentoV3(sp.forma)}
                      {sp.forma === "credito" ? ` ${sp.parcelasCartao && sp.parcelasCartao > 1 ? `${sp.parcelasCartao}x` : "à vista (1x)"}` : ""})
                    </span>
                    <strong className="tabular-nums text-success">{formatBRL(sp.valor)}</strong>
                  </div>
                ))}
                {valorAPrazoNum > 0 ? (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">
                      A prazo / crediário (vence {formatarVencimentoV3(vencimentoAPrazoInicial)})
                    </span>
                    <strong className="tabular-nums text-warning">{formatBRL(valorAPrazoNum)}</strong>
                  </div>
                ) : null}
                <div className="flex items-center justify-between gap-2 border-t border-border pt-1.5">
                  <span className="text-muted-foreground">Saldo após abertura</span>
                  <strong className="tabular-nums text-foreground">
                    {formatBRL(Math.max(0, Math.round((totais.total - valorRecebidoAgora) * 100) / 100))}
                  </strong>
                </div>
              </div>

              <p className="text-[11px] text-muted-foreground">
                {valorRecebidoAgora > 0
                  ? "Lança oficialmente no Caixa aberto e no Contas a Receber, mantendo o status técnico Aberta."
                  : "Formaliza 100% a prazo no Contas a Receber sem lançar dinheiro no caixa."}
              </p>

              <div className="flex flex-col gap-2 pt-1">
                <ButtonV3
                  variant="primary"
                  disabled={salvando}
                  onClick={() => void executarCriacaoOS(true)}
                >
                  {salvando ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <Check className="h-4 w-4" aria-hidden />}
                  Sim, confirmar recebimento e criar OS
                </ButtonV3>
                <ButtonV3
                  variant="outline"
                  disabled={salvando}
                  onClick={() => {
                    setConfirmacaoRecebimentoOpen(false);
                    setRecebimentoModo("posterior");
                    setSplitsIniciais([splitInicialVazioV3()]);
                    setValorAPrazoInicial(null);
                    setVencimentoAPrazoInicial("");
                    setObsAPrazoInicial("");
                  }}
                >
                  Não houve pagamento — receber na retirada
                </ButtonV3>
                <ButtonV3
                  variant="ghost"
                  disabled={salvando}
                  onClick={() => setConfirmacaoRecebimentoOpen(false)}
                >
                  Voltar e revisar
                </ButtonV3>
              </div>
            </div>
          </DraftOverlayV3>
        ) : null}

        {/* Restaurar rascunho salvo */}
        {restoreState ? (
          <DraftOverlayV3>
            <h3 className="text-sm font-semibold text-foreground">Você tem uma OS em andamento</h3>
            <p className="mt-1.5 text-xs text-muted-foreground">
              Rascunho salvo às {horaCurta(restoreState.savedAt)}. Deseja continuar de onde parou ou começar uma nova?
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              A senha do aparelho não é salva no rascunho — reinforme se necessário.
            </p>
            <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <ButtonV3
                variant="outline"
                className="text-destructive hover:text-destructive"
                onClick={() => setPendingDiscard("reset")}
              >
                Descartar e começar nova
              </ButtonV3>
              <ButtonV3 variant="primary" onClick={continuarRascunho}>
                Continuar rascunho
              </ButtonV3>
            </div>
          </DraftOverlayV3>
        ) : null}

        {/* Confirmar fechamento com dados preenchidos */}
        {closeConfirm ? (
          <DraftOverlayV3>
            <h3 className="text-sm font-semibold text-foreground">Existe uma OS em andamento</h3>
            <p className="mt-1.5 text-xs text-muted-foreground">
              Deseja descartar o rascunho ou manter para continuar depois? Os dados ficam salvos automaticamente nesta unidade.
            </p>
            <div className="mt-4 flex flex-col gap-2">
              <ButtonV3 variant="primary" onClick={() => setCloseConfirm(false)}>
                Continuar editando
              </ButtonV3>
              <ButtonV3
                variant="outline"
                onClick={() => {
                  setCloseConfirm(false);
                  onClose();
                }}
              >
                Manter rascunho e sair
              </ButtonV3>
              <ButtonV3
                variant="ghost"
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                onClick={() => setPendingDiscard("close")}
              >
                Descartar rascunho
              </ButtonV3>
            </div>
          </DraftOverlayV3>
        ) : null}

        {/* Confirmar descarte definitivo */}
        {pendingDiscard ? (
          <DraftOverlayV3>
            <h3 className="text-sm font-semibold text-foreground">Descartar o rascunho?</h3>
            <p className="mt-1.5 text-xs text-muted-foreground">
              Esta ação não pode ser desfeita. Os dados preenchidos serão apagados desta unidade.
            </p>
            <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <ButtonV3 variant="outline" onClick={() => setPendingDiscard(null)}>
                Cancelar
              </ButtonV3>
              <ButtonV3
                variant="primary"
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
                onClick={confirmarDescarte}
              >
                Sim, descartar
              </ButtonV3>
            </div>
          </DraftOverlayV3>
        ) : null}

        {/* Picker oficial de Peças / Estoque */}
        <ProductPickerV3
          open={productPickerOpen}
          storeId={storeId}
          onSelect={onAddProdutoEstoque}
          onClose={() => setProductPickerOpen(false)}
          titulo="Adicionar peça do estoque oficial"
        />

        <SenhaDescontoV3
          open={pedirSenhaDesconto}
          onOpenChange={setPedirSenhaDesconto}
          valor={totais.desconto}
          storeId={storeId}
          recurso={orcamento ? "novo-orcamento" : "nova-os"}
          onAuthorized={() => {
            descontoLiberadoRef.current = totais.desconto;
            void handleCriar();
          }}
        />

        {/* Picker específico de Brindes & Combo (Capinha / Película / Outro / Combo) */}
        <GiftPickerV3
          open={giftPickerMode !== null}
          mode={giftPickerMode ?? "capinha"}
          storeId={storeId}
          deviceLabel={deviceLabel || undefined}
          modelKey={deviceModelKey}
          podeVerCustos={podeVerCustos}
          onConfirm={onConfirmGifts}
          onClose={() => setGiftPickerMode(null)}
        />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Subcomponentes auxiliares
// ---------------------------------------------------------------------------

function ResumoValor({
  label,
  value,
  destaque,
  hint,
  tone,
}: {
  label: string;
  value: string;
  destaque?: boolean;
  hint?: string;
  tone?: "ok" | "bad";
}) {
  return (
    <div className="rounded-lg border border-border bg-background/60 p-2.5">
      <p className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">{label}</p>
      <p
        className={cn(
          "text-base font-semibold tabular-nums",
          destaque
            ? "text-primary"
            : tone === "ok"
              ? "text-success"
              : tone === "bad"
                ? "text-destructive"
                : "text-foreground",
        )}
      >
        {value}
      </p>
      {hint ? <p className="text-[10px] text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function ResumoBloco({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-border bg-background/50 p-3">
      <p className="mb-1 text-[10px] font-bold uppercase tracking-widest text-muted-foreground">{titulo}</p>
      {children}
    </div>
  );
}

function DraftOverlayV3({ children }: { children: ReactNode }) {
  return (
    <div className="absolute inset-0 z-[70] flex items-center justify-center bg-foreground/50 p-4 backdrop-blur-sm">
      <div className="w-full max-w-sm rounded-xl border border-border bg-card p-5 shadow-2xl">{children}</div>
    </div>
  );
}

function horaCurta(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

function toDateInput(iso?: string): string {
  if (!iso) return "";
  return diaNaLojaV3(iso);
}
