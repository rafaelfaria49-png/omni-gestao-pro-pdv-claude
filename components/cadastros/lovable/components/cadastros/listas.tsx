/**
 * Peças comuns das listas do Cadastros: busca, filtros, linhas, valores em pt-BR e páginas.
 * O "!" nas tabelas e nos títulos vence `styles/operational-density.css`, que encolhe tudo.
 */
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { Building2, Camera, ChevronDown, ChevronLeft, ChevronRight, Download, Loader2, MessageCircle, Package, Search, SlidersHorizontal, X } from "lucide-react";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import { mensagemErroCadastro } from "@/lib/cadastros/nome-cadastro";
import { botao, Seletor, useCelular, useFocoPreso } from "./produto-ficha/estrutura";

export const fmtBRL = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** 33.333 → "33,3%". */
export const fmtPorcento = (n: number) =>
  `${n.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

/** Nome da lista no singular e no plural. */
export type NomeLista = readonly [um: string, varios: string];
export const contagem = (total: number, nome: NomeLista) => `${total.toLocaleString("pt-BR")} ${total === 1 ? nome[0] : nome[1]}`;

/** "—" é como o servidor diz "vazio". */
export const semTraco = (v?: string | null) => (!v || v === "—" ? "" : v);

export const abrirWhatsapp = (telefone: string) => {
  const digitos = telefone.replace(/\D/g, "");
  window.open(`https://wa.me/${digitos.startsWith("55") && digitos.length > 11 ? digitos : `55${digitos}`}`, "_blank", "noopener");
};

/* ───── Filtros e ordem ───── */

export const FILTRO_TODOS = "todos";

export type FiltroLista = {
  label: string;
  value: string;
  onChange: (value: string) => void;
  todos?: string;
  opcoes: ReadonlyArray<string | { value: string; label: string }>;
};

export type Ordem = { field: string; direction: "asc" | "desc" };
export type OpcaoOrdem = { label: string; ordem?: Ordem };

export const contarFiltrosAtivos = (filtros: readonly FiltroLista[]) =>
  filtros.filter((f) => f.value !== FILTRO_TODOS).length;

const limparFiltros = (filtros: readonly FiltroLista[]) =>
  filtros.forEach((f) => { if (f.value !== FILTRO_TODOS) f.onChange(FILTRO_TODOS); });

const opcoesDe = (f: FiltroLista) => [
  { value: FILTRO_TODOS, label: f.todos ?? "Todos" },
  ...f.opcoes.map((o) => (typeof o === "string" ? { value: o, label: o } : o)),
];

const mesmaOrdem = (a?: Ordem, b?: Ordem) => a?.field === b?.field && a?.direction === b?.direction;

const PILULA = "relative inline-flex h-[46px] min-w-0 max-w-[15rem] shrink-0 items-center gap-2 rounded-[10px] border bg-card pl-3.5 pr-3 text-sm font-medium text-foreground transition-colors hover:bg-accent hover:text-accent-foreground";

