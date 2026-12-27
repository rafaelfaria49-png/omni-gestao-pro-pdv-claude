"use client";

import { useMemo, useState } from "react";
import { ChevronRight, History, Phone, Search, User } from "lucide-react";
import { cn } from "@/lib/utils";
import { statusV3FromOS } from "@/lib/operacoes-v3/status-machine";
import { lerPagamentoV3 } from "@/lib/operacoes-v3/payment-model";
import type { OrdemServico } from "@/types/os";
import { SectionShellV3 } from "../components/SectionShellV3";
import { StatusBadgeV3 } from "../components/StatusBadgeV3";
import { EmptyStateV3 } from "../components/EmptyStateV3";
import { LoadingBlockV3, NoStoreBlockV3 } from "../components/ScreenStateV3";
import { useOperacoesV3 } from "../context/OperacoesV3Context";
import { SCREEN_COPY } from "../data/screen-copy";
import { formatBRL, formatData } from "../lib/format";
import { agruparPorCliente, matchOrdem, orcamentoStatusDe, orcamentoTotal } from "../lib/os-derive";

const inputCls =
  "w-full rounded-lg border border-border bg-background px-3 py-2 pl-9 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40";

function resumoFinanceiroCliente(ordens: OrdemServico[]) {
  let orcado = 0;
  let contratado = 0;
  let recebido = 0;
  for (const os of ordens) {
    const st = statusV3FromOS(os);
    if (st === "cancelada") continue;
    const total = orcamentoTotal(os);
    const pg = lerPagamentoV3(os);
    recebido += Math.max(0, pg.recebido);
    const aprovada =
      orcamentoStatusDe(os) === "aprovado" ||
      st === "aprovado" ||
      st === "em_execucao" ||
      st === "aguardando_peca" ||
      st === "pronta" ||
      st === "entregue" ||
      pg.recebido > 0;
    if (aprovada) contratado += total;
    else orcado += total;
  }
  return { orcado, contratado, recebido };
}

export function HistoricoClientesV3() {
  const { ordens, loading, primeiraCarga, storeId, openOS } = useOperacoesV3();
  const [q, setQ] = useState("");

  const grupos = useMemo(() => {
    const filtradas = q.trim() ? ordens.filter((o) => matchOrdem(o, q)) : ordens;
    return agruparPorCliente(filtradas);
  }, [ordens, q]);

  if (!storeId) {
    return (
      <SectionShellV3 titulo={SCREEN_COPY.historico.titulo} subtitulo={SCREEN_COPY.historico.subtitulo}>
        <NoStoreBlockV3 />
      </SectionShellV3>
    );
  }

  return (
    <SectionShellV3 titulo={SCREEN_COPY.historico.titulo} subtitulo={SCREEN_COPY.historico.subtitulo}>
      <div className="mb-4">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input
            className={inputCls}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Buscar cliente, telefone, aparelho ou OS…"
          />
        </div>
      </div>

      {primeiraCarga && loading ? (
        <LoadingBlockV3 />
      ) : grupos.length === 0 ? (
        <EmptyStateV3
          icon={<History className="h-8 w-8" />}
          titulo={q.trim() ? "Nenhum resultado" : "Sem histórico ainda"}
          descricao={q.trim() ? "Tente outro termo de busca." : "O histórico por cliente aparece conforme as OS são criadas."}
        />
      ) : (
        <div className="space-y-3">
          {grupos.map((g) => {
            const fin = resumoFinanceiroCliente(g.ordens);
            return (
            <div key={g.clienteId} className="rounded-xl border border-border bg-card p-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                    <User className="h-4 w-4" aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-foreground">{g.clienteNome}</p>
                    {g.telefone ? (
                      <p className="flex items-center gap-1 text-xs text-muted-foreground">
                        <Phone className="h-3 w-3" aria-hidden /> {g.telefone}
                      </p>
                    ) : null}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-right">
                  <div>
                    <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Ordens</p>
                    <p className="text-xs font-semibold tabular-nums text-foreground">{g.ordens.length} OS</p>
                  </div>
                  {fin.orcado > 0 ? (
                    <div>
                      <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Orçado</p>
                      <p className="text-xs font-semibold tabular-nums text-muted-foreground">{formatBRL(fin.orcado)}</p>
                    </div>
                  ) : null}
                  <div>
                    <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Contratado</p>
                    <p className="text-xs font-semibold tabular-nums text-foreground">{formatBRL(fin.contratado)}</p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase tracking-wide text-muted-foreground">Recebido (Caixa)</p>
                    <p className="text-xs font-semibold tabular-nums text-success">{formatBRL(fin.recebido)}</p>
                  </div>
                </div>
              </div>

              <ul className="mt-3 divide-y divide-border/60">
                {g.ordens.slice(0, 5).map((os) => {
                  const total = orcamentoTotal(os);
                  const rec = lerPagamentoV3(os).recebido;
                  return (
                  <li key={os.id}>
                    <button
                      type="button"
                      onClick={() => openOS(os.id)}
                      className="flex w-full items-center gap-2 py-2 text-left hover:bg-muted/30"
                    >
                      <span className="w-24 shrink-0 truncate text-xs font-medium text-foreground">{os.codigo}</span>
                      <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                        {[os.equipamento?.marca, os.equipamento?.modelo].filter(Boolean).join(" ") ||
                          os.equipamento?.tipo ||
                          "Equipamento"}
                      </span>
                      <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">{formatData(os.criadoEm)}</span>
                      <span className="shrink-0 text-right text-xs tabular-nums">
                        <span className="block font-medium text-foreground">{total > 0 ? formatBRL(total) : "—"}</span>
                        {rec > 0 ? (
                          <span className="block text-[10px] text-success">Rec. {formatBRL(rec)}</span>
                        ) : null}
                      </span>
                      <StatusBadgeV3 status={statusV3FromOS(os)} className="shrink-0" />
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                    </button>
                  </li>
                  );
                })}
              </ul>
              {g.ordens.length > 5 ? (
                <p className={cn("mt-1 text-center text-xs text-muted-foreground")}>+{g.ordens.length - 5} OS anteriores</p>
              ) : null}
            </div>
            );
          })}
        </div>
      )}
    </SectionShellV3>
  );
}
