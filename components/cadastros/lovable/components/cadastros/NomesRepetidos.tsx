"use client";

/**
 * Nomes repetidos: mostra as grafias do mesmo nome, a pessoa escolhe a certa e os produtos são
 * corrigidos juntos. Nada muda antes de confirmar, e cada mudança tem "Desfazer".
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Loader2, Search } from "lucide-react";
import { toast } from "sonner";
import { carregarNomesDaLoja, desfazerNomesDaLoja, juntarNomesDaLoja, type NomesDaLoja } from "@/app/actions/cadastro-nomes";
import type { JuncaoFeita, ResultadoNomes, TipoNome, TrocaDeNome } from "@/lib/cadastros/nomes-juntar";
import { compararNomesPtBR, correspondeBuscaCadastro, padronizarNomeCadastro } from "@/lib/cadastros/nome-cadastro";
import { nomePadrao, sugerirGrupos, type GrupoNomes, type NomeEmUso } from "@/lib/cadastros/nomes-parecidos";
import { notifyCatalogChanged } from "@/lib/estoque/catalog-sync";
import { grupoDoNome, type ClubeDasCategorias } from "@/lib/loyalty/category-groups";
import { cn } from "@/lib/utils";
import { doGrupo, PerguntaClube, precisaDeGrupo, SEM_CASHBACK } from "./clube-categoria";
import { CartaoFicha, Escolhas } from "./ficha-comum";
import { botao, Campo, Entrada, FichaJanela, Linha, TituloSecao, useFocoPreso } from "./produto-ficha/estrutura";

const TIPOS: ReadonlyArray<{ tipo: TipoNome; plural: string; umProduto: string; produtos: string }> = [
  { tipo: "categoria", plural: "Categorias", umProduto: "produto", produtos: "produtos" },
  { tipo: "marca", plural: "Marcas", umProduto: "produto", produtos: "produtos" },
  { tipo: "fornecedor", plural: "Fornecedores", umProduto: "produto", produtos: "produtos" },
  { tipo: "servico", plural: "Serviços", umProduto: "serviço", produtos: "serviços" },
];
const infoDe = (tipo: TipoNome) => TIPOS.find((t) => t.tipo === tipo) ?? TIPOS[0];
const quantos = (n: number, tipo: TipoNome) => `${n} ${n === 1 ? infoDe(tipo).umProduto : infoDe(tipo).produtos}`;
const nomesTxt = (n: number) => (n === 1 ? "1 nome" : `${n} nomes`);
const estiloDe = (tipo: TipoNome) => (tipo === "categoria" || tipo === "servico" ? "rotulo" as const : "preservar" as const);
const SEM_RESPOSTA = "Não foi possível confirmar a mudança. Feche, abra de novo e confira a lista antes de repetir.";

export function useNomesDaLoja(storeId: string) {
  const [dados, setDados] = useState<NomesDaLoja | null>(null);
  const [falhou, setFalhou] = useState(false);
  const pedidoRef = useRef(0);
  const recarregar = useCallback(async () => {
    const pedido = ++pedidoRef.current;
    try {
      const r = await carregarNomesDaLoja(storeId);
      if (pedido === pedidoRef.current) { setDados(r); setFalhou(false); }
      return r;
    } catch {
      if (pedido === pedidoRef.current) setFalhou(true);
      return null;
    }
  }, [storeId]);
  useEffect(() => {
    void recarregar();
    return () => { pedidoRef.current += 1; };
  }, [recarregar]);
  return { dados, falhou, recarregar };
}

const gruposPorTipo = (dados: NomesDaLoja) =>
  Object.fromEntries(TIPOS.map(({ tipo }) => [tipo, sugerirGrupos(dados.nomes[tipo], estiloDe(tipo))])) as Record<TipoNome, GrupoNomes[]>;

/** Cartão no topo de Categorias e marcas. Só aparece para quem pode mudar. */
export function NomesRepetidosCartao({ storeId, dados, falhou, recarregar, onMudou }: {
  storeId: string; dados: NomesDaLoja | null; falhou: boolean; recarregar: () => Promise<unknown>; onMudou: () => void | Promise<void>;
}) {
  const [aberta, setAberta] = useState(false);
  const total = useMemo(() => (dados ? Object.values(gruposPorTipo(dados)).flat().length : 0), [dados]);
  if (falhou && !dados) {
    return (
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-card px-5 py-4 text-sm text-muted-foreground md:col-span-2">
        <p className="min-w-0">Não foi possível conferir os nomes repetidos agora.</p>
        <button type="button" onClick={() => void recarregar()} className={cn(botao.contorno, "h-11 px-4")}>Tentar de novo</button>
      </div>
    );
  }
  if (!dados?.podeMudar) return null;
  return (
    <section aria-label="Nomes repetidos" className="flex min-w-0 flex-wrap items-center gap-x-6 gap-y-3 rounded-2xl border border-border bg-card px-5 py-[18px] text-card-foreground md:col-span-2">
      <div className="min-w-0 flex-1 basis-64">
        <TituloSecao>Nomes repetidos</TituloSecao>
        <p className="mt-1 text-sm leading-5 text-muted-foreground">
          {total > 0
            ? `${total === 1 ? "Há 1 sugestão" : `Há ${total} sugestões`} para arrumar categorias, marcas, fornecedores e serviços. Os produtos são corrigidos juntos.`
            : "Nenhum nome repetido agora. Você também pode renomear um nome e corrigir todos os produtos dele de uma vez."}
        </p>
      </div>
      <button type="button" aria-haspopup="dialog" onClick={() => setAberta(true)} className={cn(total > 0 ? botao.primario : botao.contorno, "h-11 shrink-0 px-5 max-sm:w-full")}>Arrumar nomes</button>
      {aberta && <NomesRepetidosJanela storeId={storeId} dados={dados} recarregar={recarregar} onMudou={onMudou} onClose={() => setAberta(false)} />}
    </section>
  );
}

