import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import type { AuditEntryDTO } from "@/lib/loyalty/contracts"
import { cn } from "@/lib/utils"
import type { IntegrationView } from "../data/demo-extra"
import { DemoActionButton } from "../shared/DemoActionButton"
import { ReconcileButton } from "./ReconcileButton"
import { dateTimeBR, signedBrl } from "../shared/format"
import { StatusPill } from "../shared/StatusPill"

const card = "min-w-0 rounded-xl border border-border bg-card p-4 text-card-foreground"

const ACTION: Record<AuditEntryDTO["action"], string> = {
  AJUSTE_MANUAL: "Ajuste manual",
  PUBLICAR_REGRAS: "Regras publicadas",
  BLOQUEIO: "Carteira bloqueada",
  DESBLOQUEIO: "Carteira desbloqueada",
  CAMPANHA: "Campanha",
  ESTORNO: "Estorno",
  PERDA_ABSORVIDA: "Perda absorvida",
  AUTO_BENEFICIO_NEGADO: "Benefício próprio recusado",
}

export function Audit({
  audit,
  integrations,
  realMode = false,
}: {
  audit: AuditEntryDTO[]
  integrations: IntegrationView[]
  realMode?: boolean
}) {
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <section aria-label="Estado das integrações" className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {integrations.map((g) => (
          <div key={g.key} className={cn(card, "flex flex-col gap-2")}>
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-semibold">{g.title}</h2>
              <StatusPill tone={g.tone}>{g.status}</StatusPill>
            </div>
            {g.lines.map((l, i) => <p key={i} className="text-sm text-muted-foreground">{l}</p>)}
            {g.action ? (
              <div className="mt-auto pt-1">
                {g.key === "pontuacao" ? (
                  <ReconcileButton realMode={realMode} label={g.action} size="default" />
                ) : realMode ? (
                  <Button asChild variant="outline" size="default">
                    <Link href={g.key === "portal" ? "/dashboard/fidelizacao/membros" : "/dashboard/fidelizacao/configuracoes"}>
                      {g.action}
                    </Link>
                  </Button>
                ) : (
                  <DemoActionButton size="default">{g.action}</DemoActionButton>
                )}
              </div>
            ) : null}
          </div>
        ))}
        {!realMode ? (
          <div className={cn(card, "flex flex-col gap-2")}>
            <h2 className="text-sm font-semibold">Componentes da OS</h2>
            <p className="text-sm text-muted-foreground">Prévia da recepção e da entrega com o Clube.</p>
            <Button asChild variant="outline" size="lg" className="mt-auto self-start"><Link href="/dashboard/fidelizacao/previa-os">Ver prévia da OS</Link></Button>
          </div>
        ) : null}
      </section>

      <section aria-label="Log de auditoria" className={card}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-semibold">Log de ajustes, bloqueios e publicações</h2>
          <span className="text-xs text-muted-foreground">Somente leitura · nada é apagado</span>
        </div>
        <Table className="mt-2">
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Quando</TableHead>
              <TableHead scope="col">Ação</TableHead>
              <TableHead scope="col">Membro</TableHead>
              <TableHead scope="col">Autor</TableHead>
              <TableHead scope="col">Aprovador</TableHead>
              <TableHead scope="col">Motivo</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {audit.map((a) => (
              <TableRow key={a.id}>
                <TableCell className="tabular-nums">{dateTimeBR(a.at)}</TableCell>
                <TableHead scope="row" className="font-semibold text-foreground">{ACTION[a.action]}{a.centavos !== null ? ` ${signedBrl(a.centavos)}` : ""}</TableHead>
                <TableCell>{a.memberName ?? "—"}</TableCell>
                <TableCell>{a.actorName ?? "—"}</TableCell>
                <TableCell>{a.approverName ?? "—"}</TableCell>
                <TableCell className="min-w-64 whitespace-normal text-muted-foreground">{a.reason ?? "—"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </section>
    </div>
  )
}
