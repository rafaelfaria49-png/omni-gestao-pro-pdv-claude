import { PortalAccessState } from "@/components/fidelizacao/portal/PortalAccess"
import { PortalFrame } from "@/components/fidelizacao/portal/PortalShell"
import { PortalPreferences } from "@/components/fidelizacao/portal/PortalWallet"
import { loadPortal } from "@/components/fidelizacao/data/source"

export default function ClubePerfilPage() {
  const read = loadPortal()
  if (read.status !== "DEMO") return <PortalFrame demo={false}><PortalAccessState kind="negado" /></PortalFrame>
  return <PortalFrame demo><PortalPreferences extras={read.data.extras} /></PortalFrame>
}
