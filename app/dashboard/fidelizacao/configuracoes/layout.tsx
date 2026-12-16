import { ConfigModeToggle, ConfigSubnav, ConfigVersionBar } from "@/components/fidelizacao/config/ConfigChrome"
import { ConfigDraftProvider } from "@/components/fidelizacao/config/ConfigDraft"
import { HubPageHeader, HubTabs } from "@/components/fidelizacao/hub/HubChrome"
import { HubState } from "@/components/fidelizacao/hub/HubStates"
import { loadConfig } from "@/components/fidelizacao/data/source"

export default async function FidelizacaoConfigLayout({ children }: { children: React.ReactNode }) {
  const read = await loadConfig()
  if (read.status === "INDISPONIVEL") return <HubState kind="desligado" />
  return (
    <ConfigDraftProvider
      versions={read.data.versions}
      campaigns={read.data.campaigns.map((c) => c.def)}
      clubName={read.data.clubName}
      initialProgramStatus={read.data.programStatus ?? "ATIVO"}
      realMode={read.status === "REAL"}
    >
      <HubPageHeader title="Configurações" actions={<ConfigModeToggle />} />
      <HubTabs />
      <ConfigVersionBar />
      <ConfigSubnav />
      {children}
    </ConfigDraftProvider>
  )
}