/** `nome` = como vai ficar gravado. `sugerido` = grupo de hoje dos nomes que saem; vazio quando eles estão em grupos diferentes. */
type NoClube = { nome: string; sugerido: string };
type Pedido = {
  texto: string; botao: string; pronto: (registros: number) => string;
  clube?: { perguntas: NoClube[]; mudam: string[] };
  executar: (grupos: Record<string, string>) => Promise<ResultadoNomes>;
};

const nomeGravado = (para: string) => padronizarNomeCadastro(para, "rotulo");
/** O que a junção faz com o cashback: nomes que ainda precisam de grupo e produtos que trocam de grupo. */
function noClube(clube: ClubeDasCategorias | null | undefined, trocas: TrocaDeNome[]): Pedido["clube"] {
  if (!clube) return undefined;
  const perguntas: NoClube[] = [];
  const mudam: string[] = [];
  // Duas trocas podem terminar no mesmo nome: é uma pergunta só.
  const origens = new Map<string, string[]>();
  for (const { de, para } of trocas) origens.set(nomeGravado(para), [...(origens.get(nomeGravado(para)) ?? []), ...de]);
  for (const [nome, de] of origens) {
    const codigos = [...new Set(de.map((n) => grupoDoNome(clube, n)?.code ?? SEM_CASHBACK))];
    const final = grupoDoNome(clube, nome);
    if (!final) {
      const comGrupo = codigos.filter((c) => c !== SEM_CASHBACK);
      perguntas.push({ nome, sugerido: comGrupo.length > 1 ? "" : comGrupo[0] ?? SEM_CASHBACK });
    } else if (codigos.some((c) => c !== final.code)) mudam.push(`“${nome}” fica em ${doGrupo(final)}`);
  }
  // Quem ainda precisa de escolha vem primeiro: a lista rola.
  perguntas.sort((a, b) => Number(Boolean(a.sugerido)) - Number(Boolean(b.sugerido)));
  return perguntas.length || mudam.length ? { perguntas, mudam } : undefined;
}

