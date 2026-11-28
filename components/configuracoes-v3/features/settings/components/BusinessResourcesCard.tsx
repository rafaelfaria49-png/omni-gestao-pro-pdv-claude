"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  Grid2x2,
  Info,
  Layers,
  Palette,
  QrCode,
  Save,
  Scale,
  Shirt,
  ShoppingBag,
  ShoppingCart,
  SlidersHorizontal,
  Smartphone,
  Sprout,
  Store,
  UtensilsCrossed,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { useStoreBusiness } from "@/lib/use-store-business";
import { useEnterprisePermissions } from "@/lib/auth/use-enterprise-permissions";
import { usesClientExperience } from "@/lib/navigation/client-experience";
import {
  BUSINESS_BRANCHES,
  BUSINESS_RESOURCES,
  BUSINESS_RESOURCE_GROUPS,
  businessPresentation,
  businessResourceModule,
  configuredBusinessBranch,
  legacyBusinessBranch,
  resolveBusinessResource,
  type BusinessBranch,
  type BusinessPresentation,
  type BusinessResourceGroup,
  type BusinessResourceKey,
} from "@/lib/store-business-capabilities";
import { isStoreSettingsReadbackError } from "@/lib/store-settings-readback";
import {
  RETROACTIVE_SALE_LIMIT_DEFAULT_DAYS,
  RETROACTIVE_SALE_LIMIT_MAX_DAYS,
  type CapabilityOverrideValue,
  type StoreCapabilitiesV1,
} from "@/lib/capabilities-persistence-v1";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { SettingsCard } from "./SettingsCard";
import { SettingsCardSkeleton } from "./SettingsCardSkeleton";
import { SettingsStatusBadge } from "./SettingsStatusBadge";
import { SettingsFeedbackBanner } from "./SettingsFeedbackBanner";
import { SettingsCollapsible } from "./SettingsCollapsible";
import { Button } from "@/components/configuracoes-v3/components/ui/button";
import { Input } from "@/components/configuracoes-v3/components/ui/input";
import { useToast } from "@/components/configuracoes-v3/hooks/use-toast";

export type BusinessResourcesSaveOutcome = "confirmed" | "unconfirmed" | "failed" | "noop";

export interface BusinessResourcesController {
  save: () => Promise<BusinessResourcesSaveOutcome>;
  revalidate: () => Promise<BusinessResourcesSaveOutcome>;
  discard: () => void;
  isDirty: () => boolean;
  isUnconfirmed: () => boolean;
  isSaving: () => boolean;
}

export interface BusinessResourcesCardProps {
  /** Desabilita controles visuais do cartão durante salvamento externo coordenado pelo Dock. */
  externalBusy?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
  onSavingChange?: (saving: boolean) => void;
  onUnconfirmedChange?: (pendingConfirmationOnly: boolean) => void;
  controllerRef?: React.MutableRefObject<BusinessResourcesController | null>;
}

type BusinessDraftParts = {
  selected: BusinessBranch | null;
  overrides: Partial<Record<BusinessResourceKey, CapabilityOverrideValue>>;
  presentation: BusinessPresentation;
};

function hasDraftParts(parts: BusinessDraftParts): boolean {
  return (
    parts.selected !== null ||
    Object.keys(parts.overrides).length > 0 ||
    Object.keys(parts.presentation).length > 0
  );
}

function fingerprintDraft(parts: BusinessDraftParts): string {
  const sortedOverrides = Object.keys(parts.overrides)
    .sort()
    .map((k) => [k, parts.overrides[k as BusinessResourceKey]]);
  const sortedPresentation = Object.keys(parts.presentation)
    .sort()
    .map((k) => [k, parts.presentation[k as keyof BusinessPresentation]]);
  return JSON.stringify({
    selected: parts.selected,
    overrides: sortedOverrides,
    presentation: sortedPresentation,
  });
}

function extractCapabilitiesFromSettings(
  settings: { printerConfig?: unknown } | null | undefined,
): StoreCapabilitiesV1 | null {
  const pc = settings?.printerConfig;
  if (!pc || typeof pc !== "object") return null;
  const caps = (pc as Record<string, unknown>).capabilities;
  if (!caps || typeof caps !== "object") return null;
  return (caps as Record<string, unknown>).version === 1 ? (caps as StoreCapabilitiesV1) : null;
}

const RETROACTIVE_KEY = "sales.retroactive" as const satisfies BusinessResourceKey;

function overrideLimitDays(value: CapabilityOverrideValue | undefined): number | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const dias = value.limiteDias;
  return typeof dias === "number" && Number.isInteger(dias) ? dias : undefined;
}

/** Venda retroativa: o limite de dias é parte da escolha, não só o liga/desliga. */
function limitDiffersFromSaved(
  key: BusinessResourceKey,
  draftValue: CapabilityOverrideValue,
  saved: CapabilityOverrideValue | undefined,
): boolean {
  if (key !== RETROACTIVE_KEY) return false;
  const wantedLimit = overrideLimitDays(draftValue);
  if (wantedLimit === undefined) return false;
  return wantedLimit !== (overrideLimitDays(saved) ?? RETROACTIVE_SALE_LIMIT_DEFAULT_DAYS);
}

