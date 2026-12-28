"use client"

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import {
  useConfigEmpresa,
  type ConfiguracaoEmpresa,
  configPadrao,
  type PerfilLojaUnidade,
} from "@/lib/config-empresa"
import { ASSISTEC_ACTIVE_STORE_COOKIE, isClientStoreId } from "@/lib/store-defaults"
import { nomeFantasiaOuFallbackUnidade } from "@/lib/store-display-name"
import { resolveSeedStoreId } from "@/lib/loja-ativa-seed"
import { markPdvMountStep } from "@/lib/pdv-mount-diagnostics"
import { useSession } from "next-auth/react"
import { canAccessStore, canUseModule } from "@/lib/auth/enterprise-permissions"

const LOJA_ATIVA_STORAGE = "assistec-pro-loja-ativa-v1"

/** Disparado após salvar dados da unidade: outras abas escutam `storage` e chamam `refreshStoresList`. */
export const ASSISTEC_STORES_SYNC_STORAGE_KEY = "assistec-stores-sync-v1"

function setActiveStoreCookie(id: string) {
  if (typeof document === "undefined") return
  try {
    document.cookie = `${ASSISTEC_ACTIVE_STORE_COOKIE}=${encodeURIComponent(id)}; Path=/; Max-Age=31536000; SameSite=Lax`
  } catch {
    /* ignore */
  }
}
export const OPS_KEY_LEGACY = "assistec-pro-ops-v1"

export function opsKeyForLoja(lojaId: string): string {
  return `assistec-pro-ops-v1-${lojaId}`
}

// ---- OPS-V4-FLUXO-CURTO-001 / R04 · ponte opt-in para a troca de loja ----
//
// Sem guarda registrada, `setLojaAtivaId` comporta-se exatamente como antes
// (troca imediata). Com guarda registrada E rascunho sujo na V4, a troca
// BLOQUEIA e abre salvar/descartar/cancelar na árvore da V4: Cancelar impede
// a saída; salvar/descartar executam a troca original. Sem ACL, sem seleção
// automática, sem cookies/persistência novos, sem efeito nos demais módulos.

export interface GuardaTrocaLojaV4 {
  temRascunhoSujo: () => boolean;
  solicitarSaida: (trocar: () => void, descricao: string) => "livre" | "bloqueada";
}

/** Alias semântico compartilhado para telas que protegem rascunhos/salvamento na troca de unidade. */
export type GuardaTrocaLoja = GuardaTrocaLojaV4;

let guardaTrocaLojaV4: GuardaTrocaLojaV4 | null = null;
const guardasTrocaLoja = new Set<GuardaTrocaLoja>();

/** Registra (ou remove com `null`) a guarda de rascunhos da V4. Opt-in. */
export function registrarGuardaTrocaLojaV4(guarda: GuardaTrocaLojaV4 | null): void {
  guardaTrocaLojaV4 = guarda;
}

/**
 * Registra uma guarda opt-in adicional de troca de unidade (sem sobrescrever a guarda da V4).
 * Retorna função de desregistro para cleanup de efeito.
 */
export function registrarGuardaTrocaLoja(guarda: GuardaTrocaLoja): () => void {
  guardasTrocaLoja.add(guarda);
  return () => {
    guardasTrocaLoja.delete(guarda);
  };
}

/** Resolve a primeira guarda opt-in com estado pendente/bloqueante (V4 ou registrada). */
export function resolverGuardaTrocaLojaAtiva(): GuardaTrocaLoja | null {
  if (guardaTrocaLojaV4 && guardaTrocaLojaV4.temRascunhoSujo()) {
    return guardaTrocaLojaV4;
  }
  for (const guarda of guardasTrocaLoja) {
    if (guarda.temRascunhoSujo()) {
      return guarda;
    }
  }
  return null;
}

/**
 * Puro (sem React): decide a troca de loja diante da guarda. Sem guarda ou
 * sem sujeira, `trocar` executa na hora ("trocada"). Com sujeira, delega ao
 * pêndulo ("bloqueada" = diálogo aberto; "livre" = `trocar` já executou).
 */
export function aplicarTrocaLojaComGuarda(args: {
  guarda: GuardaTrocaLojaV4 | null;
  trocar: () => void;
  descricao: string;
}): "trocada" | "bloqueada" {
  const guarda = args.guarda;
  if (guarda && guarda.temRascunhoSujo()) {
    return guarda.solicitarSaida(args.trocar, args.descricao) === "bloqueada" ? "bloqueada" : "trocada";
  }
  args.trocar();
  return "trocada";
}