function NomesRepetidosJanela({ storeId, dados, recarregar, onMudou, onClose }: {
  storeId: string; dados: NomesDaLoja; recarregar: () => Promise<unknown>; onMudou: () => void | Promise<void>; onClose: () => void;
}) {
  const grupos = useMemo(() => gruposPorTipo(dados), [dados]);
  const [tipo, setTipo] = useState<TipoNome>(() => TIPOS.find((t) => grupos[t.tipo].length > 0)?.tipo ?? "categoria");
  const [pedido, setPedido] = useState<Pedido | null>(null);
  const [gravando, setGravando] = useState(false);
  const [erro, setErro] = useState("");
  const [recado, setRecado] = useState("");
  const [escolhas, setEscolhas] = useState<Record<string, string>>({});
  /** Muda a cada gravação: os cartões recomeçam com a sugestão nova. */
  const [rodada, setRodada] = useState(0);
  const travaRef = useRef(false);
  const janelaRef = useRef<HTMLDivElement | null>(null);
  const confirmarRef = useRef<HTMLButtonElement | null>(null);
  const fechar = () => { if (!travaRef.current) onClose(); };
  useFocoPreso(janelaRef, () => { if (travaRef.current) return; if (pedido) { setPedido(null); setErro(""); } else onClose(); });
  useEffect(() => { if (pedido) confirmarRef.current?.focus(); }, [pedido]);

  const pedir = (novo: Pedido) => {
    setErro(""); setRecado(""); setPedido(novo);
    setEscolhas(Object.fromEntries((novo.clube?.perguntas ?? []).map((p) => [p.nome, p.sugerido])));
  };
  const pedirTrocas = (trocas: TrocaDeNome[], registros: number) => pedir({
    texto: trocas.length === 1
      ? `Trocar ${trocas[0].de.map((n) => `“${n}”`).join(", ")} por “${trocas[0].para.trim()}” em ${quantos(registros, tipo)}?`
      : `Corrigir ${nomesTxt(trocas.length)} em ${quantos(registros, tipo)}?`,
    botao: "Confirmar mudança",
    clube: tipo === "categoria" ? noClube(dados.clube, trocas) : undefined,
    executar: (escolhidos) => juntarNomesDaLoja(storeId, {
      tipo,
      trocas: trocas.map((t) => {
        const nome = nomeGravado(t.para);
        if (tipo !== "categoria" || !precisaDeGrupo(dados.clube, nome)) return t;
        return { ...t, grupo: escolhidos[nome] === SEM_CASHBACK ? null : escolhidos[nome] };
      }),
    }),
    pronto: (n) => `Pronto. ${quantos(n, tipo)} ${n === 1 ? "corrigido" : "corrigidos"}.`,
  });

  const confirmar = async () => {
    if (!pedido || travaRef.current) return;
    const falta = pedido.clube?.perguntas.find((p) => !escolhas[p.nome]);
    if (falta && dados.clube?.podeLigar) { setErro(`Escolha o grupo do Clube para “${falta.nome}”.`); return; }
    travaRef.current = true;
    setGravando(true);
    setErro("");
    try {
      const r = await pedido.executar(escolhas);
      if (!r.ok) { setErro(r.message); return; }
      const frase = pedido.pronto(r.registros);
      setRecado(frase);
      toast.success(frase);
      setPedido(null);
      notifyCatalogChanged(storeId);
      await Promise.all([recarregar(), onMudou()]);
      setRodada((n) => n + 1);
      janelaRef.current?.focus();
    } catch {
      setErro(SEM_RESPOSTA);
    } finally {
      travaRef.current = false;
      setGravando(false);
    }
  };

  const seguros = grupos[tipo].filter((g) => g.tipo !== "parecido");
  const parecidos = grupos[tipo].filter((g) => g.tipo === "parecido");
  const chave = `${tipo}:${rodada}`;

  const rodape = pedido ? (
    <div aria-busy={gravando} className="flex min-w-0 flex-wrap items-center justify-end gap-2.5">
      {pedido.clube && dados.clube && (
        <fieldset disabled={gravando} className="grid max-h-[34dvh] w-full min-w-0 gap-x-5 gap-y-3 overflow-y-auto border-b border-border pb-3.5 sm:grid-cols-2">
          <legend className="sr-only">Grupo no Clube</legend>
          {pedido.clube.perguntas.map((p) => (
            <PerguntaClube key={p.nome} clube={dados.clube!} nome={p.nome} rotulo={`Grupo de “${p.nome}” no Clube`} valor={escolhas[p.nome] ?? ""} erro={Boolean(erro) && !escolhas[p.nome]} onMudar={(g) => { setErro(""); setEscolhas((atual) => ({ ...atual, [p.nome]: g })); }} />
          ))}
          {pedido.clube.mudam.length > 0 && <p className="col-span-full min-w-0 break-words text-[13px] leading-[18px] text-muted-foreground">O cashback muda para parte dos produtos: {pedido.clube.mudam.join("; ")}.</p>}
        </fieldset>
      )}
      <div role="alert" className="mr-auto min-w-0 basis-72 text-sm text-foreground sm:flex-1">
        <p className="break-words font-semibold">{pedido.texto}</p>
        <p className={cn("mt-0.5 text-[13px]", erro ? "text-destructive" : "text-muted-foreground")}>{erro || "Dá para desfazer depois, em Mudanças feitas."}</p>
      </div>
      <button type="button" disabled={gravando} onClick={() => { setPedido(null); setErro(""); }} className={cn(botao.leve, "h-11 px-4")}>Voltar</button>
      <button ref={confirmarRef} type="button" disabled={gravando} onClick={() => void confirmar()} className={cn(botao.primario, "h-11 px-5 max-sm:flex-1")}>
        {gravando && <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />}{gravando ? "Mudando…" : pedido.botao}
      </button>
    </div>
  ) : (
    <div className="flex min-w-0 flex-wrap items-center justify-end gap-2.5">
      <p role="status" className="mr-auto min-w-0 text-sm text-muted-foreground">{recado || "Nada muda antes de você confirmar."}</p>
      <button type="button" onClick={fechar} className={cn(botao.contorno, "h-11 px-5 max-sm:w-full")}>Fechar</button>
    </div>
  );

  return (
    <FichaJanela titulo="Arrumar nomes" onClose={fechar} janelaRef={janelaRef} rodape={rodape}>
      <fieldset disabled={gravando || pedido !== null} className="flex min-w-0 flex-col gap-6 transition-opacity disabled:opacity-60 motion-reduce:transition-none">
        <div className="[&_fieldset>div]:max-sm:grid [&_fieldset>div]:max-sm:grid-cols-2">
          <Escolhas
            rotulo="O que você quer arrumar" valor={tipo} onMudar={(v) => setTipo(v as TipoNome)}
            opcoes={TIPOS.map((t) => ({ value: t.tipo, label: grupos[t.tipo].length ? `${t.plural} (${grupos[t.tipo].length})` : t.plural }))}
          />
        </div>
        {seguros.length > 0 && <Seguros key={`s:${chave}`} tipo={tipo} grupos={seguros} onPedir={pedirTrocas} />}
        {parecidos.length > 0 && (
          <section className="min-w-0">
            <TituloSecao>Parecidos: são o mesmo?</TituloSecao>
            <p className="mb-3 mt-1 text-sm text-muted-foreground">Só você sabe. Marque os que são iguais e escolha o nome que fica.</p>
            <div className="grid min-w-0 gap-3 lg:grid-cols-2">
              {parecidos.map((g) => <Juntar key={`${g.id}:${chave}`} tipo={tipo} linhas={g.linhas} sugerido={g.para} onPedir={pedirTrocas} />)}
            </div>
          </section>
        )}
        {seguros.length + parecidos.length === 0 && <p className="rounded-2xl bg-surface px-5 py-6 text-sm text-surface-foreground">Nenhum nome repetido em {infoDe(tipo).plural.toLocaleLowerCase("pt-BR")}.</p>}
        <div className="min-w-0 border-t border-border">
          <Linha titulo="Escolher à mão" resumo="Junte ou renomeie qualquer nome">
            <AMao key={`m:${chave}`} tipo={tipo} nomes={dados.nomes[tipo]} onPedir={pedirTrocas} />
          </Linha>
          <Linha titulo="Mudanças feitas" resumo={dados.feitas.length ? `${dados.feitas.length === 10 ? "Últimas 10" : dados.feitas.length}` : "Nenhuma ainda"}>
            {dados.feitas.length === 0 ? <p className="text-sm text-muted-foreground">As mudanças aparecem aqui, com o botão Desfazer.</p> : (
              <ul className="flex min-w-0 flex-col divide-y divide-border">
                {dados.feitas.map((f) => <Feita key={f.id} feita={f} onDesfazer={() => pedir({
                  texto: `Desfazer a mudança de ${quando(f.quando)}? O que foi editado depois dela não muda.`, botao: "Desfazer mudança",
                  executar: () => desfazerNomesDaLoja(storeId, f.id), pronto: (n) => `Desfeito. ${quantos(n, f.tipo)} ${n === 1 ? "voltou" : "voltaram"} ao nome anterior.`,
                })} />)}
              </ul>
            )}
          </Linha>
        </div>
      </fieldset>
    </FichaJanela>
  );
}

