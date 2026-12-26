import { useEffect, useId, useState, type ReactNode, type Ref } from "react";
import { Barcode, Camera, Check, Loader2, MessageSquareText, Mic, ScanLine, X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ProdutoExistenteResumo } from "@/lib/cadastros/produto-ficha/conferencia";
import type { PreviaFala } from "@/lib/cadastros/produto-ficha/fala";
import { AreaTexto, botao } from "./estrutura";
import type { EstadoConferencia } from "./use-conferencia";

const reais = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

type CampoCodigoProps = {
  codigo: string; azul: boolean; estado: EstadoConferencia; desabilitado: boolean; inputRef: Ref<HTMLInputElement>;
  onCodigo: (valor: string) => void; onConfirmar: (valor: string) => void;
};

function CampoCodigo({ codigo, azul, estado, desabilitado, inputRef, onCodigo, onConfirmar, inicio, curto, children }: CampoCodigoProps & { inicio?: boolean; curto?: boolean; children?: ReactNode }) {
  const id = useId();
  return (
    <div className="min-w-0 flex-1">
      <label htmlFor={id} className={inicio ? "mb-1.5 block text-sm font-medium text-foreground/80" : "sr-only"}>{inicio ? "Ou digite o código" : "Código de barras"}</label>
      <div className={cn("flex h-[52px] min-w-0 items-center gap-3 rounded-xl border pl-4 pr-2 focus-within:border-foreground/70 focus-within:ring-[3px] focus-within:ring-foreground/10 sm:h-[60px] sm:pl-[18px] sm:pr-3", azul ? "border-info/50 bg-info/10" : curto || inicio ? "border-foreground/15 bg-background" : "border-foreground/15 bg-card")}>
        {!inicio && <Barcode className="h-6 w-6 shrink-0 text-foreground" aria-hidden />}
        <input
          id={id} ref={inputRef} aria-label="Código de barras" value={codigo} disabled={desabilitado}
          inputMode="numeric" autoComplete="off" enterKeyHint="done" maxLength={64}
          placeholder={inicio || curto ? "Código de barras" : "Bipe ou digite o código"}
          onChange={(event) => onCodigo(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); onConfirmar(event.currentTarget.value); } }}
          className="font-display h-full min-w-0 flex-1 bg-transparent text-base font-medium tracking-wide text-ellipsis text-foreground outline-none placeholder:font-normal placeholder:tracking-normal placeholder:text-muted-foreground sm:text-[17px] lg:text-[19px]"
        />
        {estado === "conferindo" && <span className="flex shrink-0 items-center gap-1.5 text-[13px] text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden /><span className="hidden sm:inline">Conferindo</span></span>}
        {estado === "livre" && <span className="flex shrink-0 items-center gap-1.5 pr-1.5 text-[13px] font-semibold text-foreground"><Check className="h-4 w-4 text-success" aria-hidden />{curto ? "Novo" : "Código novo"}</span>}
        {children}
      </div>
    </div>
  );
}

/** Computador: código, câmera e fala lado a lado; a linha de baixo mostra o que está acontecendo. */
export function BarraCaptura({ podeFalar, vozDisponivel, ouvindo, ocupado, celular, onLer, onFalar, onEscrever, children, ...codigo }: CampoCodigoProps & {
  podeFalar: boolean; vozDisponivel: boolean; ouvindo: boolean; ocupado: boolean; celular: boolean;
  onLer: () => void; onFalar: () => void; onEscrever: () => void; children?: ReactNode;
}) {
  if (celular) {
    return (
      <div className="min-w-0 space-y-2">
        <CampoCodigo {...codigo} curto>
          <button type="button" onClick={onLer} disabled={ocupado || codigo.desabilitado} aria-label="Ler com a câmera" className={cn(botao.leve, "h-11 w-11 shrink-0")}><ScanLine className="h-5 w-5" aria-hidden /></button>
        </CampoCodigo>
        {children}
      </div>
    );
  }
  return (
    <div className="min-w-0 rounded-2xl bg-surface p-2 text-surface-foreground">
      <div className="flex min-w-0 flex-wrap items-stretch gap-2 md:flex-nowrap">
        <CampoCodigo {...codigo} />
        <button type="button" onClick={onLer} disabled={ocupado || codigo.desabilitado} className={cn(botao.contorno, "h-[60px] shrink-0 rounded-xl px-5")}>
          <ScanLine className="h-5 w-5" aria-hidden />Ler com a câmera
        </button>
        {podeFalar && !ouvindo && (
          <button type="button" onClick={vozDisponivel ? onFalar : onEscrever} disabled={ocupado || codigo.desabilitado} className={cn(botao.primario, "h-[60px] shrink-0 rounded-xl px-[22px]")}>
            {vozDisponivel ? <Mic className="h-5 w-5" aria-hidden /> : <MessageSquareText className="h-5 w-5" aria-hidden />}
            {vozDisponivel ? "Falar o produto" : "Descrever o produto"}
          </button>
        )}
      </div>
      {children}
    </div>
  );
}

