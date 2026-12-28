"use client";

// ============================================================================
// Operações V3 — C4 · Central Unificada de Impressão (7 Documentos + A4/80mm/60×40)
// ----------------------------------------------------------------------------
// Seletor único com os 7 documentos homologados no 005:
//   1. Via Cliente      (`os_cliente`)
//   2. Via Interna      (`comprovante_interno` · custos sob `podeVerCustos`)
//   3. Orçamento        (`orcamento_cliente`)
//   4. Garantia         (`termo_garantia` · versões & aditivos preservados)
//   5. Entrega          (`termo_entrega`)
//   6. Recibo           (`recibo` · pagamento efetivo vs emissão, sem `quitacao`)
//   7. Etiqueta         (`etiqueta` · 60×40 mm com QR ISO puro)
//
// Segurança (SEC-01 / SEC-02):
//   • Nenhuma senha textual, PIN ou padrão 3×3 em qualquer documento ou WhatsApp.
//   • Custos/margem ocultos de todos os documentos comerciais e de perfis sem
//     `operacoes.verCustos`.
// ============================================================================

import { useEffect, useMemo, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowLeft, Download, MessageCircle, Printer } from "lucide-react";
import { cn } from "@/lib/utils";
import { lerVersoesTermoGarantiaV3 } from "@/lib/operacoes-v3/garantia-termos-model";
import { lerVersoesDocumentoOSV3 } from "@/lib/operacoes-v3/edicao-documentos-model";
import type { LinkWaV4 } from "@/lib/operacoes-v4/orcamento-mensagem";
import { montarLinkWaV4 } from "@/lib/operacoes-v4/orcamento-mensagem";
import { montarMensagemDocumentoV4 } from "@/lib/operacoes-v4/documento-mensagem";
import type { OrdemServico } from "@/types/os";
import {
  montarDocumentoOSV3,
  montarEtiquetaV3,
  montarTermoEntregaV3,
  montarTermoGarantiaDocV3,
  type EmpresaPrintInputV3,
} from "@/lib/operacoes-v3/print-model";
import { lerPagamentoV3, PAGAMENTO_STATUS_META_V3 } from "@/lib/operacoes-v3/payment-model";
import { documentoMetaV3, type DocumentoTipoV3 } from "@/lib/operacoes-v3/documentos";
import { montarOrcamentoClienteViewV4 } from "@/lib/operacoes-v4/orcamento-cliente-view";
import { OrcamentoClienteDocV4 } from "@/components/operacoes-v4-preview/parts/OrcamentoClienteDocV4";
import { ButtonV3 } from "../UiV3";
import { formatBRL, formatDataHora } from "../../lib/format";
import styles from "../../operacoes-v3-skin.module.css";
import { OSPrintDocumentV3 } from "./OSPrintDocumentV3";
import { TermoGarantiaDocV3 } from "./TermoGarantiaDocV3";
import { TermoEntregaDocV3 } from "./TermoEntregaDocV3";
import { EtiquetaTecnicaV3 } from "./EtiquetaTecnicaV3";

type PreviewTabId = DocumentoTipoV3 | "recibo";
type PrintFormatId = "a4" | "80mm" | "60x40";

const DOC_TABS: { id: PreviewTabId; label: string }[] = [
  { id: "os_cliente", label: "Via Cliente" },
  { id: "comprovante_interno", label: "Via Interna" },
  { id: "orcamento_cliente", label: "Orçamento" },
  { id: "termo_garantia", label: "Garantia" },
  { id: "termo_entrega", label: "Entrega" },
  { id: "recibo", label: "Recibo" },
  { id: "etiqueta", label: "Etiqueta" },
];

function buildPrintCss(format: PrintFormatId): string {
  const pageRule =
    format === "60x40"
      ? "@page { size: 60mm 40mm; margin: 2mm; }"
      : format === "80mm"
        ? "@page { size: 80mm auto; margin: 3mm; }"
        : "@page { size: A4; margin: 12mm; }";
  const widthRule =
    format === "60x40"
      ? "width: 56mm !important; max-width: 56mm !important;"
      : format === "80mm"
        ? "width: 74mm !important; max-width: 74mm !important; font-size: 11px !important;"
        : "width: 100%; max-width: none !important;";
  return `
@media print {
  ${pageRule}
  html, body { background: #fff !important; height: auto !important; overflow: visible !important; }
  body * { visibility: hidden !important; }
  [data-og-print-overlay] { position: static !important; inset: auto !important; overflow: visible !important; background: transparent !important; }
  [data-no-print] { display: none !important; }
  #og-print-root, #og-print-root * { visibility: visible !important; }
  #og-print-root { position: absolute; left: 0; top: 0; ${widthRule} margin: 0 !important; box-shadow: none !important; padding-left: 0 !important; padding-right: 0 !important; }
}
`;
}

