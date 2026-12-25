import { Check, ImageIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { resumoFaltantes, type ItemProntidao } from "@/lib/cadastros/produto-ficha/anuncio";
import { Linha, TituloSecao } from "./estrutura";

export function PreviaProduto({ nome, preco, detalhe, foto }: { nome: string; preco: number | null; detalhe: string; foto: string | null }) {
  return (
    <div className="min-w-0 overflow-hidden rounded-2xl border border-border" aria-hidden>
      {foto ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={foto} alt="" className="h-[176px] w-full bg-background object-contain" />
      ) : (
        <div className="flex h-[132px] flex-col items-center justify-center gap-2 bg-background text-muted-foreground">
          <ImageIcon className="h-6 w-6" strokeWidth={1.5} />
          <span className="text-[13px]">A foto de capa aparece aqui</span>
        </div>
      )}
      <div className="min-w-0 border-t border-border px-[18px] py-4">
        <div className={cn("line-clamp-2 break-words text-[15px] font-medium leading-[21px]", nome ? "text-foreground" : "text-muted-foreground")}>{nome || "Nome do produto"}</div>
        <div className={cn("font-display mt-1.5 truncate text-[30px] font-semibold leading-9 tracking-tight", preco ? "text-foreground" : "text-muted-foreground/60")}>
          {(preco ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}
        </div>
        <div className="mt-0.5 truncate text-[13px] leading-[19px] text-muted-foreground">{detalhe}</div>
      </div>
    </div>
  );
}

type ProntidaoProps = { itens: ItemProntidao[]; onIr: (chave: ItemProntidao["chave"]) => void };
const conta = (itens: ItemProntidao[]) => `${itens.filter((i) => i.pronto).length} de ${itens.length}`;

/** Cada item leva ao campo. O círculo vazio é o que falta; o verde, o que já está pronto. */
function ListaProntidao({ itens, onIr }: ProntidaoProps) {
  const prontos = itens.filter((i) => i.pronto).length;
  return (
    <>
      <div aria-hidden className="h-1 overflow-hidden rounded-full bg-foreground/10">
        <div className="h-full rounded-full bg-success transition-[width] duration-300 motion-reduce:transition-none" style={{ width: `${(prontos / itens.length) * 100}%` }} />
      </div>
      <ul className="mt-2.5 grid grid-flow-col grid-cols-[minmax(0,5fr)_minmax(0,7fr)] gap-x-2" style={{ gridTemplateRows: `repeat(${Math.ceil(itens.length / 2)}, auto)` }}>
        {itens.map((i) => (
          <li key={i.chave} className="min-w-0">
            <button
              type="button" onClick={() => onIr(i.chave)}
              className="-ml-2 flex h-11 w-[calc(100%+0.5rem)] min-w-0 items-center gap-2.5 rounded-lg px-2 text-left text-sm text-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/70 sm:h-[34px]"
            >
              {i.pronto
                ? <span aria-hidden className="grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full bg-success text-background"><Check className="h-3 w-3" strokeWidth={3} /></span>
                : <span aria-hidden className="h-[18px] w-[18px] shrink-0 rounded-full border-[1.5px] border-muted-foreground/50" />}
              <span className={cn("min-w-0 truncate", i.pronto && "text-muted-foreground")}>{i.rotulo}<span className="sr-only">{i.pronto ? ": preenchido" : ": falta preencher"}</span></span>
            </button>
          </li>
        ))}
      </ul>
      <div className="mt-2 text-[13px] leading-[19px] text-muted-foreground">
        {prontos === itens.length ? "Tudo pronto. " : "Você pode salvar sem completar. "}O envio ao Mercado Livre ainda não está ligado.
      </div>
    </>
  );
}

export function ProntidaoLateral(props: ProntidaoProps) {
  return (
    <section aria-label="Pronto para o Mercado Livre" className="min-w-0 rounded-2xl border border-border px-[18px] pb-4 pt-3.5">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <TituloSecao className="text-[15px]">Pronto para o Mercado Livre</TituloSecao>
        <span className="shrink-0 text-[13px] tabular-nums text-muted-foreground">{conta(props.itens)}</span>
      </div>
      <ListaProntidao {...props} />
    </section>
  );
}

export function ProntidaoLinha(props: ProntidaoProps) {
  return <Linha titulo={`Pronto para o Mercado Livre: ${conta(props.itens)}`} resumo={resumoFaltantes(props.itens)}><ListaProntidao {...props} /></Linha>;
}
