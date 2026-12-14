import Link from "next/link"
import { Button } from "@/components/ui/button"
import { HubPageHeader, HubTabs, ProgramStatusPill } from "@/components/fidelizacao/hub/HubChrome"
import { HubState, type HubStateKind } from "@/components/fidelizacao/hub/HubStates"
import { Overview } from "@/components/fidelizacao/hub/Overview"
import { DemoActionButton } from "@/components/fidelizacao/shared/DemoActionButton"
import { dateBR } from "@/components/fidelizacao/shared/format"
import { loadHubDashboard, loadProgramHeader } from "@/components/fidelizacao/data/source"

const PREVIEW_STATES: HubStateKind[] = ["vazio", "carregando", "erro", "sem-permissao", "desligado", "pausado"]

export default async function FidelizacaoOverviewPage({ searchParams }: { searchParams: Promise<{ estado?: string }> }) {
  const header = loadProgramHeader()
  const read = loadHubDashboard()
  if (header.status !== "DEMO" || read.status !== "DEMO") return <HubState kind="desligado" />
  const { estado } = await searchParams
  const preview = PREVIEW_STATES.find((s) => s === estado)
  const v = header.data.currentVersion

  return (
    <>
      <HubPageHeader
        eyebrow="OMNI LOYALTY"
        title="Fidelização"
        subtitle={
          <>
            <ProgramStatusPill status={read.data.dashboard.programStatus} />
            <span className="min-w-0">
              {header.data.clubName} · regras v{v.number} vigentes desde {v.effectiveFrom ? dateBR(v.effectiveFrom) : "—"} · {header.data.storeName} · {read.data.dashboard.periodLabel}
            </span>
          </>
        }
        actions={
          <>
            <DemoActionButton>Reprocessar pendências</DemoActionButton>
            <Button asChild size="lg"><Link href="/dashboard/fidelizacao/campanhas#nova-campanha">Nova campanha</Link></Button>
          </>
        }
      />
      <HubTabs />
      {preview ? (
        <>
          <p className="text-xs text-muted-foreground">Prévia do estado “{preview}” (somente demonstração). <Link className="font-semibold text-primary underline-offset-4 hover:underline" href="/dashboard/fidelizacao">Voltar à Visão geral</Link></p>
          <HubState kind={preview} />
        </>
      ) : (
        <Overview dashboard={read.data.dashboard} campaigns={read.data.campaigns} referrals={read.data.referrals} />
      )}
      <nav aria-label="Prévia dos estados" className="flex flex-wrap items-center gap-2 border-t border-border pt-4 text-xs text-muted-foreground">
        <span>Prévia dos estados (demonstração):</span>
        {PREVIEW_STATES.map((s) => (
          <Button key={s} asChild variant="outline" size="sm" className="h-8">
            <Link href={`/dashboard/fidelizacao?estado=${s}`} aria-current={preview === s ? "page" : undefined}>{s}</Link>
          </Button>
        ))}
      </nav>
    </>
  )
}
