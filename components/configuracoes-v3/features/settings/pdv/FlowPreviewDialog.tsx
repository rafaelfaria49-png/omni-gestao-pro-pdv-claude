"use client";

/** Esquema da disposição do PDV com as cores do tema ativo. */
import { Check, Info, X } from "lucide-react";
import { Button } from "@/components/configuracoes-v3/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/configuracoes-v3/components/ui/dialog";
import { flowById, type PdvFlowId } from "./pdv-station-model";
import { FlowGlyph } from "./pdv-station-visuals";

export function FlowPreviewDialog({
  flowId,
  onClose,
  restoreFocus,
  selected,
  inUse,
  disabled,
  onUse,
}: {
  flowId: PdvFlowId | null;
  onClose: () => void;
  restoreFocus: () => void;
  selected: boolean;
  inUse: boolean;
  disabled: boolean;
  onUse: (id: PdvFlowId) => void;
}) {
  const f = flowId ? flowById(flowId) : null;
  return (
    <Dialog open={flowId !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        className="cx-root flex max-h-[calc(100dvh-4rem)] w-[min(960px,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreFocus();
        }}
      >
        {f ? (
          <>
            <div className="border-b border-border px-6 pb-4 pr-12 pt-5">
              <DialogTitle className="text-base font-semibold">{f.name}</DialogTitle>
              <DialogDescription className="mt-1 text-sm">{f.description}</DialogDescription>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
              <div className="mx-auto max-w-[640px]">
                <FlowGlyph id={f.id} large />
              </div>
              <p className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-muted-foreground">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                Esquema da disposição da tela
              </p>
              <div className="mt-5 rounded-lg border border-border p-4">
                <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Quando usar</p>
                <p className="mt-1 text-sm text-foreground">{f.whenToUse}</p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-border px-6 py-3">
              <Button type="button" variant="ghost" className="cx-touch h-9 px-3 text-[0.8rem]" onClick={onClose}>
                <X className="h-4 w-4" aria-hidden />
                Fechar
              </Button>
              {selected ? (
                <span className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border px-3 text-[0.8rem] font-medium text-muted-foreground">
                  <Check className="h-4 w-4" aria-hidden />
                  {inUse ? "Em uso" : "Selecionado"}
                </span>
              ) : (
                <Button
                  type="button"
                  className="cx-touch h-9 bg-foreground px-4 text-[0.8rem] font-semibold text-background hover:bg-foreground/90"
                  onClick={() => onUse(f.id)}
                  disabled={disabled}
                >
                  Usar este layout
                </Button>
              )}
            </div>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
