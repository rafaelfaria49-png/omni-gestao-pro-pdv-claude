"use client";

/**
 * TABELA-TELAS-001 — Cadastros › Serviços › Preços de telas.
 * O servidor decide o que cada pessoa vê: quem não é dono nem gerente recebe só o preço final.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CalendarClock, ChevronRight, Eye, EyeOff, Plus, Ruler, Search } from "lucide-react";
import { listarTelas } from "@/app/actions/telas-precos";
import { Skeleton } from "@/components/ui/skeleton";
import { correspondeBuscaCadastro, ordenarPorNome, unirNomesCadastro } from "@/lib/cadastros/nome-cadastro";
import { dinheiroCurto, QUALIDADES_TELA } from "@/lib/cadastros/telas/regra";
import type { TelaModeloDTO, TelasPainelDTO } from "@/lib/cadastros/telas/servico";
import { cn } from "@/lib/utils";
import { Botao, CAMPO } from "./campos";
import { RegraTelas } from "./RegraTelas";
import { AlterarTela, ConsultaTela } from "./TelaModeloGavetas";

const semCifrao = (centavos: number) => dinheiroCurto(centavos).replace(/^(-?)R\$ /, "$1");

function dataCurta(iso: string): string {
  const d = new Date(iso);
  const hoje = new Date();
  if (d.toDateString() === hoje.toDateString()) return "hoje";
  return d.toLocaleDateString("pt-BR", { day: "numeric", month: "short", ...(d.getFullYear() !== hoje.getFullYear() ? { year: "numeric" } : {}) })
    .replace(/\./g, "").replace(/ de /g, " ");
}

type Gaveta = { tipo: "consulta" | "alterar"; modelo: TelaModeloDTO } | { tipo: "novo"; nome: string } | null;

export function PrecosTelasPanel({ storeId }: { storeId: string }) {
  const [painel, setPainel] = useState<TelasPainelDTO | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [naRegra, setNaRegra] = useState(false);
  const [busca, setBusca] = useState("");
  const [marca, setMarca] = useState("");
  const [comCustos, setComCustos] = useState(false);
  const [gaveta, setGaveta] = useState<Gaveta>(null);
  const pedido = useRef(0);

  const recarregar = useCallback(async () => {
    const meu = ++pedido.current;
    const r = await listarTelas(storeId).catch(() => null);
    if (meu !== pedido.current) return;
    if (r?.ok) { setPainel(r.value); setErro(null); }
    else setErro(r?.message ?? "Sem conexão. Confira a internet e tente de novo.");
  }, [storeId]);

  useEffect(() => {
    void recarregar();
    // Troca de loja ou saída da tela: a resposta que ainda vier é descartada.
    const contador = pedido;
    return () => { contador.current++; };
  }, [recarregar]);

  const marcas = useMemo(() => unirNomesCadastro(painel?.modelos.map((m) => m.marca).filter(Boolean) ?? []), [painel]);
  const visiveis = useMemo(
    () => ordenarPorNome(painel?.modelos ?? [], (m) => m.modelo).filter((m) => (!marca || m.marca === marca) && correspondeBuscaCadastro([m.marca, m.modelo], busca)),
    [painel, marca, busca],
  );

  if (erro && !painel) {
    return (
      <div role="alert" className="min-w-0 rounded-xl border border-border bg-card px-5 py-10 text-center">
        <p className="text-sm text-foreground">{erro}</p>
        <Botao className="mt-4" onClick={() => { setErro(null); void recarregar(); }}>Tentar de novo</Botao>
      </div>
    );
  }
  if (!painel) {
    return (
      <div role="status" aria-label="Carregando preços de telas" className="min-w-0 space-y-3">
        <Skeleton className="h-9 w-48" /><Skeleton className="h-11 w-full" /><Skeleton className="h-72 w-full rounded-xl" />
      </div>
    );
  }
  if (naRegra && painel.regra) {
    return (
      <RegraTelas
        storeId={storeId} config={painel.regra.config} version={painel.regra.version}
        onVoltar={() => setNaRegra(false)}
        onSalva={() => { setNaRegra(false); void recarregar(); }}
      />
    );
  }

  const mostrarCustos = comCustos && painel.podeEditar;
  const vazia = painel.modelos.length === 0;

  return (
    <section aria-labelledby="precos-telas-titulo" className="min-w-0">
      <div className="mb-4 flex min-w-0 flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id="precos-telas-titulo" className="font-display text-2xl font-medium text-foreground">Preços de telas</h2>
          <p className="mt-1 text-sm text-muted-foreground">Valor final para o cliente, com a troca feita.</p>
        </div>
        {painel.podeEditar && painel.configurada && (
          <div className="flex w-full min-w-0 gap-2 sm:w-auto">
            <Botao className="flex-1 sm:flex-none" onClick={() => setNaRegra(true)}><Ruler className="h-4 w-4" aria-hidden="true" />Regra de preço</Botao>
            <Botao className="flex-1 sm:flex-none" tom="principal" onClick={() => setGaveta({ tipo: "novo", nome: "" })}><Plus className="h-4 w-4" aria-hidden="true" />Novo modelo</Botao>
          </div>
        )}
      </div>

      {vazia ? (
        <div className="min-w-0 rounded-xl border border-border bg-card px-5 py-12 text-center">
          <h3 className="text-base font-semibold text-foreground">
            {!painel.podeEditar ? "A tabela ainda está vazia" : painel.configurada ? "Cadastre o primeiro modelo" : "Comece pela regra de preço"}
          </h3>
          <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-muted-foreground">
            {!painel.podeEditar
              ? "Os preços aparecem aqui assim que o dono ou o gerente cadastrar."
              : painel.configurada
                ? "Você digita o custo de cada tela e o preço sai pela sua regra."
                : "Ela diz quanto cobrar para cada custo, a garantia e o texto que o cliente lê. Já deixamos uma sugestão para você conferir."}
          </p>
          {painel.podeEditar && (
            <Botao tom="principal" className="mt-5" onClick={() => (painel.configurada ? setGaveta({ tipo: "novo", nome: "" }) : setNaRegra(true))}>
              {painel.configurada ? "Novo modelo" : "Conferir a regra"}
            </Botao>
          )}
        </div>
      ) : (
        <>
          {painel.promocaoAte && (
            <p className="mb-4 flex min-w-0 items-start gap-2.5 rounded-lg bg-primary/10 px-4 py-3 text-sm text-foreground">
              <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
              <span className="min-w-0"><strong className="font-semibold">Promoção de garantia</strong> para trocas feitas até {painel.promocaoAte}. As garantias abaixo já são as da promoção.</span>
            </p>
          )}
          <div className="mb-4 flex min-w-0 flex-wrap gap-2.5">
            <div className="flex h-11 min-w-0 flex-[1_1_16rem] items-center gap-2.5 rounded-lg border border-border bg-card px-3.5 focus-within:ring-2 focus-within:ring-ring">
              <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <input
                type="search" aria-label="Buscar modelo" placeholder="Buscar modelo, ex.: A54" value={busca} onChange={(e) => setBusca(e.target.value)}
                className="h-full w-full min-w-0 bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground sm:text-sm"
              />
            </div>
            {marcas.length > 1 && (
              <select aria-label="Marca" value={marca} onChange={(e) => setMarca(e.target.value)} className={cn(CAMPO, "h-11 min-w-0 bg-card px-3 text-sm font-medium")}>
                <option value="">Todas as marcas</option>
                {marcas.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            )}
            {painel.podeEditar && (
              <Botao aria-pressed={comCustos} onClick={() => setComCustos((v) => !v)}>
                {comCustos ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
                {comCustos ? "Esconder custos" : "Mostrar custos"}
              </Botao>
            )}
          </div>

          {visiveis.length === 0 ? (
            <div className="min-w-0 rounded-xl border border-border bg-card px-5 py-10 text-center text-sm text-muted-foreground">
              <p>Nenhum modelo encontrado{busca.trim() ? ` com “${busca.trim()}”` : ""}.</p>
              {painel.podeEditar && busca.trim() && (
                <Botao className="mt-4" onClick={() => setGaveta({ tipo: "novo", nome: busca.trim() })}><Plus className="h-4 w-4" aria-hidden="true" />Cadastrar esse modelo</Botao>
              )}
            </div>
          ) : (
            <>
              <div className="hidden min-w-0 overflow-x-auto rounded-xl border border-border bg-card md:block">
                <table className="w-full min-w-[44rem] border-collapse text-left text-sm">
                  <thead className="bg-muted/60 align-bottom">
                    <tr>
                      <th scope="col" className="w-[28%] px-4! py-3! font-semibold text-foreground">Modelo</th>
                      {QUALIDADES_TELA.map((q) => (
                        <th key={q} scope="col" className="w-[20%] px-4! py-3! font-semibold text-foreground">
                          {painel.qualidades[q].nome}
                          <span className="block text-xs font-normal text-muted-foreground">garantia de {painel.qualidades[q].garantia}</span>
                        </th>
                      ))}
                      <th scope="col" className="px-4! py-3! font-semibold text-foreground">Atualizado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visiveis.map((m) => (
                      <tr key={m.id} onClick={() => setGaveta({ tipo: "consulta", modelo: m })} className="cursor-pointer border-t border-border align-top transition-colors hover:bg-muted/40">
                        <th scope="row" className="px-4! py-3.5! font-normal">
                          <button type="button" className="block max-w-full rounded text-left text-[15px] font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{m.modelo}</button>
                          <span className="text-muted-foreground">{m.marca}</span>
                        </th>
                        {QUALIDADES_TELA.map((q) => {
                          const o = m.opcoes.find((x) => x.qualidade === q);
                          const c = m.custos?.[q];
                          return (
                            <td key={q} className="px-4! py-3.5!">
                              {!o ? <span className="text-muted-foreground">Não vendo</span> : (
                                <>
                                  <span className="font-display text-lg font-medium leading-6 tabular-nums text-foreground">{dinheiroCurto(o.precoCentavos)}</span>
                                  {o.garantia !== painel.qualidades[q].garantia && <span className="block text-xs font-medium text-foreground">garantia de {o.garantia}</span>}
                                  {mostrarCustos && c && <CustoESobra preco={o.precoCentavos} custo={c.custoCentavos} sobra={c.sobraCentavos} />}
                                </>
                              )}
                            </td>
                          );
                        })}
                        <td className="whitespace-nowrap px-4! py-3.5! text-muted-foreground">{dataCurta(m.atualizadoEm)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <ul className="min-w-0 divide-y divide-border overflow-hidden rounded-xl border border-border bg-card md:hidden">
                {visiveis.map((m) => (
                  <li key={m.id} className="min-w-0">
                    <button type="button" onClick={() => setGaveta({ tipo: "consulta", modelo: m })} className="flex w-full min-w-0 items-center gap-3 px-4 py-3.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-base font-semibold text-foreground">{m.modelo}</span>
                        <span className="mt-1.5 grid min-w-0 grid-cols-3 gap-2">
                          {QUALIDADES_TELA.map((q) => {
                            const o = m.opcoes.find((x) => x.qualidade === q);
                            const c = m.custos?.[q];
                            return (
                              <span key={q} className="min-w-0">
                                <span className="block truncate text-xs text-muted-foreground">{painel.qualidades[q].nome}</span>
                                <span className={cn("block font-display text-[17px] font-medium tabular-nums", o ? "text-foreground" : "text-muted-foreground")}>{o ? dinheiroCurto(o.precoCentavos) : "—"}</span>
                                {mostrarCustos && o && c && <span className="block text-xs text-muted-foreground">sobra {semCifrao(c.sobraCentavos)}</span>}
                              </span>
                            );
                          })}
                        </span>
                      </span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}

          {mostrarCustos && (
            <p className="mt-4 flex min-w-0 flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-muted-foreground">
              <span className="hidden items-center gap-2 md:flex"><span className="h-1 w-4 rounded-full bg-muted-foreground/60" />custo da tela e dos brindes</span>
              <span className="hidden items-center gap-2 md:flex"><span className="h-1 w-4 rounded-full bg-[color:var(--success)]" />o que sobra para a loja</span>
              <span>Os custos aparecem só para dono e gerente.</span>
            </p>
          )}
        </>
      )}

      {gaveta?.tipo === "consulta" && (
        <ConsultaTela
          modelo={gaveta.modelo} podeEditar={painel.podeEditar}
          onAlterar={() => setGaveta({ tipo: "alterar", modelo: gaveta.modelo })} onFechar={() => setGaveta(null)}
        />
      )}
      {(gaveta?.tipo === "alterar" || gaveta?.tipo === "novo") && painel.regra && (
        <AlterarTela
          storeId={storeId} config={painel.regra.config} marcas={marcas}
          modelo={gaveta.tipo === "alterar" ? gaveta.modelo : null} nomeInicial={gaveta.tipo === "novo" ? gaveta.nome : undefined}
          onFechar={() => setGaveta(null)}
          onSalvo={() => { setGaveta(null); void recarregar(); }}
        />
      )}
    </section>
  );
}

function CustoESobra({ preco, custo, sobra }: { preco: number; custo: number; sobra: number }) {
  const parteCusto = Math.min(100, Math.max(0, ((preco - sobra) / preco) * 100));
  return (
    <>
      <span aria-hidden="true" className="mt-1.5 flex h-1 max-w-44 gap-0.5 overflow-hidden rounded-full">
        <span className="rounded-full bg-muted-foreground/60" style={{ width: `${parteCusto}%` }} />
        {sobra > 0 && <span className="flex-1 rounded-full bg-[color:var(--success)]" />}
      </span>
      <span className="mt-1.5 block text-xs text-muted-foreground">
        custo {semCifrao(custo)} · sobra <strong className={cn("font-semibold", sobra < 0 ? "text-destructive" : "text-foreground")}>{semCifrao(sobra)}</strong>
      </span>
    </>
  );
}