const quando = (iso: string) => new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

function Feita({ feita, onDesfazer }: { feita: JuncaoFeita; onDesfazer: () => void }) {
  const resumo = feita.trocas.map((t) => `${t.de.join(", ")} → ${t.para}`);
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 py-3 text-sm">
      <div className="min-w-0 flex-1 basis-60">
        <p className="break-words font-medium text-foreground">{resumo.slice(0, 3).join("; ")}{resumo.length > 3 && ` e mais ${resumo.length - 3}`}</p>
        <p className="mt-0.5 text-[13px] text-muted-foreground">{infoDe(feita.tipo).plural} · {quantos(feita.registros, feita.tipo)} · {quando(feita.quando)} · {feita.quem}</p>
      </div>
      {feita.desfeita ? <span className="text-[13px] text-muted-foreground">Desfeita</span> : <button type="button" onClick={onDesfazer} className={cn(botao.contorno, "h-10 px-4")}>Desfazer</button>}
    </li>
  );
}

type Pedir = (trocas: TrocaDeNome[], registros: number) => void;
const CAIXA = "h-5 w-5 shrink-0 accent-foreground";

function NomeComTotal({ nome, tipo }: { nome: NomeEmUso; tipo: TipoNome }) {
  return <span className="min-w-0 break-words"><span className="font-medium text-foreground">{nome.nome}</span> <span className="text-[13px] text-muted-foreground">{nome.total ? quantos(nome.total, tipo) : "sem uso"}</span></span>;
}