/** Larguras das barras do bloco de leitura, em módulos (barra, espaço, barra…). */
const BARRAS = [2, 2, 1, 3, 3, 2, 1, 2, 2, 3, 4, 2, 1, 3, 2, 3, 1, 2, 3, 2, 2, 3, 1, 3, 1, 2, 4, 3, 2, 2, 1, 3, 3, 2, 1, 3, 2, 2, 1, 3, 4, 3, 2, 2, 1, 3, 3, 2, 2];

/** Celular: três caminhos grandes antes de qualquer campo. */
export function InicioCelular({ podeFalar, vozDisponivel, fotosLigadas, conferindoFotos, onLer, onFalar, onEscrever, onFotos, onPular, ...codigo }: CampoCodigoProps & {
  podeFalar: boolean; vozDisponivel: boolean; fotosLigadas: boolean; conferindoFotos: boolean;
  onLer: () => void; onFalar: () => void; onEscrever: () => void; onFotos: () => void; onPular: () => void;
}) {
  // A altura acompanha a tela: em celular alto os três caminhos chegam perto do polegar.
  const bloco = "flex h-[clamp(8rem,19dvh,10.5rem)] min-w-0 flex-col items-start justify-between rounded-[20px] p-[18px] text-left text-base font-semibold leading-[22px] transition-transform focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/70 focus-visible:ring-offset-2 focus-visible:ring-offset-card active:scale-[.98] motion-reduce:transition-none disabled:opacity-55";
  return (
    <div className="flex min-w-0 flex-col gap-3 pt-1">
      <button type="button" onClick={onLer} className={cn(bloco, "h-[clamp(10.5rem,27dvh,15rem)] bg-foreground p-5 text-background")}>
        <span aria-hidden className="mb-4 flex min-h-0 w-full flex-1 overflow-hidden">
          {BARRAS.map((largura, i) => <span key={i} style={{ flexGrow: largura }} className={cn("h-full basis-0", i % 2 === 0 && "bg-background")} />)}
        </span>
        <span className="font-display text-[19px] leading-[26px]">Ler código de barras</span>
      </button>
      <div className="grid min-w-0 grid-cols-2 gap-3">
        {podeFalar && (
          <button type="button" onClick={vozDisponivel ? onFalar : onEscrever} className={cn(bloco, "bg-primary text-primary-foreground")}>
            {vozDisponivel ? <Mic className="-ml-1 h-[30px] w-[30px]" strokeWidth={1.7} aria-hidden /> : <MessageSquareText className="h-[30px] w-[30px]" strokeWidth={1.7} aria-hidden />}
            {vozDisponivel ? "Falar o produto" : "Descrever o produto"}
          </button>
        )}
        <button type="button" onClick={onFotos} disabled={!fotosLigadas} className={cn(bloco, "bg-surface text-surface-foreground", !podeFalar && "col-span-2")}>
          <Camera className="h-[30px] w-[30px]" strokeWidth={1.7} aria-hidden />
          <span>Tirar fotos{!fotosLigadas && !conferindoFotos && <>{" "}<span className="block text-[13px] font-normal leading-[18px]">Ainda não ligado</span></>}</span>
        </button>
      </div>
      <div className="mt-3.5"><CampoCodigo {...codigo} inicio /></div>
      <button type="button" onClick={onPular} className="h-12 rounded-[10px] text-[15px] font-semibold text-foreground underline underline-offset-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/70">Preencher sem código</button>
    </div>
  );
}

