import { PortalAccessState, type PortalAccessKind } from "@/components/fidelizacao/portal/PortalAccess"
import { PortalFrame } from "@/components/fidelizacao/portal/PortalShell"
import { PortalHome } from "@/components/fidelizacao/portal/PortalWallet"
import { loadPortal } from "@/components/fidelizacao/data/source"

const PREVIEW: PortalAccessKind[] = ["negado", "pin-bloqueado", "carteira-bloqueada"]

/**
 * Carteira (Início · Variante B). Sem sessão do portal (Claude Code) não há carteira: fora da
 * demonstração a resposta é sempre "ative no balcão", sem nenhum dado de membro.
 */
export default async function ClubeCarteiraPage({ searchParams }: { searchParams: Promise<{ estado?: string }> }) {
  const read = loadPortal()
  if (read.status !== "DEMO") return <PortalFrame demo={false}><PortalAccessState kind="negado" /></PortalFrame>
  const { estado } = await searchParams
  const preview = PREVIEW.find((k) => k === estado)
  return (
    <PortalFrame demo>
      {preview ? <PortalAccessState kind={preview} clubName={read.data.clubName} /> : <PortalHome {...read.data} />}
    </PortalFrame>
  )
}