/** Mesmo nome com outra grafia: já vem marcado, tudo sai numa mudança só. */
function Seguros({ tipo, grupos, onPedir }: { tipo: TipoNome; grupos: GrupoNomes[]; onPedir: Pedir }) {
  const [fora, setFora] = useState<ReadonlySet<string>>(() => new Set());
  const [nomes, setNomes] = useState<Record<string, string>>({});
  const paraDe = (g: GrupoNomes) => nomes[g.id] ?? g.para;
  const marcados = grupos.filter((g) => !fora.has(g.id) && paraDe(g).trim());
  const registros = marcados.flatMap((g) => g.linhas.flat().filter((n) => n.nome !== paraDe(g).trim())).reduce((n, x) => n + x.total, 0);
  return (
    <section className="min-w-0">
      <TituloSecao>Mesmo nome, escrita diferente</TituloSecao>
      <p className="mb-3 mt-1 text-sm text-muted-foreground">Desmarque o que não quiser mudar. O nome que fica pode ser editado.</p>
      <ul className="flex min-w-0 flex-col divide-y divide-border rounded-2xl border border-border">
        {grupos.map((g) => (
          <li key={g.id} className="grid min-w-0 items-center gap-x-5 gap-y-2.5 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,18rem)]">
            <label className="flex min-w-0 cursor-pointer items-start gap-3 text-sm">
              <input
                type="checkbox" checked={!fora.has(g.id)} className={cn(CAIXA, "mt-0.5")} aria-label={`Corrigir ${g.linhas.flat().map((n) => n.nome).join(", ")}`}
                onChange={(e) => setFora((atual) => { const novo = new Set(atual); if (e.target.checked) novo.delete(g.id); else novo.add(g.id); return novo; })}
              />
              <span className="flex min-w-0 flex-col gap-0.5">{g.linhas.flat().map((n) => <NomeComTotal key={n.nome} nome={n} tipo={tipo} />)}</span>
            </label>
            <div className="flex min-w-0 items-center gap-2.5 max-sm:pl-8">
              <span aria-hidden className="shrink-0 text-[13px] text-muted-foreground">fica</span>
              <Entrada aria-label={`${g.linhas[0][0].nome} fica como`} value={paraDe(g)} maxLength={120} disabled={fora.has(g.id)} onChange={(e) => setNomes((atual) => ({ ...atual, [g.id]: e.target.value }))} className="h-11 disabled:opacity-50" />
            </div>
          </li>
        ))}
      </ul>
      <button
        type="button" disabled={marcados.length === 0} className={cn(botao.escuro, "mt-3 h-11 px-5 max-sm:w-full")}
        onClick={() => onPedir(marcados.map((g) => ({ de: g.linhas.flat().map((n) => n.nome), para: paraDe(g).trim() })), registros)}
      >
        Corrigir {nomesTxt(marcados.length)}{registros > 0 && ` em ${quantos(registros, tipo)}`}
      </button>
    </section>
  );
}

