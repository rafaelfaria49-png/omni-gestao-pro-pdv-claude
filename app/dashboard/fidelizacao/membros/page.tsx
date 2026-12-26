import { HubPageHeader, HubTabs } from "@/components/fidelizacao/hub/HubChrome"
import { HubState } from "@/components/fidelizacao/hub/HubStates"
import { Members, MembersHeaderActions } from "@/components/fidelizacao/hub/Members"
import { loadMembers } from "@/components/fidelizacao/data/source"
import { DEMO_NOW } from "@/lib/loyalty/fixtures/demo"

export default async function FidelizacaoMembrosPage() {
  const read = await loadMembers()
  if (read.status === "INDISPONIVEL") return <HubState kind="desligado" />
  const realMode = read.status === "REAL"
  const nowIso = realMode ? new Date().toISOString() : DEMO_NOW.toISOString()
  return (
    <>
      <HubPageHeader
        title="Membros e CRM"
        actions={<MembersHeaderActions members={read.data.members} realMode={realMode} />}
      />
      <HubTabs />
      <Members {...read.data} nowIso={nowIso} realMode={realMode} />
    </>
  )
}
