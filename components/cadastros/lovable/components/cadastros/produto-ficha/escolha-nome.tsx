/** Categoria, marca e fornecedor: escolher da lista da loja ou cadastrar na hora, sem digitar o mesmo nome de três jeitos. */
import { useEffect, useMemo, useRef, useState, type Ref } from "react";
import { Check, ChevronDown, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { chaveNomeCadastro, correspondeBuscaCadastro } from "@/lib/cadastros/nome-cadastro";
import { compararNomes, nomesParecidos } from "@/lib/cadastros/nomes-parecidos";
import { botao, Campo, classeCampo } from "./estrutura";

export type TipoEscolha = "categoria" | "marca" | "fornecedor";
export type OpcaoNome = { nome: string; detalhe?: string };
/** Nome fora da lista. `digitado` = a pessoa escreveu; senão veio da fala ou da consulta de código. */
export type NomePendente = { nome: string; digitado: boolean };

export const TEXTOS: Record<TipoEscolha, { rotulo: string; novo: string; curto: string; umExistente: string; nenhum: string; ajuda: string; falha: string }> = {
  categoria: {
    rotulo: "Categoria", novo: "Nova categoria", curto: "Nova", umExistente: "uma categoria existente", nenhum: "Nenhuma categoria encontrada.",
    ajuda: "Busque e escolha uma categoria da loja.", falha: "Não foi possível carregar as categorias desta loja. Você ainda pode criar uma pela Nova categoria.",
  },
  marca: {
    rotulo: "Marca", novo: "Nova marca", curto: "Nova", umExistente: "uma marca existente", nenhum: "Nenhuma marca encontrada.",
    ajuda: "Busque e escolha uma marca da loja.", falha: "Não foi possível carregar as marcas desta loja. Você ainda pode criar uma pela Nova marca.",
  },
  fornecedor: {
    rotulo: "Fornecedor", novo: "Novo fornecedor", curto: "Novo", umExistente: "um fornecedor existente", nenhum: "Nenhum fornecedor encontrado.",
    ajuda: "Busque e escolha um fornecedor da loja.", falha: "Não foi possível carregar os fornecedores desta loja. Você ainda pode cadastrar um pelo Novo fornecedor.",
  },
};

const mesmo = (a: string, b: string) => chaveNomeCadastro(a) === chaveNomeCadastro(b);

export function EscolhaNome({ tipo, valor, azul, opcoes, carregando, falhou, placeholder, pendente, aviso, inputRef, novoRef, onEscolher, onPendente, onNovo }: {
  tipo: TipoEscolha; valor: string; azul?: boolean; opcoes: readonly OpcaoNome[]; carregando?: boolean; falhou?: boolean; placeholder: string;
  pendente?: NomePendente; aviso?: string; inputRef?: Ref<HTMLInputElement>; novoRef?: Ref<HTMLButtonElement>;
  onEscolher: (nome: string) => void; onPendente: (nome: string) => void; onNovo: (nome?: string) => void;
}) {
  const texto = TEXTOS[tipo];
  const id = `produto-${tipo}`;
  const [aberta, setAberta] = useState(false);
  const [busca, setBusca] = useState(valor);
  const [ativa, setAtiva] = useState(-1);
  const caixaRef = useRef<HTMLDivElement | null>(null);
  const botaoNovo = useRef<HTMLButtonElement | null>(null);
  useEffect(() => { setBusca(valor); }, [valor]);
  // Setas: a opção ativa fica visível na lista rolável antes do Enter.
  useEffect(() => {
    if (ativa >= 0) caixaRef.current?.querySelector<HTMLElement>('[data-active="true"]')?.scrollIntoView?.({ block: "nearest" });
  }, [ativa]);
  useEffect(() => {
    if (!aberta) return;
    const fora = (e: MouseEvent) => { if (!caixaRef.current?.contains(e.target as Node)) setAberta(false); };
    document.addEventListener("mousedown", fora);
    return () => document.removeEventListener("mousedown", fora);
  }, [aberta]);

  const digitado = busca.trim();
  // Campo já preenchido abre a lista inteira: quem clicou quer trocar, não buscar o mesmo nome.
  const buscando = digitado !== "" && digitado !== valor.trim();
  const visiveis = useMemo(() => {
    if (!buscando) return opcoes.slice(0, 50);
    const achadas = opcoes.filter((o) => correspondeBuscaCadastro([o.nome], digitado));
    // "wordcell" não está dentro de "WORD CELL PRIME", mas é o mesmo nome.
    const parecidas = opcoes.filter((o) => !achadas.includes(o) && compararNomes(digitado, o.nome));
    return [...achadas, ...parecidas].slice(0, 50);
  }, [opcoes, buscando, digitado]);
  const exata = opcoes.find((o) => mesmo(o.nome, digitado));
  const sugestoes = pendente ? nomesParecidos(pendente.nome, opcoes.map((o) => o.nome), 2) : [];

  const fechar = () => { setAberta(false); setAtiva(-1); };
  const escolher = (nome: string) => { onEscolher(nome); setBusca(nome); fechar(); };
  /** Botões do aviso somem ao serem usados: o foco segue para o "Novo", que continua na tela. */
  const resolver = (nome: string) => { escolher(nome); botaoNovo.current?.focus(); };

  return (
    <Campo rotulo={texto.rotulo} htmlFor={id}>
      <div className="flex min-w-0 items-start gap-2">
        <div ref={caixaRef} className="relative min-w-0 flex-1">
          <input
            ref={inputRef} id={id} aria-label={texto.rotulo} aria-describedby={`${id}-ajuda`} value={busca} placeholder={placeholder} autoComplete="off"
            data-preenchido={azul || undefined} className={cn(classeCampo(azul), "h-[46px] pr-10")}
            onChange={(e) => { setBusca(e.target.value); setAtiva(-1); setAberta(true); }}
            onFocus={() => setAberta(true)}
            onBlur={() => {
              fechar();
              if (digitado === valor.trim()) { setBusca(valor); return; }
              const nome = digitado ? exata?.nome : "";
              if (nome === undefined) { setBusca(valor); onPendente(digitado); } else { setBusca(nome); onEscolher(nome); }
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") { setAberta(false); return; }
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                setAberta(true);
                setAtiva((i) => (e.key === "ArrowDown" ? Math.min(i + 1, visiveis.length - 1) : Math.max(i - 1, 0)));
              } else if (e.key === "Enter") {
                // Enter só escolhe; criar é sempre pela janela, com o nome à vista.
                e.preventDefault();
                const nome = visiveis[ativa]?.nome ?? exata?.nome ?? (buscando && visiveis.length === 1 && correspondeBuscaCadastro([visiveis[0].nome], digitado) ? visiveis[0].nome : undefined);
                if (nome !== undefined) escolher(nome);
              }
            }}
          />
          <button
            type="button" tabIndex={-1} aria-label={`Abrir lista de ${texto.rotulo.toLocaleLowerCase("pt-BR")}`}
            onMouseDown={(e) => { e.preventDefault(); if (aberta) fechar(); else { setAberta(true); caixaRef.current?.querySelector("input")?.focus(); } }}
            className="absolute right-1.5 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <ChevronDown className="h-3.5 w-3.5" aria-hidden />
          </button>
          {aberta && (
            <div className="absolute z-50 mt-1 max-h-64 w-full min-w-0 overflow-auto rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-lg">
              {carregando ? <p className="px-3 py-2.5 text-sm text-muted-foreground">Carregando…</p> : (
                <>
                  {visiveis.length === 0 && <p className="px-3 py-2.5 text-sm text-muted-foreground">{buscando ? texto.nenhum : "Nenhum cadastro ainda."}</p>}
                  {visiveis.map((o, i) => {
                    const atual = mesmo(o.nome, valor);
                    return (
                      <button
                        key={o.nome} type="button" tabIndex={-1} data-active={i === ativa ? "true" : undefined}
                        // mousedown vence o onBlur do campo.
                        onMouseDown={(e) => { e.preventDefault(); escolher(o.nome); }}
                        className={cn("flex min-h-10 w-full min-w-0 flex-wrap items-center gap-x-3 rounded-lg px-3 py-2 text-left text-sm hover:bg-accent hover:text-accent-foreground", i === ativa && "bg-accent text-accent-foreground", atual && "font-semibold")}
                      >
                        <span className="min-w-0 flex-1 basis-28 truncate">{o.nome}</span>
                        {o.detalhe && <span aria-hidden className="shrink-0 text-[13px] font-normal text-muted-foreground">{o.detalhe}</span>}
                        {atual && <Check className="h-4 w-4 shrink-0" aria-hidden />}
                      </button>
                    );
                  })}
                  {buscando && !exata && (
                    <button
                      type="button" tabIndex={-1}
                      // Só abre a janela; nada é gravado aqui.
                      onMouseDown={(e) => { e.preventDefault(); setBusca(valor); fechar(); onNovo(digitado); }}
                      className="mt-1 flex min-h-10 w-full min-w-0 items-center gap-2 rounded-lg border-t border-border px-3 py-2 text-left text-sm font-medium hover:bg-accent hover:text-accent-foreground"
                    >
                      <Plus className="h-4 w-4 shrink-0" aria-hidden /><span className="min-w-0 truncate">{texto.novo} “{digitado}”…</span>
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </div>
        <button
          ref={(el) => { botaoNovo.current = el; if (typeof novoRef === "function") novoRef(el); else if (novoRef) novoRef.current = el; }}
          type="button" aria-haspopup="dialog" aria-label={texto.novo} title={texto.novo} onClick={() => onNovo()}
          className={cn(botao.contorno, "h-[46px] shrink-0 gap-1.5 px-3 font-medium")}
        >
          <Plus className="h-4 w-4" aria-hidden />{texto.curto}
        </button>
      </div>
      {pendente ? (
        <div id={`${id}-aviso`} className="mt-2 min-w-0 rounded-[10px] bg-warning/15 px-3 py-2.5 text-[13px] leading-[19px] text-foreground">
          <p id={`${id}-ajuda`} role="status" className="min-w-0 break-words">
            {`"${pendente.nome}" não está na lista desta loja. `}{sugestoes.length ? "Seria um destes?" : `Escolha ${texto.umExistente} ou use ${texto.novo} para ${tipo === "fornecedor" ? "cadastrar" : "criá-la"}.`}
          </p>
          <div className="mt-2 flex min-w-0 flex-wrap gap-2">
            {sugestoes.map((nome) => <button key={nome} type="button" onClick={() => resolver(nome)} className={cn(botao.escuro, "h-9 max-w-full px-3 text-[13px]")}><span className="truncate">Usar {nome}</span></button>)}
            <button type="button" onClick={() => onNovo(pendente.nome)} className={cn(botao.contorno, "h-9 max-w-full px-3 text-[13px]")}><span className="truncate">Cadastrar “{pendente.nome}”</span></button>
            <button type="button" onClick={() => resolver(valor)} className={cn(botao.leve, "h-9 px-3 text-[13px]")}>{valor ? "Manter como estava" : "Deixar em branco"}</button>
          </div>
        </div>
      ) : (
        <p id={`${id}-ajuda`} className={cn("mt-1.5 text-[13px] leading-[18px] text-muted-foreground", !falhou && "sr-only")}>{falhou ? texto.falha : texto.ajuda}</p>
      )}
      {aviso && <p role="status" className="mt-1.5 text-[13px] font-medium text-foreground">{aviso}</p>}
    </Campo>
  );
}
