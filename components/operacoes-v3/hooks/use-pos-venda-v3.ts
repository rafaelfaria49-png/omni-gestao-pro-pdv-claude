"use client";

// ============================================================================
// Operações V3 — Fase 3A · estado das ações de PÓS-VENDA (client)
// ----------------------------------------------------------------------------
// Expõe entregar / abrirRetorno / finalizarRetorno. Toda a lógica fica no
// servidor (entrega-actions / retorno-actions). Recarrega via `onChanged`.
// ============================================================================

import { useCallback, useState } from "react";
import type { RegistrarEntregaInputV3 } from "@/lib/operacoes-v3/entrega-actions";
import { registrarEntregaV3ComResultado } from "@/lib/operacoes-v3/acoes-resultado-actions";
import { abrirRetornoV3ComResultado, finalizarRetornoV3ComResultado, salvarAssinaturaRetiradaV3ComResultado } from "@/lib/operacoes-v3/acoes-tela-resultado-actions";
import { mensagemErroCadastro } from "@/lib/cadastros/nome-cadastro";
import { valorOuErroV3 } from "../lib/resultado";

export type PosVendaPending = "entrega" | "retorno" | "finalizar" | "assinatura" | null;

export interface PosVendaState {
  pending: PosVendaPending;
  error: string | null;
  /** F11c: a ação valeu, mas um efeito secundário (baixa de estoque) ficou pendente. */
  aviso: string | null;
  entregar: (input: RegistrarEntregaInputV3) => Promise<boolean>;
  abrirRetorno: (motivo: string) => Promise<boolean>;
  finalizarRetorno: (retornoId: string, observacao?: string) => Promise<boolean>;
  salvarAssinaturaRetirada: (dataUrl: string, por?: string) => Promise<boolean>;
}

export function usePosVendaV3(storeId: string | null, osId: string | null, onChanged?: () => void): PosVendaState {
  const [pending, setPending] = useState<PosVendaPending>(null);
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);

  const run = useCallback(
    async (kind: Exclude<PosVendaPending, null>, fn: (sid: string, id: string) => Promise<unknown>): Promise<boolean> => {
      const sid = (storeId ?? "").trim();
      const id = (osId ?? "").trim();
      if (!sid || !id) return false;
      setPending(kind);
      setError(null);
      setAviso(null);
      try {
        await fn(sid, id);
        onChanged?.();
        return true;
      } catch (e) {
        setError(mensagemErroCadastro(e, "Não foi possível concluir a ação."));
        return false;
      } finally {
        setPending(null);
      }
    },
    [storeId, osId, onChanged],
  );

  const entregar = useCallback(
    // A2-001 · F13: a recusa da guarda (saldo, autorização) chega legível em produção.
    (input: RegistrarEntregaInputV3) =>
      run("entrega", async (sid, id) => {
        const r = await registrarEntregaV3ComResultado(sid, id, input);
        if (!r.ok) throw new Error(r.mensagem);
        if (r.aviso) setAviso(r.aviso);
      }),
    [run],
  );
  const abrirRetorno = useCallback((motivo: string) => run("retorno", async (sid, id) => valorOuErroV3(await abrirRetornoV3ComResultado(sid, id, { motivo }))), [run]);
  const finalizarRetorno = useCallback(
    (retornoId: string, observacao?: string) => run("finalizar", async (sid, id) => valorOuErroV3(await finalizarRetornoV3ComResultado(sid, id, retornoId, { observacao }))),
    [run],
  );
  const salvarAssinaturaRetirada = useCallback(
    (dataUrl: string, por?: string) => run("assinatura", async (sid, id) => valorOuErroV3(await salvarAssinaturaRetiradaV3ComResultado(sid, id, dataUrl, por))),
    [run],
  );

  return { pending, error, aviso, entregar, abrirRetorno, finalizarRetorno, salvarAssinaturaRetirada };
}
