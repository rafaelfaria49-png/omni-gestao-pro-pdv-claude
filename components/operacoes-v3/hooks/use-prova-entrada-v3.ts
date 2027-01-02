"use client";

// ============================================================================
// Operações V3 — SPRINT_3E.1 · estado client da Prova de Entrada
// Envolve as actions side-effect-free com pending/erro. onSuccess recarrega a OS.
// ============================================================================

import { useCallback, useState } from "react";
import type { OrdemServico } from "@/types/os";
import {
  adicionarFotoEntradaV3,
  removerFotoEntradaV3,
  salvarAcessoriosEntradaV3,
  salvarAssinaturaClienteV3,
  salvarIdentificacaoV3,
  salvarProvaEntradaV3,
  type AdicionarFotoEntradaInputV3,
} from "@/lib/operacoes-v3/prova-entrada-actions";
import type { AcessorioEntradaV3, AvariaV3 } from "@/lib/operacoes-v3/prova-entrada-model";
import type { PatchTocadoCredenciais, PatchTocadoIdentificacao } from "@/lib/operacoes-v4/entrada-form";
import { mensagemErroCadastro } from "@/lib/cadastros/nome-cadastro";

export type ProvaAcaoV3 = "avarias" | "credenciais" | "acessorios" | "foto" | "removerFoto" | "identificacao" | "assinatura";

export interface ProvaEntradaV3Actions {
  pending: ProvaAcaoV3 | null;
  error: string | null;
  /** `vistas`: as avarias que estavam na tela, para o servidor recusar se outra pessoa mudou no meio. */
  salvarAvarias: (avarias: AvariaV3[], vistas: AvariaV3[]) => Promise<boolean>;
  /** Só o que mudou, com o que foi apagado de propósito em `limpar`. */
  salvarCredenciais: (mudou: PatchTocadoCredenciais) => Promise<boolean>;
  salvarAcessorios: (acessorios: AcessorioEntradaV3[], vistos: AcessorioEntradaV3[]) => Promise<boolean>;
  adicionarFoto: (input: AdicionarFotoEntradaInputV3) => Promise<boolean>;
  removerFoto: (fotoId: string) => Promise<boolean>;
  salvarIdentificacao: (mudou: PatchTocadoIdentificacao) => Promise<boolean>;
  salvarAssinaturaCliente: (dataUrl: string, por?: string) => Promise<boolean>;
}

export function useProvaEntradaV3(
  storeId: string | null,
  osId: string | null,
  onSuccess?: (os: OrdemServico) => void,
): ProvaEntradaV3Actions {
  const [pending, setPending] = useState<ProvaAcaoV3 | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(
    async (acao: ProvaAcaoV3, fn: (sid: string, id: string) => Promise<OrdemServico>) => {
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

  const salvarAvarias = useCallback(
    (avarias: AvariaV3[], vistas: AvariaV3[]) =>
      run("avarias", (sid, id) => salvarProvaEntradaV3(sid, id, { estadoFisico: [], avarias, credenciais: {} }, undefined, { avarias: vistas }, ["avarias"])),
    [run],
  );
  const salvarCredenciais = useCallback(
    ({ valores, limpar, esperados }: PatchTocadoCredenciais) =>
      run("credenciais", (sid, id) => salvarProvaEntradaV3(sid, id, { estadoFisico: [], avarias: [], credenciais: valores }, limpar, { credenciais: esperados }, ["credenciais"])),
    [run],
  );
  const salvarAcessorios = useCallback(
    (acessorios: AcessorioEntradaV3[], vistos: AcessorioEntradaV3[]) => run("acessorios", (sid, id) => salvarAcessoriosEntradaV3(sid, id, acessorios, vistos)),
    [run],
  );
  const adicionarFoto = useCallback((input: AdicionarFotoEntradaInputV3) => run("foto", (sid, id) => adicionarFotoEntradaV3(sid, id, input)), [run]);
  const removerFoto = useCallback((fotoId: string) => run("removerFoto", (sid, id) => removerFotoEntradaV3(sid, id, fotoId)), [run]);
  const salvarIdentificacao = useCallback(
    ({ valores, limpar, esperados }: PatchTocadoIdentificacao) => run("identificacao", (sid, id) => salvarIdentificacaoV3(sid, id, valores, limpar, esperados)),
    [run],
  );
  const salvarAssinaturaCliente = useCallback((dataUrl: string, por?: string) => run("assinatura", (sid, id) => salvarAssinaturaClienteV3(sid, id, dataUrl, por)), [run]);

  return { pending, error, salvarAvarias, salvarCredenciais, salvarAcessorios, adicionarFoto, removerFoto, salvarIdentificacao, salvarAssinaturaCliente };
}