function ReciboOSDocInline({ os, empresa }: { os: OrdemServico; empresa?: EmpresaPrintInputV3 }) {
  const pag = lerPagamentoV3(os);
  const [emitidoEm] = useState(() => new Date().toISOString());
  const statusLabel = PAGAMENTO_STATUS_META_V3[pag.status]?.label ?? "Em aberto";

  return (
    <div id="og-print-root" className="mx-auto w-full max-w-[540px] rounded-md bg-white p-6 text-black shadow-lg">
      <div className="border-b border-zinc-300 pb-3 text-center">
        {empresa?.nomeFantasia ? (
          <p className="text-xs font-bold uppercase tracking-wider text-zinc-700">{empresa.nomeFantasia}</p>
        ) : null}
        <h1 className="mt-0.5 text-base font-bold uppercase tracking-wide">Recibo de Pagamento da OS</h1>
        <p className="mt-0.5 text-xs text-zinc-600">
          OS {os.codigo} · Situação: <strong>{statusLabel}</strong>
        </p>
        <p className="mt-1 text-[11px] text-zinc-500">
          Último pagamento efetivo: <strong className="text-zinc-800">{pag.recebido > 0 && pag.atualizadoEm ? formatDataHora(pag.atualizadoEm) : "Nenhum recebimento registrado"}</strong>
        </p>
        <p className="text-[10px] text-zinc-500">Data de emissão / reimpressão: {formatDataHora(emitidoEm)}</p>
      </div>

      <dl className="mt-4 space-y-1.5 text-sm">
        <div className="flex justify-between gap-2">
          <dt className="text-zinc-600">Cliente</dt>
          <dd className="font-medium text-black">{os.cliente?.nome ?? "Não informado"}</dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-zinc-600">Equipamento</dt>
          <dd className="text-black">
            {[os.equipamento?.marca, os.equipamento?.modelo].filter(Boolean).join(" ") || os.equipamento?.tipo || "Não informado"}
          </dd>
        </div>
        <div className="flex justify-between gap-2 border-t border-zinc-200 pt-2">
          <dt className="text-zinc-600">Total contratado da OS</dt>
          <dd className="font-semibold tabular-nums">{formatBRL(pag.total)}</dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-zinc-600">Total efetivamente recebido</dt>
          <dd className="font-bold tabular-nums">{formatBRL(pag.recebido)}</dd>
        </div>
        <div className="flex justify-between gap-2">
          <dt className="text-zinc-600">Saldo restante</dt>
          <dd className="font-semibold tabular-nums">{formatBRL(pag.saldo)}</dd>
        </div>
        {pag.ultimaForma ? (
          <div className="flex justify-between gap-2">
            <dt className="text-zinc-600">Última forma registrada</dt>
            <dd className="text-black">{pag.ultimaForma}</dd>
          </div>
        ) : null}
      </dl>

      <p className="mt-4 border-t border-zinc-200 pt-2 text-[10px] text-zinc-500">
        Documento comercial sem credenciais do aparelho e sem custos internos. Para 2ª via detalhada de recebimento específico, consulte o PDV de Serviços.
      </p>
    </div>
  );
}

