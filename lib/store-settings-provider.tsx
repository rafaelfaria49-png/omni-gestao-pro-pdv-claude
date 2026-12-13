"use client"

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useLojaAtiva } from "@/lib/loja-ativa"
import { ASSISTEC_LOJA_HEADER } from "@/lib/assistec-headers"
import type {
  PdvClassicLayoutKind,
  PdvMainLayoutKind,
  StoreCapabilitiesV1,
  StorePdvAtalhoRapido,
  StorePdvParams,
  StoreSettingsApi,
  StoreSettingsBlob,
  StoreSettingsPutPayload,
} from "@/lib/store-settings-types"
import {
  defaultPdvImpressaoConfig,
  parseImpressaoFromPrinterConfig,
  type PdvImpressaoConfig,
} from "@/lib/pdv-impressao-config"
import { defaultFormasPagamento, normalizeFormasPagamento } from "@/lib/pdv-formas-pagamento"
import { parseAppearanceFromPrinterConfig, type StoreAppearanceConfig } from "@/lib/store-appearance"
import { configPadrao, type CategoriaGarantia, type TermosGarantia } from "@/lib/config-empresa"
import {
  resolvePdvClassicLayoutServerFirst,
  resolvePdvMainLayoutServerFirst,
  resolvePdvScanUnregisteredActionServerFirst,
  resolvePdvShortcutsServerFirst,
} from "@/lib/pdv-settings-server-first"
import {
  DEFAULT_PDV_SCAN_UNREGISTERED_ACTION,
  type PdvScanUnregisteredAction,
} from "@/lib/pdv-scan-unregistered-action"
import {
  applyIfLiveStoreSettingsEpoch,
  createStoreSettingsEpochGate,
} from "@/lib/store-settings-request-epoch"
import { markPdvMountStep } from "@/lib/pdv-mount-diagnostics"
import { resolvePdvScaleVisorVisible } from "@/lib/pdv-scale-visor-settings"
import {
  sanitizeAtalhosRapidos,
  sanitizeGarantiaCategorias,
  sanitizeStringList,
} from "@/lib/pdv-mount-guards"

import {
  StoreSettingsReadbackError,
  isStoreSettingsReadbackError,
  type StoreSettingsReadbackResult,
} from "@/lib/store-settings-readback"

export { StoreSettingsReadbackError, isStoreSettingsReadbackError, type StoreSettingsReadbackResult }

export type StoreSettingsContextType = {
  /** ID da unidade ativa; vazio quando nenhuma loja está selecionada (sem fallback silencioso). */
  storeId: string
  hydrated: boolean
  /** Leitura válida confirmada para a loja atual; falha concluída não equivale a configuração carregada. */
  loaded: boolean
  settings: StoreSettingsApi | null
  blob: StoreSettingsBlob
  pdvParams: StorePdvParams
  impressaoConfig: PdvImpressaoConfig
  termosGarantia: TermosGarantia
  appearance: StoreAppearanceConfig
  capabilities: StoreCapabilitiesV1 | null
  pdvMainLayout: PdvMainLayoutKind
  pdvClassicLayout: PdvClassicLayoutKind
  /** Ação ao bipar produto não cadastrado (GOAL 007) — resolvida server-first, default aplicado. */
  pdvScanUnregisteredAction: PdvScanUnregisteredAction
  pdvScaleVisorVisible: boolean
  getGarantiaById: (id: string) => CategoriaGarantia | undefined
  refresh: () => Promise<void>
  /** Relê `/api/stores/:id/settings` e informa explicitamente se a leitura foi confirmada pelo servidor. */
  revalidate: () => Promise<StoreSettingsReadbackResult>
  save: (patch: StoreSettingsPutPayload) => Promise<void>
}

const StoreSettingsContext = createContext<StoreSettingsContextType | null>(null)

function safeObj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" ? (v as Record<string, unknown>) : {}
}

