import { PortalAccessState } from "@/components/fidelizacao/portal/PortalAccess"
import { PortalRegulation } from "@/components/fidelizacao/portal/PortalPublic"
import { PortalFrame } from "@/components/fidelizacao/portal/PortalShell"
import { loadPublicProgram } from "@/components/fidelizacao/data/source"

export default function ClubeRegulamentoPage() {
  const read = loadPublicProgram()
  if (read.status !== "DEMO") return <PortalFrame demo={false}><PortalAccessState kind="indisponivel" /></PortalFrame>
  return <PortalFrame demo><PortalRegulation clubName={read.data.clubName} rules={read.data.rules} version="v2" /></PortalFrame>
}
