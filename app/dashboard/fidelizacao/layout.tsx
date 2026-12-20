import type { Metadata } from "next"
import { HubFrame } from "@/components/fidelizacao/hub/HubChrome"
import { HubState } from "@/components/fidelizacao/hub/HubStates"
import { ProgramBootstrap } from "@/components/fidelizacao/hub/ProgramBootstrap"
import { loadProgramHeader } from "@/components/fidelizacao/data/source"

export const metadata: Metadata = { title: "Fidelização · OmniGestão Pro" }

/**
 * Fidelização HUB (Omni Loyalty · C6). Protegido por `canAccessPage`, flags por loja e
 * isolamento multiempresa. Sem programa criado na loja habilitada, apresenta o fluxo explícito
 * de criação inicial (nunca cria programas automaticamente para lojas existentes).
 */
export default async function FidelizacaoLayout({ children }: { children: React.ReactNode }) {
  const header = await loadProgramHeader()
  if (header.status === "INDISPONIVEL") {
    return (
      <HubFrame demo={false}>
        {header.needsBootstrap && header.storeId ? (
          <ProgramBootstrap storeId={header.storeId} />
        ) : (
          <HubState kind="desligado" />
        )}
      </HubFrame>
    )
  }
  return <HubFrame demo={header.status === "DEMO"}>{children}</HubFrame>
}
