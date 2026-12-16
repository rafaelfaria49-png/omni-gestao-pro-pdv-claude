import { PortalAccessState } from "@/components/fidelizacao/portal/PortalAccess"
import { PortalFrame } from "@/components/fidelizacao/portal/PortalShell"
import { PortalPreferences } from "@/components/fidelizacao/portal/PortalWallet"
import { loadPortal } from "@/components/fidelizacao/data/source"

export default async function ClubePerfilPage() {
  const read = await loadPortal()
  if (read.status === "INDISPONIVEL") return <PortalFrame demo={false}><PortalAccessState kind={read.accessKind ?? "negado"} canUnlockWithDevice={read.canUnlockWithDevice} /></PortalFrame>
  return <PortalFrame demo={read.status === "DEMO"}><PortalPreferences extras={read.data.extras} realMode={read.status === "REAL"} /></PortalFrame>
}
