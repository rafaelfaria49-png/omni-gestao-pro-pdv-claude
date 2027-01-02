"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

const MIN = 5;

/** Motivo do cancelamento numa janela do sistema: a pergunta do navegador não abre no programa instalado. */
export function CancelarOSDialogV3({ open, codigo, cancelando, erro, onOpenChange, onConfirmar }: {
  open: boolean;
  codigo: string;
  cancelando: boolean;
  /** Recusa do servidor: a janela continua aberta com o motivo escrito. */
  erro: string | null;
  onOpenChange: (open: boolean) => void;
  onConfirmar: (motivo: string) => void;
}) {
  const [motivo, setMotivo] = useState("");
  useEffect(() => {
    if (open) setMotivo("");
  }, [open]);
  const pronto = motivo.trim().length >= MIN && !cancelando;

  return (
    <Dialog open={open} onOpenChange={(next) => (next || !cancelando ? onOpenChange(next) : undefined)}>
      <DialogContent className="z-[80] max-w-md border-border bg-card">
        <DialogHeader>
          <DialogTitle>Cancelar a {codigo}?</DialogTitle>
          <DialogDescription>A O.S. sai da fila e o motivo fica guardado no histórico.</DialogDescription>
        </DialogHeader>
        <div className="min-w-0 space-y-1.5">
          <Label htmlFor="cancelar-os-motivo">Motivo</Label>
          <Textarea id="cancelar-os-motivo" autoFocus rows={3} maxLength={300} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="O cliente desistiu do conserto" />
          <p className="text-xs text-muted-foreground">Pelo menos {MIN} letras.</p>
          {erro ? <p role="alert" className="text-sm text-destructive">{erro}</p> : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={cancelando} onClick={() => onOpenChange(false)}>
            Voltar
          </Button>
          <Button type="button" variant="destructive" disabled={!pronto} onClick={() => onConfirmar(motivo.trim())}>
            {cancelando ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null} Cancelar O.S.
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
