"use client";

/**
 * Trocas e devoluções de produtos vendidos por peso (KG) — política POR UNIDADE.
 * Chave `printerConfig.pdvTrocasPeso` (ausente = permitido). Só proprietário/admin ou gerente
 * altera (`pdv.configTrocasPeso`); o servidor revalida no PUT e o banco recusa a gravação KG
 * quando a loja desativa (trigger F8 × KG).
 */
import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import type { TrocasPesoValue } from "@/lib/pdv/devolucao/trocas-peso-policy";
import { TROCAS_PESO_OPTIONS, type PdvFailure } from "./pdv-station-model";
import { BlockAlert, SectionHead, UndoButton } from "./pdv-station-controls";

export function TrocasPesoSection({
  value,
  saved,
  onChange,
  disabled,
  canEdit,
  pending,
  onUndo,
  failure,
}: {
  value: TrocasPesoValue;
  saved: TrocasPesoValue;
  onChange: (value: TrocasPesoValue) => void;
  disabled: boolean;
  canEdit: boolean;
  pending: boolean;
  onUndo: () => void;
  failure?: PdvFailure;
}) {
  return (
    <section id="pdv-trocas" className="cx-section" aria-labelledby="trocas-title" data-testid="pdv-trocas-peso-card">
      <SectionHead
        id="trocas"
        title="Trocas de produtos por peso"
        description="Se o F8 desta unidade aceita trocar ou devolver produtos vendidos por KG, inclusive parciais (até 3 casas) e em vendas com produtos por unidade."
        scope="unidade"
        pending={pending}
        extra={pending ? <UndoButton label="Trocas por peso" onClick={onUndo} disabled={disabled} /> : null}
      />
      <RadioGroupPrimitive.Root
        className="grid gap-1"
        value={value}
        onValueChange={(v) => {
          if (v === "enabled" || v === "disabled") onChange(v);
        }}
        aria-labelledby="trocas-title"
        disabled={disabled || !canEdit}
      >
        {TROCAS_PESO_OPTIONS.map((o) => (
          <RadioGroupPrimitive.Item
            key={o.id}
            value={o.id}
            className="cx-choice"
            data-testid={`pdv-trocas-peso-${o.id}`}
            aria-labelledby={`trocas-${o.id}-t`}
            aria-describedby={`trocas-${o.id}-d`}
          >
            <span className="cx-radio" aria-hidden />
            <span className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-medium text-foreground">
              <span id={`trocas-${o.id}-t`}>{o.title}</span>
              {o.id === "enabled" ? (
                <span className="rounded border border-border px-1.5 text-[11px] font-medium text-muted-foreground">Padrão</span>
              ) : null}
            </span>
            <span aria-hidden />
            <span id={`trocas-${o.id}-d`} className="text-xs leading-relaxed text-muted-foreground">
              {o.description}
            </span>
          </RadioGroupPrimitive.Item>
        ))}
      </RadioGroupPrimitive.Root>
      {!canEdit ? (
        <p className="mt-3 text-xs leading-relaxed text-muted-foreground" data-testid="pdv-trocas-peso-somente-leitura">
          Somente o proprietário ou um gerente pode alterar esta configuração. Hoje: {saved === "enabled" ? "permitidas" : "desativadas"}.
        </p>
      ) : value === "disabled" && saved === "enabled" ? (
        <p role="status" className="mt-3 rounded-lg border border-border bg-card px-3 py-2 text-xs leading-relaxed text-foreground">
          Ao salvar, o F8 desta unidade passa a recusar produtos por peso (inclusive parciais). Produtos por unidade continuam liberados.
        </p>
      ) : null}
      <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
        Não libera a venda por peso no caixa (liberação própria). A alteração vale para as próximas trocas e fica registrada na auditoria.
      </p>
      <BlockAlert failure={failure} />
    </section>
  );
}
