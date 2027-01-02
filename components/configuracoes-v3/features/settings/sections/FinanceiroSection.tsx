"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { SectionHeader } from "../components/SectionHeader";
import { SettingsCard } from "../components/SettingsCard";
import { SettingsCardSkeleton } from "../components/SettingsCardSkeleton";
import { Wallet } from "lucide-react";
import { Input } from "@/components/configuracoes-v3/components/ui/input";
import { Label } from "@/components/configuracoes-v3/components/ui/label";
import { Button } from "@/components/configuracoes-v3/components/ui/button";
import { FINANCEIRO_HUB_PATH } from "@/lib/navigation/legacy-routes";
import { useLojaAtiva } from "@/lib/loja-ativa";
import {
  type CentroFinanceiroV3,
  defaultCentroFinanceiroV3,
  loadCentroFinanceiroV3ForStore,
  normalizeCentroV3,
  persistCentroFinanceiroV3ForStore,
} from "@/lib/centro-financeiro";
import { ASSISTEC_LOJA_HEADER } from "@/lib/assistec-headers";
import { useToast } from "@/components/configuracoes-v3/hooks/use-toast";
import { useSectionPending } from "../../../contexts/ConfiguracoesNavContext";

function FinanceiroSectionContent() {
  const { toast } = useToast();
  const { lojaAtivaId } = useLojaAtiva();

  const storeId = lojaAtivaId?.trim() ?? "";
  const noLoja = !storeId;

  const [hydrated, setHydrated] = useState(false);
  const [saving, setSaving] = useState(false);
  const [centroDraft, setCentroDraft] = useState<CentroFinanceiroV3>(() => defaultCentroFinanceiroV3());
  const [baselineJson, setBaselineJson] = useState("");

  useEffect(() => {
    let cancelled = false;
    if (!storeId) {
      const def = defaultCentroFinanceiroV3();
      setCentroDraft(def);
      setBaselineJson(JSON.stringify(def));
      setHydrated(true);
      return;
    }

    setHydrated(false);
    void (async () => {
      let loaded = loadCentroFinanceiroV3ForStore(storeId);
      try {
        const r = await fetch(`/api/stores/${encodeURIComponent(storeId)}/settings`, {
          credentials: "include",
          cache: "no-store",
          headers: { [ASSISTEC_LOJA_HEADER]: storeId },
        });
        const j = (await r.json().catch(() => null)) as { settings?: { cardFees?: unknown } | null } | null;
        const cf = j?.settings?.cardFees;
        if (cf && typeof cf === "object") {
          loaded = normalizeCentroV3({ ...loaded, ...(cf as Record<string, unknown>) });
        }
      } catch {
        /* mantém local */
      }
      if (cancelled) return;
      const n = normalizeCentroV3(loaded);
      setCentroDraft(n);
      setBaselineJson(JSON.stringify(n));
      setHydrated(true);
    })();

    return () => {
      cancelled = true;
    };
  }, [storeId]);

  const maquininhasAtivas = useMemo(
    () => centroDraft.maquininhas.filter((m) => m.ativo).length,
    [centroDraft.maquininhas],
  );

  const dirty = useMemo(() => {
    if (!hydrated) return false;
    try {
      return JSON.stringify(normalizeCentroV3(centroDraft)) !== baselineJson;
    } catch {
      return true;
    }
  }, [hydrated, centroDraft, baselineJson]);
  useSectionPending("financeiro", dirty, saving);

  const handleCancel = () => {
    try {
      setCentroDraft(normalizeCentroV3(JSON.parse(baselineJson)));
    } catch {
      setCentroDraft(defaultCentroFinanceiroV3());
    }
  };

  const salvarCentro = useCallback(async () => {
    if (!storeId) {
      toast({
        title: "Nenhuma unidade ativa",
        description: "Defina a unidade ativa na seção Lojas e tente novamente.",
        variant: "destructive",
      });
      return;
    }

    setSaving(true);
    try {
      const normalized = normalizeCentroV3(centroDraft);
      setCentroDraft(normalized);
      persistCentroFinanceiroV3ForStore(storeId, normalized);
      const res = await fetch(`/api/stores/${encodeURIComponent(storeId)}/settings`, {
        method: "PUT",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          [ASSISTEC_LOJA_HEADER]: storeId,
        },
        body: JSON.stringify({ cardFees: normalized }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || `Falha ao salvar (HTTP ${res.status})`);
      }
      setBaselineJson(JSON.stringify(normalized));
      toast({ title: "Financeiro salvo", description: "A meta da unidade foi atualizada." });
    } catch (e) {
      toast({
        title: "Não foi possível salvar",
        description: e instanceof Error ? e.message : "Erro inesperado",
        variant: "destructive",
      });
    } finally {
      setSaving(false);
    }
  }, [centroDraft, storeId, toast]);

  const busy = !hydrated || saving;
  const controlsDisabled = busy || noLoja;

  return (
    <div className="space-y-6">
      <SectionHeader
        icon={<Wallet className="h-5 w-5" />}
        title="Financeiro"
        description="Meta de faturamento da unidade e atalhos para o módulo Financeiro."
      />

      {noLoja ? (
        <p className="rounded-lg border border-dashed border-border bg-muted/30 px-4 py-3 text-sm text-muted-foreground">
          Nenhuma unidade ativa. Abra a seção <span className="font-medium text-foreground">Lojas</span> e selecione
          uma unidade para ver e salvar a meta.
        </p>
      ) : null}

      {!hydrated ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <SettingsCardSkeleton rows={4} />
          <SettingsCardSkeleton rows={3} />
        </div>
      ) : (
      <>
      <div className="grid gap-6 lg:grid-cols-2">
        <SettingsCard
          title="Meta de faturamento"
          description="Vale só para a unidade ativa. O andamento aparece em Financeiro, na Visão Geral."
        >
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="fin-meta-fat">Meta de faturamento por mês (R$)</Label>
              <Input
                id="fin-meta-fat"
                type="number"
                min={0}
                step={0.01}
                value={centroDraft.metaFaturamento}
                onChange={(e) =>
                  setCentroDraft((d) => ({
                    ...d,
                    metaFaturamento: Math.max(0, parseFloat(e.target.value) || 0),
                  }))
                }
                disabled={controlsDisabled}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="fin-meta-obs">Anotações da meta</Label>
              <Input
                id="fin-meta-obs"
                value={centroDraft.metaObservacao}
                onChange={(e) => setCentroDraft((d) => ({ ...d, metaObservacao: e.target.value }))}
                placeholder="Ex.: trimestre, campanha, observação interna"
                disabled={controlsDisabled}
              />
            </div>
            <div className="flex items-center justify-between rounded-lg border border-border bg-card-muted px-4 py-3">
              <div>
                <Label>Maquininhas ativas no PDV</Label>
                <p className="text-xs text-muted-foreground">
                  Só para consulta: ainda não há tela para cadastrar maquininhas e taxas.
                </p>
              </div>
              <span className="text-sm font-semibold tabular-nums text-foreground">{maquininhasAtivas}</span>
            </div>
          </div>
        </SettingsCard>

        <SettingsCard title="Contas a pagar e a receber" description="Os valores e os lançamentos ficam no módulo Financeiro.">
          <div className="flex flex-col gap-2">
            <Button variant="outline" className="w-full" asChild>
              <Link href={FINANCEIRO_HUB_PATH}>Abrir módulo Financeiro</Link>
            </Button>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <Button variant="ghost" size="sm" className="w-full text-xs" asChild>
                <Link href="/dashboard/financeiro/contas-a-receber">Contas a receber</Link>
              </Button>
              <Button variant="ghost" size="sm" className="w-full text-xs" asChild>
                <Link href="/dashboard/financeiro/contas-a-pagar">Contas a pagar</Link>
              </Button>
            </div>
          </div>
        </SettingsCard>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="ghost" onClick={handleCancel} disabled={saving || noLoja || !dirty}>
          Cancelar
        </Button>
        <Button type="button" onClick={() => void salvarCentro()} disabled={controlsDisabled || !dirty}>
          {saving ? "Salvando…" : "Salvar alterações"}
        </Button>
      </div>
      </>
      )}
    </div>
  );
}

export function FinanceiroSection() {
  return <FinanceiroSectionContent />;
}
