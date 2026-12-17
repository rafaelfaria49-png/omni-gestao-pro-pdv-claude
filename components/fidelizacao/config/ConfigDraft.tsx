"use client"

import { createContext, useCallback, useContext, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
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
  realMode: boolean
  mode: ConfigMode
  setMode: (m: ConfigMode) => void
  current: LoyaltyRulesVersion
  draftVersionId: string | null
  draftNumber: number
  draft: LoyaltyRulesV1
  update: (fn: (d: LoyaltyRulesV1) => LoyaltyRulesV1) => void
  replaceDraft: (rules: LoyaltyRulesV1) => void
  discard: () => void
  saveDraft: () => Promise<{ ok: boolean; versionId?: string; message: string }>
  savingDraft: boolean
  saveMessage: string | null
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
  applyProgramStatus: (status: LoyaltyProgramStatus, closingAt?: string | null) => Promise<{ ok: boolean; message: string }>
  savingStatus: boolean
}

const C = createContext<Ctx | null>(null)

export function useConfigDraft(): Ctx {
  const v = useContext(C)
  if (!v) throw new Error("useConfigDraft fora do ConfigDraftProvider")
  return v
}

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

export function ConfigDraftProvider({
  versions,
  campaigns: initialCampaigns,
  clubName,
  initialProgramStatus = "ATIVO",
  realMode = false,
  children,
}: {
  versions: LoyaltyRulesVersion[]
  campaigns: CampaignDef[]
  clubName: string
  initialProgramStatus?: LoyaltyProgramStatus
  realMode?: boolean
  children: React.ReactNode
}) {
  const router = useRouter()
  const current = versions.find((v) => v.status === "VIGENTE") ?? versions[0]
  const initialDraftVersion = versions.find((v) => v.status === "RASCUNHO")
  const initialDraft = initialDraftVersion?.rules ?? current.rules
  const draftNumber = initialDraftVersion?.number ?? current.number + 1

  const [mode, setMode] = useState<ConfigMode>("COMPLETO")
  const [draftVersionId, setDraftVersionId] = useState<string | null>(initialDraftVersion?.id ?? null)
  const [draft, setDraft] = useState<LoyaltyRulesV1>(initialDraft)
  const [campaigns, setCampaigns] = useState<CampaignDef[]>(initialCampaigns)
  const [identity, setIdentityState] = useState<Identity>({
    clubName: initialDraft.identity?.clubName ?? clubName,
    shortName: initialDraft.identity?.shortName ?? "Clube",
    accent: (initialDraft.identity?.accent as AccentToken | undefined) ?? "primary",
  })
  const [programStatus, setProgramStatusState] = useState<LoyaltyProgramStatus>(initialProgramStatus)
  const [savingDraft, setSavingDraft] = useState(false)
  const [savingStatus, setSavingStatus] = useState(false)
  const [saveMessage, setSaveMessage] = useState<string | null>(null)

  const update = useCallback((fn: (d: LoyaltyRulesV1) => LoyaltyRulesV1) => {
    setSaveMessage(null)
    setDraft((d) => fn(d))
  }, [])

  const setIdentity = useCallback((i: Identity) => {
    setIdentityState(i)
    setSaveMessage(null)
    setDraft((d) => ({ ...d, identity: { clubName: i.clubName, shortName: i.shortName, accent: i.accent } }))
  }, [])

  const setProgramStatus = useCallback((next: LoyaltyProgramStatus) => {
    setProgramStatusState(next)
    setSaveMessage(null)
  }, [])

  const applyProgramStatus = useCallback(
    async (next: LoyaltyProgramStatus, closingAt?: string | null) => {
      if (!realMode) {
        const message = "Demonstração: nenhuma alteração foi gravada."
        setSaveMessage(message)
        return { ok: false, message }
      }
      setSavingStatus(true)
      setSaveMessage(null)
      try {
        const res = await fetch("/api/loyalty/config", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            status: next,
            closingAt: next === "ENCERRANDO" ? (closingAt ?? null) : null,
            reason: `Status do programa alterado para ${next} no HUB`,
          }),
        })
        const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null
        if (!res.ok || !json?.ok) {
          const message = json?.error ?? "Falha ao alterar status do programa."
          setSaveMessage(message)
          return { ok: false, message }
        }
        setProgramStatusState(next)
        const message = `Estado do programa aplicado: ${next}.`
        setSaveMessage(message)
        router.refresh()
        return { ok: true, message }
      } catch {
        const message = "Erro de conexão ao aplicar estado do programa."
        setSaveMessage(message)
        return { ok: false, message }
      } finally {
        setSavingStatus(false)
      }
    },
    [realMode, router],
  )

  const changes = useMemo(() => rulesDiff(current.rules, draft), [current.rules, draft])
  const parsed = useMemo(() => loyaltyRulesV1Schema.safeParse(draft), [draft])
  const issues = useMemo<Issue[]>(() => (parsed.success ? [] : parsed.error.issues.map((i) => ({ path: issuePath(i.path, draft), message: i.message }))), [parsed, draft])

  const saveDraft = useCallback(async () => {
    if (!realMode) {
      const m = "Demonstração: nenhum rascunho foi gravado."
      setSaveMessage(m)
      return { ok: false, message: m }
    }
    if (!parsed.success) {
      const m = "Corrija os erros de validação antes de salvar o rascunho."
      setSaveMessage(m)
      return { ok: false, message: m }
    }
    setSavingDraft(true)
    setSaveMessage(null)
    try {
      const res = await fetch("/api/loyalty/config/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ versionId: draftVersionId ?? undefined, rules: parsed.data }),
      })
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; data?: { versionId?: string; number?: number } } | null
      if (!res.ok || !json?.ok || !json.data?.versionId) {
        const m = json?.error ?? "Não foi possível salvar o rascunho."
        setSaveMessage(m)
        return { ok: false, message: m }
      }
      setDraftVersionId(json.data.versionId)
      const m = `Rascunho v${json.data.number ?? draftNumber} salvo no servidor.`
      setSaveMessage(m)
      router.refresh()
      return { ok: true, versionId: json.data.versionId, message: m }
    } catch {
      const m = "Erro de conexão ao salvar rascunho."
      setSaveMessage(m)
      return { ok: false, message: m }
    } finally {
      setSavingDraft(false)
    }
  }, [realMode, parsed, draftVersionId, draftNumber, router])

  const value: Ctx = {
    realMode,
    mode,
    setMode,
    current,
    draftVersionId,
    draftNumber,
    draft,
    update,
    replaceDraft: setDraft,
    discard: () => { setDraft(initialDraft); setCampaigns(initialCampaigns); setSaveMessage(null) },
    saveDraft,
    savingDraft,
    saveMessage,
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
    applyProgramStatus,
    savingStatus,
  }
  return <C.Provider value={value}>{children}</C.Provider>
}
