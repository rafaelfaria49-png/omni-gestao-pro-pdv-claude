/** Peças das fichas de cliente, fornecedor e serviço: mesma moldura da ficha de produto. */
import { useId, type InputHTMLAttributes, type ReactNode, type Ref } from "react";
import { Check, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { corTexto } from "./listas";
import { botao, TituloSecao } from "./produto-ficha/estrutura";

/** Faixa do topo: o dado que identifica o cadastro, grande, e os atalhos ao lado. */
export function FaixaCaptura({ rotulo, celular, children }: { rotulo: string; celular: boolean; children: ReactNode }) {
  return <section aria-label={rotulo} className={cn("min-w-0", !celular && "rounded-2xl bg-surface p-2 text-surface-foreground")}>{children}</section>;
}

/** Campo grande da faixa. `selo` aparece à direita ("Telefone novo", "CNPJ válido"). */
export function CampoGrande({ rotulo, icone, selo, ocupado = false, azul = false, celular, ref, ...props }: InputHTMLAttributes<HTMLInputElement> & {
  rotulo: string; icone: ReactNode; selo?: string; ocupado?: boolean; azul?: boolean; celular: boolean; ref?: Ref<HTMLInputElement>;
}) {
  const auto = useId();
  const id = props.id ?? auto;
  return (
    <div className="min-w-0 flex-1">
      <label htmlFor={id} className={celular ? "mb-2 block text-[15px] font-medium text-foreground" : "sr-only"}>{rotulo}</label>
      <div className={cn(
        "flex min-w-0 items-center gap-3.5 border pl-[18px] pr-3 focus-within:border-foreground/70 focus-within:ring-[3px] focus-within:ring-foreground/10 has-[[aria-invalid=true]]:border-destructive",
        celular ? "h-16 rounded-[14px] border-[1.5px] border-foreground" : "h-[60px] rounded-xl border-foreground/15",
        azul ? "border-info/50 bg-info/10" : "bg-card",
      )}>
        {!celular && <span aria-hidden className="shrink-0 text-foreground [&_svg]:h-6 [&_svg]:w-6">{icone}</span>}
        <input
          autoComplete="off" {...props} id={id} ref={ref}
          className="font-display h-full min-w-0 flex-1 text-ellipsis bg-transparent text-xl font-medium text-foreground outline-none placeholder:font-normal placeholder:text-muted-foreground disabled:opacity-60 max-sm:text-[22px]"
        />
        {ocupado
          ? <span className="flex shrink-0 items-center gap-1.5 text-[13px] text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />Conferindo</span>
          : selo && <span className={cn("flex shrink-0 items-center gap-1.5 text-[13px] font-semibold", corTexto("verde"))}><Check className="h-4 w-4" strokeWidth={2.5} aria-hidden />{selo}</span>}
      </div>
    </div>
  );
}

/** Aviso de que já existe um cadastro igual, com o caminho para abrir. */
export function AvisoExistente({ titulo, detalhe, figura, celular, abrir, onAbrir, outro, onOutro }: {
  titulo: string; detalhe: ReactNode; figura: ReactNode; celular: boolean; abrir: string; onAbrir: () => void; outro?: string; onOutro?: () => void;
}) {
  return (
    <div role="alert" className={cn("flex min-w-0 bg-warning/20 text-foreground", celular ? "mt-4 flex-col gap-4 rounded-[20px] p-5" : "mt-2 flex-wrap items-center gap-3.5 rounded-xl py-3 pl-[18px] pr-3.5")}>
      <div className="flex min-w-0 flex-1 items-center gap-3.5">
        {figura}
        <div className="min-w-0">
          <p className={cn("break-words font-semibold", corTexto("ambar"), celular ? "font-display text-lg leading-6" : "text-sm")}>{titulo}</p>
          <div className="mt-0.5 break-words text-sm opacity-80">{detalhe}</div>
        </div>
      </div>
      <div className={cn("flex min-w-0 gap-2", celular ? "flex-col" : "shrink-0 flex-wrap")}>
        {outro && onOutro && !celular && <button type="button" onClick={onOutro} className={cn(botao.leve, "h-11 px-4 hover:bg-foreground/10 hover:text-foreground")}>{outro}</button>}
        <button type="button" onClick={onAbrir} className={cn(botao.escuro, celular ? "h-[52px] rounded-xl text-base" : "h-11 px-4")}>{abrir}</button>
        {outro && onOutro && celular && <button type="button" onClick={onOutro} className={cn(botao.leve, "h-12 text-[15px]")}>{outro}</button>}
      </div>
    </div>
  );
}

/** Campos à esquerda, prévia e conferência à direita; no celular fica só o que se preenche. */
export function FichaColunas({ children, lateral }: { children: ReactNode; lateral: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-x-9 gap-y-7 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="flex min-w-0 flex-col gap-[18px]">{children}</div>
      <aside className="flex min-w-0 flex-col gap-4 max-sm:hidden">{lateral}</aside>
    </div>
  );
}

export function CartaoFicha({ titulo, children, className }: { titulo?: string; children: ReactNode; className?: string }) {
  return (
    <section aria-label={titulo} className={cn("min-w-0 rounded-2xl border border-border px-5 py-[18px]", className)}>
      {titulo && <TituloSecao>{titulo}</TituloSecao>}
      {children}
    </section>
  );
}

export type ItemConferencia = { texto: string; pronto: boolean };
/** Verde = conferido. Círculo vazio = ainda falta, e dá para salvar assim mesmo. */
export function Conferencia({ itens }: { itens: readonly ItemConferencia[] }) {
  return (
    <CartaoFicha titulo="Conferência">
      <ul className="mt-3 flex min-w-0 flex-col gap-2.5 text-sm">
        {itens.map((i) => (
          <li key={i.texto} className={cn("flex min-w-0 items-center gap-2.5", i.pronto ? "text-muted-foreground" : "text-foreground")}>
            {i.pronto
              ? <span aria-hidden className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[color-mix(in_oklab,var(--success)_70%,var(--foreground))] text-background"><Check className="h-3 w-3" strokeWidth={3} /></span>
              : <span aria-hidden className="h-5 w-5 shrink-0 rounded-full border-[1.5px] border-muted-foreground/60" />}
            <span className="min-w-0">{i.texto}<span className="sr-only">{i.pronto ? ": conferido" : ": falta"}</span></span>
          </li>
        ))}
      </ul>
    </CartaoFicha>
  );
}

/** Escolha de um toque, no lugar de uma lista que precisa abrir. */
export function Escolhas({ rotulo, opcoes, valor, onMudar, desabilitado = false }: {
  rotulo: string; opcoes: ReadonlyArray<{ value: string; label: string }>; valor: string; onMudar: (v: string) => void; desabilitado?: boolean;
}) {
  const nome = useId();
  return (
    <fieldset disabled={desabilitado} className="min-w-0">
      <legend className="mb-1.5 text-[13px] font-medium leading-[18px] text-foreground/80">{rotulo}</legend>
      <div className="flex min-w-0 flex-wrap gap-2 max-sm:gap-1.5">
        {opcoes.map((o) => (
          <label key={o.value} className={cn(
            "relative flex h-[46px] min-w-[72px] flex-1 cursor-pointer items-center justify-center whitespace-nowrap rounded-[10px] px-2.5 text-sm max-sm:min-w-[50px] max-sm:px-1 text-foreground transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-foreground/70 has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-card",
            valor === o.value ? "border-2 border-foreground bg-card font-semibold" : "border border-foreground/15 bg-background hover:bg-accent",
          )}>
            <input type="radio" name={nome} value={o.value} checked={valor === o.value} onChange={() => onMudar(o.value)} className="sr-only" />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function RodapeFicha({ aviso, salvar, salvando, bloqueado = false, celular, onCancelar, onSalvar }: {
  aviso?: ReactNode; salvar: string; salvando: boolean; bloqueado?: boolean; celular: boolean; onCancelar: () => void;
  /** Sem função, o botão envia o formulário em volta da ficha. */
  onSalvar?: () => void;
}) {
  return (
    <div aria-busy={salvando} className={cn("flex min-w-0 gap-2.5", celular ? "flex-col" : "flex-wrap items-center justify-end")}>
      {aviso && <div className="mr-auto min-w-0 text-sm text-muted-foreground">{aviso}</div>}
      {!celular && <button type="button" disabled={salvando} onClick={onCancelar} className={cn(botao.leve, "h-11 px-4")}>Cancelar</button>}
      <button type={onSalvar ? "button" : "submit"} disabled={salvando || bloqueado} onClick={onSalvar} className={cn(botao.primario, celular ? "h-[52px] w-full rounded-xl text-base" : "h-11 px-5")}>
        {salvando && <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden />}{salvando ? "Salvando…" : salvar}
      </button>
    </div>
  );
}
