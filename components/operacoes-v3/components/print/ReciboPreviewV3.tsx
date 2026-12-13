"use client";

// ============================================================================
// Operações V3 — Fase 2B · Comprovante de Recebimento (preview + impressão)
// ----------------------------------------------------------------------------
// Recibo SIMPLES do recebimento real de uma OS — número da OS, cliente,
// equipamento, formas de pagamento, valor pago, saldo restante, data/hora e
// operador. Modal portado ao `body` com `@media print` (mesma técnica do preview
// da OS), mas é um COMPONENTE SEPARADO: não toca a impressão principal da OS.
//
// Exceção de tokens (documentada, igual ao documento da OS): este é um papel
// impresso (não UI da app) → usa cores fixas branco/preto/cinza confinadas aqui.
// ============================================================================

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowLeft, Printer } from "lucide-react";
import type { ComprovanteReciboV3 } from "@/lib/operacoes-v3/payment-model";
import { formatarVencimentoV3 } from "@/lib/operacoes-v3/recebimento-misto-model";
import { ButtonV3 } from "../UiV3";
import styles from "../../operacoes-v3-skin.module.css";
import { formatBRL, formatDataHora } from "../../lib/format";

const PRINT_CSS_A4 = `
@media print {
  @page { size: A4; margin: 14mm; }
  html, body { background: #fff !important; height: auto !important; overflow: visible !important; }
  body * { visibility: hidden !important; }
  [data-og-recibo-overlay] { position: static !important; inset: auto !important; overflow: visible !important; background: transparent !important; }
  [data-no-print] { display: none !important; }
  #og-recibo-root, #og-recibo-root * { visibility: visible !important; }
  #og-recibo-root { position: absolute; left: 0; top: 0; width: 100%; max-width: none !important; margin: 0 !important; box-shadow: none !important; }
}
`;

const PRINT_CSS_80MM = `
@media print {
  @page { size: 80mm auto; margin: 3mm; }
  html, body { background: #fff !important; height: auto !important; overflow: visible !important; }
  body * { visibility: hidden !important; }
  [data-og-recibo-overlay] { position: static !important; inset: auto !important; overflow: visible !important; background: transparent !important; }
  [data-no-print] { display: none !important; }
  #og-recibo-root, #og-recibo-root * { visibility: visible !important; }
  #og-recibo-root { position: absolute; left: 0; top: 0; width: 74mm !important; max-width: 74mm !important; padding: 4mm !important; font-size: 11px !important; margin: 0 !important; box-shadow: none !important; }
}
`;

/** Elimina rótulos técnicos sem acento como "quitacao" na impressão oficial. */
function humanizarRotuloRecibo(v?: string): string {
  if (!v) return "Recebimento";
  const low = v.trim().toLowerCase();
  if (low === "quitacao") return "Quitação";
  if (low === "parcial") return "Recebimento parcial";
  if (low === "sinal") return "Sinal / Entrada";
  return v;
}