function parseBlob(printerConfig: unknown): StoreSettingsBlob {
  const o = safeObj(printerConfig)
  return {
    pdvParams: safeObj(o.pdvParams),
    termosGarantia: safeObj(o.termosGarantia),
    certificadoA1: safeObj(o.certificadoA1),
    aiMestreModel: typeof (o as any).aiMestreModel === "string" ? String((o as any).aiMestreModel).trim() : undefined,
    appearance: parseAppearanceFromPrinterConfig(printerConfig),
    pdvScaleVisorVisible: typeof o.pdvScaleVisorVisible === "boolean" ? o.pdvScaleVisorVisible : undefined,
    capabilities: safeObj(o.capabilities).version === 1 ? (o.capabilities as StoreCapabilitiesV1) : undefined,
    pdvMainLayout:
      o.pdvMainLayout === "classic" || o.pdvMainLayout === "supermercado" || o.pdvMainLayout === "next"
        ? o.pdvMainLayout
        : undefined,
    v3PdvSectionCard: typeof o.v3PdvSectionCard === "string" ? o.v3PdvSectionCard : undefined,
    v3PdvClassicModoInicial:
      o.v3PdvClassicModoInicial === "rapido" || o.v3PdvClassicModoInicial === "normal"
        ? o.v3PdvClassicModoInicial
        : undefined,
    pdvScanUnregisteredAction:
      o.pdvScanUnregisteredAction === "warn_continue" ||
      o.pdvScanUnregisteredAction === "warn_offer_avulso" ||
      o.pdvScanUnregisteredAction === "open_avulso"
        ? o.pdvScanUnregisteredAction
        : undefined,
  } as StoreSettingsBlob
}

const GARANTIA_LEGAL_CDC =
  "Garantia Legal de 90 dias para serviços e produtos duráveis, conforme o Código de Defesa do Consumidor (CDC)"

function defaultPdvParams(): StorePdvParams {
  return {
    atalhosRapidos: [],
    ocultarCategoriasNoPdv: !!configPadrao.pdv.ocultarCategoriasNoPdv,
    categoriasOcultasNoPdv: [...(configPadrao.pdv.categoriasOcultasNoPdv ?? [])],
    garantiaPadraoDias: configPadrao.pdv.garantiaPadraoDias,
    validadeOrcamentoDias: configPadrao.pdv.validadeOrcamentoDias,
    incluirImpostoEstimadoNoPdv: !!configPadrao.pdv.incluirImpostoEstimadoNoPdv,
    aliquotaImpostoEstimadoPdv: Number(configPadrao.pdv.aliquotaImpostoEstimadoPdv) || 0,
    moduloControleConsumo: !!configPadrao.pdv.moduloControleConsumo,
    pdvClassicLayout: "lovable",
    formasPagamento: defaultFormasPagamento(),
  }
}

function mergePdvParams(base: StorePdvParams, patch: Partial<StorePdvParams> | undefined): StorePdvParams {
  const p = patch ?? {}
  const layout =
    p.pdvClassicLayout === "services" || p.pdvClassicLayout === "lovable"
      ? p.pdvClassicLayout
      : base.pdvClassicLayout
  return {
    ...base,
    ...p,
    pdvClassicLayout: layout,
    // P0 PDV-RAFACELL-LOAD-CRASH: elementos nulos (settings parcial da loja)
    // normalizam em vez de lançar no mount do PDV.
    atalhosRapidos: sanitizeAtalhosRapidos<StorePdvAtalhoRapido>(
      Array.isArray(p.atalhosRapidos) ? p.atalhosRapidos : base.atalhosRapidos,
    ),
    categoriasOcultasNoPdv: sanitizeStringList(
      Array.isArray(p.categoriasOcultasNoPdv) ? p.categoriasOcultasNoPdv : base.categoriasOcultasNoPdv,
    ),
    formasPagamento: normalizeFormasPagamento(
      Array.isArray(p.formasPagamento) ? p.formasPagamento : base.formasPagamento,
    ),
  }
}

function mergeTermosGarantia(patch: unknown): TermosGarantia {
  const p = safeObj(patch)
  const rawCategorias = Array.isArray((p as any).categorias)
    ? ((p as any).categorias as any[])
    : configPadrao.termosGarantia.categorias
  // P0 PDV-RAFACELL-LOAD-CRASH: categoria nula (settings parcial da loja)
  // normaliza em vez de lançar no mount.
  const mergedCats: CategoriaGarantia[] = sanitizeGarantiaCategorias<CategoriaGarantia>(rawCategorias).map((c) => ({
    id: String(c.id),
    servico: String(c.servico ?? ""),
    detalhes: String(c.detalhes ?? ""),
  }))
  const garantiaLegal = String((p as any).garantiaLegal ?? "").trim() || GARANTIA_LEGAL_CDC
  const tituloGeral = String((p as any).tituloGeral ?? "").trim() || configPadrao.termosGarantia.tituloGeral
  return { ...configPadrao.termosGarantia, tituloGeral, garantiaLegal, categorias: mergedCats }
}

