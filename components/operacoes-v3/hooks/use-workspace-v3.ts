"use client";

// ============================================================================
// Operações V3 — OS Workspace Enterprise · ações do prontuário (client)
// ----------------------------------------------------------------------------
// Envolve as actions side-effect-free de `lib/operacoes-v3/workspace-actions`
// com estado de pendência + erro. Em sucesso chama `onSuccess` (recarrega OS).
// ============================================================================

import { useCallback, useState } from "react";
import type { OrdemServico } from "@/types/os";
import { salvarDiagnosticoV3, salvarEntradaUnicaV3 } from "@/lib/operacoes-v3/workspace-actions";
import type { MudancasEntradaV3 } from "@/lib/operacoes-v3/entrada-unica-model";
import { mensagemErroCadastro } from "@/lib/cadastros/nome-cadastro";

export type WorkspaceAcaoV3 = "entrada" | "diagnostico";

export interface WorkspaceV3Actions {
  pending: WorkspaceAcaoV3 | null;
  error: string | null;
  salvarEntrada: (mudancas: MudancasEntradaV3) => Promise<boolean>;
  salvarDiagnostico: (input: { inicial: string; final: string; causa: string; solucao: string }) => Promise<boolean>;
}

export function useWorkspaceV3(
  storeId: string | null,
  osId: string | null,
  onSuccess?: (os: OrdemServico) => void,
): WorkspaceV3Actions {
  const [pending, setPending] = useState<WorkspaceAcaoV3 | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(
    async (acao: WorkspaceAcaoV3, fn: (sid: string, id: string) => Promise<OrdemServico>) => {
      const sid = (storeId ?? "").trim();
      const id = (osId ?? "").trim();
      if (!sid || !id) return false;
      setPending(acao);
      setError(null);
      try {
        const updated = await fn(sid, id);
        onSuccess?.(updated);
        return true;
      } catch (e) {
        setError(mensagemErroCadastro(e, "Não foi possível salvar. Atualize a O.S. e tente de novo."));
        return false;
      } finally {
        setPending(null);
      }
    },
    [storeId, osId, onSuccess],
  );

  const salvarEntrada = useCallback(
    (mudancas: MudancasEntradaV3) => run("entrada", (sid, id) => salvarEntradaUnicaV3(sid, id, mudancas)),
    [run],
  );
  const salvarDiagnostico = useCallback(
    (input: { inicial: string; final: string; causa: string; solucao: string }) => run("diagnostico", (sid, id) => salvarDiagnosticoV3(sid, id, input)),
    [run],
  );

  return { pending, error, salvarEntrada, salvarDiagnostico };
}