export function PrintPreviewV3({
  tipo,
  os,
  empresa,
  onClose,
  onPrinted,
  whatsapp,
  podeVerCustos = false,
}: {
  /** Documento inicial a imprimir; null = fechado. */
  tipo: DocumentoTipoV3 | null;
  os: OrdemServico | null;
  empresa?: EmpresaPrintInputV3;
  onClose: () => void;
  onPrinted?: (tipo: DocumentoTipoV3, versao?: number) => void;
  whatsapp?: LinkWaV4 | null;
  /** SEC-02: autoriza exibição de custos/lucro na Via Interna. */
  podeVerCustos?: boolean;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const [abaAtiva, setAbaAtiva] = useState<PreviewTabId>("os_cliente");
  const [formato, setFormato] = useState<PrintFormatId>("a4");

  useEffect(() => {
    if (!tipo) return;
    setAbaAtiva(tipo);
    setFormato(tipo === "etiqueta" ? "60x40" : "a4");
  }, [tipo]);

  const open = tipo !== null && !!os;
  const alvo = `${os?.storeId}:${os?.id}:${abaAtiva}`;
  const versoes = lerVersoesTermoGarantiaV3(os);
  const [escolha, setEscolha] = useState<{ alvo: string; versao: number } | null>(null);
  const [escolhaDocumento, setEscolhaDocumento] = useState<{ alvo: string; versao: number } | null>(null);
  const versoesDocumento = lerVersoesDocumentoOSV3(os);
  const versaoDocumento = escolhaDocumento?.alvo === alvo ? escolhaDocumento.versao : 0;
  const osImpressao =
    abaAtiva !== "termo_garantia" && abaAtiva !== "etiqueta" && versaoDocumento
      ? versoesDocumento.find((v) => v.versao === versaoDocumento)?.os ?? os
      : os;
  const versao = escolha?.alvo === alvo ? escolha.versao : versoes.at(-1)?.versao;
  const retornoFoco = useRef<HTMLElement | null>(null);

  const docGarantia = useMemo(
    () => (os && abaAtiva === "termo_garantia" ? montarTermoGarantiaDocV3(os, empresa, { versao }) : null),
    [os, abaAtiva, empresa, versao],
  );

  const isClienteDoc = abaAtiva !== "comprovante_interno" && abaAtiva !== "etiqueta";
  const whatsappEfetivo = useMemo(() => {
    if (!os || !isClienteDoc) return null;
    if (versaoDocumento && abaAtiva !== "termo_garantia") return null;
    if (abaAtiva === "termo_garantia") {
      return docGarantia?.limitacao
        ? null
        : montarLinkWaV4(docGarantia?.cliente.telefone, montarMensagemDocumentoV4("termo_garantia", os, versao));
    }
    if (abaAtiva === "recibo") {
      const pag = lerPagamentoV3(os);
      return montarLinkWaV4(
        os.cliente?.telefone,
        `Recibo OS ${os.codigo}: Total ${formatBRL(pag.total)} | Recebido ${formatBRL(pag.recebido)} | Saldo ${formatBRL(pag.saldo)}.`,
      );
    }
    if (whatsapp) return whatsapp;
    return montarLinkWaV4(os.cliente?.telefone, montarMensagemDocumentoV4(abaAtiva, os));
  }, [os, isClienteDoc, versaoDocumento, abaAtiva, docGarantia, versao, whatsapp]);

  const conteudo = useMemo(() => {
    if (!open || !os) return null;
    switch (abaAtiva) {
      case "os_cliente":
        return <OSPrintDocumentV3 doc={montarDocumentoOSV3(osImpressao!, empresa, { variante: "cliente" })} />;
      case "comprovante_interno":
        return (
          <OSPrintDocumentV3
            doc={montarDocumentoOSV3(osImpressao!, empresa, { variante: "interna", podeVerCustos })}
          />
        );
      case "termo_garantia":
        return docGarantia ? <TermoGarantiaDocV3 doc={docGarantia} /> : null;
      case "termo_entrega":
        return <TermoEntregaDocV3 doc={montarTermoEntregaV3(osImpressao!, empresa)} />;
      case "etiqueta":
        return <EtiquetaTecnicaV3 etiqueta={montarEtiquetaV3(os)} osId={os.id} />;
      case "recibo":
        return <ReciboOSDocInline os={osImpressao!} empresa={empresa} />;
      case "orcamento_cliente": {
        const view = montarOrcamentoClienteViewV4(osImpressao!, empresa);
        return view ? (
          <OrcamentoClienteDocV4 doc={view} />
        ) : (
          <div id="og-print-root" className="mx-auto max-w-lg rounded-md bg-white p-6 text-center text-sm text-zinc-700 shadow">
            Nenhum orçamento registrado nesta OS ainda.
          </div>
        );
      }
      default:
        return null;
    }
  }, [open, os, osImpressao, abaAtiva, empresa, docGarantia, podeVerCustos]);

  if (!open || !mounted || !conteudo || !os) return null;

  const metaLabel = abaAtiva === "recibo" ? "Recibo de Pagamento" : documentoMetaV3(abaAtiva).label;
  const numero = os.codigo ?? "";
  const cssAtivo = buildPrintCss(abaAtiva === "etiqueta" ? "60x40" : formato);

  const imprimir = () => {
    if (abaAtiva === "termo_garantia" && docGarantia?.limitacao) return;
    if (abaAtiva !== "recibo") {
      onPrinted?.(abaAtiva, abaAtiva === "termo_garantia" ? versao : undefined);
    }
    window.print();
  };

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(value) => {
        if (!value) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Content
          data-og-print-overlay
          aria-describedby={undefined}
          onOpenAutoFocus={() => {
            retornoFoco.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          }}
          onEscapeKeyDown={(e) => e.stopPropagation()}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            retornoFoco.current?.focus();
          }}
          className="fixed inset-0 z-[80] overflow-y-auto bg-zinc-700/60 outline-none"
        >
          <style>{cssAtivo}</style>

          <div
            data-no-print
            className={`${styles.skin} sticky top-0 z-10 border-b border-border bg-card px-4 py-2.5 shadow-sm`}
          >
            {/* Linha 1: Título + Formato + Ações */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <Dialog.Title className="truncate text-sm font-semibold text-foreground">
                  {metaLabel} · {numero}
                </Dialog.Title>
                {!isClienteDoc ? (
                  <span className="hidden rounded-full border border-warning/40 bg-warning/10 px-2 py-0.5 text-[11px] font-medium text-warning sm:inline">
                    uso interno
                  </span>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Seletor de formato A4 / Térmica 80mm (Etiqueta fixa em 60×40mm) */}
                {abaAtiva === "etiqueta" ? (
                  <span className="rounded-md border border-border bg-muted px-2 py-1 text-[11px] font-medium text-foreground">
                    Etiqueta 60×40 mm
                  </span>
                ) : (
                  <div className="inline-flex rounded-lg border border-border bg-muted/40 p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setFormato("a4")}
                      className={cn(
                        "rounded-md px-2 py-1 font-medium",
                        formato === "a4" ? "bg-card text-foreground shadow-xs" : "text-muted-foreground",
                      )}
                    >
                      A4
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormato("80mm")}
                      className={cn(
                        "rounded-md px-2 py-1 font-medium",
                        formato === "80mm" ? "bg-card text-foreground shadow-xs" : "text-muted-foreground",
                      )}
                    >
                      Térmica 80 mm
                    </button>
                  </div>
                )}

                {abaAtiva === "termo_garantia" && versoes.length > 0 ? (
                  <label className="text-xs text-muted-foreground">
                    Versão
                    <select
                      aria-label="Versão do termo"
                      className="ml-1.5 rounded border border-border bg-background p-1 text-foreground"
                      value={versao}
                      onChange={(e) => setEscolha({ alvo, versao: Number(e.target.value) })}
                    >
                      {versoes.map((v) => (
                        <option key={v.versao} value={v.versao}>
                          v{v.versao} ·{" "}
                          {v.tipo === "original"
                            ? "Original"
                            : v.tipo === "aditivo"
                              ? "Aditivo"
                              : v.tipo === "correcao_data"
                                ? "Correção de data"
                                : "Reemissão"}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}

                {abaAtiva !== "termo_garantia" && abaAtiva !== "etiqueta" && versoesDocumento.length > 0 ? (
                  <label className="text-xs text-muted-foreground">
                    Revisão
                    <select
                      aria-label="Versão do documento da OS"
                      className="ml-1.5 rounded border border-border bg-background p-1 text-foreground"
                      value={versaoDocumento}
                      onChange={(e) => setEscolhaDocumento({ alvo, versao: Number(e.target.value) })}
                    >
                      <option value={0}>Dados atuais</option>
                      {versoesDocumento.map((v) => (
                        <option key={v.versao} value={v.versao}>
                          v{v.versao} · {v.motivo}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}

                {abaAtiva === "orcamento_cliente" && os.storeId ? (
                  <a
                    href={`/api/ops/orcamentos/${encodeURIComponent(os.id)}/pdf?storeId=${encodeURIComponent(os.storeId)}&download=1`}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-background px-3 text-xs font-semibold text-foreground transition-colors hover:bg-muted"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden /> Baixar PDF
                  </a>
                ) : null}

                {isClienteDoc && whatsappEfetivo?.valido ? (
                  <ButtonV3
                    variant="outline"
                    onClick={() => window.open(whatsappEfetivo.url, "_blank", "noopener,noreferrer")}
                  >
                    <MessageCircle className="h-4 w-4" aria-hidden /> WhatsApp
                  </ButtonV3>
                ) : null}

                <ButtonV3 variant="ghost" onClick={onClose}>
                  <ArrowLeft className="h-4 w-4" aria-hidden /> Voltar
                </ButtonV3>

                <ButtonV3
                  variant="primary"
                  disabled={abaAtiva === "termo_garantia" && !!docGarantia?.limitacao}
                  onClick={imprimir}
                >
                  <Printer className="h-4 w-4" aria-hidden /> Imprimir / PDF
                </ButtonV3>
              </div>
            </div>

            {/* Linha 2: Seletor único dos 7 documentos homologados */}
            <div role="tablist" aria-label="Selecionar documento da OS" className="mt-2 flex items-center gap-1 overflow-x-auto pb-0.5">
              {DOC_TABS.map((t) => {
                const active = abaAtiva === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setAbaAtiva(t.id);
                      if (t.id === "etiqueta") setFormato("60x40");
                      else if (formato === "60x40") setFormato("a4");
                    }}
                    className={cn(
                      "shrink-0 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors",
                      active
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-background text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div
            className={cn(
              "flex justify-center px-3 py-6",
              formato === "80mm" && abaAtiva !== "etiqueta" && "[&_#og-print-root]:max-w-[320px] [&_#og-print-root]:text-xs",
            )}
          >
            {conteudo}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
