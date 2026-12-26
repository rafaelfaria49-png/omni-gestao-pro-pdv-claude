import { useRef, useState, type DragEvent } from "react";
import { Camera, Loader2, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { FOTOS_MAX } from "@/lib/cadastros/produto-ficha/foto-regras";
import type { FotoFicha } from "@/lib/cadastros/produto-ficha/enviar-fotos";
import { botao, TituloSecao } from "./estrutura";

export function FotosDoProduto({ fotos, ligadas, indisponivel, carregando, preparando, erro, celular, onArquivos, onCamera, onCapa, onRemover, className }: {
  fotos: FotoFicha[];
  ligadas: boolean;
  /** Motivo mostrado quando as fotos não podem ser usadas agora. */
  indisponivel: string;
  carregando: boolean;
  preparando: boolean;
  erro: string | null;
  celular: boolean;
  onArquivos: (arquivos: File[]) => void;
  onCamera: () => void;
  onCapa: (chave: string) => void;
  onRemover: (chave: string) => void;
  className?: string;
}) {
  const galeriaRef = useRef<HTMLInputElement | null>(null);
  const [escolhida, setEscolhida] = useState<string | null>(null);
  const [arrastando, setArrastando] = useState(false);
  const indice = fotos.findIndex((f) => f.chave === escolhida);
  const cabeMais = fotos.length < FOTOS_MAX;
  const soltar = (event: DragEvent) => {
    event.preventDefault();
    setArrastando(false);
    const arquivos = [...event.dataTransfer.files].filter((f) => f.type.startsWith("image/"));
    if (ligadas && cabeMais && arquivos.length) onArquivos(arquivos);
  };
  return (
    <section className={cn("min-w-0", className)} aria-label="Fotos do produto">
      <div className="mb-2.5 hidden items-baseline gap-2.5 sm:flex">
        <TituloSecao>Fotos</TituloSecao>
        <span className="text-[13px] text-muted-foreground">{fotos.length ? `${fotos.length} de ${FOTOS_MAX}` : `até ${FOTOS_MAX}`}</span>
      </div>
      <div className="grid min-w-0 grid-cols-4 gap-2 sm:flex sm:flex-wrap sm:gap-2.5">
        {fotos.map((foto, i) => (
          <button
            key={foto.chave} type="button"
            aria-pressed={escolhida === foto.chave}
            aria-label={i === 0 ? "Foto 1, capa" : `Foto ${i + 1}`}
            onClick={() => setEscolhida((atual) => (atual === foto.chave ? null : foto.chave))}
            className={cn("relative aspect-square min-w-0 overflow-hidden rounded-xl bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/70 sm:h-[104px] sm:w-[104px]", escolhida === foto.chave && "ring-2 ring-foreground ring-offset-2 ring-offset-card")}
          >
            {/* Prévia local (blob:) ou endereço público do bucket: não passa pelo otimizador do Next. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={foto.url} alt="" className="h-full w-full object-cover" />
            {i === 0 && <span className="absolute bottom-1.5 left-1.5 rounded-md bg-foreground px-2 text-[11px] font-semibold leading-[18px] text-background">Capa</span>}
          </button>
        ))}
        {cabeMais && (celular && fotos.length > 0 ? (
          <button
            type="button" disabled={!ligadas || preparando} onClick={onCamera} aria-label="Adicionar fotos"
            className="grid aspect-square min-w-0 place-items-center rounded-xl border-[1.5px] border-dashed border-muted-foreground/40 bg-background text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/70 disabled:opacity-60"
          >
            {preparando ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> : <Plus className="h-6 w-6" aria-hidden />}
          </button>
        ) : (
          <div
            onDragOver={(event) => { event.preventDefault(); if (ligadas) setArrastando(true); }}
            onDragLeave={() => setArrastando(false)}
            onDrop={soltar}
            className={cn("col-span-4 flex min-h-[72px] min-w-0 flex-1 items-center justify-center gap-3 rounded-xl border-[1.5px] border-dashed px-4 sm:min-w-[240px]", fotos.length ? "sm:min-h-[104px]" : "sm:min-h-[88px]", arrastando ? "border-foreground bg-accent text-accent-foreground" : "border-muted-foreground/40 bg-background text-foreground")}
          >
            {preparando || carregando ? <Loader2 className="h-6 w-6 shrink-0 animate-spin text-muted-foreground" aria-hidden /> : <Camera className="h-6 w-6 shrink-0 text-muted-foreground" aria-hidden />}
            {carregando ? <p className="text-[13px] text-muted-foreground">Abrindo as fotos…</p> : !ligadas ? (
              <p className="min-w-0 text-[13px] text-muted-foreground">{indisponivel}</p>
            ) : (
              <div className="flex min-w-0 flex-col items-start">
                <button type="button" disabled={preparando} onClick={() => galeriaRef.current?.click()} className="rounded text-left text-sm font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/70">
                  {celular ? "Escolher fotos" : "Arraste ou escolha fotos"}
                </button>
                <button type="button" disabled={preparando} onClick={onCamera} className="rounded text-left text-[13px] text-muted-foreground underline decoration-muted-foreground/40 underline-offset-[3px] hover:text-foreground hover:decoration-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/70">
                  ou abra a câmera
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
      <input
        ref={galeriaRef} disabled={!ligadas} type="file" accept="image/*" multiple hidden tabIndex={-1} aria-hidden="true"
        onChange={(event) => { const arquivos = [...(event.target.files ?? [])]; event.target.value = ""; if (arquivos.length) onArquivos(arquivos); }}
      />
      {indice >= 0 && (
        <div className="mt-2 flex min-w-0 flex-wrap items-center gap-1 text-sm">
          <span className="mr-1 text-[13px] text-muted-foreground">{indice === 0 ? "Esta é a capa" : `Foto ${indice + 1}`}</span>
          {indice > 0 && <button type="button" onClick={() => { onCapa(fotos[indice].chave); setEscolhida(null); }} className={cn(botao.leve, "h-10 px-3 text-[13px]")}>Usar como capa</button>}
          <button type="button" onClick={() => { onRemover(fotos[indice].chave); setEscolhida(null); }} className={cn(botao.leve, "h-10 px-3 text-[13px] text-destructive")}>Remover foto</button>
        </div>
      )}
      {erro && <p className="mt-2 text-[13px] text-destructive">{erro}</p>}
    </section>
  );
}
