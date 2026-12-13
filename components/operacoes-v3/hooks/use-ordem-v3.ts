"use client";

// ============================================================================
// Operações V3 — Leitura de UMA OS por id (Server Action real, somente leitura)
// ----------------------------------------------------------------------------
// Usa `getOrdem` de @/app/actions/ordens (acessor de leitura nomeado pelo
// blueprint para o Workspace). Retorna null quando não encontrada. Nenhuma
// ação de escrita é importada.
// ============================================================================

import { useCallback, useEffect, useRef, useState } from "react";
import { getOrdem } from "@/app/actions/ordens";
import type { OrdemServico } from "@/types/os";

export interface OrdemV3State {
  ordem: OrdemServico | null;
  loading: boolean;
  error: string | null;
  /** Re-busca a OS atual (após uma ação real ter mudado o payload). */
  reload: () => void;
}

export function useOrdemV3(storeId: string | null, osId: string | null): OrdemV3State {
  // A2-001 · F14: a OS carregada fica presa à CHAVE (loja+id) que a pediu. Ao trocar de
  // seleção, a OS anterior deixa de ser exposta (nunca fica interativa enquanto a nova
  // carrega); um `reload` da MESMA OS mantém a atual na tela (sem piscar).
  const [carregada, setCarregada] = useState<{ chave: string; ordem: OrdemServico | null } | null>(null);
  const chaveAtual = `${(storeId ?? "").trim()}:${(osId ?? "").trim()}`;
  const ordem = carregada && carregada.chave === chaveAtual ? carregada.ordem : null;
  const [loading, setLoading] = useState(false);
  // O erro também fica preso à chave: o erro da OS anterior não aparece na nova seleção.
  const [erro, setErro] = useState<{ chave: string; mensagem: string } | null>(null);
  const error = erro && erro.chave === chaveAtual ? erro.mensagem : null;
  // Entre a troca de seleção e o efeito que dispara a busca, a nova OS ainda não tem resposta:
  // é "carregando" (nunca "OS não encontrada" por um render).
  const temSelecao = Boolean((storeId ?? "").trim() && (osId ?? "").trim());
  const aguardandoChave = temSelecao && carregada?.chave !== chaveAtual && erro?.chave !== chaveAtual;
  const [nonce, setNonce] = useState(0);
  const reqRef = useRef(0);

  useEffect(() => {
    const sid = (storeId ?? "").trim();
    const id = (osId ?? "").trim();
    if (!sid || !id) {
      setCarregada(null);
      setLoading(false);
      setErro(null);
      return;
    }
    const reqId = ++reqRef.current;
    setLoading(true);
    setErro(null);
    getOrdem(sid, id)
      .then((row) => {
        if (reqRef.current !== reqId) return;
        setCarregada({ chave: `${sid}:${id}`, ordem: (row ?? null) as OrdemServico | null });
        setLoading(false);
      })
      .catch((e) => {
        if (reqRef.current !== reqId) return;
        setErro({ chave: `${sid}:${id}`, mensagem: e instanceof Error ? e.message : "Falha ao carregar a OS." });
        setLoading(false);
      });
  }, [storeId, osId, nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);

  return { ordem, loading: loading || aguardandoChave, error, reload };
}
