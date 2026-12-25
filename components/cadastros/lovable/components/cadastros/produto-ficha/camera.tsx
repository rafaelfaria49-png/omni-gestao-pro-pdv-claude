import { useEffect, useRef, useState } from "react";
import { Check, Loader2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  abrirCamera, fotografarQuadrado, lerCodigoComCamera, MENSAGEM_CAMERA,
  type ErroCamera, type FotoNova,
} from "@/lib/cadastros/produto-ficha/camera";
import { botao } from "./estrutura";

/** Cobre a ficha enquanto a câmera está aberta; Escape e Fechar desligam a câmera. */
function TelaCamera({ titulo, onClose, children }: { titulo: string; onClose: () => void; children: React.ReactNode }) {
  const fecharRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => { fecharRef.current?.focus(); }, []);
  return (
    <div
      role="group" aria-label={titulo}
      onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); onClose(); } }}
      className="absolute inset-0 z-20 flex min-w-0 flex-col items-center overflow-y-auto bg-foreground px-5 pb-6 pt-4 text-background"
    >
      <div className="flex w-full max-w-md shrink-0 items-center justify-between gap-3">
        <p className="font-display min-w-0 truncate text-lg font-semibold">{titulo}</p>
        <button ref={fecharRef} type="button" onClick={onClose} aria-label="Fechar câmera" className="-mr-2.5 grid h-11 w-11 shrink-0 place-items-center rounded-[10px] hover:bg-background/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <X className="h-5 w-5" aria-hidden />
        </button>
      </div>
      <div className="flex w-full min-w-0 max-w-md flex-1 flex-col justify-center gap-4 py-3">{children}</div>
    </div>
  );
}

function Cantos({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn("pointer-events-none absolute", className)}>
      {["left-0 top-0 border-l-[3px] border-t-[3px] rounded-tl-xl", "right-0 top-0 border-r-[3px] border-t-[3px] rounded-tr-xl", "bottom-0 left-0 border-b-[3px] border-l-[3px] rounded-bl-xl", "bottom-0 right-0 border-b-[3px] border-r-[3px] rounded-br-xl"].map((canto) => (
        <span key={canto} className={cn("absolute h-7 w-7 border-background", canto)} />
      ))}
    </div>
  );
}

function AvisoCamera({ erro, onTentar }: { erro: ErroCamera; onTentar: () => void }) {
  return (
    <div role="alert" className="flex min-w-0 flex-col items-center gap-3 rounded-2xl bg-background/10 px-5 py-8 text-center text-sm">
      <p className="min-w-0">{MENSAGEM_CAMERA[erro]}</p>
      {erro !== "SEM_SUPORTE" && <button type="button" onClick={onTentar} className={cn(botao.contorno, "h-11 px-5")}>Tentar de novo</button>}
    </div>
  );
}

export function LeitorCodigo({ onLido, onClose }: { onLido: (codigo: string) => void; onClose: () => void }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lidoRef = useRef(onLido);
  lidoRef.current = onLido;
  const [tentativa, setTentativa] = useState(0);
  const [ligada, setLigada] = useState(false);
  const [erro, setErro] = useState<ErroCamera | null>(null);
  // Montar este componente é o próprio clique em "Ler com a câmera".
  useEffect(() => {
    if (!videoRef.current) return;
    const camera = lerCodigoComCamera({
      video: videoRef.current,
      aoLigar: () => setLigada(true),
      aoLer: (codigo) => lidoRef.current(codigo),
      aoFalhar: (motivo) => { setLigada(false); setErro(motivo); },
    });
    return () => camera.parar();
  }, [tentativa]);
  return (
    <TelaCamera titulo="Ler código de barras" onClose={onClose}>
      {erro ? <AvisoCamera erro={erro} onTentar={() => { setErro(null); setTentativa((n) => n + 1); }} /> : (
        <>
          <div className="relative aspect-[4/3] w-full overflow-hidden rounded-2xl bg-background/10">
            <video ref={videoRef} muted playsInline aria-label="Imagem da câmera" className="h-full w-full object-cover" />
            {!ligada && <Loader2 className="absolute left-1/2 top-1/2 h-7 w-7 -translate-x-1/2 -translate-y-1/2 animate-spin" aria-hidden />}
            <Cantos className="inset-x-6 inset-y-[22%]" />
          </div>
          <p className="text-center text-sm opacity-80">{ligada ? "Aponte para o código. Ele é lido sozinho." : "Abrindo a câmera…"}</p>
        </>
      )}
      <button type="button" onClick={onClose} className={cn(botao.contorno, "h-11 self-center px-5")}>Digitar o código</button>
    </TelaCamera>
  );
}