/** Mescla o cadastro matriz com o perfil da unidade (documentos / térmica). */
export function mergeEmpresaComLoja(
  base: ConfiguracaoEmpresa,
  loja: PerfilLojaUnidade | undefined
): ConfiguracaoEmpresa {
  if (!loja) return base
  const nomeUnidade = nomeFantasiaOuFallbackUnidade(loja.id, loja.nomeFantasia)
  return {
    ...base,
    nomeFantasia: nomeUnidade,
    razaoSocial: (loja.razaoSocial || "").trim() || nomeUnidade,
    cnpj: (loja.cnpj || "").trim() || base.cnpj,
    endereco: { ...base.endereco, ...loja.endereco },
    identidadeVisual: {
      ...base.identidadeVisual,
      logoUrl: (loja.logoUrl || "").trim() || base.identidadeVisual.logoUrl,
    },
  }
}

export function formatEnderecoEmpresa(e: ConfiguracaoEmpresa["endereco"]): string {
  const { rua, numero, bairro, cidade, estado, cep } = e
  return `${rua}, ${numero} - ${bairro}, ${cidade}/${estado} - CEP: ${cep}`
}

type LojaPerfilRemoto = PerfilLojaUnidade & { telefone?: string }

type LojaAtivaContextType = {
  lojas: PerfilLojaUnidade[]
  /** As de `lojas` que `/api/stores` devolveu; `lojas` também guarda as salvas neste navegador. */
  lojasDoServidor: PerfilLojaUnidade[]
  lojaAtivaId: string | null
  /**
   * `onSettled` (opcional) recebe `true` quando a sondagem confirma a loja nova e `false` quando a
   * troca é revertida. Não é chamado se a troca for barrada pela guarda da V4 ou superada por outra.
   */
  setLojaAtivaId: (id: string, opts?: { onSettled?: (ok: boolean) => void }) => void
  /** Recarrega `/api/stores` (ex.: após salvar Dados da Empresa) para atualizar o header. */
  refreshStoresList: () => Promise<void>
  /** Incrementa após cada refresh da lista de lojas (mesma aba + sinal para refetch em telas como o PDV). */
  storesRefreshNonce: number
  /** Dados brutos da unidade ativa (sem fallback de nome). */
  lojaAtivaRaw: PerfilLojaUnidade | null
  /** Cadastro da unidade ativa confirmado pelo reader remoto de /api/stores. */
  lojaAtivaRemota: LojaPerfilRemoto | null
  /** Primeiro acesso: cadastro básico ainda não preenchido (nome fantasia e CNPJ). */
  cadastroBasicoIncompleto: boolean
  /** Verdadeiro apenas após a primeira hidratação remota (refreshStoresList) ter terminado. Usado para evitar avaliar onboarding antes da carga real. */
  storesLoaded: boolean
  /** Empresa efetiva para cupom, OS e garantias (unidade atual). */
  empresaDocumentos: ConfiguracaoEmpresa
  getEnderecoDocumentos: () => string
  opsStorageKey: string
}

const LojaAtivaContext = createContext<LojaAtivaContextType | null>(null)

function parseStoreProfile(raw: unknown): NonNullable<PerfilLojaUnidade["storeProfile"]> {
  const p = String(raw ?? "ASSISTENCIA").toUpperCase()
  if (p === "VARIEDADES" || p === "SUPERMERCADO") return p
  return "ASSISTENCIA"
}

function mapStoresResponseToPerfis(stores: Array<Record<string, unknown>>): LojaPerfilRemoto[] {
  return stores
    .map((s) => {
      const addr = s.address && typeof s.address === "object" ? (s.address as Record<string, unknown>) : {}
      return {
        id: String(s.id || "").trim(),
        nomeFantasia: String(s.name || "").trim(),
        razaoSocial: String(s.name || "").trim(),
        cnpj: String(s.cnpj || "").trim(),
        telefone: String(s.phone || "").trim(),
        endereco: {
          rua: String(addr.rua || ""),
          numero: String(addr.numero || ""),
          bairro: String(addr.bairro || ""),
          cidade: String(addr.cidade || ""),
          estado: String(addr.estado || ""),
          cep: String(addr.cep || ""),
        },
        logoUrl: String(s.logoUrl || "").trim(),
        storeProfile: parseStoreProfile(s.profile),
        subscriptionPlan:
          s.subscriptionPlan === "OURO" || s.subscriptionPlan === "PRATA" || s.subscriptionPlan === "BRONZE"
            ? (s.subscriptionPlan as any)
            : undefined,
      }
    })
    // Descarta unidades sem id (sem fallback silencioso para a loja principal — DT-03/ADR-0003).
    .filter((p) => p.id.length > 0)
}

