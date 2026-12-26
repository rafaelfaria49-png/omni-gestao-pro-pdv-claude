import { PortalAccessState } from "@/components/fidelizacao/portal/PortalAccess"
import { regulationSummary } from "@/components/fidelizacao/portal/PortalPublic"
import { PortalFrame } from "@/components/fidelizacao/portal/PortalShell"
import { PortalSignup } from "@/components/fidelizacao/portal/PortalSignup"
import { loadPublicProgram } from "@/components/fidelizacao/data/source"

/** Cadastro pelo QR do balcão (telas). O envio real e o código de confirmação são do servidor. */
export default async function ClubeCadastroPage({ searchParams }: { searchParams: Promise<{ loja?: string }> }) {
  const { loja } = await searchParams
  const read = await loadPublicProgram(loja)
  if (read.status === "INDISPONIVEL") return <PortalFrame demo={false}><PortalAccessState kind="indisponivel" /></PortalFrame>
  return (
    <PortalFrame demo={read.status === "DEMO"}>
      <PortalSignup clubName={read.data.clubName} regulamentoVersion={read.data.regulamentoVersion} summary={regulationSummary(read.data.rules)} demo={read.status === "DEMO"} storeId={read.data.storeId} />
    </PortalFrame>
  )
}
