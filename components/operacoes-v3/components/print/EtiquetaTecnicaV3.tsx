"use client";

// ============================================================================
// Operações V3 — C4 · Etiqueta de Bancada 60×40mm com QR Code ISO/IEC 18004
// ----------------------------------------------------------------------------
// Layout compacto dedicado à identificação física do aparelho na bancada:
//   • Formato real 60×40 mm (impressora de etiquetas ou folha térmica).
//   • QR Code puro via motor canônico `@/lib/fiscal/danfce/qr-matrix` apontando
//     apenas ao código/rota segura da OS (zero credenciais, zero custos, zero CPF).
//   • Exceção de tokens: papel/etiqueta térmica P&B confinada a `#og-print-root`.
// ============================================================================

import { useMemo } from "react";
import { encodeQrModules } from "@/lib/fiscal/danfce/qr-matrix";
import type { EtiquetaV3 } from "@/lib/operacoes-v3/print-model";
import { formatData } from "../../lib/format";

function QrSvgBench({ payload }: { payload: string }) {
  const matrix = useMemo(() => {
    try {
      return encodeQrModules(payload);
    } catch {
      return null;
    }
  }, [payload]);

  if (!matrix) return null;
  const size = matrix.length;
  const quiet = 2;
  const viewSize = size + quiet * 2;

  return (
    <svg
      viewBox={`0 0 ${viewSize} ${viewSize}`}
      className="h-[68px] w-[68px] shrink-0"
      shapeRendering="crispEdges"
      role="img"
      aria-label={`QR Code de abertura rápida da OS ${payload}`}
    >
      <rect width={viewSize} height={viewSize} fill="#fff" />
      <g fill="#000">
        {matrix.map((row, r) =>
          row.map((on, c) =>
            on ? <rect key={`${r}-${c}`} x={c + quiet} y={r + quiet} width={1} height={1} /> : null,
          ),
        )}
      </g>
    </svg>
  );
}

export function EtiquetaTecnicaV3({
  etiqueta,
  osId,
}: {
  etiqueta: EtiquetaV3;
  osId?: string;
}) {
  // Payload seguro: rota relativa ou código da OS — NUNCA senha, PIN, CPF ou custo!
  const qrPayload = osId ? `/dashboard/operacoes-v3?os=${osId}` : `OS:${etiqueta.numero}`;
  const entradaStr =
    etiqueta.entradaTexto || (etiqueta.entrada ? formatData(etiqueta.entrada) : "—");

  return (
    <div id="og-print-root" className="mx-auto flex justify-center bg-white p-3 text-black">
      <div
        className="flex w-[240px] flex-col justify-between rounded border-2 border-black bg-white p-2.5 text-black"
        style={{ minHeight: "152px" }}
      >
        {/* Cabeçalho compacto: OS em destaque */}
        <div className="flex items-baseline justify-between border-b border-black pb-1">
          <span className="text-[9px] font-bold uppercase tracking-wider text-zinc-700">
            Etiqueta de Bancada
          </span>
          <span className="text-[15px] font-extrabold tabular-nums tracking-tight text-black">
            {etiqueta.numero}
          </span>
        </div>

        {/* Miolo: identificação + QR ISO */}
        <div className="mt-1.5 flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1 space-y-0.5">
            <p className="truncate text-[12px] font-bold leading-tight text-black">
              {etiqueta.equipamento}
            </p>
            <p className="truncate text-[11px] font-medium leading-tight text-zinc-800">
              {etiqueta.cliente}
            </p>
            <p className="truncate text-[10px] text-zinc-700">
              Status: <strong className="text-black">{etiqueta.statusLabel}</strong>
            </p>
            {etiqueta.tecnico ? (
              <p className="truncate text-[10px] text-zinc-700">Téc.: {etiqueta.tecnico}</p>
            ) : null}
          </div>
          <QrSvgBench payload={qrPayload} />
        </div>

        {/* Rodapé da etiqueta: entrada + aviso de privacidade */}
        <div className="mt-1.5 flex items-center justify-between border-t border-zinc-300 pt-1 text-[9px] text-zinc-700">
          <span className="truncate">
            {etiqueta.entradaRotulo ?? "Entrada"}: {entradaStr}
          </span>
          <span className="shrink-0 font-semibold">60×40 mm</span>
        </div>
      </div>
    </div>
  );
}
