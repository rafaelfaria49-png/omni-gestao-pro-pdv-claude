"use client";

/** Tabela de telas — gaveta de consulta (opções e resposta pronta) e gaveta de alteração de preços. */
import { useState } from "react";
import { ClipboardCheck, Pencil, Send, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { removerTelaModelo, salvarTelaModelo } from "@/app/actions/telas-precos";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import {
  custoBrindes, dinheiroCurto, garantiaPorExtenso, precificar, QUALIDADES_TELA,
  type ConfigTelas, type OpcoesTela, type QualidadeTela,
} from "@/lib/cadastros/telas/regra";
import { respostaTela } from "@/lib/cadastros/telas/resposta";
import type { TelaModeloDTO } from "@/lib/cadastros/telas/servico";
import { Botao, CAMPO, DinheiroInput, GarantiaSelect, lerDinheiro, textoDinheiro } from "./campos";

const GAVETA = "w-full gap-0 p-0 sm:max-w-[34rem]";

export function ConsultaTela({ modelo, podeEditar, onAlterar, onFechar }: {
  modelo: TelaModeloDTO; podeEditar: boolean; onAlterar: () => void; onFechar: () => void;
}) {
  const [resposta, setResposta] = useState<string | null>(null);

  async function copiar() {
    try {
      await navigator.clipboard.writeText(resposta ?? "");
      toast.success("Resposta copiada. É só colar na conversa.");
    } catch {
      toast.error("Não deu para copiar. Selecione o texto e copie.");
    }
  }

  return (
    <Sheet open onOpenChange={(aberta) => { if (!aberta) onFechar(); }}>
      <SheetContent className={GAVETA}>
        <header className="min-w-0 border-b border-border px-5 py-5 pr-14">
          <SheetTitle className="truncate font-display text-xl font-medium">{resposta === null ? modelo.modelo : "Resposta pronta"}</SheetTitle>
          <SheetDescription>
            {resposta === null
              ? ["Com a troca feita", ...modelo.brindes].join(", ").replace(/, ([^,]*)$/, " e $1")
              : `${modelo.modelo}. Confira antes de mandar.`}
          </SheetDescription>
        </header>
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto px-5 py-1">
          {resposta === null ? (
            <ul className="min-w-0 divide-y divide-border">
              {modelo.opcoes.map((o) => (
                <li key={o.qualidade} className="min-w-0 py-4">
                  <div className="flex min-w-0 items-baseline justify-between gap-3">
                    <h3 className="min-w-0 break-words text-base font-semibold text-foreground">{o.nome}</h3>
                    <p className="shrink-0 font-display text-2xl font-medium tabular-nums text-foreground">{dinheiroCurto(o.precoCentavos)}</p>
                  </div>
                  {o.texto && <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{o.texto}</p>}
                  <p className="mt-1.5 text-sm font-medium text-foreground">Garantia de {o.garantia}</p>
                  {o.promocao && <p className="text-sm text-muted-foreground">Promoção para trocas feitas até {o.promocao.ate}. O normal é {o.promocao.normal}.</p>}
                </li>
              ))}
            </ul>
          ) : (
            <textarea
              aria-label="Resposta para o cliente"
              value={resposta}
              rows={16}
              onChange={(e) => setResposta(e.target.value)}
              className={cn(CAMPO, "my-4 w-full resize-y px-4 py-3 text-base leading-relaxed sm:text-sm")}
            />
          )}
        </div>
        <footer className="flex min-w-0 flex-wrap justify-end gap-2 border-t border-border px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {resposta === null ? (
            <>
              {podeEditar && <Botao onClick={onAlterar} className="flex-1 sm:flex-none"><Pencil className="h-4 w-4" aria-hidden="true" />Alterar preços</Botao>}
              <Botao tom="principal" className="flex-1 sm:flex-none" onClick={() => setResposta(respostaTela(modelo))}>
                <Send className="h-4 w-4" aria-hidden="true" />Montar resposta
              </Botao>
            </>
          ) : (
            <>
              <Botao onClick={() => setResposta(null)} className="flex-1 sm:flex-none">Voltar</Botao>
              <Botao tom="principal" onClick={copiar} disabled={!resposta.trim()} className="flex-1 sm:flex-none">
                <ClipboardCheck className="h-4 w-4" aria-hidden="true" />Copiar resposta
              </Botao>
            </>
          )}
        </footer>
      </SheetContent>
    </Sheet>
  );
}

/** `garantia` nula segue a regra. */
type Linha = { custo: string; preco: string; manual: boolean; garantia: number | null };
const MARCAS_COMUNS = ["Samsung", "Apple", "Motorola", "Xiaomi", "Realme", "Infinix"];