/** Marcar os que são iguais e dizer qual nome fica. Serve às sugestões e à escolha à mão. */
function Juntar({ tipo, linhas, sugerido, onPedir }: { tipo: TipoNome; linhas: NomeEmUso[][]; sugerido: string; onPedir: Pedir }) {
  const id = useId();
  const [marcadas, setMarcadas] = useState<ReadonlySet<string>>(() => new Set([linhas[0][0].nome]));
  const [para, setPara] = useState(sugerido);
  const escolhidos = linhas.filter((l) => marcadas.has(l[0].nome)).flat();
  const final = para.trim();
  const registros = escolhidos.filter((n) => n.nome !== final).reduce((n, x) => n + x.total, 0);
  return (
    <CartaoFicha className="flex flex-col gap-3">
      <div className="flex min-w-0 flex-col gap-2">
        {linhas.map((l) => (
          <label key={l[0].nome} className="flex min-w-0 cursor-pointer items-start gap-3 text-sm">
            <input
              type="checkbox" checked={marcadas.has(l[0].nome)} className={cn(CAIXA, "mt-0.5")} aria-label={l.map((n) => n.nome).join(", ")}
              onChange={(e) => setMarcadas((atual) => { const novo = new Set(atual); if (e.target.checked) novo.add(l[0].nome); else novo.delete(l[0].nome); return novo; })}
            />
            <span className="flex min-w-0 flex-col gap-0.5">{l.map((n) => <NomeComTotal key={n.nome} nome={n} tipo={tipo} />)}</span>
          </label>
        ))}
      </div>
      <NomeFinal id={`${id}-para`} tipo={tipo} escolhidos={escolhidos} para={para} onPara={setPara} />
      <button
        type="button" disabled={!final || marcadas.size < 2} className={cn(botao.escuro, "h-11 px-5 sm:self-start")}
        onClick={() => onPedir([{ de: escolhidos.map((n) => n.nome), para: final }], registros)}
      >
        {marcadas.size < 2 ? "Marque os que são iguais" : `Juntar em ${quantos(registros, tipo)}`}
      </button>
    </CartaoFicha>
  );
}