export function CameraFotos({ restantes, onUsar, onGaleria, onClose }: {
  restantes: number; onUsar: (fotos: FotoNova[]) => void; onGaleria: (arquivos: File[]) => void; onClose: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const galeriaRef = useRef<HTMLInputElement | null>(null);
  const tiradasRef = useRef<FotoNova[]>([]);
  const [tiradas, setTiradas] = useState<FotoNova[]>([]);
  const [tentativa, setTentativa] = useState(0);
  const [ligada, setLigada] = useState(false);
  const [tirando, setTirando] = useState(false);
  const [erro, setErro] = useState<ErroCamera | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  tiradasRef.current = tiradas;
  useEffect(() => {
    if (!videoRef.current) return;
    const camera = abrirCamera({
      video: videoRef.current,
      aoLigar: () => setLigada(true),
      aoFalhar: (motivo) => { setLigada(false); setErro(motivo); },
    });
    return () => camera.parar();
  }, [tentativa]);
  const cabeMais = tiradas.length < restantes;
  const descartar = (fotos: FotoNova[]) => fotos.forEach((f) => URL.revokeObjectURL(f.previa));
  const tirar = async () => {
    if (!videoRef.current || tirando || !cabeMais) return;
    setTirando(true);
    setAviso(null);
    try {
      const foto = await fotografarQuadrado(videoRef.current);
      setTiradas((atual) => [...atual, foto]);
    } catch (e) { setAviso(e instanceof Error ? e.message : "Não foi possível tirar a foto."); } finally { setTirando(false); }
  };
  return (
    <TelaCamera titulo="Fotos do produto" onClose={() => { descartar(tiradasRef.current); onClose(); }}>
      {erro ? <AvisoCamera erro={erro} onTentar={() => { setErro(null); setTentativa((n) => n + 1); }} /> : (
        <>
          <div className="relative mx-auto aspect-square w-full max-w-[min(100%,58vh)] overflow-hidden rounded-2xl bg-background/10">
            <video ref={videoRef} muted playsInline aria-label="Imagem da câmera" className="h-full w-full object-cover" />
            {!ligada && <Loader2 className="absolute left-1/2 top-1/2 h-7 w-7 -translate-x-1/2 -translate-y-1/2 animate-spin" aria-hidden />}
            <Cantos className="inset-5" />
          </div>
          <p role="status" className="text-center text-sm opacity-80">
            {aviso ?? (cabeMais ? (ligada ? "Centralize o produto. A foto já sai quadrada." : "Abrindo a câmera…") : "Limite de fotos atingido.")}
          </p>
        </>
      )}
      {tiradas.length > 0 && (
        <div className="flex min-w-0 justify-center gap-2 overflow-x-auto py-1">
          {tiradas.map((foto, i) => (
            <button
              key={foto.previa} type="button" aria-label={`Descartar foto ${i + 1}`}
              onClick={() => { descartar([foto]); setTiradas((atual) => atual.filter((f) => f !== foto)); }}
              className="relative h-14 w-14 shrink-0 overflow-hidden rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={foto.previa} alt="" className="h-full w-full object-cover" />
              <span className="absolute right-0.5 top-0.5 grid h-5 w-5 place-items-center rounded-full bg-foreground text-background"><X className="h-3 w-3" aria-hidden /></span>
            </button>
          ))}
        </div>
      )}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3">
        <button type="button" onClick={() => galeriaRef.current?.click()} className="h-11 justify-self-start rounded-[10px] px-3 text-sm font-semibold hover:bg-background/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Galeria</button>
        <button
          type="button" aria-label="Tirar foto" disabled={!ligada || tirando || !cabeMais} onClick={() => void tirar()}
          className="grid h-[72px] w-[72px] place-items-center rounded-full border-4 border-background focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-ring disabled:opacity-40"
        >
          <span className="h-[54px] w-[54px] rounded-full bg-background" />
        </button>
        <button type="button" disabled={tiradas.length === 0} onClick={() => onUsar(tiradas)} className={cn(botao.primario, "h-11 justify-self-end px-4")}>
          <Check className="h-4 w-4" aria-hidden />{tiradas.length ? `Usar ${tiradas.length}` : "Usar"}
        </button>
      </div>
      <input
        ref={galeriaRef} type="file" accept="image/*" multiple hidden tabIndex={-1} aria-hidden="true"
        onChange={(event) => {
          const arquivos = [...(event.target.files ?? [])];
          event.target.value = "";
          if (!arquivos.length) return;
          if (tiradasRef.current.length) onUsar(tiradasRef.current);
          onGaleria(arquivos);
        }}
      />
    </TelaCamera>
  );
}