export function AlterarTela({ storeId, modelo, nomeInicial = "", config, marcas, onFechar, onSalvo }: {
  storeId: string; modelo: TelaModeloDTO | null; nomeInicial?: string; config: ConfigTelas; marcas: string[];
  onFechar: () => void; onSalvo: () => void;
}) {
  const [nome, setNome] = useState(modelo?.modelo ?? nomeInicial);
  const [marca, setMarca] = useState(modelo?.marca ?? "");
  const [linhas, setLinhas] = useState<Record<QualidadeTela, Linha>>(() => {
    const r = {} as Record<QualidadeTela, Linha>;
    for (const q of QUALIDADES_TELA) {
      const custo = modelo?.custos?.[q];
      const preco = modelo?.opcoes.find((o) => o.qualidade === q)?.precoCentavos;
      r[q] = { custo: textoDinheiro(custo?.custoCentavos), preco: textoDinheiro(custo ? preco : null), manual: !!custo && !custo.pelaRegra, garantia: custo?.garantiaDias ?? null };
    }
    return r;
  });
  const [ocupado, setOcupado] = useState(false);
  const [confirmarRemocao, setConfirmarRemocao] = useState(false);
  const brindes = custoBrindes(config);

  const sugerido = (custo: string) => precificar({ custoCentavos: lerDinheiro(custo) ?? 0 }, config)?.precoCentavos ?? null;
  const mudarCusto = (q: QualidadeTela, custo: string) =>
    setLinhas((l) => ({ ...l, [q]: { ...l[q], custo, preco: l[q].manual ? l[q].preco : textoDinheiro(sugerido(custo)) } }));
  const mudarPreco = (q: QualidadeTela, preco: string) =>
    setLinhas((l) => ({ ...l, [q]: { ...l[q], preco, manual: lerDinheiro(preco) !== sugerido(l[q].custo) } }));
  const voltarParaRegra = (q: QualidadeTela) =>
    setLinhas((l) => ({ ...l, [q]: { ...l[q], preco: textoDinheiro(sugerido(l[q].custo)), manual: false } }));

  async function concluir(acao: Promise<{ ok: true } | { ok: false; message: string }>, sucesso: string) {
    setOcupado(true);
    const r = await acao.catch(() => null);
    setOcupado(false);
    if (!r?.ok) { toast.error(r?.message ?? "Sem conexão. Tente de novo."); return; }
    toast.success(sucesso);
    onSalvo();
  }

  function salvar() {
    if (!nome.trim()) { toast.error("Informe o modelo do aparelho."); return; }
    const opcoes: OpcoesTela = {};
    for (const q of QUALIDADES_TELA) {
      const l = linhas[q];
      const rotulo = config.qualidades[q].nome;
      const custo = lerDinheiro(l.custo);
      if (!custo) {
        if (l.custo.trim() || (l.manual && l.preco.trim())) { toast.error(`Confira o custo da tela ${rotulo}.`); return; }
        continue;
      }
      const preco = lerDinheiro(l.preco);
      if (!preco) { toast.error(`Confira o preço da tela ${rotulo}.`); return; }
      opcoes[q] = { custoCentavos: custo, ...(l.manual ? { precoManualCentavos: preco } : {}), ...(l.garantia ? { garantiaDias: l.garantia } : {}) };
    }
    if (!Object.keys(opcoes).length) { toast.error("Informe o custo de pelo menos uma tela."); return; }
    void concluir(salvarTelaModelo(storeId, { id: modelo?.id, version: modelo?.version, marca, modelo: nome, opcoes }), "Preços salvos.");
  }

  return (
    <Sheet open onOpenChange={(aberta) => { if (!aberta && !ocupado) onFechar(); }}>
      {/* Toque fora não fecha: perderia o que foi digitado. Ao alterar, o nome não abre selecionado para não ser trocado sem querer. */}
      <SheetContent
        className={cn(GAVETA, "outline-none")}
        onInteractOutside={(e) => e.preventDefault()}
        onOpenAutoFocus={(e) => { if (modelo) { e.preventDefault(); (e.currentTarget as HTMLElement).focus(); } }}
      >
        <header className="min-w-0 border-b border-border px-5 py-5 pr-14">
          <SheetTitle className="truncate font-display text-xl font-medium">{modelo ? modelo.modelo : "Novo modelo"}</SheetTitle>
          <SheetDescription>Digite o custo. O preço sai pela sua regra.</SheetDescription>
        </header>
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto px-5 py-4">
          <div className="grid min-w-0 grid-cols-[1.4fr_1fr] gap-3">
            <label className="min-w-0 text-sm font-medium text-muted-foreground">
              Modelo
              <input value={nome} maxLength={80} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Galaxy A54" className={cn(CAMPO, "mt-1.5 h-11 w-full min-w-0 px-3 text-base sm:text-sm")} />
            </label>
            <label className="min-w-0 text-sm font-medium text-muted-foreground">
              Marca
              <input value={marca} maxLength={40} list="telas-marcas" onChange={(e) => setMarca(e.target.value)} placeholder="Ex.: Samsung" className={cn(CAMPO, "mt-1.5 h-11 w-full min-w-0 px-3 text-base sm:text-sm")} />
            </label>
            <datalist id="telas-marcas">
              {[...new Set([...marcas, ...MARCAS_COMUNS])].map((m) => <option key={m} value={m} />)}
            </datalist>
          </div>

          {QUALIDADES_TELA.map((q) => {
            const l = linhas[q];
            const info = config.qualidades[q];
            const custo = lerDinheiro(l.custo);
            const preco = lerDinheiro(l.preco);
            const regra = sugerido(l.custo);
            const sobra = custo && preco ? preco - custo - brindes : null;
            return (
              <section key={q} aria-label={`Tela ${info.nome}`} className="mt-5 min-w-0 border-t border-border pt-5">
                <div className="flex min-w-0 items-center justify-between gap-3">
                  <h3 className="min-w-0 truncate text-base font-semibold text-foreground">{info.nome}</h3>
                  <label className="flex shrink-0 items-center gap-2 text-sm text-muted-foreground">
                    Garantia
                    <GarantiaSelect
                      rotulo={`Garantia da tela ${info.nome}`} vazio={`${garantiaPorExtenso(info.garantiaDias)} (regra)`} dias={l.garantia}
                      onChange={(garantia) => setLinhas((x) => ({ ...x, [q]: { ...x[q], garantia } }))}
                    />
                  </label>
                </div>
                <div className="mt-2 grid min-w-0 grid-cols-2 gap-3">
                  <div className="min-w-0">
                    <label htmlFor={`custo-${q}`} className="mb-1.5 block text-sm font-medium text-muted-foreground">Custo da tela</label>
                    <DinheiroInput id={`custo-${q}`} rotulo={`Custo da tela ${info.nome}`} valor={l.custo} onChange={(v) => mudarCusto(q, v)} />
                  </div>
                  <div className="min-w-0">
                    <label htmlFor={`preco-${q}`} className="mb-1.5 block text-sm font-medium text-muted-foreground">Preço para o cliente</label>
                    <DinheiroInput id={`preco-${q}`} rotulo={`Preço da tela ${info.nome} para o cliente`} valor={l.preco} disabled={!custo} onChange={(v) => mudarPreco(q, v)} className={cn(!custo && "opacity-60")} />
                  </div>
                </div>
                <div className="mt-2 flex min-h-9 min-w-0 flex-wrap items-center justify-between gap-2 text-sm">
                  {sobra === null ? (
                    <p className="text-muted-foreground">Sem custo, esta tela não aparece para o cliente.</p>
                  ) : sobra < 0 ? (
                    <p className="font-medium text-destructive">Prejuízo de {dinheiroCurto(-sobra)}</p>
                  ) : (
                    <p className="text-muted-foreground">Sobra <strong className="font-semibold text-foreground">{dinheiroCurto(sobra)}</strong></p>
                  )}
                  {sobra !== null && (l.manual && regra ? (
                    <button type="button" onClick={() => voltarParaRegra(q)} className="min-h-9 rounded-lg bg-primary/10 px-3 font-semibold text-primary hover:bg-primary/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      Voltar para {dinheiroCurto(regra)}
                    </button>
                  ) : (
                    <span className="font-medium text-[color:var(--success)]">Pela regra</span>
                  ))}
                </div>
              </section>
            );
          })}

          <p className="mt-5 border-t border-border pt-4 text-sm leading-relaxed text-muted-foreground">
            Deixe o custo vazio na qualidade que você não vende.
            {brindes > 0 && ` A sobra já desconta ${dinheiroCurto(brindes)} dos brindes.`}
          </p>
          {modelo && (
            confirmarRemocao ? (
              <div role="alert" className="mt-4 flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 px-4 py-3 text-sm">
                <span className="min-w-0 text-foreground">Tirar {modelo.modelo} da tabela?</span>
                <span className="flex gap-2">
                  <Botao onClick={() => setConfirmarRemocao(false)} disabled={ocupado}>Não</Botao>
                  <Botao className="border-destructive/40 text-destructive" disabled={ocupado}
                    onClick={() => void concluir(removerTelaModelo(storeId, { id: modelo.id, version: modelo.version }), `${modelo.modelo} saiu da tabela.`)}>Tirar</Botao>
                </span>
              </div>
            ) : (
              <button type="button" onClick={() => setConfirmarRemocao(true)} className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-lg text-sm font-medium text-muted-foreground hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <Trash2 className="h-4 w-4" aria-hidden="true" />Tirar da tabela
              </button>
            )
          )}
        </div>
        <footer className="flex min-w-0 justify-end gap-2 border-t border-border px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <Botao onClick={onFechar} disabled={ocupado} className="flex-1 sm:flex-none">Cancelar</Botao>
          <Botao tom="principal" onClick={salvar} disabled={ocupado} className="flex-1 sm:flex-none">{ocupado ? "Salvando…" : "Salvar preços"}</Botao>
        </footer>
      </SheetContent>
    </Sheet>
  );
}
