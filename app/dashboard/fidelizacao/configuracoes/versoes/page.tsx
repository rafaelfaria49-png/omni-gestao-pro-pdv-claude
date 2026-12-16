import { VersionsPanel } from "@/components/fidelizacao/config/VersionsPanel"
import { HubState } from "@/components/fidelizacao/hub/HubStates"
import { loadConfig } from "@/components/fidelizacao/data/source"

export default function FidelizacaoConfigVersoesPage() {
  const read = loadConfig()
  if (read.status !== "DEMO") return <HubState kind="desligado" />
  return <VersionsPanel versionList={read.data.versionList} versions={read.data.versions} financial={read.data.financial} />
}
