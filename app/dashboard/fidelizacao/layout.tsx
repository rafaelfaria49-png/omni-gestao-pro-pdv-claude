import type { Metadata } from "next"
import { HubFrame } from "@/components/fidelizacao/hub/HubChrome"
import { HubState } from "@/components/fidelizacao/hub/HubStates"
import { loadProgramHeader } from "@/components/fidelizacao/data/source"

export const metadata: Metadata = { title: "Fidelização · OmniGestão Pro" }

/**
 * Fidelização HUB (Omni Loyalty · C6). A rota continua fechada por `canAccessPage` (rota desconhecida =
 * só autoridade de plataforma) até a regra de acesso ser autorizada. Sem fonte de dados liberada
 * (produção, kill switch), mostra o estado "desligado" e nenhuma tela de dados.
 */
export default async function FidelizacaoLayout({ children }: { children: React.ReactNode }) {
  const header = await loadProgramHeader()
  if (header.status === "INDISPONIVEL") {
    return (
      <HubFrame demo={false}>
        <HubState kind="desligado" />
      </HubFrame>
    )
  }
  return <HubFrame demo={header.status === "DEMO"}>{children}</HubFrame>
}
