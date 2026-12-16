"use client"

import { createContext, useCallback, useContext, useMemo, useState } from "react"
import {
  loyaltyRulesV1Schema,
  rulesDiff,
  type CampaignDef,
  type LoyaltyProgramStatus,
  type LoyaltyRulesV1,
  type LoyaltyRulesVersion,
  type RulesChange,
} from "@/lib/loyalty/contracts"

export type ConfigMode = "ESSENCIAL" | "COMPLETO"
export type AccentToken = "primary" | "purple" | "info"
export type Identity = { clubName: string; shortName: string; accent: AccentToken }
export type Issue = { path: string; message: string }

type Ctx = {
  mode: ConfigMode
  setMode: (m: ConfigMode) => void
  current: LoyaltyRulesVersion
  draftNumber: number
  draft: LoyaltyRulesV1
  update: (fn: (d: LoyaltyRulesV1) => LoyaltyRulesV1) => void
  replaceDraft: (rules: LoyaltyRulesV1) => void
  discard: () => void
  changes: RulesChange[]
  issues: Issue[]
  /** Valor válido para o motor (null se o rascunho tem erro). */
  parsedDraft: LoyaltyRulesV1 | null
  changedAt: (path: string) => RulesChange | null
  issuesAt: (prefix: string) => Issue[]
  campaigns: CampaignDef[]
  updateCampaign: (id: string, fn: (c: CampaignDef) => CampaignDef) => void
  identity: Identity
  setIdentity: (i: Identity) => void
  programStatus: LoyaltyProgramStatus
  setProgramStatus: (s: LoyaltyProgramStatus) => void
}

const C = createContext<Ctx | null>(null)

export function useConfigDraft(): Ctx {
  const v = useContext(C)
  if (!v) throw new Error("useConfigDraft fora do ConfigDraftProvider")
  return v
}

/** Caminho do zod (índices) → caminho por código, igual ao `rulesDiff` ("categories.cabos.ratesBp.T3"). */
function issuePath(path: readonly PropertyKey[], d: LoyaltyRulesV1): string {
  const out: string[] = []
  for (let i = 0; i < path.length; i++) {
    const seg = path[i]
    const prev = out[out.length - 1]
    if (typeof seg === "number" && (prev === "categories" || prev === "tiers" || prev === "perks") && i === 1) {
      const list = d[prev] as { code: string }[]
      out.push(list[seg]?.code ?? String(seg))
    } else out.push(String(seg))
  }
  return out.join(".")
}

/**
 * Rascunho LOCAL das Configurações (nada é salvo). O diff vem de `rulesDiff` e a validação de
 * `loyaltyRulesV1Schema` — nenhuma regra é reimplementada aqui.
 */
export function ConfigDraftProvider({
  versions,
  campaigns: initialCampaigns,
  clubName,
  children,
}: {
  versions: LoyaltyRulesVersion[]
  campaigns: CampaignDef[]
  clubName: string
  children: React.ReactNode
}) {
  const current = versions.find((v) => v.status === "VIGENTE") ?? versions[0]
  const initialDraftVersion = versions.find((v) => v.status === "RASCUNHO")
  const initialDraft = initialDraftVersion?.rules ?? current.rules
  const draftNumber = initialDraftVersion?.number ?? current.number + 1

  const [mode, setMode] = useState<ConfigMode>("COMPLETO")
  const [draft, setDraft] = useState<LoyaltyRulesV1>(initialDraft)
  const [campaigns, setCampaigns] = useState<CampaignDef[]>(initialCampaigns)
  const [identity, setIdentity] = useState<Identity>({ clubName, shortName: "Clube", accent: "primary" })
  const [programStatus, setProgramStatus] = useState<LoyaltyProgramStatus>("ATIVO")

  const update = useCallback((fn: (d: LoyaltyRulesV1) => LoyaltyRulesV1) => setDraft((d) => fn(d)), [])
  const changes = useMemo(() => rulesDiff(current.rules, draft), [current.rules, draft])
  const parsed = useMemo(() => loyaltyRulesV1Schema.safeParse(draft), [draft])
  const issues = useMemo<Issue[]>(() => (parsed.success ? [] : parsed.error.issues.map((i) => ({ path: issuePath(i.path, draft), message: i.message }))), [parsed, draft])

  const value: Ctx = {
    mode,
    setMode,
    current,
    draftNumber,
    draft,
    update,
    replaceDraft: setDraft,
    discard: () => { setDraft(initialDraft); setCampaigns(initialCampaigns) },
    changes,
    issues,
    parsedDraft: parsed.success ? parsed.data : null,
    changedAt: (path) => changes.find((c) => c.path === path) ?? null,
    issuesAt: (prefix) => issues.filter((i) => i.path === prefix || i.path.startsWith(`${prefix}.`)),
    campaigns,
    updateCampaign: (id, fn) => setCampaigns((cs) => cs.map((c) => (c.id === id ? fn(c) : c))),
    identity,
    setIdentity,
    programStatus,
    setProgramStatus,
  }
  return <C.Provider value={value}>{children}</C.Provider>
}
