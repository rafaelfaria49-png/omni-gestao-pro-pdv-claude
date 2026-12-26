import { HubPageHeader, HubTabs } from "@/components/fidelizacao/hub/HubChrome"
import { HubState } from "@/components/fidelizacao/hub/HubStates"
import { OsPreviewDemo } from "@/components/fidelizacao/os/OsPreviewDemo"
import { loadOsPreview } from "@/components/fidelizacao/data/source"

/**
 * Prévia dos componentes do Clube na OS (C8). NÃO é a OS: os componentes ainda não estão montados em
 * Operações (ponto de montagem combinado com o Claude Code). Só existe em demonstração.
 */
export default function FidelizacaoPreviaOsPage() {
  const read = loadOsPreview()
  if (read.status !== "DEMO") return <HubState kind="desligado" />
  return (
    <>
      <HubPageHeader
        eyebrow="OMNI LOYALTY · ASSISTÊNCIA TÉCNICA"
        title="Clube na OS · prévia dos componentes"
        subtitle={<span>Recepção (Nova OS) e entrega (Pós-venda). Estes componentes ainda não aparecem nas OS reais.</span>}
      />
      <HubTabs />
      <OsPreviewDemo data={read.data} />
    </>
  )
}
