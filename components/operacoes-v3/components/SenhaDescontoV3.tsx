"use client";

import { SupervisorGateDialog } from "@/components/dashboard/caixa/supervisor-gate-dialog";
import { formatBRL } from "../lib/format";

/** Senha do supervisor para o desconto da OS ou do orçamento. A liberação fica na auditoria do servidor. */
export function SenhaDescontoV3({ open, onOpenChange, valor, storeId, recurso, onAuthorized }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  valor: number;
  storeId: string | null;
  recurso: string;
  onAuthorized: () => void;
}) {
  return (
    <SupervisorGateDialog
      open={open}
      onOpenChange={onOpenChange}
      onAuthorized={onAuthorized}
      title="Desconto exige a senha do supervisor"
      description={`Desconto de ${formatBRL(valor)}. A senha vale só para este desconto.`}
      confirmLabel="Liberar desconto"
      scope={{ action: "ops_v3_desconto", resource: `${recurso}:${Math.round(valor * 100)}` }}
      storeId={storeId ?? undefined}
      contentClassName="z-[80]"
    />
  );
}
