"use client"

/**
 * Prontuário completo (OMNI-COMMERCIAL-ENTERPRISE-EVOLUTION-001): testes e fotos da unidade.
 * Sem rota nova — reutiliza os escritores existentes de Aparelhos:
 *   testes → `PATCH /api/aparelhos/{id}` (`checklist` + `version` otimista);
 *   fotos  → `POST /api/aparelhos/{id}/acao` (`acao: "fotos"`, etapa na `legenda`).
 */
import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { Camera, Loader2, RefreshCw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  CHECKLIST_ITENS, CHECKLIST_VALORES, CHECKLIST_VALOR_LABEL, resumoChecklist, sanitizeChecklist, type Checklist, type ChecklistValor,
} from "@/lib/aparelhos/checklist"
import { CATEGORIAS_COM_BATERIA, CATEGORIAS_COM_IMEI, type UnidadeCategoria } from "@/lib/comercial/custos/contracts"
import { apiAparelhos, reduzirFoto, type AparelhoPermissions, type Detalhe } from "../api"
import { EmptyState, FieldLabel, inputCls } from "../parts"
import type { Prontuario } from "./api"

type TabProps = { storeId: string; data: Prontuario; perms: AparelhoPermissions; onChanged: () => void }

export const temBateria = (categoria: string) => CATEGORIAS_COM_BATERIA.has(categoria as UnidadeCategoria)
export const temImei = (categoria: string) => CATEGORIAS_COM_IMEI.has(categoria as UnidadeCategoria)

/** Itens do checklist que fazem sentido para a categoria (bateria só em portáteis). */
export function itensDoChecklist(categoria: string) {
  return CHECKLIST_ITENS.filter((i) => i.key !== "bateria" || temBateria(categoria))
}

const SOMENTE_LEITURA = new Set(["vendido", "baixado"])

