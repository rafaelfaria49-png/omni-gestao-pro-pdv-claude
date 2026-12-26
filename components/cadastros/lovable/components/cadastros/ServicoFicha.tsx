import { useId, useRef, useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { listCategorias, upsertCategoria, upsertServico, type CategoriaCadastroDTO, type ServicoDTO } from "@/app/actions/cadastros";
import { manualProductNumberText, parseManualProductNumber } from "@/lib/cadastros/manual-product-input";
import { chaveNomeCadastro, encontrarNomeDuplicado, mensagemErroCadastro } from "@/lib/cadastros/nome-cadastro";
import { categoriaCriadaSelecionada, categoriasAtivasDeServico } from "@/lib/cadastros/servico-categorias";
import { CartaoFicha, Escolhas, FichaColunas, RodapeFicha } from "./ficha-comum";
import { corTexto, fmtBRL, fmtPorcento, semTraco } from "./listas";
import { AreaTexto, botao, Campo, Entrada, FichaJanela, Linha, Seletor, TituloSecao, useCelular, useFocoPreso } from "./produto-ficha/estrutura";

const OUTRO = "outro";
const CRIAR = "__criar__";
const TEMPOS = ["30 min", "45 min", "1 h", "2 h"];
const GARANTIAS = [{ value: "90", label: "90 dias" }, { value: "180", label: "180 dias" }, { value: "365", label: "1 ano" }];

const dinheiro = (n?: number) => (!n ? "" : Math.abs(n * 100 - Math.round(n * 100)) < 1e-6 ? n.toFixed(2).replace(".", ",") : manualProductNumberText(n));
const chaveServico = (nome: string, categoria: string) => `${chaveNomeCadastro(semTraco(categoria))}|${chaveNomeCadastro(nome)}`;

/** O que sobra para a loja em cada serviço, com o custo à vista. */
function GanhoPorServico({ custo, preco, celular }: { custo: number; preco: number; celular: boolean }) {
  const ganho = preco - custo;
  const parteCusto = preco > 0 ? Math.min(100, Math.max(0, (custo / preco) * 100)) : 0;
  return (
    <>
      <p className="text-[13px] leading-[18px] text-muted-foreground">Você ganha por serviço</p>
      <p className={cn("font-display mt-1 font-semibold tabular-nums tracking-tight", celular ? "text-[32px] leading-10" : "text-[30px] leading-[38px]", preco <= 0 ? "text-muted-foreground" : ganho < 0 && corTexto("rubro"))}>{fmtBRL(preco > 0 ? ganho : 0)}</p>
      <div aria-hidden className={cn("mb-2.5 mt-3.5 flex h-3 overflow-hidden rounded-full", preco > 0 && ganho > 0 ? "bg-[color-mix(in_oklab,var(--success)_70%,var(--foreground))]" : "bg-foreground/10")}>
        <div className="shrink-0 bg-[color-mix(in_oklab,var(--foreground)_22%,var(--card))]" style={{ width: `${parteCusto}%` }} />
      </div>
      <p className="flex min-w-0 justify-between gap-3 text-[13px] leading-[18px]">
        <span className="text-muted-foreground">Custo {fmtBRL(custo)}</span>
        {preco > 0
          ? <span className={cn("font-semibold", corTexto(ganho > 0 ? "verde" : "rubro"))}>{ganho < 0 ? "Prejuízo" : `Margem ${fmtPorcento((ganho / preco) * 100)}`}</span>
          : <span className="text-muted-foreground">Falta o preço</span>}
      </p>
    </>
  );
}

export function ServicoFicha({ storeId, editing, servicos, categorias, onCategorias, onClose, onSaved }: {
  storeId: string; editing: ServicoDTO | null; servicos: readonly ServicoDTO[];
  categorias: CategoriaCadastroDTO[]; onCategorias: (c: CategoriaCadastroDTO[]) => void; onClose: () => void; onSaved: () => void | Promise<void>;
}) {
  const celular = useCelular();
  const id = useId();
  const tempoAtual = semTraco(editing?.tempo).trim();
  const garantiaAtual = editing && editing.garantia > 0 ? String(editing.garantia) : "";
  const [nome, setNome] = useState(editing?.nome ?? "");
  const [selectedCategoria, setSelectedCategoria] = useState(semTraco(editing?.categoria));
  const [custo, setCusto] = useState(dinheiro(editing?.custo));
  const [preco, setPreco] = useState(dinheiro(editing?.preco));
  const [tempo, setTempo] = useState(tempoAtual);
  const [outroTempo, setOutroTempo] = useState(tempoAtual !== "" && !TEMPOS.includes(tempoAtual));
  const [garantia, setGarantia] = useState(garantiaAtual);
  const [outraGarantia, setOutraGarantia] = useState(garantiaAtual !== "" && !GARANTIAS.some((g) => g.value === garantiaAtual));
  const [termo, setTermo] = useState(editing?.termo ?? "");
  const [ativo, setAtivo] = useState(editing?.status !== "Inativo");
  const [criando, setCriando] = useState(false);
  const [novaCategoria, setNovaCategoria] = useState("");
  const [erroCategoria, setErroCategoria] = useState("");
  const [gravandoCategoria, setGravandoCategoria] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState<{ campo: "nome" | "categoria" | "custo" | "preco" | "garantia"; texto: string } | null>(null);
  const salvandoRef = useRef(false);
  const janelaRef = useRef<HTMLDivElement | null>(null);
  useFocoPreso(janelaRef);

  const lerCusto = parseManualProductNumber(custo, "money");
  const lerPreco = parseManualProductNumber(preco, "money");
  const valorCusto = lerCusto.state === "valid" ? lerCusto.value : 0;
  const valorPreco = lerPreco.state === "valid" ? lerPreco.value : 0;
  const textoGarantia = GARANTIAS.find((g) => g.value === garantia && g.value === "365")?.label ?? (garantia && garantia !== "0" ? `${garantia} dias` : "");

  const apontar = (campo: NonNullable<typeof erro>["campo"], texto: string) => {
    setErro({ campo, texto });
    toast.error(texto);
    document.getElementById(`${id}-${campo}`)?.focus();
  };
  const limparErro = (campo: NonNullable<typeof erro>["campo"]) => setErro((atual) => (atual?.campo === campo ? null : atual));

  const criarCategoria = async () => {
    const digitado = novaCategoria.trim();
    if (!digitado || gravandoCategoria) return;
    setErroCategoria("");
    const jaExiste = encontrarNomeDuplicado(digitado, categorias, (c) => c.name);
    if (jaExiste) {
      setSelectedCategoria(jaExiste.name);
      setCriando(false);
      setNovaCategoria("");
      toast.info(`A categoria “${jaExiste.name}” já existia e foi selecionada.`);
      return;
    }
    setGravandoCategoria(true);
    try {
      const created = await upsertCategoria(storeId, { name: digitado, type: "servico", active: true });
      const atualizadas = categoriasAtivasDeServico(await listCategorias(storeId));
      const next = categoriaCriadaSelecionada(atualizadas, { id: created.id, name: created.name, type: "servico", active: true });
      onCategorias(next.categorias);
      setSelectedCategoria(next.selectedName);
      setCriando(false);
      setNovaCategoria("");
      limparErro("categoria");
      toast.success(`Categoria “${next.selectedName}” criada e selecionada`);
    } catch (error) {
      setErroCategoria(mensagemErroCadastro(error, "Não foi possível criar a categoria."));
    } finally {
      setGravandoCategoria(false);
    }
  };

  const salvar = async () => {
    if (salvandoRef.current) return;
    setErro(null);
    const nomeFinal = nome.trim();
    if (!nomeFinal) return apontar("nome", "Informe o nome do serviço.");
    if (!selectedCategoria.trim()) return apontar("categoria", "Escolha a categoria do serviço.");
    if (lerCusto.state === "invalid") return apontar("custo", "Confira o custo. Use só números e vírgula, como 420,00.");
    if (lerPreco.state === "invalid") return apontar("preco", "Confira o preço. Use só números e vírgula, como 749,90.");
    const dias = parseManualProductNumber(garantia, "integer");
    if (dias.state === "invalid") return apontar("garantia", "Informe a garantia em dias, só com números.");
    // Mesmo critério do servidor: duplicidade só é checada quando nome/categoria mudam.
    const chave = chaveServico(nomeFinal, selectedCategoria);
    const mudou = !editing || chaveServico(editing.nome, editing.categoria) !== chave;
    const repetido = mudou && servicos.find((s) => s.id !== editing?.id && chaveServico(s.nome, s.categoria) === chave);
    if (repetido) return apontar("nome", `Já existe o serviço “${repetido.nome}” nesta categoria. Abra o cadastro existente para editar.`);

    salvandoRef.current = true;
    setSalvando(true);
    try {
      await upsertServico(storeId, {
        id: editing?.id, nome: nomeFinal, categoria: selectedCategoria.trim(), tempo: tempo.trim(), custo: valorCusto, preco: valorPreco,
        garantia: dias.state === "valid" ? dias.value : 0, termo: termo.trim(), active: ativo,
      });
      toast.success("Serviço salvo com sucesso");
      await onSaved();
    } catch (e) {
      toast.error(mensagemErroCadastro(e, "Não foi possível salvar o serviço. Confira se já existe um serviço com esse nome e tente de novo."));
    } finally {
      salvandoRef.current = false;
      setSalvando(false);
    }
  };

  const recado = (campo: NonNullable<typeof erro>["campo"]) => erro?.campo === campo && <p className="mt-1.5 text-[13px] text-destructive">{erro.texto}</p>;
  const foraDaLista = selectedCategoria !== "" && !categorias.some((c) => c.name === selectedCategoria);

  const campoCategoria = criando ? (
    <div className="min-w-0">
      <Campo rotulo="Nova categoria" htmlFor={`${id}-nova`}>
        <Entrada
          id={`${id}-nova`} autoFocus value={novaCategoria} erro={erroCategoria !== ""} disabled={gravandoCategoria} placeholder="Telas, baterias…"
          onChange={(e) => setNovaCategoria(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void criarCategoria(); } }}
        />
      </Campo>
      {erroCategoria && <p role="alert" className="mt-1.5 text-[13px] text-destructive">{erroCategoria}</p>}
      <div className="mt-2 flex min-w-0 gap-2">
        <button type="button" disabled={gravandoCategoria || !novaCategoria.trim()} onClick={() => void criarCategoria()} className={cn(botao.escuro, "h-11 flex-1 px-3")}>{gravandoCategoria ? "Criando…" : "Criar e usar"}</button>
        <button type="button" disabled={gravandoCategoria} onClick={() => { setCriando(false); setErroCategoria(""); }} className={cn(botao.leve, "h-11 px-3")}>Voltar</button>
      </div>
    </div>
  ) : (
    <Campo rotulo="Categoria" htmlFor={`${id}-categoria`}>
      <Seletor
        id={`${id}-categoria`} value={selectedCategoria} disabled={salvando} aria-invalid={erro?.campo === "categoria" || undefined}
        onChange={(e) => { if (e.target.value === CRIAR) { setCriando(true); return; } limparErro("categoria"); setSelectedCategoria(e.target.value); }}
      >
        <option value="" disabled>{categorias.length === 0 ? "Nenhuma categoria de serviço cadastrada" : "Escolha ou crie"}</option>
        {foraDaLista && <option value={selectedCategoria} disabled>{selectedCategoria} (indisponível)</option>}
        {categorias.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
        <option value={CRIAR}>+ Criar categoria</option>
      </Seletor>
      {recado("categoria")}
    </Campo>
  );

  const valor = (campo: "custo" | "preco", rotulo: string, texto: string, mudar: (v: string) => void) => (
    <Campo rotulo={rotulo} htmlFor={`${id}-${campo}`}>
      <Entrada id={`${id}-${campo}`} value={texto} inputMode="decimal" placeholder="0,00" erro={erro?.campo === campo} disabled={salvando} onChange={(e) => { limparErro(campo); mudar(e.target.value); }} className={campo === "preco" ? "font-semibold" : ""} />
      {recado(campo)}
    </Campo>
  );

  return (
    <FichaJanela
      titulo={editing ? "Editar serviço" : "Novo serviço"} janelaRef={janelaRef} onClose={() => { if (!salvando) onClose(); }}
      rodape={<RodapeFicha celular={celular} aviso={celular ? null : editing ? "As mudanças só valem depois de salvar." : "Nada foi salvo ainda."} salvar="Salvar serviço" salvando={salvando} onCancelar={onClose} onSalvar={() => void salvar()} />}
    >
      <FichaColunas
        lateral={(
          <>
            <CartaoFicha><GanhoPorServico custo={valorCusto} preco={valorPreco} celular={false} /></CartaoFicha>
            <CartaoFicha titulo="Na ordem de serviço">
              <p className={cn("mt-2.5 break-words text-sm font-semibold", !nome.trim() && "text-muted-foreground")}>{nome.trim() || "Nome do serviço"}</p>
              <p className="mt-1 flex min-w-0 justify-between gap-3 text-sm text-muted-foreground">
                <span className="min-w-0">{textoGarantia ? `Garantia de ${textoGarantia}` : "Sem garantia"}</span>
                <span className="shrink-0 font-semibold text-foreground">{fmtBRL(valorPreco)}</span>
              </p>
            </CartaoFicha>
          </>
        )}
      >
        <div className="grid min-w-0 gap-3.5 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <Campo rotulo="Nome do serviço" htmlFor={`${id}-nome`}>
            <Entrada id={`${id}-nome`} autoFocus={!celular && !editing} aria-required value={nome} erro={erro?.campo === "nome"} disabled={salvando} onChange={(e) => { limparErro("nome"); setNome(e.target.value); }} className="font-semibold" />
            {recado("nome")}
          </Campo>
          {campoCategoria}
        </div>
        <TituloSecao className="mt-2.5 max-sm:hidden">Preço</TituloSecao>
        <div className="grid min-w-0 grid-cols-2 gap-3.5">
          {valor("custo", celular ? "Seu custo (R$)" : "Quanto custa para você (R$)", custo, setCusto)}
          {valor("preco", celular ? "Você cobra (R$)" : "Quanto você cobra (R$)", preco, setPreco)}
        </div>
        {celular && <section className="min-w-0 rounded-[18px] bg-foreground/[0.05] px-5 py-[18px]"><GanhoPorServico custo={valorCusto} preco={valorPreco} celular /></section>}
        <TituloSecao className="mt-2.5 max-sm:hidden">Prazo e garantia</TituloSecao>
        <div className="grid min-w-0 items-start gap-3.5 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
          <div className="min-w-0">
            <Escolhas
              rotulo="Tempo médio" desabilitado={salvando} valor={outroTempo ? OUTRO : tempo}
              opcoes={[...TEMPOS.map((t) => ({ value: t, label: t })), { value: OUTRO, label: "Outro" }]}
              onMudar={(t) => { setOutroTempo(t === OUTRO); setTempo(t === OUTRO ? "" : t); }}
            />
            {outroTempo && <Entrada aria-label="Outro tempo médio" value={tempo} disabled={salvando} placeholder="3 h, 1 dia…" onChange={(e) => setTempo(e.target.value)} className="mt-2" />}
          </div>
          <div className="min-w-0">
            <Escolhas
              rotulo="Garantia" desabilitado={salvando} valor={outraGarantia ? OUTRO : garantia} opcoes={[...GARANTIAS, { value: OUTRO, label: "Outra" }]}
              onMudar={(g) => { limparErro("garantia"); setOutraGarantia(g === OUTRO); setGarantia(g === OUTRO ? "" : g); }}
            />
            {outraGarantia && (
              <div className="relative mt-2 min-w-0">
                <Entrada id={`${id}-garantia`} aria-label="Garantia em dias" inputMode="numeric" value={garantia} erro={erro?.campo === "garantia"} disabled={salvando} placeholder="30" onChange={(e) => { limparErro("garantia"); setGarantia(e.target.value); }} className="pr-14" />
                <span aria-hidden className="pointer-events-none absolute right-3.5 top-[23px] -translate-y-1/2 text-sm text-muted-foreground">dias</span>
                {recado("garantia")}
              </div>
            )}
          </div>
        </div>
        <Campo rotulo="Termo de garantia" htmlFor={`${id}-termo`}><AreaTexto id={`${id}-termo`} rows={3} value={termo} disabled={salvando} onChange={(e) => setTermo(e.target.value)} /></Campo>
        <Linha titulo="Situação" resumo={ativo ? "Ativo" : "Inativo"}>
          <Escolhas rotulo="Situação do serviço" valor={ativo ? "Ativo" : "Inativo"} onMudar={(s) => setAtivo(s === "Ativo")} desabilitado={salvando} opcoes={[{ value: "Ativo", label: "Ativo" }, { value: "Inativo", label: "Inativo" }]} />
        </Linha>
      </FichaColunas>
    </FichaJanela>
  );
}
