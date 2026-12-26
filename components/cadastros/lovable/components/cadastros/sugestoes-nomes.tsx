/** Nomes já usados na loja, a um toque: a mesma palavra deixa de ser digitada de três jeitos. */
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { chaveNomeCadastro, correspondeBuscaCadastro, unirNomesCadastro } from "@/lib/cadastros/nome-cadastro";
import { compararNomes } from "@/lib/cadastros/nomes-parecidos";
import { alternarTag, lerTags } from "@/lib/cadastros/produto-ficha/escolhas";

const mesmo = (a: string, b: string) => chaveNomeCadastro(a) === chaveNomeCadastro(b);

export function SugestoesNomes({ nome, opcoes, valor, onChange, varios = false, maximo = 8 }: {
  /** Dito pelo leitor de tela antes dos botões ("Cargos já usados"). */
  nome: string; opcoes: readonly string[]; valor: string; onChange: (valor: string) => void;
  /** Vários nomes separados por vírgula: o toque liga e desliga cada um. */
  varios?: boolean; maximo?: number;
}) {
  const unicos = unirNomesCadastro(opcoes);
  const partes = varios ? lerTags(valor) : [valor.trim()].filter(Boolean);
  // O último pedaço ainda sendo digitado filtra a lista; nomes completos não.
  const ultimo = /[,;]\s*$/.test(valor) ? "" : partes.at(-1) ?? "";
  const digitando = unicos.some((o) => mesmo(o, ultimo)) ? "" : ultimo;
  const marcado = (o: string) => partes.some((p) => mesmo(p, o));
  const visiveis = unicos.filter((o) => !digitando || correspondeBuscaCadastro([o], digitando) || compararNomes(o, digitando) || (varios && marcado(o))).slice(0, maximo);
  if (visiveis.length === 0) return null;
  const escolher = (o: string) => {
    if (!varios) onChange(marcado(o) ? "" : o);
    else if (digitando) onChange(alternarTag(partes.slice(0, -1).join(", "), o));
    else onChange(alternarTag(valor, o));
  };
  return (
    <div role="group" aria-label={nome} className="mt-2 flex min-w-0 flex-wrap gap-1.5">
      {visiveis.map((o) => (
        <button
          key={o} type="button" aria-pressed={marcado(o)} onClick={() => escolher(o)}
          className={cn(
            "inline-flex min-h-8 min-w-0 max-w-full items-center gap-1 rounded-full border px-3 text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/70",
            marcado(o) ? "border-foreground bg-foreground text-background" : "border-border bg-card text-foreground hover:bg-accent hover:text-accent-foreground",
          )}
        >
          {marcado(o) && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden />}<span className="truncate">{o}</span>
        </button>
      ))}
    </div>
  );
}
