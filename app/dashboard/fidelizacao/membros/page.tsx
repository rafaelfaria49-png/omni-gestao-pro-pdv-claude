import { HubPageHeader, HubTabs } from "@/components/fidelizacao/hub/HubChrome"
import { HubState } from "@/components/fidelizacao/hub/HubStates"
import { Members } from "@/components/fidelizacao/hub/Members"
import { DemoActionButton } from "@/components/fidelizacao/shared/DemoActionButton"
import { loadMembers } from "@/components/fidelizacao/data/source"
import { DEMO_NOW } from "@/lib/loyalty/fixtures/demo"

export default function FidelizacaoMembrosPage() {
  const read = loadMembers()
  if (read.status !== "DEMO") return <HubState kind="desligado" />
  return (
    <>
      <HubPageHeader
        title="Membros e CRM"
        actions={
          <>
            <DemoActionButton>Exportar CSV</DemoActionButton>
            <DemoActionButton variant="default" notice="Demonstração: nenhuma adesão foi feita. A adesão real acontece no PDV ou na OS, com aceite do regulamento.">Aderir cliente</DemoActionButton>
          </>
        }
      />
      <HubTabs />
      <Members {...read.data} nowIso={DEMO_NOW.toISOString()} />
    </>
  )
}
