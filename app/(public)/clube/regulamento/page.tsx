import { PortalAccessState } from "@/components/fidelizacao/portal/PortalAccess"
import { PortalRegulation } from "@/components/fidelizacao/portal/PortalPublic"
import { PortalFrame } from "@/components/fidelizacao/portal/PortalShell"
import { loadPublicProgram } from "@/components/fidelizacao/data/source"

export default async function ClubeRegulamentoPage({ searchParams }: { searchParams: Promise<{ loja?: string }> }) {
  const { loja } = await searchParams
  const read = await loadPublicProgram(loja)
  if (read.status === "INDISPONIVEL") return <PortalFrame demo={false}><PortalAccessState kind="indisponivel" /></PortalFrame>
  return <PortalFrame demo={read.status === "DEMO"}><PortalRegulation clubName={read.data.clubName} rules={read.data.rules} version={read.data.regulamentoVersion} storeId={read.data.storeId} /></PortalFrame>
}
