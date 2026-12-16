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
  const read = await loadPortal()
  if (read.status === "INDISPONIVEL") {
    return <PortalFrame demo={false}><PortalAccessState kind={read.accessKind ?? "negado"} canUnlockWithDevice={read.canUnlockWithDevice} /></PortalFrame>
  }
  const { estado } = await searchParams
  const preview = read.status === "DEMO" ? PREVIEW.find((k) => k === estado) : undefined
  return (
    <PortalFrame demo={read.status === "DEMO"}>
      {preview ? <PortalAccessState kind={preview} clubName={read.data.clubName} /> : <PortalHome {...read.data} />}
    </PortalFrame>
  )
}
