import { Check, Minus } from "lucide-react";
import { cn } from "@/lib/utils";
import { resumoFaltantes, type ItemProntidao } from "@/lib/cadastros/produto-ficha/anuncio";
import { Linha, TituloSecao } from "./estrutura";

export function PreviaProduto({ nome, preco, detalhe, foto }: { nome: string; preco: string; detalhe: string; foto: string | null }) {
  return (
    <div className="min-w-0 overflow-hidden rounded-2xl border border-border" aria-hidden>
      <div className="grid h-[236px] place-items-center bg-muted">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {foto ? <img src={foto} alt="" className="h-[236px] w-full object-contain" /> : <p className="text-[13px] text-muted-foreground">A foto de capa aparece aqui</p>}
      </div>
      <div className="min-w-0 px-[18px] pb-[18px] pt-4">
        <p className={cn("min-h-[44px] break-words text-[15px] font-medium leading-[22px]", nome ? "text-foreground" : "text-muted-foreground")}>{nome || "Nome do produto"}</p>
        <p className="font-display mt-2 truncate text-[32px] font-semibold leading-[38px] tracking-tight text-foreground">{preco}</p>
        <p className="mt-1 truncate text-[13px] text-muted-foreground">{detalhe}</p>
      </div>
    </div>
  );
}

function ListaProntidao({ itens }: { itens: ItemProntidao[] }) {
  return (
    <>
      <div aria-hidden className="mb-3.5 grid grid-cols-8 gap-1">
        {itens.map((i) => <span key={i.chave} className={cn("h-1.5 rounded-full", i.pronto ? "bg-success" : "bg-muted-foreground/25")} />)}
      </div>
      <ul className="grid grid-cols-2 gap-x-3 gap-y-2">
        {itens.map((i) => (
          <li key={i.chave} className={cn("flex min-w-0 items-center gap-2 text-[13px]", i.pronto ? "text-muted-foreground" : "font-semibold text-foreground")}>
            {i.pronto ? <Check className="h-4 w-4 shrink-0 text-success" aria-hidden /> : <Minus className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />}
            <span className="min-w-0 truncate">{i.rotulo}<span className="sr-only">{i.pronto ? ": pronto" : ": falta"}</span></span>
          </li>
        ))}
      </ul>
      <p className="mt-3.5 text-[13px] leading-[19px] text-muted-foreground">Não impede salvar. O anúncio será publicado por aqui quando a integração for liberada.</p>
    </>
  );
}

const conta = (itens: ItemProntidao[]) => `${itens.filter((i) => i.pronto).length} de ${itens.length}`;

export function ProntidaoLateral({ itens }: { itens: ItemProntidao[] }) {
  return (
    <div className="min-w-0">
      <div className="mb-2.5 flex items-baseline justify-between gap-3">
        <TituloSecao className="text-[15px]">Pronto para o Mercado Livre</TituloSecao>
        <span className="text-[13px] font-semibold text-foreground">{conta(itens)}</span>
      </div>
      <ListaProntidao itens={itens} />
    </div>
  );
}

export function ProntidaoLinha({ itens }: { itens: ItemProntidao[] }) {
  return <Linha titulo={`Pronto para o Mercado Livre: ${conta(itens)}`} resumo={resumoFaltantes(itens)}><ListaProntidao itens={itens} /></Linha>;
}
