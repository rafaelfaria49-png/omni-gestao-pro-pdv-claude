"use client"

import { GestaoUnidadesSaas } from "@/components/dashboard/configuracoes/gestao-unidades-saas"
import { EquipeDaUnidade } from "@/components/gestao-rede/EquipeDaUnidade"
import { SupervisorPinCard } from "@/components/gestao-rede/SupervisorPinCard"
import { useLojaAtiva } from "@/lib/loja-ativa"

/** Gestão da rede: unidades, equipe da unidade em uso e PIN do supervisor (antigo Master Console). */
export default function DashboardUnidadesPage() {
  const { lojaAtivaId, lojasDoServidor } = useLojaAtiva()
  const unidade = lojasDoServidor.find((l) => l.id === lojaAtivaId)

  return (
    <div className="mx-auto w-full min-w-0 max-w-6xl p-4 lg:p-6">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-foreground">Gestão da Rede</h1>
        <p className="text-sm text-muted-foreground/85">
          Cadastre unidades, veja quem trabalha em cada uma e troque o PIN do supervisor.
        </p>
      </div>
      <div className="space-y-6">
        <GestaoUnidadesSaas />
        {unidade ? (
          <EquipeDaUnidade key={unidade.id} unidadeId={unidade.id} unidadeNome={unidade.nomeFantasia || unidade.id} />
        ) : null}
        <SupervisorPinCard />
      </div>
    </div>
  )
}
