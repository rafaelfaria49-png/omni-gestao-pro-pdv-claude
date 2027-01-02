"use client";

import { ArrowUpRight, Package, Plug, Tags } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { useSession } from "next-auth/react";
import { cn } from "@/lib/utils";
import { useLojaAtiva } from "@/lib/loja-ativa";
import { useMarketplaceConnections } from "@/components/marketplace/use-marketplace-connections";
import { MarketplaceConnectionsReal } from "@/components/marketplace/MarketplaceConnectionsReal";
import { MarketplaceCatalogReal } from "@/components/marketplace/MarketplaceCatalogReal";
import { MarketplaceAnnouncementsPanel } from "@/components/marketplace/MarketplaceAnnouncementsPanel";
import { MercadoLivreCommercial } from "@/components/marketplace/MercadoLivreCommercial";
import { MercadoLivreOperations } from "@/components/marketplace/MercadoLivreOperations";

/* ---------- Helpers ---------- */
function SectionHeader({
  icon: Icon,
  title,
  subtitle,
  action,
}: {
  icon: any;
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3 mb-4">
      <div className="flex items-start gap-3">
        <div className="grid h-10 w-10 place-items-center rounded-xl bg-primary/10 text-primary">
          <Icon className="h-5 w-5" />
        </div>
        <div>
          <h2 className="font-display text-xl font-bold tracking-tight">{title}</h2>
          {subtitle && <p className="text-sm text-muted-foreground">{subtitle}</p>}
        </div>
      </div>
      {action}
    </div>
  );
}

export default function MarketplaceLayout() {
  const { data: session } = useSession();
  const { lojaAtivaId } = useLojaAtiva();
  const mpHub = useMarketplaceConnections(lojaAtivaId);

  const [catalog, setCatalog] = useState<{ storeId: string | null; count: number } | null>(null);
  const catalogProductCount = catalog && catalog.storeId === lojaAtivaId ? catalog.count : null;
  const setCatalogProductCount = useCallback((count: number) => setCatalog({ storeId: lojaAtivaId, count }), [lojaAtivaId]);

  const summary = useMemo(
    () => [
      {
        label: "Conexões oficiais validadas",
        value: String(mpHub.connectedCount),
        delta: mpHub.connectedCount > 0 ? "Mercado Livre" : "Nenhuma conta validada",
        icon: Plug,
        tone: "text-primary",
      },
      {
        label: "Produtos ativos (cadastro)",
        value: catalogProductCount != null ? String(catalogProductCount) : "—",
        delta: "Catálogo da unidade",
        icon: Package,
        tone: "text-warning",
      },
    ],
    [mpHub.connectedCount, catalogProductCount],
  );

  return (
    <div className="flex min-h-screen w-full bg-background text-foreground">
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-border bg-background/80 px-4 sm:px-8 py-3 backdrop-blur-md">
          <div className="ml-auto flex items-center gap-3">
            <div className="flex items-center gap-2 rounded-full border border-border bg-card pr-3 pl-1 py-1">
              <div className="grid h-7 w-7 place-items-center rounded-full bg-primary/15 text-primary text-[10px] font-bold">
                {(() => {
                  const raw = (session?.user?.name || session?.user?.email || "?").trim();
                  const parts = raw.split(/\s+/).filter(Boolean);
                  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
                  return raw.slice(0, 2).toUpperCase() || "?";
                })()}
              </div>
              <span className="text-xs font-medium max-w-[10rem] truncate">
                {(session?.user?.name || session?.user?.email || "Conta").trim()}
              </span>
            </div>
          </div>
        </header>

        {/* Page header */}
        <div className="px-4 sm:px-8 pt-8 pb-4 animate-fade-in">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="min-w-0">
              <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight">Marketplace</h1>
              <p className="mt-2 text-sm sm:text-base text-muted-foreground max-w-3xl">
                Conecte sua conta Mercado Livre e consulte os anúncios da unidade selecionada.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <a
                href="#conexoes-marketplace"
                className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90 transition-colors shadow-[var(--shadow-glow)]"
              >
                <Plug className="h-4 w-4" /> Conexões da unidade
              </a>
              {lojaAtivaId && (
                <a
                  href="#comercial-mercado-livre"
                  className="inline-flex items-center rounded-xl border border-border px-4 py-2 text-sm font-medium text-primary hover:bg-muted transition-colors"
                >
                  Precificação e rascunhos do Mercado Livre
                </a>
              )}
            </div>
          </div>
        </div>

        <main className="flex-1 px-4 sm:px-8 pb-16 space-y-10">
          {/* ============ TOPO — Resumo ============ */}
          <section className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {summary.map((s) => {
              const Icon = s.icon;
              return (
                <div
                  key={s.label}
                  className="surface-card surface-card-hover relative overflow-hidden rounded-2xl border border-border bg-card/70 backdrop-blur-md p-5"
                >
                  <div className="absolute -top-10 -right-10 h-32 w-32 rounded-full bg-primary/10 blur-2xl" />
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-muted-foreground">{s.label}</span>
                    <div className={cn("grid h-8 w-8 place-items-center rounded-lg bg-muted/60", s.tone)}>
                      <Icon className="h-4 w-4" />
                    </div>
                  </div>
                  <div className="mt-3 font-display text-3xl font-bold tracking-tight">{s.value}</div>
                  <div className={cn("mt-1 inline-flex items-center gap-1 text-xs font-medium", s.tone)}>
                    <ArrowUpRight className="h-3 w-3" />
                    {s.delta}
                  </div>
                </div>
              );
            })}
          </section>

          {/* ============ Conexões (dados reais) ============ */}
          <section id="conexoes-marketplace" className="scroll-mt-20">
            <SectionHeader
              icon={Plug}
              title="Conexões de marketplace"
              subtitle="Autorize a leitura de anúncios na unidade selecionada"
            />
            <MarketplaceConnectionsReal key={lojaAtivaId} storeId={lojaAtivaId} hub={mpHub} />
          </section>

          {/* ============ Produtos (cadastro real + vínculos simulados) ============ */}
          <section>
            <SectionHeader
              icon={Package}
              title="Catálogo e publicação simulada"
              subtitle="Produtos do cadastro (estoque) por unidade — exportação e sync gravam MarketplaceProductLink e MarketplaceSyncLog"
            />
            <MarketplaceCatalogReal
              key={lojaAtivaId}
              storeId={lojaAtivaId}
              connections={mpHub.connections}
              onProductCount={setCatalogProductCount}
              onCatalogActivity={() => mpHub.refetch()}
            />
          </section>

          {/* ============ Anúncios por canal (Fase 3) ============ */}
          <section>
            <SectionHeader
              icon={Tags}
              title="Anúncios simulados por canal"
              subtitle="Histórico local de demonstração"
            />
            <MarketplaceAnnouncementsPanel
              key={lojaAtivaId}
              storeId={lojaAtivaId}
              connections={mpHub.connections}
              onActivity={() => mpHub.refetch()}
            />
          </section>

          {lojaAtivaId && <MercadoLivreCommercial key={lojaAtivaId} storeId={lojaAtivaId} />}
          {lojaAtivaId && <MercadoLivreOperations key={lojaAtivaId} storeId={lojaAtivaId} />}
        </main>
      </div>
    </div>
  );
}