export function AvisoRepetido({ produto, codigo, celular, abrindo, onAbrir, onOutro }: {
  produto: ProdutoExistenteResumo; codigo: string; celular: boolean; abrindo: boolean; onAbrir?: () => void; onOutro: () => void;
}) {
  const estoque = `${produto.estoque} em estoque`;
  const inativo = produto.ativo ? "" : " · inativo";
  const foto = produto.foto
    // eslint-disable-next-line @next/next/no-img-element
    ? <img src={produto.foto} alt="" className={cn("w-full object-contain", celular ? "h-[216px]" : "h-[60px]")} />
    : <Barcode className={cn("text-muted-foreground", celular ? "h-12 w-12" : "h-7 w-7")} aria-hidden />;
  if (celular) {
    return (
      <div className="flex min-w-0 flex-col gap-5">
        <div role="alert" className="min-w-0 rounded-[20px] bg-warning/20 p-5 text-foreground">
          <p className="font-display text-xl font-semibold leading-[26px]">Este código já está cadastrado</p>
          <p className="mt-1 break-all text-sm opacity-80">{codigo}</p>
          <div className="mt-[18px] grid h-[216px] place-items-center overflow-hidden rounded-[14px] bg-background">{foto}</div>
          <p className="mt-4 break-words text-[17px] font-semibold leading-6">{produto.nome}</p>
          <div className="mt-1.5 flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
            <span className="font-display text-[28px] font-semibold leading-[34px]">{reais(produto.preco)}</span>
            <span className="text-sm opacity-80">{estoque}{inativo}</span>
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-2">
          {onAbrir && <button type="button" disabled={abrindo} onClick={onAbrir} className={cn(botao.escuro, "h-[54px] rounded-[14px] text-base")}>{abrindo && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}Abrir produto</button>}
          <button type="button" onClick={onOutro} className={cn(botao.leve, "h-[50px] text-[15px]")}>Ler outro código</button>
        </div>
      </div>
    );
  }
  return (
    <div role="alert" className="mt-2 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-3 rounded-xl bg-warning/20 px-[18px] py-4 text-foreground">
      <div className="grid h-[60px] w-[60px] shrink-0 place-items-center overflow-hidden rounded-[10px] bg-background">{foto}</div>
      <div className="min-w-[200px] flex-1">
        <p className="text-[15px] font-bold">Este código já está cadastrado</p>
        <p className="mt-0.5 break-words text-sm">{produto.nome}</p>
        <p className="mt-0.5 text-[13px] opacity-80">{reais(produto.preco)} · {estoque}{produto.sku ? ` · SKU ${produto.sku}` : ""}{inativo}</p>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        <button type="button" onClick={onOutro} className={cn(botao.leve, "h-11 px-4 hover:bg-foreground/10 hover:text-foreground")}>Usar outro código</button>
        {onAbrir && <button type="button" disabled={abrindo} onClick={onAbrir} className={cn(botao.escuro, "h-11 px-5")}>{abrindo && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}Abrir produto</button>}
      </div>
    </div>
  );
}

const ONDAS = [14, 26, 40, 22, 34, 44, 18, 30, 12];
function Ondas({ repetir = 1 }: { repetir?: number }) {
  return (
    <div aria-hidden className="flex h-11 shrink-0 items-center gap-1">
      {Array.from({ length: repetir }, () => ONDAS).flat().map((altura, i) => (
        <span key={i} style={{ height: altura, animationDelay: `${(i % 5) * -220}ms` }} className="w-1 rounded-sm bg-primary motion-safe:animate-pulse" />
      ))}
    </div>
  );
}