function NomeFinal({ id, tipo, escolhidos, para, onPara }: { id: string; tipo: TipoNome; escolhidos: NomeEmUso[]; para: string; onPara: (v: string) => void }) {
  const opcoes = [...new Set(escolhidos.map((n) => (estiloDe(tipo) === "rotulo" ? nomePadrao(n.nome) : n.nome)))].slice(0, 6);
  return (
    <Campo rotulo="Nome que fica" htmlFor={id}>
      <Entrada id={id} value={para} maxLength={120} onChange={(e) => onPara(e.target.value)} />
      {opcoes.length > 1 && (
        <div className="mt-2 flex min-w-0 flex-wrap gap-1.5">
          {opcoes.map((o) => (
            <button
              key={o} type="button" aria-pressed={o === para.trim()} onClick={() => onPara(o)}
              className={cn("min-h-8 min-w-0 max-w-full truncate rounded-full border px-3 text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/70", o === para.trim() ? "border-foreground bg-foreground text-background" : "border-border bg-card text-foreground hover:bg-accent hover:text-accent-foreground")}
            >{o}</button>
          ))}
        </div>
      )}
    </Campo>
  );
}

function AMao({ tipo, nomes, onPedir }: { tipo: TipoNome; nomes: NomeEmUso[]; onPedir: Pedir }) {
  const id = useId();
  const [busca, setBusca] = useState("");
  const [marcados, setMarcados] = useState<ReadonlySet<string>>(() => new Set());
  const [para, setPara] = useState("");
  const ordenados = useMemo(() => [...nomes].sort((a, b) => compararNomesPtBR(a.nome, b.nome)), [nomes]);
  // O que já foi marcado continua à vista mesmo com outra busca.
  const visiveis = ordenados.filter((n) => marcados.has(n.nome) || correspondeBuscaCadastro([n.nome], busca));
  const escolhidos = ordenados.filter((n) => marcados.has(n.nome));
  const final = para.trim();
  const mudam = escolhidos.filter((n) => n.nome !== final);
  const registros = mudam.reduce((n, x) => n + x.total, 0);
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="relative min-w-0">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Entrada aria-label={`Buscar em ${infoDe(tipo).plural.toLocaleLowerCase("pt-BR")}`} placeholder="Buscar nome" value={busca} onChange={(e) => setBusca(e.target.value)} className="pl-10" />
      </div>
      <div className="grid max-h-72 min-w-0 gap-x-6 gap-y-1 overflow-y-auto rounded-xl border border-border p-2 sm:grid-cols-2">
        {visiveis.length === 0 && <p className="px-2 py-3 text-sm text-muted-foreground">Nenhum nome encontrado.</p>}
        {visiveis.map((n) => (
          <label key={n.nome} className="flex min-h-10 min-w-0 cursor-pointer items-center gap-3 rounded-lg px-2 text-sm hover:bg-accent/60">
            <input
              type="checkbox" checked={marcados.has(n.nome)} aria-label={n.nome} className={CAIXA}
              onChange={(e) => {
                const novo = new Set(marcados);
                if (e.target.checked) novo.add(n.nome); else novo.delete(n.nome);
                setMarcados(novo);
                if (!final && e.target.checked) setPara(estiloDe(tipo) === "rotulo" ? nomePadrao(n.nome) : n.nome);
              }}
            />
            <NomeComTotal nome={n} tipo={tipo} />
          </label>
        ))}
      </div>
      <NomeFinal id={`${id}-para`} tipo={tipo} escolhidos={escolhidos} para={para} onPara={setPara} />
      <button type="button" disabled={!final || mudam.length === 0} onClick={() => onPedir([{ de: escolhidos.map((n) => n.nome), para: final }], registros)} className={cn(botao.escuro, "h-11 px-5 sm:self-start")}>
        {escolhidos.length < 2 ? "Renomear" : `Juntar ${nomesTxt(escolhidos.length)}`}{mudam.length > 0 && ` em ${quantos(registros, tipo)}`}
      </button>
    </div>
  );
}