export function ReciboPreviewV3({ recibo, onClose }: { recibo: ComprovanteReciboV3 | null; onClose: () => void }) {
  const [mounted, setMounted] = useState(false);
  const [formato, setFormato] = useState<"a4" | "80mm">("a4");
  const [emitidoEm] = useState(() => new Date().toISOString());
  useEffect(() => setMounted(true), []);

  const open = recibo !== null;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open || !mounted || !recibo) return null;

  // Recebimento misto: o dinheiro recebido agora e o saldo a prazo nunca se misturam.
  const aPrazo = recibo.aPrazo ?? null;
  const formalizacao = recibo.tipoComprovante === "formalizacao_a_prazo";
  const titulo = formalizacao ? "Resumo de Formalização a Prazo" : "Comprovante de Recebimento";

  return createPortal(
    <div data-og-recibo-overlay className="fixed inset-0 z-[80] overflow-y-auto bg-zinc-700/60">
      <style>{formato === "80mm" ? PRINT_CSS_80MM : PRINT_CSS_A4}</style>

      {/* A2-001 · F05: portal fora do `.skin` da V3 — o escopo devolve a cor do CTA "Imprimir". */}
      <div data-no-print className={`${styles.skin} sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-4 py-2.5 shadow-sm`}>
        <span className="truncate text-sm font-semibold text-foreground">{titulo} · OS {recibo.numeroOS}</span>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setFormato("a4")}
              className={`rounded-md px-2 py-1 font-medium ${formato === "a4" ? "bg-card text-foreground shadow-xs" : "text-muted-foreground"}`}
            >
              A4
            </button>
            <button
              type="button"
              onClick={() => setFormato("80mm")}
              className={`rounded-md px-2 py-1 font-medium ${formato === "80mm" ? "bg-card text-foreground shadow-xs" : "text-muted-foreground"}`}
            >
              Térmica 80 mm
            </button>
          </div>
          <ButtonV3 variant="ghost" onClick={onClose}>
            <ArrowLeft className="h-4 w-4" aria-hidden /> Voltar
          </ButtonV3>
          <ButtonV3 variant="primary" onClick={() => window.print()}>
            <Printer className="h-4 w-4" aria-hidden /> Imprimir
          </ButtonV3>
        </div>
      </div>

      <div className="flex justify-center px-3 py-6">
        <div
          id="og-recibo-root"
          className={`w-full rounded-md bg-white text-black shadow-lg ${formato === "80mm" ? "max-w-[310px] p-4 text-xs" : "max-w-[520px] p-6"}`}
        >
          <div className="border-b border-zinc-300 pb-3 text-center">
            <h1 className="text-base font-bold uppercase tracking-wide">{titulo}</h1>
            <p className="mt-0.5 text-xs text-zinc-600">{humanizarRotuloRecibo(recibo.intencaoLabel)}</p>
            <p className="mt-0.5 text-[11px] text-zinc-500">
              Data efetiva da operação: <strong className="text-zinc-800">{formatDataHora(recibo.dataHora)}</strong>
            </p>
            <p className="text-[10px] text-zinc-500">Emissão / reimpressão: {formatDataHora(emitidoEm)}</p>
          </div>

          <dl className="mt-3 space-y-1.5 text-sm">
            <Linha rotulo="Ordem de serviço" valor={recibo.numeroOS} />
            <Linha rotulo="Cliente" valor={recibo.cliente} />
            <Linha rotulo="Equipamento" valor={recibo.equipamento} />
          </dl>

          {aPrazo ? (
            <>
              {recibo.formas.length > 0 ? (
                <div className="mt-4 rounded border border-zinc-300">
                  <div className="border-b border-zinc-200 bg-zinc-50 px-3 py-1.5 text-xs font-semibold uppercase text-zinc-600">
                    Forma recebida
                  </div>
                  <table className="w-full text-sm">
                    <tbody>
                      {recibo.formas.map((f, i) => (
                        <tr key={`${f.forma}-${i}`} className="border-b border-zinc-100 last:border-0">
                          <td className="px-3 py-1.5">{f.label}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums">{formatBRL(f.valor)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}

              <dl className="mt-4 space-y-1.5 text-sm">
                <Linha rotulo="Total da OS" valor={formatBRL(recibo.totalOS)} />
                {(recibo.recebidoAnteriormente ?? 0) > 0 ? (
                  <Linha rotulo="Recebido anteriormente" valor={formatBRL(recibo.recebidoAnteriormente ?? 0)} />
                ) : null}
                <Linha rotulo="Recebido nesta operação" valor={formatBRL(recibo.valorPago)} forte={!formalizacao} />
                {recibo.formas.length > 0 ? (
                  <Linha rotulo="Forma recebida" valor={recibo.formas.map((f) => f.label).join(" + ")} />
                ) : null}
                <Linha rotulo="Saldo a prazo" valor={formatBRL(aPrazo.valor)} forte />
                <Linha rotulo="Vencimento" valor={formatarVencimentoV3(aPrazo.vencimento)} />
                <Linha rotulo="Situação" valor={recibo.situacaoLabel ?? recibo.statusLabel} />
              </dl>

              <p className="mt-3 border-t border-zinc-200 pt-2 text-xs text-zinc-600">
                {formalizacao
                  ? "Nenhum valor foi recebido nesta operação: o saldo foi formalizado a prazo, com o vencimento acima."
                  : "O saldo a prazo NÃO foi recebido: continua em aberto até o vencimento acima."}
                {aPrazo.observacao ? ` Obs. a prazo: ${aPrazo.observacao}` : ""}
              </p>
            </>
          ) : (
            <>
              <div className="mt-4 rounded border border-zinc-300">
                <div className="border-b border-zinc-200 bg-zinc-50 px-3 py-1.5 text-xs font-semibold uppercase text-zinc-600">
                  Formas de pagamento
                </div>
                <table className="w-full text-sm">
                  <tbody>
                    {recibo.formas.map((f, i) => (
                      <tr key={`${f.forma}-${i}`} className="border-b border-zinc-100 last:border-0">
                        <td className="px-3 py-1.5">{f.label}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{formatBRL(f.valor)}</td>
                      </tr>
                    ))}
                    <tr className="bg-zinc-50 font-semibold">
                      <td className="px-3 py-1.5">Valor pago</td>
                      <td className="px-3 py-1.5 text-right tabular-nums">{formatBRL(recibo.valorPago)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <dl className="mt-4 space-y-1.5 text-sm">
                <Linha rotulo="Total da OS" valor={formatBRL(recibo.totalOS)} />
                <Linha rotulo="Recebido acumulado" valor={formatBRL(recibo.recebidoAcumulado)} />
                <Linha rotulo="Saldo restante" valor={formatBRL(recibo.saldoRestante)} forte />
                <Linha rotulo="Situação" valor={recibo.statusLabel} />
              </dl>
            </>
          )}

          {recibo.observacao ? (
            <p className="mt-3 border-t border-zinc-200 pt-2 text-xs text-zinc-600">Obs.: {recibo.observacao}</p>
          ) : null}

          <div className="mt-6 flex items-end justify-between text-xs text-zinc-600">
            <div>
              <p>Operador</p>
              <p className="mt-0.5 font-medium text-black">{recibo.operador}</p>
            </div>
            <div className="text-right">
              <div className="mb-1 w-40 border-t border-zinc-400" />
              <p>Assinatura do cliente</p>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function Linha({ rotulo, valor, forte }: { rotulo: string; valor: string; forte?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-zinc-500">{rotulo}</dt>
      <dd className={`truncate text-right ${forte ? "text-base font-bold" : "font-medium"}`}>{valor}</dd>
    </div>
  );
}
