/** Peças comuns das listas do Cadastros HUB: valores em pt-BR, filtros e páginas. */
import { Card, Field, Select } from "./ui-kit";

export const fmtBRL = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** 33.333 → "33,3%". */
export const fmtPorcento = (n: number) =>
  `${n.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

export const FILTRO_TODOS = "todos";

export type FiltroLista = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  todos?: string;
  opcoes: ReadonlyArray<string | { value: string; label: string }>;
};

export const contarFiltrosAtivos = (filtros: readonly FiltroLista[]) =>
  filtros.filter((f) => f.value !== FILTRO_TODOS).length;

export function PainelFiltros({ filtros }: { filtros: readonly FiltroLista[] }) {
  return (
    <Card className="mb-4 bg-muted/20 border border-border/80 p-4 transition-all animate-fade-in">
      <div className="grid min-w-0 grid-cols-2 gap-3 sm:grid-cols-4">
        {filtros.map((f) => (
          <Field key={f.label} label={f.label}>
            <Select value={f.value} onChange={(e) => f.onChange(e.target.value)}>
              <option value={FILTRO_TODOS}>{f.todos ?? "Todos"}</option>
              {f.opcoes.map((o) => {
                const { value, label } = typeof o === "string" ? { value: o, label: o } : o;
                return <option key={value} value={value}>{label}</option>;
              })}
            </Select>
          </Field>
        ))}
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <button
          type="button"
          onClick={() => filtros.forEach((f) => { if (f.value !== FILTRO_TODOS) f.onChange(FILTRO_TODOS); })}
          className="text-xs text-muted-foreground hover:text-foreground font-medium transition"
        >
          Limpar Filtros
        </button>
      </div>
    </Card>
  );
}

/** Lista sem linhas: diz se falta cadastrar ou se foi a busca que não achou. */
export function ListaVazia({ nome, filtrando }: { nome: string; filtrando: boolean }) {
  return (
    <Card className="mb-4 border border-border bg-muted/20 p-6 text-center text-sm text-muted-foreground">
      {filtrando ? `Nada encontrado em ${nome} com essa busca e esses filtros.` : `Ainda não há ${nome} nesta loja.`}
    </Card>
  );
}

export function Paginacao({ page, pageSize, total, nome, onPage }: {
  page: number;
  pageSize: number;
  total: number;
  nome: string;
  onPage: (page: number) => void;
}) {
  if (total <= pageSize) return null;
  const ultima = Math.ceil(total / pageSize);
  const botao = "rounded-md border border-border bg-background px-3 py-1.5 text-xs text-foreground transition hover:bg-accent disabled:opacity-40";
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-3">
      <span className="text-xs text-muted-foreground">
        {Math.min((page - 1) * pageSize + 1, total).toLocaleString("pt-BR")}
        {" – "}
        {Math.min(page * pageSize, total).toLocaleString("pt-BR")}
        {" de "}
        {total.toLocaleString("pt-BR")} {nome}
      </span>
      <div className="flex items-center gap-1.5">
        <button type="button" disabled={page === 1} onClick={() => onPage(page - 1)} className={botao}>← Anterior</button>
        <span className="min-w-[6rem] text-center text-xs text-muted-foreground">
          Página {page} de {ultima}
        </span>
        <button type="button" disabled={page >= ultima} onClick={() => onPage(page + 1)} className={botao}>Próxima →</button>
      </div>
    </div>
  );
}
