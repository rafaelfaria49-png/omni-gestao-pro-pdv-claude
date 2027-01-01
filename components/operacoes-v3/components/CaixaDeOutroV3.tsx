"use client";

// Receber no caixa que outra pessoa abriu: o servidor exige a senha do supervisor para ESTA
// sessão de caixa. Aqui fica só a escolha do caixa; quem decide é o servidor, em cada recebimento.

import { useCallback, useEffect, useState } from "react";
import { SupervisorGateDialog } from "@/components/dashboard/caixa/supervisor-gate-dialog";
import { sessoesCaixaParaReceberOSV3, type SessaoCaixaParaOSV3 } from "@/lib/operacoes-v3/caixa-os-actions";
import { ACAO_CAIXA_SESSAO_COMPARTILHADA_V3, recursoSessaoCaixaV3 } from "@/lib/operacoes-v3/caixa-sessao-autorizacao-model";
import type { CaixaSessaoV3 } from "@/lib/operacoes-v3/pdv-servico-actions";

/** A senha do supervisor vale 15 minutos; a tela pede de novo um pouco antes. */
const VALIDADE_MS = 14 * 60 * 1000;
type Liberado = { storeId: string; sessao: CaixaSessaoV3; ate: number };
/** Entre uma O.S. e outra a liberação continua valendo. Some ao recarregar a página. */
let ultimoLiberado: Liberado | null = null;

export interface CaixaParaReceberV3 {
  sessao: CaixaSessaoV3 | null;
  /** O caixa em uso foi aberto por outra pessoa e liberado pelo supervisor. */
  deOutro: boolean;
  /** Caixas abertos por outras pessoas, quando este usuário não tem caixa próprio. */
  outros: SessaoCaixaParaOSV3[];
  usar: (s: SessaoCaixaParaOSV3) => void;
}

export function useCaixaParaReceberV3(storeId: string | null, propria: CaixaSessaoV3 | null): CaixaParaReceberV3 {
  const sid = (storeId ?? "").trim();
  const semCaixa = propria !== null && !propria.aberta;
  const [outros, setOutros] = useState<SessaoCaixaParaOSV3[]>([]);
  const [liberado, setLiberado] = useState<Liberado | null>(ultimoLiberado);

  useEffect(() => {
    if (!sid || !semCaixa) return;
    let vivo = true;
    sessoesCaixaParaReceberOSV3(sid)
      .then((l) => vivo && setOutros(l.filter((s) => !s.propria)))
      .catch(() => vivo && setOutros([]));
    return () => {
      vivo = false;
    };
  }, [sid, semCaixa]);

  useEffect(() => {
    if (!liberado) return;
    const t = window.setTimeout(() => {
      ultimoLiberado = null;
      setLiberado(null);
    }, Math.max(0, liberado.ate - Date.now()));
    return () => window.clearTimeout(t);
  }, [liberado]);

  const usar = useCallback(
    (s: SessaoCaixaParaOSV3) => {
      ultimoLiberado = { storeId: sid, sessao: { aberta: true, sessaoId: s.sessaoId, operador: s.operador, abertaEm: s.abertaEm }, ate: Date.now() + VALIDADE_MS };
      setLiberado(ultimoLiberado);
    },
    [sid],
  );

  // Só vale enquanto aquele caixa seguir aberto nesta loja.
  const emUso = semCaixa && liberado?.storeId === sid && outros.some((o) => o.sessaoId === liberado.sessao.sessaoId) ? liberado.sessao : null;
  return { sessao: emUso ?? propria, deOutro: emUso !== null, outros: semCaixa ? outros : [], usar };
}

const botao = "font-semibold text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40";

/** Uma linha por caixa aberto por outra pessoa, com o pedido da senha. */
export function CaixaDeOutroV3({ storeId, caixa }: { storeId: string | null; caixa: CaixaParaReceberV3 }) {
  const [alvo, setAlvo] = useState<SessaoCaixaParaOSV3 | null>(null);
  const [aberto, setAberto] = useState(false);
  const pedir = (s: SessaoCaixaParaOSV3) => {
    setAlvo(s);
    setAberto(true);
  };
  const emUso = caixa.deOutro ? caixa.outros.find((o) => o.sessaoId === caixa.sessao?.sessaoId) : undefined;

  return (
    <>
      {emUso ? (
        <span>
          Caixa de <strong>{emUso.operador}</strong>, liberado pelo supervisor.{" "}
          <button type="button" className={botao} onClick={() => pedir(emUso)}>
            Pedir a senha de novo
          </button>
        </span>
      ) : (
        caixa.outros.map((s) => (
          <span key={s.sessaoId} className="block">
            O caixa está aberto por <strong>{s.operador}</strong>. Para receber nele, peça a senha do supervisor.{" "}
            <button type="button" className={botao} onClick={() => pedir(s)}>
              Usar este caixa
            </button>
          </span>
        ))
      )}
      <SupervisorGateDialog
        open={aberto}
        onOpenChange={setAberto}
        onAuthorized={() => alvo && caixa.usar(alvo)}
        title={`Receber no caixa de ${alvo?.operador ?? "outra pessoa"}`}
        description="O dinheiro entra no caixa dessa pessoa e o nome do supervisor fica guardado. Vale por 15 minutos."
        confirmLabel="Usar este caixa"
        scope={{ action: ACAO_CAIXA_SESSAO_COMPARTILHADA_V3, resource: recursoSessaoCaixaV3(storeId ?? "", alvo?.sessaoId ?? "") }}
        storeId={storeId ?? undefined}
        contentClassName="z-[80]"
      />
    </>
  );
}