export function LojaAtivaProvider({ children }: { children: ReactNode }) {
  const { data: session, update: refreshSession } = useSession()
  const { config, configHydrated } = useConfigEmpresa()
  const lojasConfig = useMemo(() => config.minhasLojas?.lojas ?? [], [config.minhasLojas?.lojas])
  const [lojasRemote, setLojasRemote] = useState<LojaPerfilRemoto[] | null>(null)
  const [storesRefreshNonce, setStoresRefreshNonce] = useState(0)
  const [storesLoaded, setStoresLoaded] = useState(false)
  const lojas = useMemo(() => {
    const map = new Map<string, PerfilLojaUnidade>()
    for (const l of lojasConfig) {
      if (!l?.id) continue
      map.set(l.id, l)
    }
    // Remote sobrescreve campos da config, mas não “apaga” lojas locais.
    for (const l of lojasRemote ?? []) {
      if (!l?.id) continue
      const prev = map.get(l.id)
      map.set(l.id, prev ? { ...prev, ...l, endereco: { ...prev.endereco, ...l.endereco } } : l)
    }
    const out = Array.from(map.values()).filter((store) => canAccessStore(session, store.id))
    // Lojas próprias antes das de clientes: a primeira da lista é a loja padrão.
    out.sort((a, b) => Number(isClientStoreId(a.id)) - Number(isClientStoreId(b.id)) || a.id.localeCompare(b.id))
    return out
  }, [lojasRemote, lojasConfig, session])
  const [lojaAtivaId, setLojaAtivaIdState] = useState<string | null>(null)
  const lojaAtivaIdRef = useRef<string | null>(null)
  const workspaceActiveRef = useRef(true)
  const storeSwitchVersionRef = useRef(0)
  useEffect(() => {
    workspaceActiveRef.current = true
    const invalidate = () => { workspaceActiveRef.current = false; storeSwitchVersionRef.current += 1 }
    const resume = () => { workspaceActiveRef.current = true }
    window.addEventListener("pagehide", invalidate)
    window.addEventListener("pageshow", resume)
    return () => { invalidate(); window.removeEventListener("pagehide", invalidate); window.removeEventListener("pageshow", resume) }
  }, [])
  const refreshStoresList = useCallback(async () => {
    if (typeof window === "undefined") return
    try {
      const r = await fetch("/api/stores", { credentials: "include", cache: "no-store" })
      if (!r.ok) return
      const j = (await r.json()) as { stores?: Array<Record<string, unknown>> }
      const stores = Array.isArray(j.stores) ? j.stores : []
      setLojasRemote(mapStoresResponseToPerfis(stores))
      setStoresRefreshNonce((n) => n + 1)
    } catch {
      /* ignore */
    } finally {
      setStoresLoaded(true)
    }
  }, [])

  useEffect(() => {
    if (typeof window === "undefined") return
    const onStorage = (e: StorageEvent) => {
      if (e.key !== ASSISTEC_STORES_SYNC_STORAGE_KEY) return
      void refreshStoresList()
    }
    window.addEventListener("storage", onStorage)
    return () => window.removeEventListener("storage", onStorage)
  }, [refreshStoresList])

  useEffect(() => {
    if (!configHydrated || typeof window === "undefined") return
    void refreshStoresList()
  }, [configHydrated, refreshStoresList])

  useEffect(() => {
    if (!configHydrated || typeof window === "undefined") return
    try {
      const raw = localStorage.getItem(LOJA_ATIVA_STORAGE)
      // Decisão pura: id salvo válido é mantido; sentinela legado (`loja-antiga`) migra para a
      // primeira loja real; sem nada determinável retorna null (NÃO semeia loja-1 — DT-03/ADR-0003).
      // Uma seleção de outra sessão não pode ressuscitar loja sem membership.
      const saved = raw && canAccessStore(session, raw) ? raw : null
      const resolved = resolveSeedStoreId(saved, lojas, session?.user?.lojaId)
      // Sem loja conhecida ainda (ex.: primeira carga antes de /api/stores responder): não semeia.
      // O effect re-roda quando `lojas` carregar e a semente correta é então gravada.
      if (!resolved || !canAccessStore(session, resolved)) return
      if (lojaAtivaIdRef.current !== resolved) {
        storeSwitchVersionRef.current += 1
        lojaAtivaIdRef.current = resolved
      }
      setLojaAtivaIdState(resolved)
      setActiveStoreCookie(resolved)
      markPdvMountStep("loja", resolved, true)
      // Só reescreve o storage quando o valor mudou (migração de sentinela ou semente inicial).
      if (resolved !== (raw ?? "").trim()) {
        localStorage.setItem(LOJA_ATIVA_STORAGE, resolved)
      }
    } catch {
      /* ignore */
    }
  }, [configHydrated, lojas, session])

  const executarTrocaLoja = useCallback((next: string, onSettled?: (ok: boolean) => void) => {
    if (!canAccessStore(session, next)) return
    const prev = (lojaAtivaIdRef.current || "").trim()
    const version = ++storeSwitchVersionRef.current
    lojaAtivaIdRef.current = next
    setLojaAtivaIdState(next)
    try {
      localStorage.setItem(LOJA_ATIVA_STORAGE, next)
    } catch {
      /* ignore */
    }
    setActiveStoreCookie(next)

    // Hardening: valida carga mínima da unidade (settings/ops) e evita “tela branca/travamento”.
    // Se falhar, volta para a loja anterior, limpa cache da unidade e alerta.
    if (typeof window !== "undefined") {
      void (async () => {
        const ac = new AbortController()
        const t = window.setTimeout(() => ac.abort(), 6500)
        try {
          const loadInventory = (["catalog", "pdv", "service"] as const).some((accessModule) => canUseModule(session, accessModule, next))
          const responses = await Promise.all([
            fetch(`/api/stores/${encodeURIComponent(next)}/settings`, {
              credentials: "include",
              cache: "no-store",
              signal: ac.signal,
            }),
            ...(loadInventory ? [fetch(`/api/ops/inventory?lojaId=${encodeURIComponent(next)}`, {
              credentials: "include",
              cache: "no-store",
              signal: ac.signal,
            })] : []),
          ])
          if (responses.some((response) => !response.ok)) throw new Error("unavailable")
          if (workspaceActiveRef.current && version === storeSwitchVersionRef.current) {
            void refreshSession()
            onSettled?.(true)
          }
        } catch {
          // Navegação completa ou outra troca tornam esta sondagem obsoleta.
          // Uma resposta antiga nunca reescreve cookie/storage da unidade atual.
          if (!workspaceActiveRef.current || version !== storeSwitchVersionRef.current) return
          markPdvMountStep("loja", next, false, { code: "unidade_indisponivel" })
          // P0 PDV-RAFACELL-LOAD-CRASH: NUNCA deletar o ops da unidade aqui — a
          // chave pode conter vendas pending ainda não sincronizadas. Move para
          // quarentena com sufixo de timestamp (recuperável, sem perda).
          try {
            const key = opsKeyForLoja(next)
            const raw = localStorage.getItem(key)
            if (raw) {
              const quarantineKey = `${key}:quarentena:${Date.now()}`
              try {
                localStorage.setItem(quarantineKey, raw)
              } catch {
                /* quota: mantém o original */
              }
              // Só remove o original se a cópia de quarentena foi gravada.
              try {
                if (localStorage.getItem(quarantineKey) === raw) localStorage.removeItem(key)
              } catch {
                /* mantém o original em caso de dúvida */
              }
            }
          } catch {
            /* ignore */
          }
          if (prev) {
            lojaAtivaIdRef.current = prev
            setLojaAtivaIdState(prev)
            try {
              localStorage.setItem(LOJA_ATIVA_STORAGE, prev)
            } catch {
              /* ignore */
            }
            setActiveStoreCookie(prev)
          }
          onSettled?.(false)
          window.alert("Dados da unidade indisponíveis no momento")
        } finally {
          window.clearTimeout(t)
        }
      })()
    }
  }, [session, refreshSession])

  const setLojaAtivaId = useCallback((id: string, opts?: { onSettled?: (ok: boolean) => void }) => {
    const next = id.trim()
    if (!next) return
    if (!canAccessStore(session, next)) return
    if (next === (lojaAtivaIdRef.current || "").trim()) return
    // R04 + Configurações: com guarda registrada e rascunho sujo/salvamento em andamento,
    // a troca passa pelo diálogo de confirmação (Cancelar impede a saída e preserva a loja atual).
    aplicarTrocaLojaComGuarda({
      guarda: resolverGuardaTrocaLojaAtiva(),
      trocar: () => executarTrocaLoja(next, opts?.onSettled),
      descricao: `troca de loja para ${next}`,
    })
  }, [executarTrocaLoja, session])

  const lojaSelecionada = useMemo(() => {
    if (lojas.length === 0) return undefined
    const id = lojaAtivaId?.trim()
    if (id) {
      const hit = lojas.find((l) => l.id === id)
      if (hit) return hit
      // Loja selecionada ainda não cadastrada na lista: mantém contexto mínimo para isolar dados.
      return {
        id,
        nomeFantasia: "",
        razaoSocial: "",
        cnpj: "",
        endereco: { ...configPadrao.empresa.endereco },
        logoUrl: "",
        storeProfile: "ASSISTENCIA",
      } satisfies PerfilLojaUnidade
    }
    return lojas[0]
  }, [lojas, lojaAtivaId])

  const cadastroBasicoIncompleto = useMemo(() => {
    if (!storesLoaded) return false
    // Onboarding is decided only from this store's authorized persisted reader,
    // never from config-empresa/local defaults or an unresolved store switch.
    const remote = lojasRemote?.find((loja) => loja.id === lojaSelecionada?.id)
    if (!remote) return false
    const nome = (remote.nomeFantasia || "").trim()
    const cnpj = (remote.cnpj || "").trim()
    return !nome || !cnpj
  }, [lojasRemote, lojaSelecionada?.id, storesLoaded])

  const empresaDocumentos = useMemo(
    () => mergeEmpresaComLoja(config.empresa, lojaSelecionada),
    [config.empresa, lojaSelecionada]
  )
  const lojasDoServidor = useMemo(
    () => lojas.filter((loja) => lojasRemote?.some((remota) => remota.id === loja.id)),
    [lojas, lojasRemote]
  )
  const lojaAtivaRemota = useMemo(
    () => lojasRemote?.find((loja) => loja.id === lojaSelecionada?.id) ?? null,
    [lojasRemote, lojaSelecionada?.id]
  )

  const getEnderecoDocumentos = useCallback(() => {
    const e = { ...configPadrao.empresa.endereco, ...empresaDocumentos.endereco }
    return formatEnderecoEmpresa(e)
  }, [empresaDocumentos.endereco])

  const opsStorageKey = useMemo(() => {
    // Sem unidade resolvida: cai na chave legada global (igual ao hook sem-provider), nunca loja-1.
    const id = (lojaSelecionada?.id || lojaAtivaId || lojas[0]?.id || "").trim()
    return id ? opsKeyForLoja(id) : OPS_KEY_LEGACY
  }, [lojas, lojaSelecionada, lojaAtivaId])

  const value = useMemo<LojaAtivaContextType>(
    () => ({
      lojas,
      lojasDoServidor,
      lojaAtivaId: lojaSelecionada?.id ?? null,
      setLojaAtivaId,
      refreshStoresList,
      storesRefreshNonce,
      lojaAtivaRaw: lojaSelecionada ?? null,
      lojaAtivaRemota,
      cadastroBasicoIncompleto,
      storesLoaded,
      empresaDocumentos,
      getEnderecoDocumentos,
      opsStorageKey,
    }),
    [
      lojas,
      lojasDoServidor,
      setLojaAtivaId,
      refreshStoresList,
      storesRefreshNonce,
      lojaSelecionada,
      lojaAtivaRemota,
      cadastroBasicoIncompleto,
      storesLoaded,
      empresaDocumentos,
      getEnderecoDocumentos,
      opsStorageKey,
    ]
  )

  return <LojaAtivaContext.Provider value={value}>{children}</LojaAtivaContext.Provider>
}

export function useLojaAtiva(): LojaAtivaContextType {
  const ctx = useContext(LojaAtivaContext)
  if (!ctx) {
    const fallbackEmpresa = configPadrao.empresa
    return {
      lojas: [],
      lojasDoServidor: [],
      lojaAtivaId: null,
      setLojaAtivaId: () => {},
      refreshStoresList: async () => {},
      storesRefreshNonce: 0,
      lojaAtivaRaw: null,
      lojaAtivaRemota: null,
      cadastroBasicoIncompleto: false,
      storesLoaded: false,
      empresaDocumentos: fallbackEmpresa,
      getEnderecoDocumentos: () => formatEnderecoEmpresa(fallbackEmpresa.endereco),
      opsStorageKey: OPS_KEY_LEGACY,
    }
  }
  return ctx
}
