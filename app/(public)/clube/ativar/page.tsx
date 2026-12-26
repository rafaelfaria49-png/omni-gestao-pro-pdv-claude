import { PortalAccessState, PortalActivation } from "@/components/fidelizacao/portal/PortalAccess"
import { PortalFrame } from "@/components/fidelizacao/portal/PortalShell"
import { loadPortal, loadPublicProgram } from "@/components/fidelizacao/data/source"
import { DEMO_STORE_NAME } from "@/components/fidelizacao/data/demo-extra"
import { parseStoreAllowlist } from "@/lib/loyalty/flags"

/** Ativação presencial com código de uso único emitido no balcão (sem expor dados antes da validação). */
export default async function ClubeAtivarPage({ searchParams }: { searchParams: Promise<{ codigo?: string; loja?: string }> }) {
  const { codigo, loja } = await searchParams
  const pub = await loadPublicProgram(loja)
  if (pub.status === "REAL") {
    return (
      <PortalFrame demo={false}>
        <PortalActivation
          clubName={pub.data.clubName}
          storeName={pub.data.storeName}
          memberFirstName="cliente"
          demo={false}
          initialCode={codigo ?? ""}
        />
      </PortalFrame>
    )
  }

  const anyStoreReal =
    process.env.LOYALTY_KILL_SWITCH !== "1" &&
    parseStoreAllowlist(process.env.LOYALTY_ENABLED_STORE_IDS).size > 0

  if (anyStoreReal) {
    return (
      <PortalFrame demo={false}>
        <PortalActivation
          clubName="Clube"
          storeName="Loja participante"
          memberFirstName="cliente"
          demo={false}
          initialCode={codigo ?? ""}
        />
      </PortalFrame>
    )
  }

  const read = await loadPortal()
  if (read.status === "INDISPONIVEL") return <PortalFrame demo={false}><PortalAccessState kind="negado" /></PortalFrame>
  return (
    <PortalFrame demo={read.status === "DEMO"}>
      <PortalActivation
        clubName={read.data.clubName}
        storeName={read.status === "REAL" ? read.data.home.storeName : DEMO_STORE_NAME}
        memberFirstName={read.data.home.memberFirstName}
        demo={read.status === "DEMO"}
        initialCode={codigo ?? ""}
      />
    </PortalFrame>
  )
}
