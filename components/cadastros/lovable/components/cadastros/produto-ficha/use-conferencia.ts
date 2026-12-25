import { useEffect, useState } from "react";
import { conferirProdutoExistente } from "@/app/actions/produto-ficha";
import {
  codigoProntoParaConferir, ESPERA_CONFERENCIA_MS, normalizarCodigoDigitado,
  type ProdutoExistenteResumo,
} from "@/lib/cadastros/produto-ficha/conferencia";

export type EstadoConferencia = "parado" | "conferindo" | "livre" | "repetido" | "erro";
export type Conferencia = {
  estado: EstadoConferencia;
  produto: ProdutoExistenteResumo | null;
  mensagem: string | null;
  /** O valor atual veio de uma leitura terminada, não de uma digitação pela metade. */
  confirmado: boolean;
  /** Leitura terminada (Enter do leitor, câmera): confere já, mesmo que não seja um EAN. */
  confirmar: (valor: string) => void;
  /** Conferir de novo depois de falha ou de uma recusa do servidor ao salvar. */
  repetir: () => void;
};

type Resposta = { valor: string; produto: ProdutoExistenteResumo | null; erro: string | null };

/** Pergunta à loja enquanto a pessoa digita. A resposta só vale para o valor que a pediu. */
export function useConferencia(storeId: string, tipo: "codigo" | "sku", bruto: string, opts: { ignorarId?: string; original?: string }): Conferencia {
  const { ignorarId } = opts;
  const valor = normalizarCodigoDigitado(bruto);
  const [confirmado, setConfirmado] = useState("");
  const [tentativa, setTentativa] = useState(0);
  const [resposta, setResposta] = useState<Resposta | null>(null);
  const finalizado = confirmado === valor;
  const pronto = valor !== normalizarCodigoDigitado(opts.original ?? "") &&
    (tipo === "sku" ? valor.length > 0 : codigoProntoParaConferir(valor, finalizado));

  useEffect(() => {
    if (!pronto) return;
    let vivo = true;
    const timer = setTimeout(async () => {
      let nova: Resposta;
      try {
        const r = await conferirProdutoExistente(storeId, { [tipo]: valor, ignorarId });
        nova = r.ok
          ? { valor, produto: tipo === "codigo" ? r.porCodigo : r.porSku, erro: null }
          : { valor, produto: null, erro: r.message };
      } catch {
        nova = { valor, produto: null, erro: "Não foi possível conferir agora. O código será conferido de novo ao salvar." };
      }
      if (vivo) setResposta(nova);
    }, finalizado ? 0 : ESPERA_CONFERENCIA_MS);
    return () => { vivo = false; clearTimeout(timer); };
  }, [storeId, tipo, valor, ignorarId, pronto, finalizado, tentativa]);

  const atual = pronto && resposta?.valor === valor ? resposta : null;
  const estado: EstadoConferencia = !pronto ? "parado" : !atual ? "conferindo" : atual.erro ? "erro" : atual.produto ? "repetido" : "livre";
  return {
    estado,
    produto: atual?.produto ?? null,
    mensagem: atual?.erro ?? null,
    confirmado: finalizado && valor.length > 0,
    confirmar: (lido) => setConfirmado(normalizarCodigoDigitado(lido)),
    repetir: () => { setResposta(null); setTentativa((n) => n + 1); },
  };
}