export function StoreSettingsProvider({ children }: { children: ReactNode }) {
  const { lojaAtivaId, storesRefreshNonce } = useLojaAtiva()
  const storeId = useMemo(() => lojaAtivaId?.trim() ?? "", [lojaAtivaId])
  const [hydrated, setHydrated] = useState(false)
  const [settings, setSettings] = useState<StoreSettingsApi | null>(null)
  const [loadedStoreId, setLoadedStoreId] = useState<string | null>(null)
  const [settledStoreId, setSettledStoreId] = useState<string | null>(null)

  // Registro de backfill já tentado nesta sessão para cada loja (evita loops e repetições)
  const backfillAttemptedStoresRef = useRef<Set<string>>(new Set())
  const epochGateRef = useRef(createStoreSettingsEpochGate())
  const latestRefreshRef = useRef<{ storeId: string; promise: Promise<StoreSettingsReadbackResult> } | null>(null)

  const refreshWithOutcome = useCallback(async (): Promise<StoreSettingsReadbackResult> => {
    const request = epochGateRef.current.begin(storeId)
    if (!request) {
      return { ok: false, stale: true, settings: null, reason: "store_changed" }
    }
    if (!storeId) {
      applyIfLiveStoreSettingsEpoch(epochGateRef.current, request, () => {
        setSettings(null)
        setLoadedStoreId(null)
        setSettledStoreId(storeId)
        setHydrated(true)
      })
      return { ok: true, stale: false, settings: null }
    }
    applyIfLiveStoreSettingsEpoch(epochGateRef.current, request, () => {
      setHydrated(false)
    })

    const run = (async (): Promise<StoreSettingsReadbackResult> => {
      let result: StoreSettingsReadbackResult = { ok: false, stale: false, settings: null, reason: "fetch_failed" }
      try {
        const r = await fetch(`/api/stores/${encodeURIComponent(storeId)}/settings`, {
          credentials: "include",
          cache: "no-store",
          headers: { [ASSISTEC_LOJA_HEADER]: storeId },
        })
        const j = (await r.json().catch(() => null)) as { settings?: (StoreSettingsApi & { storeId?: unknown }) | null } | null
        const loaded = r.ok && j !== null && Object.hasOwn(j, "settings") &&
          (j.settings === null || (typeof j.settings === "object" && j.settings?.storeId === storeId))
        const reason = loaded ? undefined : r.ok ? "invalid_response" : `HTTP_${r.status}`
        const applied = applyIfLiveStoreSettingsEpoch(epochGateRef.current, request, () => {
          setSettings(loaded ? j.settings ?? null : null)
          setLoadedStoreId(loaded ? storeId : null)
        })
        // P0 PDV-RAFACELL-LOAD-CRASH: observabilidade do mount (só status/contagens).
        markPdvMountStep("settings", storeId, loaded, { code: reason })
        result = applied
          ? { ok: loaded, stale: false, settings: loaded ? j.settings ?? null : null, reason }
          : { ok: false, stale: true, settings: null, reason: "stale_epoch" }
      } catch {
        const applied = applyIfLiveStoreSettingsEpoch(epochGateRef.current, request, () => {
          setSettings(null)
          setLoadedStoreId(null)
        })
        markPdvMountStep("settings", storeId, false, { code: "fetch_failed" })
        result = applied
          ? { ok: false, stale: false, settings: null, reason: "fetch_failed" }
          : { ok: false, stale: true, settings: null, reason: "stale_epoch" }
      } finally {
        applyIfLiveStoreSettingsEpoch(epochGateRef.current, request, () => {
          setSettledStoreId(storeId)
          setHydrated(true)
        })
      }
      return result
    })()

    latestRefreshRef.current = { storeId, promise: run }
    return run
  }, [storeId])

  const settleSameStoreRefresh = useCallback(
    async (
      targetStoreId: string,
      initialPromise: Promise<StoreSettingsReadbackResult>,
    ): Promise<StoreSettingsReadbackResult> => {
      let currentPromise = initialPromise
      let outcome = await currentPromise
      let hops = 0
      while (
        outcome.stale &&
        hops < 8 &&
        epochGateRef.current.active.storeId === targetStoreId &&
        latestRefreshRef.current?.storeId === targetStoreId &&
        latestRefreshRef.current.promise !== currentPromise
      ) {
        currentPromise = latestRefreshRef.current.promise
        hops += 1
        outcome = await currentPromise
      }
      return outcome
    },
    [],
  )

  const refresh = useCallback(async () => {
    await refreshWithOutcome()
  }, [refreshWithOutcome])

  const revalidate = useCallback(async (): Promise<StoreSettingsReadbackResult> => {
    const promise = refreshWithOutcome()
    return settleSameStoreRefresh(storeId, promise)
  }, [refreshWithOutcome, settleSameStoreRefresh, storeId])

  // Ao trocar de loja: invalida geração (descarta GET/backfill in-flight) e zera estado.
  useEffect(() => {
    epochGateRef.current.onStoreChange(storeId)
    latestRefreshRef.current = null
    setSettings(null)
    setHydrated(false)
    setLoadedStoreId(null)
    setSettledStoreId(null)
  }, [storeId])

  useEffect(() => {
    void refresh()
  }, [refresh, storesRefreshNonce])

  const liveSettings = loadedStoreId === storeId ? settings : null
  const blob = useMemo(() => parseBlob(liveSettings?.printerConfig), [liveSettings?.printerConfig])
  const resolvedShortcuts = useMemo(
    () =>
      resolvePdvShortcutsServerFirst(
        Array.isArray(blob.pdvParams?.atalhosRapidos) ? blob.pdvParams.atalhosRapidos : undefined,
        storeId,
      ),
    [blob.pdvParams?.atalhosRapidos, storeId],
  )
  const pdvParams = useMemo(
    () => mergePdvParams(defaultPdvParams(), { ...blob.pdvParams, atalhosRapidos: resolvedShortcuts.value }),
    [blob.pdvParams, resolvedShortcuts.value],
  )
  const impressaoConfig = useMemo(
    () => parseImpressaoFromPrinterConfig(liveSettings?.printerConfig),
    [liveSettings?.printerConfig],
  )
  const appearance = useMemo(
    () => parseAppearanceFromPrinterConfig(liveSettings?.printerConfig),
    [liveSettings?.printerConfig],
  )
  const termosGarantia = useMemo(() => mergeTermosGarantia(blob.termosGarantia), [blob.termosGarantia])
  const getGarantiaById = useCallback(
    (id: string) => termosGarantia.categorias.find((c) => c.id === id),
    [termosGarantia.categorias]
  )

  // Resolução Server-First para layouts de PDV
  const resolvedMainLayout = useMemo(
    () => resolvePdvMainLayoutServerFirst(blob.pdvMainLayout || blob.v3PdvSectionCard, storeId),
    [blob.pdvMainLayout, blob.v3PdvSectionCard, storeId]
  )

  const resolvedClassicLayout = useMemo(
    () => resolvePdvClassicLayoutServerFirst(blob.pdvParams?.pdvClassicLayout, storeId, blob.v3PdvSectionCard),
    [blob.pdvParams?.pdvClassicLayout, blob.v3PdvSectionCard, storeId]
  )

  const resolvedScanUnregisteredAction = useMemo(
    () => resolvePdvScanUnregisteredActionServerFirst(blob.pdvScanUnregisteredAction),
    [blob.pdvScanUnregisteredAction]
  )

  // ── Backfill controlado e idempotente (executa uma única vez se elegível) ──────
  useEffect(() => {
    if (!hydrated || !storeId || loadedStoreId !== storeId) return
    if (backfillAttemptedStoresRef.current.has(storeId)) return

    const needsMainLayoutBackfill = resolvedMainLayout.isEligibleForBackfill
    const needsClassicLayoutBackfill = resolvedClassicLayout.isEligibleForBackfill
    const needsShortcutsBackfill = resolvedShortcuts.isEligibleForBackfill

    if (!needsMainLayoutBackfill && !needsClassicLayoutBackfill && !needsShortcutsBackfill) return

    // Marca imediatamente para nunca entrar em loop mesmo com falhas ou 403
    backfillAttemptedStoresRef.current.add(storeId)

    const request = { storeId, generation: epochGateRef.current.active.generation }

    const patchPrinterConfig: Record<string, unknown> = {}
    if (needsMainLayoutBackfill) {
      patchPrinterConfig.pdvMainLayout = resolvedMainLayout.value
      patchPrinterConfig.v3PdvSectionCard = resolvedMainLayout.value
    }
    const pdvParamsPatch: Record<string, unknown> = {}
    if (needsClassicLayoutBackfill) {
      pdvParamsPatch.pdvClassicLayout = resolvedClassicLayout.value
    }
    if (needsShortcutsBackfill) {
      pdvParamsPatch.atalhosRapidos = resolvedShortcuts.value
    }
    if (Object.keys(pdvParamsPatch).length > 0) {
      patchPrinterConfig.pdvParams = pdvParamsPatch
    }

    void fetch(`/api/stores/${encodeURIComponent(storeId)}/settings`, {
      method: "PUT",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        [ASSISTEC_LOJA_HEADER]: storeId,
      },
      body: JSON.stringify({
        printerConfig: patchPrinterConfig,
        backfill: true,
      }),
    })
      .then(async (res) => {
        if (!res.ok) return
        const j = (await res.json().catch(() => null)) as { settings?: StoreSettingsApi } | null
        if (!j?.settings) return
        applyIfLiveStoreSettingsEpoch(epochGateRef.current, request, () => {
          setSettings(j.settings as StoreSettingsApi)
        })
      })
      .catch(() => {
        // Falha de rede ou falta de permissão não quebra o provider nem entra em retry infinito
      })
  }, [
    hydrated,
    loadedStoreId,
    storeId,
    resolvedMainLayout.isEligibleForBackfill,
    resolvedMainLayout.value,
    resolvedClassicLayout.isEligibleForBackfill,
    resolvedClassicLayout.value,
    resolvedShortcuts.isEligibleForBackfill,
    resolvedShortcuts.value,
  ])

  const save = useCallback(
    async (patch: StoreSettingsPutPayload) => {
      const targetStoreId = storeId
      if (!targetStoreId) {
        throw new Error("Nenhuma unidade ativa selecionada.")
      }
      const res = await fetch(`/api/stores/${encodeURIComponent(targetStoreId)}/settings`, {
        method: "PUT",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          [ASSISTEC_LOJA_HEADER]: targetStoreId,
        },
        body: JSON.stringify(patch),
      })
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(err.error || `Falha ao salvar configurações (HTTP ${res.status})`)
      }
      if (epochGateRef.current.active.storeId !== targetStoreId) {
        throw new StoreSettingsReadbackError(
          targetStoreId,
          "store_changed",
          "O envio foi aceito, mas a unidade ativa mudou antes da confirmação de releitura.",
        )
      }
      const outcome = await settleSameStoreRefresh(targetStoreId, refreshWithOutcome())
      if (!outcome.ok) {
        throw new StoreSettingsReadbackError(targetStoreId, outcome.reason ?? "readback_failed")
      }
    },
    [refreshWithOutcome, settleSameStoreRefresh, storeId]
  )

  const value = useMemo<StoreSettingsContextType>(
    () => ({
      storeId,
      hydrated: hydrated && settledStoreId === storeId,
      loaded: hydrated && loadedStoreId === storeId,
      settings: liveSettings,
      blob,
      pdvParams,
      impressaoConfig,
      appearance,
      termosGarantia,
      capabilities: blob.capabilities ?? null,
      pdvMainLayout: resolvedMainLayout.value,
      pdvClassicLayout: resolvedClassicLayout.value,
      pdvScanUnregisteredAction: resolvedScanUnregisteredAction.value,
      pdvScaleVisorVisible: resolvePdvScaleVisorVisible(
        blob.pdvScaleVisorVisible,
        blob.capabilities?.business?.primaryBranch,
        !!storeId && hydrated && loadedStoreId === storeId,
      ),
      getGarantiaById,
      refresh,
      revalidate,
      save,
    }),
    [
      storeId,
      hydrated,
      settledStoreId,
      loadedStoreId,
      liveSettings,
      blob,
      pdvParams,
      impressaoConfig,
      appearance,
      termosGarantia,
      resolvedMainLayout.value,
      resolvedClassicLayout.value,
      resolvedScanUnregisteredAction.value,
      getGarantiaById,
      refresh,
      revalidate,
      save,
    ]
  )

  return <StoreSettingsContext.Provider value={value}>{children}</StoreSettingsContext.Provider>
}

export function useStoreSettings(): StoreSettingsContextType {
  const c = useContext(StoreSettingsContext)
  if (!c) {
    const base = defaultPdvParams()
    return {
      storeId: "",
      hydrated: false,
      loaded: false,
      settings: null,
      blob: {},
      pdvParams: base,
      impressaoConfig: defaultPdvImpressaoConfig(),
      appearance: {},
      termosGarantia: { ...configPadrao.termosGarantia, garantiaLegal: GARANTIA_LEGAL_CDC },
      capabilities: null,
      pdvMainLayout: "classic",
      pdvClassicLayout: "lovable",
      pdvScanUnregisteredAction: DEFAULT_PDV_SCAN_UNREGISTERED_ACTION,
      pdvScaleVisorVisible: false,
      getGarantiaById: () => undefined,
      refresh: async () => {},
      revalidate: async () => ({ ok: false, settings: null, reason: "provider_missing" }),
      save: async () => {
        throw new Error("StoreSettingsProvider ausente — não é possível salvar configurações.")
      },
    }
  }
  return c
}
