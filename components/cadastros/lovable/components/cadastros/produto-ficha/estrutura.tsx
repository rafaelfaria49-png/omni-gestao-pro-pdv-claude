import { useEffect, useRef, useState, type InputHTMLAttributes, type ReactNode, type Ref, type RefObject, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { ChevronDown, ChevronRight, X } from "lucide-react";
import { cn } from "@/lib/utils";

/** Celular = a ficha ocupa a tela inteira e começa pela captura. */
const CELULAR = "(max-width: 639px)";
export function useCelular(): boolean {
  const [celular, setCelular] = useState(() => typeof window !== "undefined" && window.matchMedia?.(CELULAR)?.matches === true);
  useEffect(() => {
    const media = window.matchMedia?.(CELULAR);
    if (!media?.addEventListener) return;
    const mudar = () => setCelular(media.matches);
    media.addEventListener("change", mudar);
    return () => media.removeEventListener("change", mudar);
  }, []);
  return celular;
}

/** Tab circula dentro da janela; ao fechar, o foco volta para quem abriu. Escape só quando `onEscape` vier. */
export function useFocoPreso(ref: RefObject<HTMLElement | null>, onEscape?: () => void) {
  const escaparRef = useRef(onEscape);
  escaparRef.current = onEscape;
  useEffect(() => {
    const janela = ref.current;
    if (!janela) return;
    const antes = document.activeElement;
    if (!janela.contains(antes)) janela.focus();
    const tecla = (event: KeyboardEvent) => {
      if (event.key === "Escape" && escaparRef.current) { event.stopPropagation(); escaparRef.current(); return; }
      if (event.key !== "Tab") return;
      const controles = [...janela.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, summary, [tabindex="0"]')]
        .filter((el) => !el.matches(":disabled") && !el.closest("[inert]") && el.getClientRects().length > 0);
      const primeiro = controles[0];
      const ultimo = controles.at(-1);
      const naBorda = event.shiftKey ? document.activeElement === primeiro || document.activeElement === janela : document.activeElement === ultimo;
      if (naBorda) { event.preventDefault(); (event.shiftKey ? ultimo : primeiro)?.focus(); }
    };
    janela.addEventListener("keydown", tecla);
    return () => {
      janela.removeEventListener("keydown", tecla);
      if (antes instanceof HTMLElement && antes.isConnected) antes.focus();
    };
  }, [ref]);
}

/**
 * Moldura da ficha: tela cheia no celular, janela larga no computador, rodapé sempre à vista.
 * O "!" vence `styles/operational-density.css`, que encolhe toda janela marcada com
 * `data-omni-ui-kit`: título menor que as seções, margens tortas e moldura no celular.
 */
export function FichaJanela({ titulo, onClose, children, rodape, sobreposicao, janelaRef }: {
  titulo: string; onClose: () => void; children: ReactNode; rodape?: ReactNode; sobreposicao?: ReactNode; janelaRef?: Ref<HTMLDivElement>;
}) {
  const [rolou, setRolou] = useState(false);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-0! sm:p-4!">
      <div className="absolute inset-0 bg-foreground/40 backdrop-blur-sm" onClick={onClose} />
      <div
        ref={janelaRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={titulo}
        className="relative outline-none flex h-full w-full min-w-0 flex-col overflow-hidden bg-card text-card-foreground shadow-2xl sm:h-auto sm:max-h-[calc(100dvh-2rem)] sm:max-w-[75rem] sm:rounded-[20px] sm:border sm:border-border"
      >
        {/* Com a câmera ou a fala por cima, o resto da ficha sai do teclado e do leitor de tela. */}
        <div inert={Boolean(sobreposicao)} className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div data-omni-ui-kit="modal-header" className={cn("flex shrink-0 items-center justify-between gap-3! border-b px-5! pb-2.5! pt-3.5! transition-colors sm:px-7!", rolou ? "border-border" : "border-transparent")}>
          <h2 className="font-display min-w-0 truncate text-[22px]! font-semibold leading-7! tracking-tight text-foreground">{titulo}</h2>
          <button
            type="button" onClick={onClose} aria-label="Fechar cadastro"
            className="-mr-2.5 grid h-11 w-11 shrink-0 place-items-center rounded-[10px] text-muted-foreground hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/70"
          >
            <X className="h-5 w-5" aria-hidden />
          </button>
        </div>
        {/* `relative`: textos só para leitor de tela rolam aqui dentro, sem empurrar a janela inteira. */}
        <div data-omni-ui-kit="modal-body" onScroll={(event) => setRolou(event.currentTarget.scrollTop > 4)} className="relative min-h-0 min-w-0 flex-1 overflow-y-auto px-5! pb-6! pt-1! sm:px-7!">{children}</div>
        {rodape && <div className="shrink-0 border-t border-border bg-card px-5 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:px-7 sm:py-3.5">{rodape}</div>}
        </div>
        {sobreposicao}
      </div>
    </div>
  );
}

/**
 * Aparência única dos campos. Azul = preenchido pela fala ou pela IA, ainda não conferido.
 * O campo ativo tem contorno escuro: vermelho fica só para erro.
 */
export function classeCampo(azul = false, erro = false): string {
  return cn(
    "w-full min-w-0 rounded-[10px] border px-3.5 text-base text-foreground outline-none transition-colors placeholder:font-normal placeholder:text-muted-foreground focus:border-foreground/70 focus:ring-[3px] focus:ring-foreground/10 sm:text-[15px]",
    azul ? "border-info/50 bg-info/10" : "border-foreground/15 bg-background",
    erro && "border-destructive focus:border-destructive focus:ring-destructive/15",
  );
}

export function Campo({ rotulo, htmlFor, className, children }: { rotulo: string; htmlFor?: string; className?: string; children: ReactNode }) {
  return (
    <div className={cn("min-w-0", className)}>
      <label htmlFor={htmlFor} className="mb-1.5 block text-[13px] font-medium leading-[18px] text-foreground/80">{rotulo}</label>
      {children}
    </div>
  );
}

type EntradaProps = InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement>; azul?: boolean; erro?: boolean };
export function Entrada({ azul, erro, className, ref, ...props }: EntradaProps) {
  return <input autoComplete="off" {...props} ref={ref} aria-invalid={erro || undefined} data-preenchido={azul || undefined} className={cn(classeCampo(azul, erro), "h-[46px]", className)} />;
}

export function AreaTexto({ azul, className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & { azul?: boolean }) {
  return <textarea {...props} data-preenchido={azul || undefined} className={cn(classeCampo(azul), "block min-h-[84px] resize-y py-3 leading-[21px]", className)} />;
}

/** Lista fechada com a mesma seta e o mesmo recuo dos outros campos. */
export function Seletor({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className="relative min-w-0">
      <select {...props} className={cn(classeCampo(), "h-[46px] appearance-none pr-10 disabled:opacity-70", props.value === "" && "text-muted-foreground", className)}>{children}</select>
      <ChevronDown className="pointer-events-none absolute right-[15px] top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
    </div>
  );
}

export function TituloSecao({ children, className }: { children: ReactNode; className?: string }) {
  return <h3 className={cn("font-display text-base font-semibold leading-[22px] text-foreground", className)}>{children}</h3>;
}

/** Linha recolhida com resumo do que tem dentro. Abre sozinha quando a fala preenche algo nela. */
export function Linha({ titulo, resumo, aberta = false, preenchida = false, children }: { titulo: string; resumo: string; aberta?: boolean; preenchida?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDetailsElement | null>(null);
  const [inicial] = useState(aberta);
  useEffect(() => { if (preenchida && ref.current) ref.current.open = true; }, [preenchida]);
  return (
    <details ref={ref} open={inicial} className="group min-w-0 border-b border-border">
      <summary className="flex min-h-[50px] cursor-pointer list-none items-center gap-3 rounded-md py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/70 [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-center sm:gap-3">
          <span className="shrink-0 font-medium text-foreground sm:w-[210px]">{titulo}</span>
          <span className="min-w-0 truncate text-[13px] text-muted-foreground sm:text-sm">{resumo}</span>
        </span>
        <ChevronRight className="h-[18px] w-[18px] shrink-0 text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none" aria-hidden />
      </summary>
      <div className="min-w-0 pb-5 pt-2">{children}</div>
    </details>
  );
}

const BOTAO = "inline-flex min-w-0 items-center justify-center gap-2.5 rounded-[10px] text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/70 focus-visible:ring-offset-2 focus-visible:ring-offset-card disabled:cursor-not-allowed";
/** Desligado = cinza. Cor apagada parece botão com defeito. */
const DESLIGADO = "disabled:bg-foreground/8 disabled:text-muted-foreground";
export const botao = {
  primario: cn(BOTAO, "bg-primary text-primary-foreground hover:bg-primary/90", DESLIGADO),
  escuro: cn(BOTAO, "bg-foreground text-background hover:bg-foreground/90", DESLIGADO),
  contorno: cn(BOTAO, "border border-foreground/15 bg-card text-foreground hover:bg-accent hover:text-accent-foreground disabled:text-muted-foreground disabled:hover:bg-card"),
  leve: cn(BOTAO, "text-foreground hover:bg-accent hover:text-accent-foreground disabled:text-muted-foreground disabled:hover:bg-transparent"),
};
