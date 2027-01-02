"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { SupervisorGateDialog } from "@/components/dashboard/caixa/supervisor-gate-dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { MOTIVO_MIN_CARACTERES, motivoEstornoValido } from "@/lib/caixa/conferencia-acoes";
import { ACAO_CAIXA_SESSAO_COMPARTILHADA_V3, recursoSessaoCaixaV3 } from "@/lib/operacoes-v3/caixa-sessao-autorizacao-model";
import type { RecebimentoOSV3 } from "@/lib/operacoes-v3/os-abas-model";
import { formatBRL } from "../lib/format";

/**
 * Confirmação do "Estornar último recebimento" da OS: mostra o que já entrou, exige motivo e a
 * senha do supervisor (mesmo padrão do estorno na Conferência de Caixa). A janela só fecha
 * depois que o servidor confirma; a recusa aparece aqui mesmo.
 */
export function EstornoRecebimentoV3({ open, onOpenChange, storeId, osId, ultimo, recebimentos, estornando, erro, sessaoDeOutro, onConfirmar }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  storeId: string | null;
  osId: string;
  /** Valor exato do último recebimento; ausente quando o histórico não permite identificá-lo. */
  ultimo?: number;
  recebimentos: RecebimentoOSV3[];
  estornando: boolean;
  /** Última recusa do servidor; só aparece depois de uma tentativa nesta janela. */
  erro: string | null;
  /** Estorno no caixa de outra pessoa: a senha libera também o uso desse caixa. */
  sessaoDeOutro?: string;
  onConfirmar: (motivo: string) => Promise<boolean>;
}) {
  const [motivo, setMotivo] = useState("");
  const [falhou, setFalhou] = useState(false);

  useEffect(() => {
    setMotivo("");
    setFalhou(false);
  }, [open, osId]);

  const executar = async (supervisor: string) => {
    if (estornando) return;
    setFalhou(false);
    setFalhou(!(await onConfirmar(`${motivo.trim()} [autorizado por ${supervisor}]`)));
  };

  return (
    <SupervisorGateDialog
      open={open}
      onOpenChange={(next) => {
        if (next || !estornando) onOpenChange(next);
      }}
      onAuthorized={(admin) => void executar(admin?.name?.trim() || "Supervisor")}
      title="Estornar o último recebimento?"
      description="Só o último recebimento lançado é desfeito. O valor volta a ficar em aberto na O.S. e sai do caixa."
      scope={sessaoDeOutro ? { action: ACAO_CAIXA_SESSAO_COMPARTILHADA_V3, resource: recursoSessaoCaixaV3(storeId ?? "", sessaoDeOutro) } : { action: "estorno_recebimento", resource: osId }}
      storeId={storeId ?? undefined}
      canSubmit={motivoEstornoValido(motivo) && !estornando}
      confirmLabel="Autorizar e estornar"
      closeOnAuthorized={false}
      contentClassName="z-[80]"
    >
      <div className="min-w-0 space-y-1 rounded-md bg-secondary px-3 py-2">
        {ultimo ? (
          <div className="flex min-w-0 items-baseline justify-between gap-3 text-sm font-semibold text-foreground">
            <span className="min-w-0 break-words">Valor a estornar</span>
            <span className="shrink-0 text-base tabular-nums">{formatBRL(ultimo)}</span>
          </div>
        ) : null}
        <p className="text-[11px] text-muted-foreground">Recebido nesta O.S.</p>
        {recebimentos.map((r) => (
          <div key={r.id} className="flex min-w-0 items-baseline justify-between gap-3 text-sm text-muted-foreground">
            <span className="min-w-0 break-words">{r.label}</span>
            <span className="shrink-0 tabular-nums">{formatBRL(r.valor)}</span>
          </div>
        ))}
        <p className="text-[11px] text-muted-foreground">Pix ou cartão precisa ser devolvido também no banco ou na maquininha.</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="estorno-os-motivo" className="text-sm">Motivo do estorno</Label>
        <Textarea
          id="estorno-os-motivo"
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
          placeholder="Ex.: lancei Pix, mas o cliente não pagou"
          rows={2}
          className="resize-none"
        />
        <p className="text-[11px] text-muted-foreground">Obrigatório, mínimo de {MOTIVO_MIN_CARACTERES} caracteres.</p>
        {falhou ? <p role="alert" className="text-xs text-destructive">{erro || "Não foi possível estornar o recebimento."}</p> : null}
        {estornando ? (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> Estornando…
          </p>
        ) : null}
      </div>
    </SupervisorGateDialog>
  );
}
