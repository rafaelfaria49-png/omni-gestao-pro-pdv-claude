"use client";

// ============================================================================
// Configurações V3 — C4 · BE-07 · Seção Real de Ordens de Serviço
// ----------------------------------------------------------------------------
// Centraliza as configurações reais de OS no HUB de Configurações (nunca numa
// aba estática dentro de Operações), consumindo exclusivamente os catálogos
// canônicos oficiais da unidade:
//   • Marcas A–Z e visibilidade na loja   (`/api/catalogo/compat/marcas`)
//   • Cores oficiais + próprias da loja   (`/api/catalogo/compat/cores`)
//   • Catálogo real de serviços           (`/api/ops/servicos`)
//   • Biblioteca vigente + 19 propostas CDC pendentes de revisão jurídica
//     (`GARANTIA_PROPOSTAS_CDC_19_V3`)
// ============================================================================

import { useEffect, useState } from "react";
import { Check, Loader2, Palette, Plus, ShieldCheck, Smartphone, Wrench } from "lucide-react";
import { useLojaAtiva } from "@/lib/loja-ativa";
import { GARANTIA_PROPOSTAS_CDC_19_V3 } from "@/lib/operacoes-v3/garantia-propostas-cdc";
import { GARANTIA_CATALOGO_V3 } from "@/lib/operacoes-v3/garantia-textos";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface MarcaItem {
  key: string;
  nome: string;
  modelos: number;
  visivel: boolean;
}

interface CorItem {
  key: string;
  label: string;
  ativo: boolean;
  origem: "padrao" | "loja";
}

interface ServicoItem {
  id: string;
  nome: string;
  categoria: string;
  preco: number;
  garantia: number;
}

