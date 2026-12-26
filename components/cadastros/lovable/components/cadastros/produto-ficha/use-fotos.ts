import { useCallback, useEffect, useRef, useState } from "react";
import { prepararArquivo, type FotoNova } from "@/lib/cadastros/produto-ficha/camera";
import { FICHA_SEM_FOTOS, type FotoFicha, type FotosDaFicha } from "@/lib/cadastros/produto-ficha/enviar-fotos";
import { FOTOS_MAX } from "@/lib/cadastros/produto-ficha/foto-regras";

const LIMITE = `Cada produto aceita até ${FOTOS_MAX} fotos. As primeiras foram mantidas.`;

/** Fotos da ficha. Nada sai do aparelho aqui: o envio acontece depois de salvar o produto. */
export function useFotos() {
  const [ficha, setFicha] = useState<FotosDaFicha>(FICHA_SEM_FOTOS);
  const [preparando, setPreparando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const fichaRef = useRef(ficha);
  const vivoRef = useRef(true);

  const trocar = useCallback((proxima: FotosDaFicha) => { fichaRef.current = proxima; setFicha(proxima); }, []);

  useEffect(() => {
    vivoRef.current = true;
    return () => {
      vivoRef.current = false;
      for (const foto of fichaRef.current.fotos) if (foto.url.startsWith("blob:")) URL.revokeObjectURL(foto.url);
    };
  }, []);

  const adicionar = useCallback((novas: FotoNova[]) => {
    const atual = fichaRef.current;
    const cabem = novas.slice(0, Math.max(0, FOTOS_MAX - atual.fotos.length));
    novas.slice(cabem.length).forEach((f) => URL.revokeObjectURL(f.previa));
    setErro(cabem.length < novas.length ? LIMITE : null);
    trocar({ ...atual, fotos: [...atual.fotos, ...cabem.map((f): FotoFicha => ({ chave: f.previa, url: f.previa, blob: f.blob }))] });
  }, [trocar]);

  const adicionarArquivos = useCallback(async (arquivos: File[]) => {
    setPreparando(true);
    setErro(null);
    let falha: string | null = null;
    const cabem = arquivos.slice(0, Math.max(0, FOTOS_MAX - fichaRef.current.fotos.length));
    if (cabem.length < arquivos.length) falha = LIMITE;
    // Uma por vez: várias fotos grandes abertas juntas derrubam a aba em celular simples.
    for (const arquivo of cabem) {
      try {
        const foto = await prepararArquivo(arquivo);
        if (!vivoRef.current) { URL.revokeObjectURL(foto.previa); return; }
        adicionar([foto]);
      } catch (e) { falha = e instanceof Error ? e.message : "Não foi possível abrir a foto."; }
    }
    if (!vivoRef.current) return;
    setPreparando(false);
    if (falha) setErro(falha);
  }, [adicionar]);

  const usarComoCapa = useCallback((chave: string) => {
    const atual = fichaRef.current;
    trocar({ ...atual, fotos: [...atual.fotos.filter((f) => f.chave === chave), ...atual.fotos.filter((f) => f.chave !== chave)] });
  }, [trocar]);

  const remover = useCallback((chave: string) => {
    const atual = fichaRef.current;
    const foto = atual.fotos.find((f) => f.chave === chave);
    if (!foto) return;
    if (foto.url.startsWith("blob:")) URL.revokeObjectURL(foto.url);
    setErro(null);
    trocar({ ...atual, fotos: atual.fotos.filter((f) => f !== foto), removidas: foto.id ? [...atual.removidas, foto.id] : atual.removidas });
  }, [trocar]);

  return { ficha, fichaRef, trocar, preparando, erro, adicionar, adicionarArquivos, usarComoCapa, remover };
}