export function Ouvindo({ titulo, falado, interino, previa, celular, finalizando, onPronto, onDescartar }: {
  titulo: string; falado: string; interino: string; previa: PreviaFala; celular: boolean; finalizando: boolean; onPronto: () => void; onDescartar: () => void;
}) {
  const [segundos, setSegundos] = useState(0);
  useEffect(() => {
    const inicio = Date.now();
    const timer = setInterval(() => setSegundos(Math.floor((Date.now() - inicio) / 1000)), 500);
    return () => clearInterval(timer);
  }, []);
  const estado = finalizando ? "Terminando de ouvir…" : `Ouvindo · ${Math.floor(segundos / 60)}:${String(segundos % 60).padStart(2, "0")}`;
  const texto = falado || interino
    ? <>{falado}{falado && interino ? " " : ""}<span className="text-muted-foreground">{interino}</span></>
    : <span className="text-muted-foreground">Fale nome, custo, venda e quantidade.</span>;
  if (celular) {
    return (
      <div role="group" aria-label="Falar o produto" className="absolute inset-0 z-20 flex min-w-0 flex-col bg-card px-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-4 text-card-foreground">
        <div className="flex shrink-0 items-center justify-between gap-3">
          <p className="font-display min-w-0 truncate text-[22px] font-semibold leading-7 tracking-tight">{titulo}</p>
          <button type="button" onClick={onDescartar} aria-label="Descartar fala" className={cn(botao.leve, "-mr-2.5 h-11 w-11 shrink-0")}><X className="h-5 w-5" aria-hidden /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto pt-3">
          <p className="text-sm font-semibold text-primary">{estado}</p>
          <p className="font-display mt-2 break-words text-[25px] font-medium leading-[34px] tracking-tight">{texto}</p>
          <dl className="mt-6 border-t border-border">
            {previa.map((item) => (
              <div key={item.campo} className="flex min-h-[46px] items-center justify-between gap-4 border-b border-border">
                <dt className="shrink-0 text-sm text-muted-foreground">{item.rotulo}</dt>
                <dd className={cn("min-w-0 truncate text-right", item.valor ? "font-semibold" : "text-muted-foreground")}>{item.valor || "ouvindo…"}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="flex shrink-0 flex-col items-center gap-3.5 pt-3">
          <Ondas repetir={2} />
          <button type="button" disabled={finalizando} onClick={onPronto} className={cn(botao.escuro, "h-[54px] w-full rounded-[14px] text-base")}>Pronto</button>
        </div>
      </div>
    );
  }
  return (
    <div role="group" aria-label="Falar o produto" className="mt-2 flex min-w-0 flex-wrap items-center gap-x-5 gap-y-3 rounded-xl border border-border bg-background px-[18px] py-4 text-foreground">
      <Ondas />
      <div className="min-w-[220px] flex-1">
        <p className="text-[13px] font-semibold text-primary">{estado}</p>
        <p className="mt-0.5 break-words text-[17px] leading-6">{texto}</p>
      </div>
      <div className="flex shrink-0 gap-2">
        <button type="button" onClick={onDescartar} className={cn(botao.leve, "h-11 px-3.5 text-muted-foreground")}>Descartar fala</button>
        <button type="button" disabled={finalizando} onClick={onPronto} className={cn(botao.escuro, "h-11 px-5")}>Pronto</button>
      </div>
    </div>
  );
}

/** Mesmo caminho da fala, digitado: para navegador sem voz ou loja barulhenta. */
export function EscreverFrase({ valor, onMudar, onPreencher, onCancelar }: { valor: string; onMudar: (v: string) => void; onPreencher: () => void; onCancelar: () => void }) {
  const id = useId();
  return (
    <div className="mt-2 min-w-0 rounded-xl border border-border bg-background p-3.5 text-foreground">
      <label htmlFor={id} className="mb-1.5 block text-[13px] font-medium">Descreva o produto em uma frase</label>
      <AreaTexto
        id={id} autoFocus rows={2} maxLength={2000} value={valor} onChange={(event) => onMudar(event.target.value)}
        onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); if (valor.trim()) onPreencher(); } }}
        placeholder="Nome, custo, venda e quantidade"
      />
      <div className="mt-2.5 flex justify-end gap-2">
        <button type="button" onClick={onCancelar} className={cn(botao.leve, "h-11 px-3.5")}>Voltar</button>
        <button type="button" disabled={!valor.trim()} onClick={onPreencher} className={cn(botao.escuro, "h-11 px-5")}>Preencher</button>
      </div>
    </div>
  );
}