function normalizeSearch(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

type ResourceFilter = "all" | "active" | "inactive" | "preparation";
const RESOURCE_FILTERS: ReadonlyArray<{ value: ResourceFilter; label: string }> = [
  { value: "all", label: "Todos" },
  { value: "active", label: "Ativos" },
  { value: "inactive", label: "Desligados" },
  { value: "preparation", label: "Em preparação" },
];

/**
 * Reconcilia rascunho local com estado recém-confirmado pelo servidor,
 * mantendo apenas o patch parcial restante ainda não aplicado.
 */
function reconcileBusinessDraft(
  confirmedCaps: StoreCapabilitiesV1 | null,
  confirmedBranch: BusinessBranch,
  legacyProfile: string | null | undefined,
  parts: BusinessDraftParts,
): BusinessDraftParts {
  const nextSelected =
    parts.selected !== null && parts.selected !== confirmedBranch ? parts.selected : null;

  const nextBaseCaps: StoreCapabilitiesV1 = {
    version: 1,
    business: {
      ...confirmedCaps?.business,
      ...(nextSelected !== null ? { primaryBranch: nextSelected } : {}),
    },
    overrides: { ...confirmedCaps?.overrides },
  };

  const nextOverrides: Partial<Record<BusinessResourceKey, CapabilityOverrideValue>> = {};
  for (const [k, v] of Object.entries(parts.overrides) as Array<
    [BusinessResourceKey, CapabilityOverrideValue]
  >) {
    const wanted = typeof v === "boolean" ? v : v.enabled;
    const base = resolveBusinessResource(nextBaseCaps, k, legacyProfile);
    const saved = confirmedCaps?.overrides?.[k];
    if (base.requested !== wanted) {
      nextOverrides[k] = typeof v === "object" && v !== null
        ? { ...(typeof saved === "object" && saved !== null ? saved : {}), ...v, enabled: wanted }
        : typeof saved === "object" && saved !== null ? { ...saved, enabled: wanted } : wanted;
    } else if (limitDiffersFromSaved(k, v, saved)) {
      nextOverrides[k] = v;
    }
  }

  const baseExamples = businessPresentation(nextBaseCaps);
  const nextPresentation: BusinessPresentation = {};
  for (const [k, v] of Object.entries(parts.presentation) as Array<[keyof BusinessPresentation, string]>) {
    if (v !== baseExamples[k]) {
      nextPresentation[k] = v;
    }
  }

  return {
    selected: nextSelected,
    overrides: nextOverrides,
    presentation: nextPresentation,
  };
}

function buildPartialCapabilitiesPayload(parts: BusinessDraftParts) {
  return {
    printerConfig: {
      capabilities: {
        version: 1 as const,
        business: {
          ...(parts.selected !== null ? { primaryBranch: parts.selected } : {}),
          ...(Object.keys(parts.presentation).length ? { presentation: parts.presentation } : {}),
        },
        ...(Object.keys(parts.overrides).length ? { overrides: parts.overrides } : {}),
      },
    },
  };
}

const BRANCH_IMPACT_SUMMARY: Record<BusinessBranch, string> = {
  padaria: "Sugere preparação de cadastro para produtos por peso.",
  assistencia: "Sugere Assistência técnica, Compatibilidade com aparelhos e Acessórios no PDV.",
  acessorios: "Sugere Compatibilidade com aparelhos e seletor de modelo e cor de acessórios no PDV.",
  moda: "Sugere preparação de cadastro para grade comercial de cor e tamanho.",
  variedades: "Operação direta de varejo sem módulos especializados ativados por padrão.",
  agropecuaria: "Sugere preparação de cadastro para produtos comercializados por peso.",
  supermercado: "Operação de alto giro sem módulos técnicos especializados ativados por padrão.",
  comercio: "Configuração padrão limpa para varejo multissetorial.",
};

const OPERATIONAL_DESCRIPTIONS: Record<string, string> = {
  "service.technical": "Ordens de serviço, bancada técnica, laudo e acompanhamento de reparos.",
  "catalog.deviceCompatibility": "Associa produtos e peças à lista de aparelhos compatíveis no cadastro.",
  "pdv.accessoryModelColor": "Habilita seletor rápido de modelo e cor de acessórios no PDV.",
  "catalog.serializedDevices":
    "Desligado por padrão em todos os ramos. Ative por unidade, apenas se a loja vender aparelhos.",
};

const RESOURCE_ICONS: Partial<Record<BusinessResourceKey, LucideIcon>> = {
  "service.technical": Wrench,
  "catalog.deviceCompatibility": Smartphone,
  "pdv.accessoryModelColor": Palette,
  "catalog.serializedDevices": QrCode,
  "catalog.weight": Scale,
  "catalog.variants": Grid2x2,
};

const BRANCH_ICONS: Record<BusinessBranch, LucideIcon> = {
  assistencia: Wrench,
  acessorios: Smartphone,
  padaria: UtensilsCrossed,
  moda: Shirt,
  variedades: ShoppingBag,
  agropecuaria: Sprout,
  supermercado: ShoppingCart,
  comercio: Store,
};

export function BusinessResourcesCard({
  externalBusy = false,
  onDirtyChange,
  onSavingChange,
  onUnconfirmedChange,
  controllerRef,
}: BusinessResourcesCardProps = {}) {
  const business = useStoreBusiness();
  // Mantém o formulário montado durante revalidações em segundo plano (ex.: refreshStoreSettings
  // ou falha de releitura após PUT aceito) da MESMA loja, evitando destruir rascunhos não salvos (B2).
  // Ao trocar de storeId, volta imediatamente ao ciclo limpo de carregamento da nova loja.
  const [hydratedStoreId, setHydratedStoreId] = useState<string | null>(
    business.ready && business.storeId ? business.storeId : null,
  );
  const [lastKnownBranch, setLastKnownBranch] = useState<BusinessBranch>(business.branch);
  const [lastKnownCaps, setLastKnownCaps] = useState<StoreCapabilitiesV1 | null>(business.capabilities);

  useEffect(() => {
    if (business.ready && business.storeId) {
      setHydratedStoreId(business.storeId);
      setLastKnownBranch(business.branch);
      setLastKnownCaps(business.capabilities);
    } else if (business.storeId !== hydratedStoreId) {
      setHydratedStoreId(null);
    }
  }, [business.branch, business.capabilities, business.ready, business.storeId, hydratedStoreId]);

  const stayMountedForSameStore = Boolean(business.storeId && hydratedStoreId === business.storeId);
  const effectiveReady = business.ready || stayMountedForSameStore;

  const handleDiscardWhileUnready = useCallback(() => {
    setHydratedStoreId(null);
  }, []);

  useEffect(() => {
    if (!effectiveReady) {
      onDirtyChange?.(false);
      onSavingChange?.(false);
      onUnconfirmedChange?.(false);
      if (controllerRef) controllerRef.current = null;
    }
  }, [controllerRef, effectiveReady, onDirtyChange, onSavingChange, onUnconfirmedChange]);

  if (!effectiveReady && business.hydrated) {
    return (
      <section id="ramo-recursos" className="scroll-mt-6">
        <SettingsFeedbackBanner
          variant="error"
          role="alert"
          title="Não foi possível carregar ramo e recursos desta unidade."
          action={
            <Button type="button" variant="outline" size="sm" onClick={() => void business.refresh?.()}>
              Tentar novamente
            </Button>
          }
        >
          Verifique a conexão e tente recarregar as configurações salvas.
        </SettingsFeedbackBanner>
      </section>
    );
  }

  if (!effectiveReady) {
    return (
      <section id="ramo-recursos" className="scroll-mt-6">
        <SettingsCardSkeleton variant="resources" label="Carregando ramo e recursos da unidade…" />
      </section>
    );
  }

  return (
    <BusinessResourcesForm
      key={business.storeId}
      externalBusy={externalBusy}
      fallbackBranch={lastKnownBranch}
      fallbackCapabilities={lastKnownCaps}
      onDiscardWhileUnready={handleDiscardWhileUnready}
      onDirtyChange={onDirtyChange}
      onSavingChange={onSavingChange}
      onUnconfirmedChange={onUnconfirmedChange}
      controllerRef={controllerRef}
    />
  );
}

function BusinessResourcesForm({
  externalBusy = false,
  fallbackBranch,
  fallbackCapabilities,
  onDiscardWhileUnready,
  onDirtyChange,
  onSavingChange,
  onUnconfirmedChange,
  controllerRef,
}: BusinessResourcesCardProps & {
  fallbackBranch: BusinessBranch;
  fallbackCapabilities: StoreCapabilitiesV1 | null;
  onDiscardWhileUnready: () => void;
}) {
  const permissions = useEnterprisePermissions();
  const {
    branch: liveBranch,
    capabilities: liveCapabilities,
    canConfigure,
    ready,
    refresh,
    revalidate,
    save,
    legacyProfile,
  } = useStoreBusiness();
  const { toast } = useToast();

  // Durante revalidação em segundo plano (ou releitura pendente) da mesma loja, conserva
  // a última leitura confirmada sem piscar para fallback legado nem perder edições em andamento.
  const branch = ready ? liveBranch : fallbackBranch;
  const capabilities = ready ? liveCapabilities : fallbackCapabilities;

  const [selected, setSelected] = useState<BusinessBranch | null>(null);
  const [overrides, setOverrides] = useState<Partial<Record<BusinessResourceKey, CapabilityOverrideValue>>>({});
  const [presentation, setPresentation] = useState<BusinessPresentation>({});
  const [saving, setSaving] = useState(false);
  const [revalidating, setRevalidating] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [reconcileNotice, setReconcileNotice] = useState<string | null>(null);
  const [unconfirmedSave, setUnconfirmedSave] = useState<{ submittedFingerprint: string; detail?: string } | null>(
    null,
  );
  const busyRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const draftWithoutPresentation: StoreCapabilitiesV1 = useMemo(
    () => ({
      version: 1,
      business: {
        ...capabilities?.business,
        ...(selected !== null ? { primaryBranch: selected } : {}),
      },
      overrides: { ...capabilities?.overrides, ...overrides },
    }),
    [capabilities, overrides, selected],
  );

  const draft: StoreCapabilitiesV1 = useMemo(
    () => ({
      ...draftWithoutPresentation,
      business: {
        ...draftWithoutPresentation.business,
        presentation: { ...capabilities?.business?.presentation, ...presentation },
      },
    }),
    [capabilities?.business?.presentation, draftWithoutPresentation, presentation],
  );

  const currentBranch = selected ?? branch;
  const branchBaselineExamples = useMemo(
    () => businessPresentation(draftWithoutPresentation),
    [draftWithoutPresentation],
  );
  const examples = useMemo(() => businessPresentation(draft), [draft]);

  // Apresentação do cliente: ramos de assistência/acessórios só com a liberação correspondente.
  // O ramo atual continua listado para não trocar silenciosamente o valor salvo.
  const client = usesClientExperience(permissions) !== false;
  const branchOffered = (value: BusinessBranch) =>
    !client ||
    value === branch ||
    value === selected ||
    (value === "assistencia"
      ? permissions?.hubs.operacoes === true
      : value === "acessorios"
        ? permissions?.modules?.deviceCatalog === true
        : true);

  const visibleResources = useMemo(
    () =>
      BUSINESS_RESOURCES.filter((item) => {
        const moduleKey = businessResourceModule(item.key);
        return moduleKey === "operacoes"
          ? permissions?.hubs.operacoes
          : moduleKey === "deviceCatalog"
            ? permissions?.modules?.deviceCatalog
            : true;
      }),
    [permissions],
  );

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<ResourceFilter>("all");
  const [closedGroups, setClosedGroups] = useState<ReadonlySet<BusinessResourceGroup>>(new Set());
  const [retroDaysText, setRetroDaysText] = useState<string | null>(null);

  const activeTotalCount = visibleResources.filter(
    (item) => resolveBusinessResource(draft, item.key, legacyProfile).requested,
  ).length;

  const groupedResources = useMemo(() => {
    const needle = normalizeSearch(search);
    return (Object.keys(BUSINESS_RESOURCE_GROUPS) as BusinessResourceGroup[])
      .map((group) => {
        const all = visibleResources.filter((item) => item.group === group);
        const shown = all.filter((item) => {
          if (needle && !normalizeSearch(`${item.label} ${item.description}`).includes(needle)) return false;
          const requested = resolveBusinessResource(draft, item.key, legacyProfile).requested;
          if (filter === "active") return requested;
          if (filter === "inactive") return !requested;
          if (filter === "preparation") return item.stage === "preparation";
          return true;
        });
        return { group, all, shown };
      })
      .filter((entry) => entry.shown.length > 0);
  }, [draft, filter, legacyProfile, search, visibleResources]);

  const isBusy = saving || revalidating;
  const disabled = !canConfigure || isBusy || externalBusy;
  const draftParts: BusinessDraftParts = useMemo(
    () => ({ selected, overrides, presentation }),
    [overrides, presentation, selected],
  );
  const dirty = hasDraftParts(draftParts);
  const draftFingerprint = useMemo(() => fingerprintDraft(draftParts), [draftParts]);
  const isUnconfirmed = unconfirmedSave !== null;
  const matchesUnconfirmedDraft = isUnconfirmed && unconfirmedSave.submittedFingerprint === draftFingerprint;
  const needsConfirmationOnly = isUnconfirmed && (matchesUnconfirmedDraft || !dirty);
  const effectiveDirty = dirty || isUnconfirmed;

  useEffect(() => {
    onDirtyChange?.(effectiveDirty);
    return () => {
      onDirtyChange?.(false);
    };
  }, [effectiveDirty, onDirtyChange]);

  useEffect(() => {
    onSavingChange?.(isBusy);
    return () => {
      onSavingChange?.(false);
    };
  }, [isBusy, onSavingChange]);

  useEffect(() => {
    onUnconfirmedChange?.(needsConfirmationOnly);
    return () => {
      onUnconfirmedChange?.(false);
    };
  }, [needsConfirmationOnly, onUnconfirmedChange]);

  const handleBranchChange = (nextBranch: BusinessBranch) => {
    setSaveError(null);
    setReconcileNotice(null);
    // Enquanto a confirmação de releitura está pendente, não colapsa a escolha do operador
    // contra o fallback pré-PUT (preserva intenção explícita até a reconciliação com o servidor).
    const nextSelected = !isUnconfirmed && nextBranch === branch ? null : nextBranch;
    setSelected(nextSelected);
    if (isUnconfirmed) return;
    // Remove overrides que voltaram a coincidir com o baseline do ramo escolhido (M4).
    setOverrides((current) => {
      const next: Partial<Record<BusinessResourceKey, CapabilityOverrideValue>> = {};
      const nextCapsBase: StoreCapabilitiesV1 = {
        version: 1,
        business: {
          ...capabilities?.business,
          ...(nextSelected !== null ? { primaryBranch: nextSelected } : {}),
        },
        overrides: { ...capabilities?.overrides },
      };
      for (const [k, v] of Object.entries(current) as Array<[BusinessResourceKey, CapabilityOverrideValue]>) {
        const wanted = typeof v === "boolean" ? v : v.enabled;
        const base = resolveBusinessResource(nextCapsBase, k, legacyProfile);
        if (base.requested !== wanted || limitDiffersFromSaved(k, v, capabilities?.overrides?.[k])) {
          next[k] = v;
        }
      }
      return next;
    });
  };

  // Voltar ao estado salvo desfaz a escolha; override salvo em objeto troca só `enabled`.
  const toggle = (key: BusinessResourceKey, checked: boolean) => {
    setSaveError(null);
    setReconcileNotice(null);
    setOverrides((current) => {
      const rest = { ...current };
      delete rest[key];
      const saved = capabilities?.overrides?.[key];
      if (!isUnconfirmed) {
        const untouched = resolveBusinessResource(
          { ...draft, overrides: { ...capabilities?.overrides, ...rest } },
          key,
          legacyProfile,
        );
        if (untouched.requested === checked) return rest;
      }
      return {
        ...rest,
        [key]: typeof saved === "object" && saved !== null ? { ...saved, enabled: checked } : checked,
      };
    });
  };

  const retroOverride = draft.overrides?.[RETROACTIVE_KEY];
  const retroLimit = overrideLimitDays(retroOverride) ?? RETROACTIVE_SALE_LIMIT_DEFAULT_DAYS;
  const retroTextValid =
    retroDaysText === null ||
    (/^\d{1,3}$/.test(retroDaysText) &&
      Number(retroDaysText) >= 1 &&
      Number(retroDaysText) <= RETROACTIVE_SALE_LIMIT_MAX_DAYS);

  // Limite de dias da venda retroativa: mesmo caminho de overrides/patch dos demais recursos.
  const handleRetroLimitChange = (raw: string) => {
    setRetroDaysText(raw);
    if (!/^\d{1,3}$/.test(raw)) return;
    const days = Number(raw);
    if (days < 1 || days > RETROACTIVE_SALE_LIMIT_MAX_DAYS) return;
    setSaveError(null);
    setReconcileNotice(null);
    setOverrides((current) => {
      const rest = { ...current };
      delete rest[RETROACTIVE_KEY];
      const saved = capabilities?.overrides?.[RETROACTIVE_KEY];
      if (!isUnconfirmed) {
        const untouched = resolveBusinessResource(
          { ...draft, overrides: { ...capabilities?.overrides, ...rest } },
          RETROACTIVE_KEY,
          legacyProfile,
        );
        const savedLimit = overrideLimitDays(saved) ?? RETROACTIVE_SALE_LIMIT_DEFAULT_DAYS;
        if (untouched.requested && days === savedLimit) return rest;
      }
      return {
        ...rest,
        [RETROACTIVE_KEY]: { ...(typeof saved === "object" && saved !== null ? saved : {}), enabled: true, limiteDias: days },
      };
    });
  };

  const handlePresentationChange = (key: keyof BusinessPresentation, value: string) => {
    setSaveError(null);
    setReconcileNotice(null);
    setPresentation((current) => {
      const next = { ...current };
      // Compara com o baseline do ramo atual em edição (M4), exceto durante confirmação pendente.
      const baselineValue = branchBaselineExamples[key];
      if (!isUnconfirmed && value === baselineValue) {
        delete next[key];
      } else {
        next[key] = value;
      }
      return next;
    });
  };

  const discard = useCallback(() => {
    if (busyRef.current) return;
    setSelected(null);
    setOverrides({});
    setPresentation({});
    setRetroDaysText(null);
    setSaveError(null);
    setReconcileNotice(null);
    setUnconfirmedSave(null);
    if (!ready) {
      // Se o último GET falhou, libera o fallback em memória para mostrar erro/retry honesto
      // caso o novo refresh também falhe, em vez de exibir o snapshot pré-PUT como salvo.
      onDiscardWhileUnready();
      void refresh?.();
    }
  }, [onDiscardWhileUnready, ready, refresh]);

  const performReadbackReconcile = useCallback(
    async (parts: BusinessDraftParts): Promise<{ ok: boolean; remaining: BusinessDraftParts }> => {
      if (typeof revalidate !== "function") {
        await refresh?.();
        return { ok: false, remaining: parts };
      }
      const outcome = await revalidate();
      if (!outcome.ok) {
        return { ok: false, remaining: parts };
      }
      const confirmedCaps = extractCapabilitiesFromSettings(outcome.settings);
      const confirmedBranch = configuredBusinessBranch(confirmedCaps) ?? legacyBusinessBranch(legacyProfile);
      const remaining = reconcileBusinessDraft(confirmedCaps, confirmedBranch, legacyProfile, parts);
      return { ok: true, remaining };
    },
    [legacyProfile, refresh, revalidate],
  );

  const revalidateUnconfirmed = useCallback(async (): Promise<BusinessResourcesSaveOutcome> => {
    if (busyRef.current) return "noop";
    busyRef.current = true;
    setRevalidating(true);
    setSaveError(null);
    setReconcileNotice(null);
    try {
      const check = await performReadbackReconcile(draftParts);
      if (!mountedRef.current) return "failed";
      if (!check.ok) {
        setUnconfirmedSave((prev) => ({
          submittedFingerprint: prev?.submittedFingerprint ?? draftFingerprint,
          detail: "A releitura ainda falhou. Suas seleções continuam preservadas — tente confirmar novamente.",
        }));
        toast({
          title: "Releitura indisponível",
          description: "Ainda não foi possível confirmar o estado no servidor. Suas seleções foram mantidas.",
        });
        return "unconfirmed";
      }
      setSelected(check.remaining.selected);
      setOverrides(check.remaining.overrides);
      setPresentation(check.remaining.presentation);
      setUnconfirmedSave(null);
      if (!hasDraftParts(check.remaining)) {
        toast({
          title: "Ramo e recursos salvos",
          description: "Configuração confirmada após releitura do servidor.",
          variant: "success",
        });
        return "confirmed";
      }
      setReconcileNotice(
        "Estado recarregado do servidor. Apenas as alterações ainda não aplicadas permanecem pendentes — revise e salve somente o restante.",
      );
      return "failed";
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setRevalidating(false);
    }
  }, [draftFingerprint, draftParts, performReadbackReconcile, toast]);

  const submit = useCallback(async (): Promise<BusinessResourcesSaveOutcome> => {
    if (busyRef.current || !canConfigure) return "noop";
    // Se não há edições novas além do envio já aceito pelo servidor, apenas revalida (GET) sem duplicar PUT.
    if (needsConfirmationOnly) {
      return revalidateUnconfirmed();
    }
    if (!dirty) return "noop";

    busyRef.current = true;
    setSaving(true);
    setSaveError(null);
    setReconcileNotice(null);
    let partsToSend: BusinessDraftParts = draftParts;
    try {
      // Quando já houve envio aceito sem confirmação e o usuário editou mais campos,
      // relê primeiro para reconciliar e enviar somente o delta parcial restante (evita duplicidade).
      if (isUnconfirmed) {
        const preCheck = await performReadbackReconcile(draftParts);
        if (!mountedRef.current) return "failed";
        if (!preCheck.ok) {
          setUnconfirmedSave((prev) => ({
            submittedFingerprint: prev?.submittedFingerprint ?? draftFingerprint,
            detail:
              "Não foi possível reler o estado atual no servidor. Nenhuma nova gravação foi enviada — confirme antes de reenviar.",
          }));
          toast({
            title: "Confirmação pendente",
            description: "Nenhuma nova gravação foi enviada enquanto a releitura do servidor falhar.",
          });
          return "unconfirmed";
        }
        partsToSend = preCheck.remaining;
        setSelected(partsToSend.selected);
        setOverrides(partsToSend.overrides);
        setPresentation(partsToSend.presentation);
        setUnconfirmedSave(null);
        if (!hasDraftParts(partsToSend)) {
          toast({
            title: "Ramo e recursos salvos",
            description: "Todas as escolhas já estavam confirmadas no servidor.",
            variant: "success",
          });
          return "confirmed";
        }
      }

      // Somente escolhas tocadas; nunca reenviar o snapshot inteiro da loja.
      await save(buildPartialCapabilitiesPayload(partsToSend));
      if (!mountedRef.current) return "failed";
      setSelected(null);
      setOverrides({});
      setPresentation({});
      setUnconfirmedSave(null);
      toast({
        title: "Ramo e recursos salvos",
        description: "Configuração atualizada e confirmada para esta unidade.",
        variant: "success",
      });
      return "confirmed";
    } catch (error) {
      if (!mountedRef.current) return "failed";
      if (isStoreSettingsReadbackError(error)) {
        // Gravação aceita pelo servidor, mas releitura falhou: grava o fingerprint do
        // payload efetivamente enviado (partsToSend), NÃO anuncia sucesso definitivo
        // nem descarta estado de recuperação, orientando confirmação sem duplicar escrita.
        setUnconfirmedSave({
          submittedFingerprint: fingerprintDraft(partsToSend),
          detail: undefined,
        });
        setSaveError(null);
        toast({
          title: "Confirmação pendente",
          description:
            "O envio foi aceito, mas a releitura falhou. Use 'Confirmar estado salvo' para verificar antes de reenviar.",
        });
        return "unconfirmed";
      }
      const msg = error instanceof Error ? error.message : "Tente novamente.";
      setSaveError(`Não foi possível salvar ramo e recursos. ${msg}`);
      toast({
        title: "Não foi possível salvar",
        description: msg,
        variant: "destructive",
      });
      return "failed";
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setSaving(false);
    }
  }, [
    canConfigure,
    dirty,
    draftFingerprint,
    draftParts,
    isUnconfirmed,
    needsConfirmationOnly,
    performReadbackReconcile,
    revalidateUnconfirmed,
    save,
    toast,
  ]);

  useEffect(() => {
    if (!controllerRef) return;
    controllerRef.current = {
      save: submit,
      revalidate: revalidateUnconfirmed,
      discard,
      isDirty: () => effectiveDirty,
      isUnconfirmed: () => needsConfirmationOnly,
      isSaving: () => busyRef.current,
    };
    return () => {
      controllerRef.current = null;
    };
  }, [controllerRef, discard, effectiveDirty, needsConfirmationOnly, revalidateUnconfirmed, submit]);

  const renderTile = (item: (typeof BUSINESS_RESOURCES)[number]) => {
    const isPreparation = item.stage === "preparation";
    const state = resolveBusinessResource(draft, item.key, legacyProfile);
    const sourceLabel =
      state.source === "explicit"
        ? "Escolha explícita"
        : state.source === "manual"
          ? "Ativação manual"
          : "Sugestão do ramo";
    const sourceTone =
      state.source === "explicit"
        ? "explicit"
        : state.source === "manual"
          ? "manual"
          : "preset";
    const hintId = `business-resource-${item.key}-hint`;
    const baseDescription = isPreparation
      ? item.key === "catalog.weight"
        ? "Preparação de cadastro. Venda fracionada e baixa em kg/g ainda indisponíveis; produtos por peso ficam bloqueados para venda."
        : item.key === "catalog.variants"
          ? "Preparação de cadastro. Estoque por combinação e venda de variações ainda indisponíveis."
          : (item as (typeof BUSINESS_RESOURCES)[number]).description
      : OPERATIONAL_DESCRIPTIONS[item.key] ?? item.description;
    const requiresText =
      state.requested && state.missing.length > 0
        ? ` Requer: ${state.missing.map((dep) => BUSINESS_RESOURCES.find((r) => r.key === dep)?.label ?? dep).join(", ")}.`
        : "";
    const descriptionText = `${baseDescription}${requiresText}`;

    const ResourceIcon = RESOURCE_ICONS[item.key] ?? SlidersHorizontal;
    const isActiveOperational = state.requested && !isPreparation;

    return (
      <label
        key={item.key}
        data-active={state.requested ? "true" : "false"}
        data-stage={item.stage}
        data-disabled={disabled ? "true" : "false"}
        className="cfg-resource-tile flex cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2"
      >
        <span
          aria-hidden="true"
          className="grid h-7 w-7 shrink-0 place-items-center rounded-lg border transition-colors"
          style={{
            backgroundColor: isActiveOperational
              ? "var(--cfg-tile-icon-active-bg)"
              : "var(--cfg-tile-icon-bg)",
            borderColor: isActiveOperational
              ? "var(--cfg-tile-icon-active-border)"
              : "var(--cfg-border)",
            color: isActiveOperational
              ? "var(--cfg-tile-icon-active-fg)"
              : "var(--cfg-muted)",
          }}
        >
          <ResourceIcon className="h-3.5 w-3.5" strokeWidth={1.85} />
        </span>

        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12.5px] font-semibold leading-snug" style={{ color: "var(--cfg-fg)" }}>
            <span>{item.label}</span>
            {isActiveOperational ? (
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: "var(--cfg-success-dot)" }}
              />
            ) : null}
            <SettingsStatusBadge tone={sourceTone} className="px-1.5 py-0 text-[10px] leading-[15px]">
              {sourceLabel}
            </SettingsStatusBadge>
            {isPreparation ? (
              <SettingsStatusBadge tone="unavailable" aria-hidden={true} className="px-1.5 py-0 text-[10px] leading-[15px]">
                Em preparação
              </SettingsStatusBadge>
            ) : null}
          </span>
          {/* Fora do nome acessível da caixa; lido como descrição via aria-describedby. */}
          {descriptionText ? (
            <span
              id={hintId}
              aria-hidden="true"
              className="mt-0.5 block text-[11.5px] leading-[1.32]"
              style={{ color: "var(--cfg-muted)" }}
            >
              {descriptionText}
            </span>
          ) : null}
        </span>

        <span className="relative inline-flex h-[21px] w-[38px] shrink-0 items-center">
          <input
            type="checkbox"
            checked={state.requested}
            disabled={disabled}
            onChange={(event) => toggle(item.key, event.target.checked)}
            aria-describedby={descriptionText ? hintId : undefined}
            className="cfg-cb absolute inset-0 z-10 m-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
          />
          <span aria-hidden="true" className="cfg-switch" />
        </span>
      </label>
    );
  };

  const presentationPreview = `${examples.productExample} · ${examples.categoryExample}`;
  const BranchIcon = BRANCH_ICONS[currentBranch] ?? Store;

  return (
    <section id="ramo-recursos" className="scroll-mt-6">
      <SettingsCard
        className="cfg-business-card"
        bodyClassName="cfg-business-body"
        icon={<Layers className="h-4 w-4" />}
        title="Ramo e recursos"
        description="Escolha o ramo uma vez e combine os recursos que sua loja utiliza. Suas escolhas têm prioridade sobre as sugestões."
        headerExtra={
          <>
            {isUnconfirmed ? (
              <SettingsStatusBadge tone="dirty" showDot>
                Confirmação pendente
              </SettingsStatusBadge>
            ) : dirty ? (
              <SettingsStatusBadge tone="dirty" showDot>
                Não salvo
              </SettingsStatusBadge>
            ) : null}
            <SettingsStatusBadge tone="neutral">
              {activeTotalCount} {activeTotalCount === 1 ? "marcado" : "marcados"}
            </SettingsStatusBadge>
          </>
        }
        feedback={
          saveError ? (
            <SettingsFeedbackBanner variant="error" role="alert">
              {saveError}
            </SettingsFeedbackBanner>
          ) : isUnconfirmed ? (
            <SettingsFeedbackBanner
              variant="warning"
              role="status"
              title="Envio aceito — confirmação pendente"
              action={
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={disabled}
                  onClick={() => void revalidateUnconfirmed()}
                >
                  {revalidating ? "Confirmando…" : "Confirmar estado salvo"}
                </Button>
              }
            >
              {unconfirmedSave?.detail ??
                "O servidor aceitou o envio de ramo e recursos, mas a releitura de confirmação falhou. Suas seleções foram mantidas na tela para recuperação — confirme o estado salvo antes de reenviar."}
            </SettingsFeedbackBanner>
          ) : reconcileNotice ? (
            <SettingsFeedbackBanner variant="warning" role="status">
              {reconcileNotice}
            </SettingsFeedbackBanner>
          ) : undefined
        }
        footerHint={
          needsConfirmationOnly
            ? "Envio já aceito pelo servidor — confirme a releitura sem duplicar a gravação."
            : "Envia apenas as escolhas alteradas nesta unidade."
        }
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={disabled || !effectiveDirty}
              onClick={discard}
            >
              Descartar
            </Button>
            {needsConfirmationOnly ? (
              <Button type="button" size="sm" disabled={disabled} onClick={() => void revalidateUnconfirmed()}>
                {revalidating ? "Confirmando…" : "Confirmar estado salvo"}
              </Button>
            ) : (
              <Button type="button" size="sm" disabled={disabled || !dirty} onClick={() => void submit()}>
                <Save className="h-3.5 w-3.5" aria-hidden="true" />
                {saving ? "Salvando…" : "Salvar ramo e recursos"}
              </Button>
            )}
          </>
        }
      >
        <div className="space-y-3">
          {!canConfigure ? (
            <SettingsFeedbackBanner variant="readonly">
              Somente responsáveis com permissão de Configurações podem editar.
            </SettingsFeedbackBanner>
          ) : null}

          {/* Seletor nativo de ramo + Painel contextual estruturado de Impacto do Ramo */}
          <div className="cfg-ramo-top">
            <div className="space-y-1">
              <label
                htmlFor="business-branch"
                className="block text-xs font-medium"
                style={{ color: "var(--cfg-fg)" }}
              >
                Ramo principal
              </label>
              <div className="relative">
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
                  style={{ color: "var(--cfg-input-icon)" }}
                >
                  <BranchIcon className="h-3.5 w-3.5" strokeWidth={1.9} />
                </span>
                <select
                  id="business-branch"
                  value={currentBranch}
                  disabled={disabled}
                  onChange={(event) => handleBranchChange(event.target.value as BusinessBranch)}
                  className="cfg-select h-9 w-full appearance-none border pl-8 pr-9 text-[13px] font-medium"
                >
                  {Object.entries(BUSINESS_BRANCHES)
                    .filter(([value]) => branchOffered(value as BusinessBranch))
                    .map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                </select>
                <ChevronDown
                  aria-hidden="true"
                  className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2"
                  style={{ color: "var(--cfg-muted)" }}
                />
              </div>
              <p className="text-[11px] leading-snug" style={{ color: "var(--cfg-subtle)" }}>
                Define as sugestões padrão sem sobrescrever escolhas explícitas.
              </p>
            </div>

            <div
              className="rounded-xl border border-l-2 px-3 py-2"
              style={{
                backgroundColor: "var(--cfg-inset)",
                borderColor: "var(--cfg-border)",
                borderLeftColor: "var(--cfg-callout-accent)",
              }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em]"
                  style={{ color: "var(--cfg-eyebrow)" }}
                >
                  <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  Impacto do ramo
                </span>
                <span
                  className="rounded-md border px-2 py-0.5 text-[10.5px] font-medium"
                  style={{
                    backgroundColor: "var(--cfg-surface)",
                    borderColor: "var(--cfg-border)",
                    color: "var(--cfg-fg-body)",
                  }}
                >
                  {BUSINESS_BRANCHES[currentBranch]}
                </span>
              </div>
              <p className="mt-1 text-xs font-medium leading-snug" style={{ color: "var(--cfg-fg-body)" }}>
                {BRANCH_IMPACT_SUMMARY[currentBranch]}
              </p>
              <p
                className="mt-1 border-t pt-1 text-[11px] leading-snug"
                style={{ borderColor: "var(--cfg-border)", color: "var(--cfg-muted)" }}
              >
                Para padaria, recomendamos o PDV Clássico. Salvar o ramo preserva a escolha atual de PDV, preços,
                produtos e estoque.
              </p>
            </div>
          </div>

          {/* Recursos agrupados, com busca e filtro */}
          <div className="space-y-2" data-testid="business-resources-groups">
            <p className="text-[11.5px] leading-snug" style={{ color: "var(--cfg-muted)" }}>
              Plano contratado, recurso disponível, configuração da loja e permissão do usuário: nesta ordem.
              O ramo é sugestão, não autorização. Desligar um recurso nunca apaga dados já registrados.
            </p>
            <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
              <Input
                type="search"
                aria-label="Buscar recurso"
                placeholder="Buscar recurso…"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="cfg-input h-9 min-w-0 sm:max-w-xs"
              />
              <div role="group" aria-label="Filtrar recursos" className="flex min-w-0 flex-wrap gap-1.5">
                {RESOURCE_FILTERS.map((option) => (
                  <Button
                    key={option.value}
                    type="button"
                    size="sm"
                    variant={filter === option.value ? "default" : "outline"}
                    aria-pressed={filter === option.value}
                    onClick={() => setFilter(option.value)}
                  >
                    {option.label}
                  </Button>
                ))}
              </div>
              <span
                className="text-[11.5px] sm:ml-auto"
                style={{ color: "var(--cfg-muted)" }}
                data-testid="business-resources-total"
              >
                {activeTotalCount} de {visibleResources.length} ativos
              </span>
            </div>

            {groupedResources.length === 0 ? (
              <p role="status" className="py-3 text-center text-xs" style={{ color: "var(--cfg-muted)" }}>
                Nenhum recurso encontrado para esta busca ou filtro.
              </p>
            ) : null}

            {groupedResources.map(({ group, all, shown }) => {
              const activeInGroup = all.filter(
                (item) => resolveBusinessResource(draft, item.key, legacyProfile).requested,
              ).length;
              const open = !closedGroups.has(group);
              return (
                <Collapsible
                  key={group}
                  open={open}
                  onOpenChange={(next) =>
                    setClosedGroups((current) => {
                      const copy = new Set(current);
                      if (next) copy.delete(group);
                      else copy.add(group);
                      return copy;
                    })
                  }
                  data-group={group}
                  className="min-w-0 rounded-xl border"
                  style={{ borderColor: "var(--cfg-border)" }}
                >
                  <CollapsibleTrigger
                    className="flex w-full min-w-0 items-center justify-between gap-2 px-3 py-2 text-left"
                    style={{ color: "var(--cfg-fg)" }}
                  >
                    <span className="min-w-0 text-[12.5px] font-semibold">{BUSINESS_RESOURCE_GROUPS[group]}</span>
                    <span className="flex shrink-0 items-center gap-2 text-[11px]" style={{ color: "var(--cfg-muted)" }}>
                      {activeInGroup} de {all.length} ativos
                      <ChevronDown
                        aria-hidden="true"
                        className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`}
                      />
                    </span>
                  </CollapsibleTrigger>
                  <CollapsibleContent className="min-w-0 space-y-2 px-3 pb-3">
                    <div className="cfg-resource-grid">{shown.map((item) => renderTile(item))}</div>
                    {shown.some((item) => item.key === RETROACTIVE_KEY) &&
                    resolveBusinessResource(draft, RETROACTIVE_KEY, legacyProfile).requested ? (
                      <div
                        className="min-w-0 space-y-1 rounded-lg border px-3 py-2"
                        style={{ borderColor: "var(--cfg-border)" }}
                      >
                        <label
                          htmlFor="business-retroactive-days"
                          className="block text-xs font-medium"
                          style={{ color: "var(--cfg-fg)" }}
                        >
                          Limite de dias retroativos
                        </label>
                        <Input
                          id="business-retroactive-days"
                          type="number"
                          inputMode="numeric"
                          min={1}
                          max={RETROACTIVE_SALE_LIMIT_MAX_DAYS}
                          step={1}
                          disabled={disabled}
                          value={retroDaysText ?? String(retroLimit)}
                          onChange={(event) => handleRetroLimitChange(event.target.value)}
                          onBlur={() => setRetroDaysText(null)}
                          aria-invalid={!retroTextValid}
                          className="cfg-input h-9 w-28"
                        />
                        <p className="text-[11px] leading-snug" style={{ color: "var(--cfg-subtle)" }}>
                          De 1 a {RETROACTIVE_SALE_LIMIT_MAX_DAYS} dias (padrão {RETROACTIVE_SALE_LIMIT_DEFAULT_DAYS}).
                        </p>
                      </div>
                    ) : null}
                  </CollapsibleContent>
                </Collapsible>
              );
            })}
          </div>

          <p
            className="flex items-start gap-2 text-[11.5px] leading-relaxed"
            style={{ color: "var(--cfg-muted)" }}
          >
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>
              Integração com balança: indisponível, depende de equipamento e homologação por terminal.
              {(!client || permissions?.modules?.deviceCatalog) &&
                " Cor de acessórios não representa grade comercial."}
            </span>
          </p>

          {/* Accordion polido — Padrões de apresentação do cadastro */}
          <SettingsCollapsible
            title="Padrões de apresentação do cadastro"
            summary={presentationPreview}
            expandedSummary="Personalize os exemplos exibidos nos campos do cadastro de produtos desta unidade."
          >
            <div className="cfg-presentation-grid">
              {(
                [
                  ["productExample", "Exemplo de produto"],
                  ["categoryExample", "Exemplo de categoria"],
                  ["brandExample", "Exemplo de marca"],
                ] as const
              ).map(([key, label]) => (
                <div key={key} className="space-y-1.5">
                  <label
                    htmlFor={`business-${key}`}
                    className="block text-xs font-medium"
                    style={{ color: "var(--cfg-fg-body)" }}
                  >
                    {label}
                  </label>
                  <Input
                    id={`business-${key}`}
                    maxLength={160}
                    disabled={disabled}
                    value={examples[key]}
                    onChange={(event) => handlePresentationChange(key, event.target.value)}
                    className="cfg-input h-9"
                  />
                </div>
              ))}
            </div>
          </SettingsCollapsible>
        </div>
      </SettingsCard>
    </section>
  );
}