/* ───── Testes ───── */
export function TestesTab({ storeId, data, perms, onChanged }: TabProps) {
  const a = data.aparelho
  const categoria = data.perfil.categoria
  const inicial = sanitizeChecklist(a.checklist)
  const [checklist, setChecklist] = useState<Checklist>(inicial)
  const [pending, setPending] = useState(false)
  const itens = itensDoChecklist(categoria)
  const mudou = itens.some((i) => (checklist[i.key] ?? "NAO_TESTADO") !== (inicial[i.key] ?? "NAO_TESTADO"))
  const r = resumoChecklist(checklist)
  // Unidade pendente de identificação pode registrar testes; só a liberação para venda fica bloqueada.
  const identificacaoPendente = !a.imei1 && !a.serial
  const impedimento = !perms.editar ? "Somente leitura para o seu perfil."
    : SOMENTE_LEITURA.has(a.status) ? "Unidade vendida ou baixada: os testes ficam como registrados."
    : null

  async function salvar() {
    if (pending || !mudou) return
    setPending(true)
    try {
      await apiAparelhos(storeId, `/${a.id}`, { method: "PATCH", body: { version: a.version, checklist } })
      toast.success("Testes registrados.")
      onChanged()
    } catch (e) { toast.error((e as Error).message) } finally { setPending(false) }
  }

  return (
    <div className="min-w-0 space-y-4">
      <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
        Item sem resultado conta como &quot;não testado&quot; — nunca como aprovado. Itens com falha precisam estar descritos nas observações antes da liberação.
      </p>
      {identificacaoPendente && (
        <p role="status" className="rounded-lg border border-border px-3 py-2 text-xs text-foreground">
          Identificação pendente: os testes podem ser registrados, mas a unidade só é liberada para venda depois de informar o {temImei(categoria) ? "IMEI ou o número de série" : "número de série"} na ficha.
        </p>
      )}
      <p className="text-sm text-foreground" aria-live="polite">
        {r.aprovados} aprovados · {r.falhas} com falha · {r.naoTestados} não testados{r.naoAplicaveis ? ` · ${r.naoAplicaveis} não se aplicam` : ""}
      </p>
      <ul className="min-w-0 space-y-2">
        {itens.map((i) => (
          <li key={i.key} className="flex min-w-0 flex-col gap-1.5 rounded-lg border border-border px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
            <label htmlFor={`pt-${i.key}`} className="min-w-0 text-sm text-foreground">{i.label}</label>
            <select id={`pt-${i.key}`} className={cn(inputCls, "sm:w-44")} disabled={!!impedimento} value={checklist[i.key] ?? "NAO_TESTADO"}
              onChange={(e) => setChecklist({ ...checklist, [i.key]: e.target.value as ChecklistValor })}>
              {CHECKLIST_VALORES.map((v) => <option key={v} value={v}>{CHECKLIST_VALOR_LABEL[v]}</option>)}
            </select>
          </li>
        ))}
      </ul>
      {temBateria(categoria) && (
        <section aria-label="Bateria" className="min-w-0 rounded-xl border border-border p-3 text-sm">
          <p className="text-xs text-muted-foreground">Saúde da bateria</p>
          <p className="text-foreground">{a.bateriaSaude == null ? "Não informada" : `${a.bateriaSaude}%${a.bateriaFonte ? ` · ${a.bateriaFonte}` : ""}`}</p>
        </section>
      )}
      {impedimento ? <p className="text-xs text-muted-foreground">{impedimento}</p> : (
        <div className="flex justify-end">
          <Button disabled={pending || !mudou} onClick={() => void salvar()}>{pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Salvar testes</Button>
        </div>
      )}
    </div>
  )
}

/* ───── Fotos ───── */
export const ETAPAS_FOTO = ["Antes", "Durante", "Depois"] as const
export type EtapaFoto = (typeof ETAPAS_FOTO)[number]
const MAX_FOTOS = 6

/** Legenda gravada na foto: etapa + descrição opcional (máx. 80 caracteres, mesmo teto do servidor). */
export function legendaFoto(etapa: EtapaFoto, descricao: string): string {
  const d = descricao.trim()
  return (d ? `${etapa} — ${d}` : etapa).slice(0, 80)
}

export function etapaDaLegenda(legenda: string): EtapaFoto | null {
  return ETAPAS_FOTO.find((e) => legenda === e || legenda.startsWith(`${e} — `)) ?? null
}

type Foto = Detalhe["fotos"][number]

export function FotosTab({ storeId, data, perms, ativa }: Omit<TabProps, "onChanged"> & { ativa: boolean }) {
  const a = data.aparelho
  const [fotos, setFotos] = useState<Foto[] | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [carregando, setCarregando] = useState(false)
  const [etapa, setEtapa] = useState<EtapaFoto>("Antes")
  const [descricao, setDescricao] = useState("")
  const [enviando, setEnviando] = useState(false)
  const carregou = useRef(false)

  async function carregar() {
    setCarregando(true)
    try {
      const r = await apiAparelhos<Detalhe>(storeId, `/${a.id}`)
      setFotos(r.fotos); setErro(null)
    } catch (e) { setErro((e as Error).message) } finally { setCarregando(false) }
  }

  // Só busca quando a aba é aberta (o diálogo monta todas as abas).
  useEffect(() => {
    if (!ativa || carregou.current) return
    carregou.current = true
    void carregar()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ativa])

  const restantes = MAX_FOTOS - (fotos?.length ?? 0)

  async function enviar(files: FileList | null) {
    if (!files || files.length === 0 || enviando) return
    const lista = Array.from(files).slice(0, Math.max(restantes, 0))
    if (lista.length === 0) { toast.error(`Máximo de ${MAX_FOTOS} fotos por aparelho.`); return }
    setEnviando(true)
    try {
      const legenda = legendaFoto(etapa, descricao)
      const novas: Array<{ dataUrl: string; legenda: string }> = []
      for (const f of lista) novas.push({ dataUrl: await reduzirFoto(f), legenda })
      await apiAparelhos(storeId, `/${a.id}/acao`, { method: "POST", body: { acao: "fotos", fotos: novas } })
      toast.success(novas.length === 1 ? "Foto adicionada." : `${novas.length} fotos adicionadas.`)
      setDescricao("")
      await carregar()
    } catch (e) { toast.error((e as Error).message) } finally { setEnviando(false) }
  }

  const grupos: Array<{ titulo: string; itens: Foto[] }> = [
    ...ETAPAS_FOTO.map((e) => ({ titulo: e, itens: (fotos ?? []).filter((f) => etapaDaLegenda(f.legenda) === e) })),
    { titulo: "Outras", itens: (fotos ?? []).filter((f) => etapaDaLegenda(f.legenda) === null) },
  ].filter((g) => g.itens.length > 0)

  return (
    <div className="min-w-0 space-y-4">
      {perms.editar && (
        <section aria-label="Adicionar fotos" className="min-w-0 space-y-3 rounded-xl border border-border p-4">
          <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-[12rem_minmax(0,1fr)]">
            <div className="min-w-0 space-y-1.5">
              <FieldLabel htmlFor="pf-etapa">Momento</FieldLabel>
              <select id="pf-etapa" className={inputCls} value={etapa} onChange={(e) => setEtapa(e.target.value as EtapaFoto)}>
                {ETAPAS_FOTO.map((e) => <option key={e} value={e}>{e} da preparação</option>)}
              </select>
            </div>
            <div className="min-w-0 space-y-1.5">
              <FieldLabel htmlFor="pf-desc">Descrição</FieldLabel>
              <input id="pf-desc" className={inputCls} maxLength={60} value={descricao} onChange={(e) => setDescricao(e.target.value)} placeholder="Ex.: tela trincada no canto" />
            </div>
          </div>
          <label className={cn("inline-flex min-w-0 cursor-pointer items-center gap-2 rounded-lg border border-dashed border-border px-3 py-2 text-sm text-foreground hover:bg-muted focus-within:ring-2 focus-within:ring-ring",
            (enviando || fotos === null || restantes <= 0) && "pointer-events-none opacity-60")}>
            {enviando ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <Camera aria-hidden className="h-4 w-4" />}
            <span className="min-w-0">{restantes <= 0 ? `Limite de ${MAX_FOTOS} fotos atingido` : "Escolher fotos"}</span>
            <input type="file" accept="image/jpeg,image/png,image/webp" multiple className="sr-only" disabled={enviando || fotos === null || restantes <= 0}
              onChange={(e) => { void enviar(e.target.files); e.target.value = "" }} />
          </label>
          <p className="text-xs text-muted-foreground">As fotos são reduzidas no aparelho antes do envio. Máximo de {MAX_FOTOS} por unidade; não é possível apagar depois.</p>
        </section>
      )}
      {erro && (
        <div role="alert" className="min-w-0 space-y-2 rounded-xl border border-border p-3 text-sm">
          <p className="text-muted-foreground">{erro}</p>
          <Button size="sm" variant="outline" disabled={carregando} onClick={() => void carregar()}><RefreshCw className="mr-1.5 h-3.5 w-3.5" />Tentar novamente</Button>
        </div>
      )}
      {fotos === null && !erro && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Carregando fotos…</p>}
      {fotos && fotos.length === 0 && <EmptyState icon={<Camera className="h-4 w-4" />} title="Nenhuma foto registrada">Registre o estado antes, durante e depois da preparação.</EmptyState>}
      {grupos.map((g) => (
        <section key={g.titulo} aria-label={`Fotos: ${g.titulo}`} className="min-w-0 space-y-2">
          <h4 className="text-sm font-semibold text-foreground">{g.titulo} <span className="font-normal text-muted-foreground">({g.itens.length})</span></h4>
          <ul className="flex min-w-0 flex-wrap gap-2">
            {g.itens.map((f, i) => (
              <li key={f.id} className="w-24 min-w-0 space-y-1">
                <div className="h-24 w-24 overflow-hidden rounded-lg border border-border">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={f.dataUrl} alt={f.legenda || `Foto ${i + 1}`} className="h-full w-full object-cover" />
                </div>
                {f.legenda && <p className="min-w-0 truncate text-xs text-muted-foreground" title={f.legenda}>{f.legenda}</p>}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
