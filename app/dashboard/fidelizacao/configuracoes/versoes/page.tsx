import { VersionsPanel } from "@/components/fidelizacao/config/VersionsPanel"
import { HubState } from "@/components/fidelizacao/hub/HubStates"
import { loadConfig } from "@/components/fidelizacao/data/source"

export default async function FidelizacaoConfigVersoesPage() {
  const read = await loadConfig()
  if (read.status === "INDISPONIVEL") return <HubState kind="desligado" />
  return <VersionsPanel versionList={read.data.versionList} versions={read.data.versions} financial={read.data.financial} realMode={read.status === "REAL"} />
}
