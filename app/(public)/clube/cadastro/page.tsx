import { PortalAccessState } from "@/components/fidelizacao/portal/PortalAccess"
import { regulationSummary } from "@/components/fidelizacao/portal/PortalPublic"
import { PortalFrame } from "@/components/fidelizacao/portal/PortalShell"
import { PortalSignup } from "@/components/fidelizacao/portal/PortalSignup"
import { loadPublicProgram } from "@/components/fidelizacao/data/source"

/** Cadastro pelo QR do balcão (telas). O envio real e o código de confirmação são do servidor. */
export default function ClubeCadastroPage() {
  const read = loadPublicProgram()
  if (read.status !== "DEMO") return <PortalFrame demo={false}><PortalAccessState kind="indisponivel" /></PortalFrame>
  return (
    <PortalFrame demo>
      <PortalSignup clubName={read.data.clubName} regulamentoVersion="v2" summary={regulationSummary(read.data.rules)} demo />
    </PortalFrame>
  )
}