/** Botão que mostra o filtro e o valor escolhido; por baixo é uma lista comum, que funciona no teclado e no leitor de tela. */
function FiltroPilula({ filtro }: { filtro: FiltroLista }) {
  const opcoes = opcoesDe(filtro);
  const ligado = filtro.value !== FILTRO_TODOS;
  const texto = opcoes.find((o) => o.value === filtro.value)?.label ?? filtro.value;
  return (
    <div className={cn(PILULA, "focus-within:ring-2 focus-within:ring-foreground/70", ligado ? "border-foreground" : "border-foreground/15")}>
      <span aria-hidden className="min-w-0 truncate">{ligado ? `${filtro.label}: ${texto}` : filtro.label}</span>
      <ChevronDown className="h-4 w-4 shrink-0" aria-hidden />
      <select
        aria-label={filtro.label} value={filtro.value} onChange={(e) => filtro.onChange(e.target.value)}
        className="absolute inset-0 h-full w-full cursor-pointer bg-background text-foreground opacity-0"
      >
        {opcoes.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  );
}

/** Filtros do celular: tela cheia, com cada escolha à vista. Tudo vale na hora; o botão só volta para a lista. */
function TelaFiltros({ filtros, ordens, ordem, onOrdem, total, nome, onClose }: {
  filtros: readonly FiltroLista[]; ordens: readonly OpcaoOrdem[]; ordem?: Ordem; onOrdem?: (o?: Ordem) => void; total: number; nome: NomeLista; onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  useFocoPreso(ref, onClose);
  return (
    <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Filtros" className="fixed inset-0 z-50 flex min-w-0 flex-col bg-card text-card-foreground outline-none">
      <div className="flex shrink-0 items-center justify-between gap-3 pb-2 pl-5 pr-2.5 pt-3.5">
        <h2 className="font-display text-2xl! font-semibold leading-8! tracking-tight text-foreground">Filtros</h2>
        <button type="button" onClick={onClose} aria-label="Fechar filtros" className={cn(botao.leve, "h-11 w-11 text-muted-foreground")}><X className="h-[22px] w-[22px]" aria-hidden /></button>
      </div>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-[22px] overflow-y-auto px-5 pb-6 pt-1">
        {filtros.map((f) => {
          const opcoes = opcoesDe(f);
          return (
            <fieldset key={f.label} className="min-w-0">
              <legend className="mb-2 text-[13px] font-medium leading-[18px] text-foreground/80">{f.label}</legend>
              {opcoes.length > 7
                ? <Seletor aria-label={f.label} value={f.value} onChange={(e) => f.onChange(e.target.value)}>{opcoes.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</Seletor>
                : (
                  <div className="flex min-w-0 flex-wrap gap-2">
                    {opcoes.map((o) => (
                      <button
                        key={o.value} type="button" aria-pressed={f.value === o.value} onClick={() => f.onChange(o.value)}
                        className={cn(f.value === o.value ? botao.escuro : botao.contorno, "h-11 max-w-full px-4 font-medium")}
                      >
                        <span className="min-w-0 truncate">{o.label}</span>
                      </button>
                    ))}
                  </div>
                )}
            </fieldset>
          );
        })}
        {ordens.length > 0 && (
          <fieldset className="min-w-0">
            <legend className="mb-1 text-[13px] font-medium leading-[18px] text-foreground/80">Ordem</legend>
            {ordens.map((o) => (
              <label key={o.label} className="flex min-h-[52px] cursor-pointer items-center gap-3 border-b border-border text-base text-foreground last:border-b-0">
                <input type="radio" name="ordem-da-lista" checked={mesmaOrdem(o.ordem, ordem)} onChange={() => onOrdem?.(o.ordem)} className="h-5 w-5 shrink-0 accent-foreground" />
                {o.label}
              </label>
            ))}
          </fieldset>
        )}
      </div>
      <div className="flex shrink-0 gap-2.5 border-t border-border px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3">
        <button type="button" onClick={() => limparFiltros(filtros)} className={cn(botao.contorno, "h-[52px] rounded-xl px-5 text-base")}>Limpar</button>
        <button type="button" onClick={onClose} className={cn(botao.escuro, "h-[52px] flex-1 rounded-xl px-4 text-base")}>Ver {contagem(total, nome)}</button>
      </div>
    </div>
  );
}

/** Busca, filtros e exportação. No celular os filtros viram um botão que abre a tela cheia. */
export function BarraLista({ busca, onBusca, placeholder, filtros: filtrosDaTela, maisFiltros = [], ordens = [], ordem, onOrdem, onExport, total, nome, acao }: {
  busca: string;
  onBusca: (v: string) => void;
  placeholder: string;
  filtros: readonly FiltroLista[];
  /** Ficam atrás do botão "Mais filtros" no computador. */
  maisFiltros?: readonly FiltroLista[];
  ordens?: readonly OpcaoOrdem[];
  ordem?: Ordem;
  onOrdem?: (o?: Ordem) => void;
  /** Sem função, o botão não aparece: nada de prometer o que a lista não faz. */
  onExport?: () => Promise<void>;
  total: number;
  nome: NomeLista;
  acao?: ReactNode;
}) {
  const celular = useCelular();
  // Filtro sem nada para escolher não ocupa lugar.
  const filtros = filtrosDaTela.filter((f) => f.opcoes.length > 0 || f.value !== FILTRO_TODOS);
  const [exportando, setExportando] = useState(false);
  const ligadosEscondidos = contarFiltrosAtivos(maisFiltros);
  const [mais, setMais] = useState(ligadosEscondidos > 0);
  const [tela, setTela] = useState(false);
  const todos = [...filtros, ...maisFiltros];
  const ativos = contarFiltrosAtivos(todos);

  const exportar = async () => {
    if (!onExport) return;
    setExportando(true);
    try {
      await onExport();
    } catch (e) {
      toast.error(mensagemErroCadastro(e, "Não foi possível gerar a planilha. Tente de novo."));
    } finally {
      setExportando(false);
    }
  };

  const campo = (
    <label className={cn("flex h-12 min-w-0 flex-1 items-center gap-2.5 rounded-xl bg-foreground/[0.05] px-3.5 text-muted-foreground focus-within:ring-2 focus-within:ring-foreground/70", "sm:h-[46px] sm:basis-[300px] sm:rounded-[10px] sm:border sm:border-foreground/15 sm:bg-card")}>
      <Search className="h-5 w-5 shrink-0" aria-hidden />
      <input
        type="search" aria-label="Buscar" placeholder={placeholder} value={busca} onChange={(e) => onBusca(e.target.value)}
        className="h-full min-w-0 flex-1 bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground sm:text-[15px]"
      />
    </label>
  );

  if (celular) {
    return (
      <div data-lista-barra className="min-w-0">
        <div className="flex min-w-0 gap-2">
          {campo}
          {(todos.length > 0 || ordens.length > 0) && (
            <button
              type="button" onClick={() => setTela(true)} aria-label={ativos > 0 ? `Filtros, ${ativos} ligado${ativos > 1 ? "s" : ""}` : "Filtros"}
              className={cn(botao.leve, "relative h-12 w-12 shrink-0 rounded-xl bg-foreground/[0.05]")}
            >
              <SlidersHorizontal className="h-5 w-5" aria-hidden />
              {ativos > 0 && <span aria-hidden className="absolute -right-1 -top-1 grid h-5 min-w-5 place-items-center rounded-full bg-foreground px-1 text-xs font-semibold text-background">{ativos}</span>}
            </button>
          )}
          {acao}
        </div>
        {tela && <TelaFiltros filtros={todos} ordens={ordens} ordem={ordem} onOrdem={onOrdem} total={total} nome={nome} onClose={() => setTela(false)} />}
      </div>
    );
  }

  const limpar = ativos > 0 && <button type="button" onClick={() => limparFiltros(todos)} className={cn(botao.leve, "h-[46px] px-3.5")}>Limpar filtros</button>;
  return (
    <div data-lista-barra className="flex min-w-0 flex-wrap gap-2.5">
      {campo}
      {filtros.map((f) => <FiltroPilula key={f.label} filtro={f} />)}
      {maisFiltros.length > 0 && (
        <button type="button" aria-expanded={mais} onClick={() => setMais(!mais)} className={cn(PILULA, "border-foreground/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/70")}>
          Mais filtros{!mais && ligadosEscondidos > 0 && ` (${ligadosEscondidos})`} <ChevronDown className={cn("h-4 w-4 transition-transform motion-reduce:transition-none", mais && "rotate-180")} aria-hidden />
        </button>
      )}
      {!mais && limpar}
      {onExport && (
        <button
          type="button" onClick={() => void exportar()} disabled={exportando || total === 0}
          title="Baixar planilha com o resultado da busca e dos filtros" className={cn(botao.contorno, "h-[46px] shrink-0 px-4")}
        >
          {exportando ? <Loader2 className="h-5 w-5 animate-spin motion-reduce:animate-none" aria-hidden /> : <Download className="h-5 w-5" aria-hidden />}
          {exportando ? "Gerando planilha…" : "Exportar"}
        </button>
      )}
      {acao}
      {mais && (
        <div className="flex min-w-0 basis-full flex-wrap gap-2.5">
          {maisFiltros.map((f) => <FiltroPilula key={f.label} filtro={f} />)}
          {limpar}
        </div>
      )}
    </div>
  );
}

/* ───── Tabela ───── */

export function Tabela({ children, rodape, apagada = false }: { children: ReactNode; rodape: ReactNode; apagada?: boolean }) {
  return (
    <div className={cn("min-w-0 max-w-full overflow-hidden rounded-[14px] border border-border bg-card text-card-foreground transition-opacity", apagada && "opacity-60")}>
      {/* `relative`: sem ele o texto só para leitor de tela escapa desta caixa e a página inteira rola para o lado. */}
      <div className="relative min-w-0 max-w-full overflow-x-auto"><table className="w-full min-w-[960px]">{children}</table></div>
      {rodape}
    </div>
  );
}

const TH = "h-[42px] whitespace-nowrap border-b border-border px-3! py-0! text-left text-[13px]! font-medium! text-muted-foreground";

/** Coluna. Com `campo`, o título vira botão de ordenar. */
export function Th({ children, largura, direita = false, campo, primeira = "asc", ordem, onOrdem }: {
  children?: ReactNode; largura?: string; direita?: boolean; campo?: string; primeira?: Ordem["direction"]; ordem?: Ordem; onOrdem?: (o: Ordem) => void;
}) {
  const ativa = campo !== undefined && ordem?.field === campo;
  return (
    <th scope="col" style={{ width: largura }} aria-sort={ativa ? (ordem?.direction === "asc" ? "ascending" : "descending") : undefined} className={cn(TH, direita && "text-right")}>
      {campo && onOrdem ? (
        <button
          type="button" onClick={() => onOrdem({ field: campo, direction: ativa ? (ordem?.direction === "asc" ? "desc" : "asc") : primeira })}
          className={cn("inline-flex h-[42px] items-center gap-1 rounded-md hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/70", ativa && "text-foreground")}
        >
          {children}
          {ativa && <ChevronDown className={cn("h-3.5 w-3.5", ordem?.direction === "asc" && "rotate-180")} strokeWidth={2.4} aria-hidden />}
        </button>
      ) : children}
    </th>
  );
}

export function Td({ children, direita = false, className }: { children?: ReactNode; direita?: boolean; className?: string }) {
  return <td className={cn("px-3! py-2.5! align-middle text-sm! leading-5! text-foreground", direita && "text-right tabular-nums", className)}>{children}</td>;
}

/** A linha inteira abre o cadastro; botões e caixas dentro dela continuam fazendo só o que dizem. */
export function LinhaLista({ onAbrir, marcada = false, apagada = false, children }: { onAbrir: () => void; marcada?: boolean; apagada?: boolean; children: ReactNode }) {
  const clicar = (e: MouseEvent<HTMLTableRowElement>) => {
    if ((e.target as HTMLElement).closest("button, a, input, label, [role=checkbox]")) return;
    onAbrir();
  };
  return (
    <tr onClick={clicar} className={cn("cursor-pointer border-b border-border transition-colors last:border-b-0 hover:bg-foreground/[0.03]", marcada && "bg-foreground/[0.05]", apagada && "text-muted-foreground")}>{children}</tr>
  );
}

/** Caixa de marcar com área de toque maior que o desenho: errar por pouco não abre a ficha. */
export function Marcador({ rotulo, marcado, onMudar }: { rotulo: string; marcado: boolean; onMudar: (marcado: boolean) => void }) {
  return (
    <label className="-ml-2 grid h-10 w-9 cursor-pointer place-items-center">
      <Checkbox
        aria-label={rotulo} checked={marcado} onCheckedChange={(v) => onMudar(v === true)}
        className="h-[18px] w-[18px] border-foreground/45 data-[state=checked]:border-foreground data-[state=checked]:bg-foreground data-[state=checked]:text-background dark:border-foreground/45 dark:data-[state=checked]:border-foreground dark:data-[state=checked]:bg-foreground"
      />
    </label>
  );
}

export const VAZIO = <span className="text-muted-foreground">—</span>;

export function DuasLinhas({ titulo, apoio, forte = true }: { titulo: ReactNode; apoio?: ReactNode; forte?: boolean }) {
  return (
    <div className="min-w-0">
      <div className={cn("break-words", forte && "font-semibold")}>{titulo}</div>
      {apoio && <div className="text-[13px] leading-[18px] text-muted-foreground">{apoio}</div>}
    </div>
  );
}

export function BotaoAbrir({ nome, onClick }: { nome: string; onClick: () => void }) {
  return <button type="button" onClick={onClick} aria-label={`Abrir ${nome}`} className={cn(botao.leve, "h-11 shrink-0 px-3")}>Abrir</button>;
}

export function BotaoWhatsapp({ nome, telefone }: { nome: string; telefone?: string }) {
  const numero = semTraco(telefone);
  if (!numero) return null;
  return (
    <button type="button" onClick={() => abrirWhatsapp(numero)} aria-label={`Conversar com ${nome} no WhatsApp`} title="Abrir WhatsApp" className={cn(botao.leve, "h-11 w-11 shrink-0", COR.verde)}>
      <MessageCircle className="h-5 w-5" aria-hidden />
    </button>
  );
}

/* ───── Lista do celular ───── */

export const ListaCelular = ({ children, rodape }: { children: ReactNode; rodape?: ReactNode }) => (
  <div className="min-w-0"><ul className="min-w-0">{children}</ul>{rodape}</div>
);

export function ItemCelular({ figura, titulo, apoio, direita, onAbrir }: { figura?: ReactNode; titulo: string; apoio?: ReactNode; direita?: ReactNode; onAbrir: () => void }) {
  return (
    <li className="flex min-h-[72px] min-w-0 items-center gap-3 border-b border-border last:border-b-0">
      {figura}
      <button type="button" onClick={onAbrir} className="min-w-0 flex-1 rounded-md py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/70">
        <span className="block text-[15px] font-semibold leading-[21px] text-foreground [overflow-wrap:anywhere]">{titulo}</span>
        {apoio && <span className="mt-px block text-sm leading-[19px] text-muted-foreground">{apoio}</span>}
      </button>
      {direita}
    </li>
  );
}

/* ───── Selos, avatar e foto ───── */

/** Texto escuro o bastante para ler em qualquer tema: a cor do sistema puxada para a cor do texto. */
const COR = {
  verde: "text-[color-mix(in_oklab,var(--success)_60%,var(--foreground))]",
  ambar: "text-[color-mix(in_oklab,var(--warning)_45%,var(--foreground))]",
  rubro: "text-[color-mix(in_oklab,var(--destructive)_85%,var(--foreground))]",
  neutro: "text-foreground/80",
};
const FUNDO = {
  verde: "bg-[color-mix(in_oklab,var(--success)_16%,transparent)]",
  ambar: "bg-[color-mix(in_oklab,var(--warning)_26%,transparent)]",
  rubro: "bg-[color-mix(in_oklab,var(--destructive)_13%,transparent)]",
  neutro: "bg-foreground/[0.06]",
};
export type Tom = keyof typeof COR;
export const corTexto = (tom: Tom) => COR[tom];

export function Selo({ children, tom = "neutro", title }: { children: ReactNode; tom?: Tom; title?: string }) {
  return <span title={title} className={cn("inline-block max-w-full rounded-[7px] px-2 py-[3px] text-[13px] font-medium leading-[18px]", FUNDO[tom], COR[tom])}>{children}</span>;
}

/** `grande` = lista do celular · `ficha` = prévia ao lado da ficha. */
export function Avatar({ nome, empresa = false, grande = false, ficha = false }: { nome: string; empresa?: boolean; grande?: boolean; ficha?: boolean }) {
  const iniciais = nome.trim().split(/\s+/).map((p) => p[0] ?? "").slice(0, 2).join("").toLocaleUpperCase("pt-BR");
  return (
    <span aria-hidden className={cn("grid shrink-0 place-items-center font-semibold", ficha ? "h-14 w-14 text-base" : grande ? "h-11 w-11 text-sm" : "h-[42px] w-[42px] text-sm", empresa ? "rounded-[11px] bg-foreground text-background" : "rounded-full bg-foreground/10 text-foreground")}>
      {empresa ? <Building2 className="h-5 w-5" /> : iniciais}
    </span>
  );
}

/** `foto`: endereço da capa · `null` = ainda sem foto · ausente = fotos não estão ligadas nesta loja. */
export function FotoProduto({ nome, foto, grande = false, onColocar }: { nome: string; foto?: string | null; grande?: boolean; onColocar: () => void }) {
  const [falhou, setFalhou] = useState<string | null>(null);
  const tamanho = cn("shrink-0 rounded-[10px]", grande ? "h-14 w-14" : "h-[52px] w-[52px]");
  if (foto && falhou !== foto) {
    // Endereço público do bucket: não passa pelo otimizador do Next.
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={foto} alt="" loading="lazy" decoding="async" onError={() => setFalhou(foto)} className={cn(tamanho, "bg-foreground/[0.05] object-cover")} />;
  }
  if (foto === null) {
    return (
      <button type="button" onClick={onColocar} aria-label={`Colocar foto em ${nome}`} title="Colocar foto" className={cn(tamanho, "grid place-items-center border-[1.5px] border-dashed border-foreground/35 bg-card text-muted-foreground hover:border-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/70")}>
        <Camera className="h-5 w-5" aria-hidden />
      </button>
    );
  }
  return <span aria-hidden className={cn(tamanho, "grid place-items-center bg-foreground/[0.05] text-muted-foreground")}><Package className="h-5 w-5" /></span>;
}

/* ───── Estados e páginas ───── */

export function ListaCarregando({ nome }: { nome: NomeLista }) {
  return (
    <div role="status" aria-label={`Carregando ${nome[1]}`} className="min-w-0 space-y-px overflow-hidden rounded-[14px] border border-border bg-card">
      {[1, 2, 3, 4, 5, 6].map((i) => (
        <div key={i} className="flex h-[72px] items-center gap-3 px-4">
          <span className="h-[42px] w-[42px] shrink-0 animate-pulse rounded-[10px] bg-foreground/[0.07] motion-reduce:animate-none" />
          <span className="h-4 w-2/5 animate-pulse rounded bg-foreground/[0.07] motion-reduce:animate-none" />
        </div>
      ))}
    </div>
  );
}

export function ListaErro({ children, onTentar, ocupado = false, testId }: { children: ReactNode; onTentar?: () => void; ocupado?: boolean; testId?: string }) {
  return (
    <div role="alert" data-testid={testId} className={cn("flex min-w-0 flex-wrap items-center gap-3 rounded-[14px] px-4 py-3 text-sm", FUNDO.rubro, COR.rubro)}>
      <span className="min-w-0 flex-1">{children}</span>
      {onTentar && <button type="button" onClick={onTentar} disabled={ocupado} className={cn(botao.contorno, "h-11 shrink-0 px-4")}>Tentar novamente</button>}
    </div>
  );
}

/** Lista sem linhas: diz se falta cadastrar ou se foi a busca que não achou. */
export function ListaVazia({ nome, filtrando, children }: { nome: NomeLista; filtrando: boolean; children?: ReactNode }) {
  return (
    <div className="min-w-0 rounded-[14px] border border-border bg-card px-6 py-12 text-center text-sm text-muted-foreground">
      <p>{filtrando ? `Nada encontrado em ${nome[1]} com essa busca e esses filtros.` : `Ainda não há ${nome[1]} nesta loja.`}</p>
      {children}
    </div>
  );
}

export function RodapeLista({ page = 1, pageSize, total, nome, onPage }: { page?: number; pageSize?: number; total: number; nome: NomeLista; onPage?: (page: number) => void }) {
  const ultima = pageSize ? Math.max(1, Math.ceil(total / pageSize)) : 1;
  const n = (v: number) => v.toLocaleString("pt-BR");
  const seta = cn(botao.leve, "h-11 w-11 disabled:opacity-45");
  const topo = useRef<HTMLDivElement | null>(null);
  const ir = (p: number) => {
    onPage?.(p);
    // Quem estava no fim da página volta para o começo da lista.
    topo.current?.parentElement?.scrollIntoView?.({ block: "start" });
  };
  return (
    <div ref={topo} className="flex min-h-[52px] min-w-0 flex-wrap items-center justify-between gap-2 border-t border-border px-3.5 py-2 text-sm text-muted-foreground max-sm:px-0">
      <span className="min-w-0">
        {ultima === 1 || !pageSize ? contagem(total, nome) : `${n((page - 1) * pageSize + 1)} a ${n(Math.min(page * pageSize, total))} de ${contagem(total, nome)}`}
      </span>
      {ultima > 1 && onPage && (
        <div className="flex items-center gap-1">
          <button type="button" disabled={page <= 1} onClick={() => ir(page - 1)} aria-label="Página anterior" className={seta}><ChevronLeft className="h-5 w-5" aria-hidden /></button>
          <span className="tabular-nums text-foreground">{n(page)} de {n(ultima)}</span>
          <button type="button" disabled={page >= ultima} onClick={() => ir(page + 1)} aria-label="Próxima página" className={seta}><ChevronRight className="h-5 w-5" aria-hidden /></button>
        </div>
      )}
    </div>
  );
}

/** Barra que aparece quando há linhas marcadas. */
export function BarraSelecao({ quantos, children, onLimpar }: { quantos: number; children: ReactNode; onLimpar: () => void }) {
  if (quantos === 0) return null;
  return (
    <div role="region" aria-label="Ações para os marcados" className="fixed bottom-6 left-1/2 z-40 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-wrap items-center gap-2 rounded-2xl bg-foreground py-2 pl-5 pr-2 text-sm text-background shadow-2xl">
      <span className="mr-2 font-medium">{quantos === 1 ? "1 marcado" : `${quantos} marcados`}</span>
      {children}
      <button type="button" onClick={onLimpar} aria-label="Desmarcar todos" className="grid h-11 w-11 place-items-center rounded-[10px] hover:bg-background/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-background"><X className="h-5 w-5" aria-hidden /></button>
    </div>
  );
}
export const botaoSelecao = "inline-flex h-11 items-center rounded-[10px] bg-background/15 px-4 text-sm font-semibold text-background transition-colors hover:bg-background/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-background disabled:opacity-60";

/** Espera a pessoa parar de digitar antes de buscar no servidor. */
export function useBuscaComEspera(aoMudar: () => void, inicial = "") {
  const [texto, setTexto] = useState(inicial);
  const [busca, setBusca] = useState(inicial.trim());
  const aoMudarRef = useRef(aoMudar);
  aoMudarRef.current = aoMudar;
  useEffect(() => {
    if (texto.trim() === busca) return;
    const t = setTimeout(() => { setBusca(texto.trim()); aoMudarRef.current(); }, 300);
    return () => clearTimeout(t);
  }, [texto, busca]);
  return { texto, setTexto, busca };
}