export function OrdensServicoSection() {
  const { lojaAtivaId } = useLojaAtiva();
  const storeId = (lojaAtivaId ?? "").trim();

  const [loading, setLoading] = useState(false);
  const [marcas, setMarcas] = useState<MarcaItem[]>([]);
  const [cores, setCores] = useState<CorItem[]>([]);
  const [servicos, setServicos] = useState<ServicoItem[]>([]);
  const [novaCor, setNovaCor] = useState("");
  const [salvandoCor, setSalvandoCor] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [propostaSelecionada, setPropostaSelecionada] = useState(GARANTIA_PROPOSTAS_CDC_19_V3[0]!.id);

  useEffect(() => {
    if (!storeId) return;
    let ativo = true;
    setLoading(true);
    const qs = `?storeId=${encodeURIComponent(storeId)}`;
    void Promise.allSettled([
      fetch(`/api/catalogo/compat/marcas${qs}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
      fetch(`/api/catalogo/compat/cores${qs}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
      fetch(`/api/ops/servicos${qs}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
    ]).then(([mRes, cRes, sRes]) => {
      if (!ativo) return;
      if (mRes.status === "fulfilled" && Array.isArray(mRes.value?.marcas)) {
        setMarcas(mRes.value.marcas as MarcaItem[]);
      }
      if (cRes.status === "fulfilled" && Array.isArray(cRes.value?.cores)) {
        setCores(cRes.value.cores as CorItem[]);
      }
      if (sRes.status === "fulfilled" && Array.isArray(sRes.value?.items)) {
        setServicos(sRes.value.items as ServicoItem[]);
      }
      setLoading(false);
    });
    return () => {
      ativo = false;
    };
  }, [storeId]);

  const cadastrarCor = async () => {
    if (!storeId || !novaCor.trim() || salvandoCor) return;
    setSalvandoCor(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/catalogo/compat/cores?storeId=${encodeURIComponent(storeId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: novaCor.trim() }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setMsg(data?.error || "Não foi possível adicionar a cor.");
        return;
      }
      setCores((prev) => [
        ...prev,
        { key: novaCor.trim().toLowerCase(), label: novaCor.trim(), ativo: true, origem: "loja" },
      ]);
      setNovaCor("");
      setMsg("Cor cadastrada no catálogo canônico da unidade.");
    } finally {
      setSalvandoCor(false);
    }
  };

  const proposta =
    GARANTIA_PROPOSTAS_CDC_19_V3.find((p) => p.id === propostaSelecionada) ?? GARANTIA_PROPOSTAS_CDC_19_V3[0]!;

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-foreground">Ordens de Serviço · Catálogos e Garantias</h2>
        <p className="text-sm text-muted-foreground">
          Gerencie os cadastros canônicos utilizados na abertura, edição e impressão de Ordens de Serviço desta unidade.
        </p>
      </div>

      {msg ? (
        <p role="status" className="rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-xs text-foreground">
          {msg}
        </p>
      ) : null}

      {loading ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Carregando catálogos canônicos da loja…
        </p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-3">
          {/* Card 1: Marcas & Modelos */}
          <div className="rounded-xl border border-border bg-card p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Smartphone className="h-4 w-4 text-primary" />
              Marcas e modelos de aparelhos
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Catálogo oficial compartilhado com Nova OS, Edição Completa e compatibilidade de acessórios.
            </p>
            <p className="mt-3 text-2xl font-bold tabular-nums text-foreground">
              {marcas.filter((m) => m.visivel !== false).length}
              <span className="ml-1 text-xs font-normal text-muted-foreground">marcas ativas na unidade</span>
            </p>
            <div className="mt-2 flex flex-wrap gap-1">
              {marcas
                .filter((m) => m.visivel !== false)
                .slice(0, 8)
                .map((m) => (
                  <span key={m.key} className="rounded-md bg-muted px-2 py-0.5 text-[11px] text-foreground">
                    {m.nome}
                  </span>
                ))}
            </div>
          </div>

          {/* Card 2: Cores */}
          <div className="rounded-xl border border-border bg-card p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Palette className="h-4 w-4 text-primary" />
              Cores oficiais da loja
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {cores.filter((c) => c.ativo !== false).length} cor(es) ativa(s) disponíveis no autocomplete de aparelhos.
            </p>
            <div className="mt-3 flex gap-2">
              <Input
                value={novaCor}
                onChange={(e) => setNovaCor(e.target.value)}
                placeholder="Nova cor (ex.: Titânio Deserto)"
                className="h-8 text-xs"
              />
              <Button
                type="button"
                size="sm"
                disabled={!storeId || !novaCor.trim() || salvandoCor}
                onClick={() => void cadastrarCor()}
              >
                {salvandoCor ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                Incluir
              </Button>
            </div>
            <div className="mt-2 flex flex-wrap gap-1">
              {cores
                .filter((c) => c.ativo !== false)
                .slice(0, 10)
                .map((c) => (
                  <span key={c.key} className="rounded-md bg-muted px-2 py-0.5 text-[11px] text-foreground">
                    {c.label}
                  </span>
                ))}
            </div>
          </div>

          {/* Card 3: Serviços */}
          <div className="rounded-xl border border-border bg-card p-4">
            <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Wrench className="h-4 w-4 text-primary" />
              Catálogo real de serviços
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              Serviços ativos prontos para preenchimento assistido na Nova OS e Orçamentos.
            </p>
            <p className="mt-3 text-2xl font-bold tabular-nums text-foreground">
              {servicos.length}
              <span className="ml-1 text-xs font-normal text-muted-foreground">serviço(s) disponível(is)</span>
            </p>
            <p className="mt-2 text-[11px] text-muted-foreground">
              Manutenção completa de preços, tempos e termos em <strong>Cadastros › Serviços</strong>.
            </p>
          </div>
        </div>
      )}

      {/* Biblioteca de Garantias + Revisão Jurídica das 19 Propostas CDC */}
      <div className="space-y-3 rounded-xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-primary" />
            <h3 className="text-sm font-semibold text-foreground">
              Modelos de Garantia ({GARANTIA_CATALOGO_V3.length} vigentes · {GARANTIA_PROPOSTAS_CDC_19_V3.length} propostas CDC em revisão)
            </h3>
          </div>
          <span className="rounded-full border border-warning/40 bg-warning/10 px-2.5 py-0.5 text-[11px] font-medium text-warning">
            Propostas CDC aguardando revisão jurídica (produção intacta)
          </span>
        </div>

        <p className="text-xs text-muted-foreground">
          Os termos vigentes em produção permanecem inalterados. Abaixo estão os 19 modelos profissionais estruturados em 10 seções (CDC arts. 20, 24, 26 e 50) preparados para homologação jurídica antes de ativação por loja.
        </p>

        <div className="grid gap-4 lg:grid-cols-[260px_1fr]">
          <div className="max-h-72 space-y-1 overflow-y-auto rounded-lg border border-border bg-muted/20 p-1.5">
            {GARANTIA_PROPOSTAS_CDC_19_V3.map((p) => {
              const sel = p.id === proposta.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPropostaSelecionada(p.id)}
                  className={`flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs transition-colors ${
                    sel ? "bg-primary text-primary-foreground font-medium" : "text-foreground hover:bg-muted"
                  }`}
                >
                  <span className="truncate">{p.titulo}</span>
                  {sel ? <Check className="h-3.5 w-3.5 shrink-0" /> : null}
                </button>
              );
            })}
          </div>

          <div className="space-y-2 rounded-lg border border-border bg-background p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2">
              <p className="text-sm font-semibold text-foreground">{proposta.titulo}</p>
              <span className="rounded bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">
                Legal: {proposta.prazoLegalDias}d · Adicional: {proposta.prazoContratualAdicionalDias}d
              </span>
            </div>
            <p><strong>Escopo:</strong> {proposta.secoes.escopoPecaEServico}</p>
            <p><strong>Prazo legal e contratual:</strong> {proposta.secoes.prazoLegalEContratual}</p>
            <p><strong>Início e vigência:</strong> {proposta.secoes.inicioEVigencia}</p>
            <div>
              <strong>O que cobre:</strong>
              <ul className="mt-0.5 list-disc pl-4 text-muted-foreground">
                {proposta.secoes.oQueCobre.map((c) => <li key={c}>{c}</li>)}
              </ul>
            </div>
            <div>
              <strong>Exclusões sujeitas a nexo causal técnico:</strong>
              <ul className="mt-0.5 list-disc pl-4 text-muted-foreground">
                {proposta.secoes.naoCobertoComNexoCausal.map((n) => <li key={n}>{n}</li>)}
              </ul>
            </div>
            <p><strong>Limites específicos:</strong> {proposta.secoes.limitesEspecificos}</p>
            <p><strong>Procedimento:</strong> {proposta.secoes.procedimentoAtendimento}</p>
            <p className="rounded bg-muted/40 p-2 text-[11px] text-muted-foreground">
              {proposta.secoes.preservacaoDireitosCdc}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
