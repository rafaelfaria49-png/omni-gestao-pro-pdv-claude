import { PortalAccessState, PortalActivation } from "@/components/fidelizacao/portal/PortalAccess"
import { PortalFrame } from "@/components/fidelizacao/portal/PortalShell"
import { loadPortal } from "@/components/fidelizacao/data/source"
import { DEMO_STORE_NAME } from "@/components/fidelizacao/data/demo-extra"

/** Ativação presencial (telas). A validação do código de uso único é do Claude Code. */
export default function ClubeAtivarPage() {
  const read = loadPortal()
  if (read.status !== "DEMO") return <PortalFrame demo={false}><PortalAccessState kind="negado" /></PortalFrame>
  return (
    <PortalFrame demo>
      <PortalActivation clubName={read.data.clubName} storeName={DEMO_STORE_NAME} memberFirstName={read.data.home.memberFirstName} demo />
    </PortalFrame>
  )
}
