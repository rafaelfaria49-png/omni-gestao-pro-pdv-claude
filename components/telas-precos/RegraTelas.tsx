"use client";

/** Tabela de telas — regra de preço da loja: faixas de custo, brindes e o texto de cada qualidade. */
import { useMemo, useState } from "react";
import { ArrowLeft, CalendarClock, Gift, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { salvarRegraTelas } from "@/app/actions/telas-precos";
import { cn } from "@/lib/utils";
import { hojeNaLojaV3 } from "@/lib/operacoes-v3/datas-operacionais-model";
import {
  diaMes, dinheiroCurto, GARANTIA_MINIMA_DIAS, garantiaPorExtenso, NOME_BRINDE, precificar, promocaoNoAr, QUALIDADES_TELA, validarConfig,
  type ConfigTelas, type PromocaoGarantia, type QualidadeTela,
} from "@/lib/cadastros/telas/regra";
import { Botao, CAMPO, DinheiroInput, GarantiaSelect, lerDinheiro, textoDinheiro } from "./campos";

type Faixa = { ate: string; tipo: "soma" | "multiplica"; valor: string };
type Form = {
  faixas: Faixa[];
  brindes: { id: "pelicula" | "capinha"; ativo: boolean; custo: string }[];
  qualidades: ConfigTelas["qualidades"];
  promocao: PromocaoGarantia & { ativa: boolean };
};

/** 170 → "1,7"; 200 → "2". */
const textoFator = (centesimos: number) => textoDinheiro(centesimos).replace(/(,\d)0$/, "$1");

const paraForm = (c: ConfigTelas): Form => ({
  faixas: c.faixas.map((f) => ({ ate: textoDinheiro(f.ate), tipo: f.tipo, valor: f.tipo === "soma" ? textoDinheiro(f.valor) : textoFator(f.valor) })),
  brindes: c.brindes.map((b) => ({ id: b.id, ativo: b.ativo, custo: textoDinheiro(b.custoCentavos) })),
  qualidades: c.qualidades,
  // Promoção vencida abre desligada, com as garantias de antes prontas para uma data nova.
  promocao: { ativa: !!promocaoNoAr(c), ate: promocaoNoAr(c)?.ate ?? "", garantias: c.promocao?.garantias ?? {} },
});

const paraConfig = (f: Form) => validarConfig({
  faixas: f.faixas.map((x) => ({ ate: lerDinheiro(x.ate), tipo: x.tipo, valor: lerDinheiro(x.valor) })),
  brindes: f.brindes.map((b) => ({ id: b.id, ativo: b.ativo, custoCentavos: lerDinheiro(b.custo) ?? 0 })),
  qualidades: f.qualidades,
  promocao: f.promocao.ativa ? { ate: f.promocao.ate, garantias: f.promocao.garantias } : null,
});

export function RegraTelas({ storeId, config, version, onVoltar, onSalva }: {
  storeId: string; config: ConfigTelas; version: number; onVoltar: () => void; onSalva: () => void;
}) {
  const [form, setForm] = useState<Form>(() => paraForm(config));
  const [teste, setTeste] = useState("280");
  const [salvando, setSalvando] = useState(false);

  const lida = useMemo(() => paraConfig(form), [form]);
  const custoTeste = lerDinheiro(teste);
  const resultado = lida.ok && custoTeste ? precificar({ custoCentavos: custoTeste }, lida.value) : null;
  const faixaDoTeste = lida.ok && custoTeste ? lida.value.faixas.findIndex((f) => f.ate === null || custoTeste <= f.ate) : -1;

  const mudarPromocao = (parte: Partial<Form["promocao"]>) => setForm((f) => ({ ...f, promocao: { ...f.promocao, ...parte } }));
  const hoje = hojeNaLojaV3();
  const promocaoVencida = form.promocao.ativa && !!form.promocao.ate && form.promocao.ate < hoje;
  const mudarFaixa = (i: number, parte: Partial<Faixa>) =>
    setForm((f) => ({ ...f, faixas: f.faixas.map((x, n) => (n === i ? { ...x, ...parte } : x)) }));
  const mudarQualidade = (id: QualidadeTela, parte: Partial<ConfigTelas["qualidades"][QualidadeTela]>) =>
    setForm((f) => ({ ...f, qualidades: { ...f.qualidades, [id]: { ...f.qualidades[id], ...parte } } }));

  async function salvar() {
    if (!lida.ok) { toast.error(lida.message); return; }
    if (promocaoVencida) { toast.error("A promoção de garantia precisa terminar hoje ou depois."); return; }
    setSalvando(true);
    const r = await salvarRegraTelas(storeId, { config: lida.value, version }).catch(() => null);
    setSalvando(false);
    if (!r?.ok) { toast.error(r?.message ?? "Sem conexão. Tente salvar de novo."); return; }
    toast.success("Regra salva. Os preços da tabela já seguem a regra nova.");
    onSalva();
  }

  return (
    <section aria-labelledby="regra-telas-titulo" className="min-w-0">
      <div className="mb-5 flex min-w-0 flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id="regra-telas-titulo" className="font-display text-2xl font-medium text-foreground">Regra de preço</h2>
          <p className="mt-1 text-sm text-muted-foreground">Vale para todas as telas. Você ainda pode mudar o preço de um modelo.</p>
        </div>
        <div className="flex min-w-0 gap-2">
          <Botao onClick={onVoltar} disabled={salvando}><ArrowLeft className="h-4 w-4" aria-hidden="true" />Voltar</Botao>
          <Botao tom="principal" onClick={salvar} disabled={salvando}>{salvando ? "Salvando…" : "Salvar regra"}</Botao>
        </div>
      </div>

      <div className="grid min-w-0 items-start gap-5 lg:grid-cols-2">
        <div className="min-w-0 rounded-xl border border-border bg-card p-4 sm:p-6">
          <h3 className="text-base font-semibold text-foreground">Quanto cobrar</h3>
          <div aria-hidden="true" className="mt-2 flex justify-between gap-4 px-3 text-xs text-muted-foreground">
            <span>Se a tela custa</span><span>cobre o custo</span>
          </div>
          <ol className="mt-1.5 space-y-1.5">
            {form.faixas.map((f, i) => {
              const ultima = i === form.faixas.length - 1;
              const inicio = i > 0 ? lerDinheiro(form.faixas[i - 1].ate) : null;
              const nome = ultima ? `Acima de ${inicio ? dinheiroCurto(inicio) : "…"}` : `Faixa ${i + 1}`;
              return (
                <li key={i} className={cn("flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-lg px-3 py-2",
                  i === faixaDoTeste ? "bg-primary/10" : "bg-muted/60")}>
                  <div className="flex min-w-0 items-center gap-2 text-sm text-foreground">
                    {ultima ? <span>{nome}</span> : (
                      <>
                        <span className="shrink-0">{inicio ? `De ${dinheiroCurto(inicio)} a` : "Até"}</span>
                        <DinheiroInput rotulo={`${nome}: custo máximo`} valor={f.ate} onChange={(ate) => mudarFaixa(i, { ate })} className="h-10 w-24 px-2.5" />
                      </>
                    )}
                  </div>
                  <div className="ml-auto flex min-w-0 items-center gap-2 text-sm">
                    <select
                      aria-label={`${nome}: como calcular`}
                      value={f.tipo}
                      // O número muda de sentido (reais × vezes): começar vazio evita "custo vezes 200".
                      onChange={(e) => mudarFaixa(i, { tipo: e.target.value as Faixa["tipo"], valor: "" })}
                      className={cn(CAMPO, "h-10 px-2 text-sm font-medium")}
                    >
                      <option value="soma">mais</option>
                      <option value="multiplica">vezes</option>
                    </select>
                    <DinheiroInput
                      rotulo={`${nome}: ${f.tipo === "soma" ? "valor somado" : "multiplicar por"}`}
                      prefixo={f.tipo === "soma" ? "R$" : "×"}
                      valor={f.valor}
                      onChange={(valor) => mudarFaixa(i, { valor })}
                      className="h-10 w-24 px-2.5"
                    />
                  </div>
                </li>
              );
            })}
          </ol>

          <div className="mt-5 grid min-w-0 gap-x-5 gap-y-3 border-t border-border pt-5 sm:grid-cols-[10.5rem_1fr]">
            <div className="min-w-0">
              <label htmlFor="telas-teste" className="mb-1.5 block text-sm font-medium text-muted-foreground">Testar um custo</label>
              <DinheiroInput id="telas-teste" rotulo="Testar um custo" valor={teste} onChange={setTeste} />
            </div>
            <div className="min-w-0" aria-live="polite">
              {resultado ? (
                <>
                  <p className="text-sm text-muted-foreground">O cliente paga</p>
                  <p className="font-display text-2xl font-medium tabular-nums text-foreground">{dinheiroCurto(resultado.precoCentavos)}</p>
                  <p className="text-sm text-muted-foreground">Sobram {dinheiroCurto(resultado.sobraCentavos)} para a loja</p>
                </>
              ) : (
                <p className={cn("text-sm sm:pt-8", lida.ok ? "text-muted-foreground" : "text-destructive")}>
                  {lida.ok ? "Digite um custo para ver o preço." : lida.message}
                </p>
              )}
            </div>
          </div>

          <fieldset className="mt-5 min-w-0 border-t border-border pt-5">
            <legend className="sr-only">Brindes</legend>
            <p className="flex items-start gap-3 text-sm text-muted-foreground">
              <Gift className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span><strong className="font-semibold text-foreground">Brindes.</strong> O cliente não paga, e a conta da sobra já desconta.</span>
            </p>
            <div className="mt-3 space-y-2">
              {form.brindes.map((b, i) => {
                const mudar = (parte: Partial<typeof b>) =>
                  setForm((f) => ({ ...f, brindes: f.brindes.map((x, n) => (n === i ? { ...x, ...parte } : x)) }));
                return (
                  <div key={b.id} className="flex min-w-0 items-center justify-between gap-3">
                    <label className="flex min-h-10 min-w-0 cursor-pointer items-center gap-2.5 text-sm font-medium text-foreground">
                      <input type="checkbox" checked={b.ativo} onChange={(e) => mudar({ ativo: e.target.checked })} className="h-4 w-4 shrink-0 accent-primary" />
                      <span className="first-letter:uppercase">{NOME_BRINDE[b.id]}</span>
                    </label>
                    <DinheiroInput rotulo={`Custo da ${NOME_BRINDE[b.id]}`} valor={b.custo} disabled={!b.ativo} onChange={(custo) => mudar({ custo })} className={cn("h-10 w-28", !b.ativo && "opacity-50")} />
                  </div>
                );
              })}
            </div>
          </fieldset>
        </div>

        <div className="grid min-w-0 gap-5">
        <div className="min-w-0 rounded-xl border border-border bg-card p-4 sm:p-6">
          <h3 className="text-base font-semibold text-foreground">Qualidades da tela</h3>
          <p className="mt-0.5 text-sm text-muted-foreground">O cliente lê este texto junto com o preço.</p>
          {QUALIDADES_TELA.map((id) => {
            const q = form.qualidades[id];
            return (
              <div key={id} className="mt-4 min-w-0 border-t border-border pt-4">
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                  <input
                    aria-label="Nome da qualidade"
                    value={q.nome}
                    maxLength={30}
                    onChange={(e) => mudarQualidade(id, { nome: e.target.value })}
                    className={cn(CAMPO, "h-10 w-36 min-w-0 px-3 text-base font-semibold")}
                  />
                  <label className="flex items-center gap-2 text-sm text-muted-foreground">
                    Garantia
                    <GarantiaSelect rotulo={`Garantia da ${q.nome}`} dias={q.garantiaDias} onChange={(d) => mudarQualidade(id, { garantiaDias: d ?? GARANTIA_MINIMA_DIAS })} />
                  </label>
                </div>
                <textarea
                  aria-label={`Texto da qualidade ${q.nome}`}
                  value={q.texto}
                  maxLength={240}
                  rows={2}
                  onChange={(e) => mudarQualidade(id, { texto: e.target.value })}
                  className={cn(CAMPO, "mt-2 w-full resize-y px-3 py-2 text-sm leading-relaxed")}
                />
              </div>
            );
          })}
          <p className="mt-4 flex items-start gap-2.5 border-t border-border pt-4 text-sm text-muted-foreground">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0">
              O sistema não aceita garantia menor que {GARANTIA_MINIMA_DIAS} dias, que é o mínimo da lei. Para mudar só um aparelho, abra o modelo na tabela.
            </span>
          </p>
        </div>

        <div className="min-w-0 rounded-xl border border-border bg-card p-4 sm:p-6">
          <label className="flex min-h-10 min-w-0 cursor-pointer items-start gap-3">
            <input type="checkbox" checked={form.promocao.ativa} onChange={(e) => mudarPromocao({ ativa: e.target.checked })} className="mt-1 h-4 w-4 shrink-0 accent-primary" />
            <span className="min-w-0">
              <span className="block text-base font-semibold text-foreground">Promoção de garantia</span>
              <span className="mt-0.5 block text-sm text-muted-foreground">Dê uma garantia maior por um tempo. No fim do prazo, volta sozinha ao normal.</span>
            </span>
          </label>
          {form.promocao.ativa && (
            <div className="mt-4 min-w-0 space-y-3 border-t border-border pt-4">
              <label className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-sm font-medium text-foreground">
                Vale para trocas feitas até
                <input type="date" value={form.promocao.ate} min={hoje} onChange={(e) => mudarPromocao({ ate: e.target.value })} className={cn(CAMPO, "h-10 min-w-0 px-3 text-sm font-medium")} />
              </label>
              {QUALIDADES_TELA.map((id) => {
                const q = form.qualidades[id];
                return (
                  <div key={id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-sm">
                    <span className="min-w-0 truncate text-foreground">{q.nome} <span className="text-muted-foreground">· normal {garantiaPorExtenso(q.garantiaDias)}</span></span>
                    <GarantiaSelect
                      rotulo={`Garantia da ${q.nome} na promoção`} vazio="Sem mudança" acimaDe={q.garantiaDias}
                      dias={form.promocao.garantias[id] ?? null}
                      onChange={(d) => mudarPromocao({ garantias: { ...form.promocao.garantias, [id]: d ?? undefined } })}
                    />
                  </div>
                );
              })}
              <p aria-live="polite" className={cn("flex items-start gap-2.5 border-t border-border pt-3 text-sm", promocaoVencida ? "text-destructive" : "text-muted-foreground")}>
                <CalendarClock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="min-w-0">
                  {promocaoVencida ? "Escolha uma data de hoje em diante."
                    : lida.ok && lida.value.promocao ? `A resposta pronta já avisa o cliente da promoção até ${diaMes(lida.value.promocao.ate)}.`
                      : "Escolha a data e uma garantia maior."}
                </span>
              </p>
            </div>
          )}
        </div>
        </div>
      </div>
    </section>
  );
}
