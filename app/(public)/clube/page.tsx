import { PortalAccessState } from "@/components/fidelizacao/portal/PortalAccess"
import { PortalPublic } from "@/components/fidelizacao/portal/PortalPublic"
import { PortalFrame } from "@/components/fidelizacao/portal/PortalShell"
import { loadPublicProgram } from "@/components/fidelizacao/data/source"

export default async function ClubePublicoPage({ searchParams }: { searchParams: Promise<{ loja?: string }> }) {
  const { loja } = await searchParams
  const read = await loadPublicProgram(loja)
  if (read.status === "INDISPONIVEL") return <PortalFrame demo={false}><PortalAccessState kind="indisponivel" /></PortalFrame>
  return <PortalFrame demo={read.status === "DEMO"}><PortalPublic clubName={read.data.clubName} rules={read.data.rules} storeId={read.data.storeId} demo={read.status === "DEMO"} /></PortalFrame>
}
