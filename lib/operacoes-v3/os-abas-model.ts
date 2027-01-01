// ============================================================================
// Operações V3 — a O.S. em seis abas (modelo puro)
// ----------------------------------------------------------------------------
// O caminho de seis passos do cabeçalho e o que ainda falta fazer em cada aba.
// Tudo derivado da O.S. real: data só aparece quando existe registro dela.
// ============================================================================

import type { OrdemServico } from "@/types/os";
import { diaNaLojaV3, hojeNaLojaV3, horaNaLojaV3, lerDatasOSV3 } from "./datas-operacionais-model";
import { entradaConferidaV3 } from "./entrada-unica-model";
import { orcamentoRealV3 } from "./orcamento-model";
import { aPrazoVisivelV3, lerPagamentoV3 } from "./payment-model";
import { isAtendimentoRapidoV3 } from "./print-model";
import { lerSlaV3 } from "./producao-model";
import { ACESSORIOS_ENTRADA_V3, acessorioEntradaLabelV3, lerProvaEntradaV3 } from "./prova-entrada-model";
import { statusV3FromOS, type OperacaoStatusV3 } from "./status-machine";
import { construirTimelineOperacionalV3, lerHistoricoV3, lerSenhaAcessoriosV3, type TimelineStepV3 } from "./workspace-model";

export const ABAS_OS_V3 = [
  { id: "resumo", label: "Resumo" },
  { id: "entrada", label: "Entrada" },
  { id: "conserto", label: "Conserto" },
  { id: "valores", label: "Valores" },
  { id: "recebimento", label: "Recebimento" },
  { id: "entrega", label: "Entrega e garantia" },
  { id: "historico", label: "Histórico" },
] as const;
export type AbaOSV3 = (typeof ABAS_OS_V3)[number]["id"];

/** "29/12, 18:00" no fuso da loja; mostra o ano só quando não é o atual. Vazio quando a data não serve. */
export function dataCurtaV3(iso: unknown, soDia = false, agora: Date = new Date()): string {
  const dia = diaNaLojaV3(iso);
  if (!dia) return "";
  const [ano, mes, d] = dia.split("-");
  const data = ano === hojeNaLojaV3(agora).slice(0, 4) ? `${d}/${mes}` : `${d}/${mes}/${ano}`;
  return soDia ? data : `${data}, ${horaNaLojaV3(iso)}`;
}

const dataDe = (d: { iso: string; precisao: "dia" | "data_hora" } | null | undefined): string => (d ? dataCurtaV3(d.iso, d.precisao === "dia") : "");

/** O prazo combinado (só o dia, quando foi combinado só o dia) ou o prazo interno da loja. "" sem prazo. */
export function prazoTextoV3(os: OrdemServico): string {
  return dataDe(lerDatasOSV3(os).previsao) || dataCurtaV3(lerSlaV3(os).prazo);
}

// ----------------------------------------------------------------------------
// Caminho da O.S.
// ----------------------------------------------------------------------------

export interface PassoOSV3 {
  id: "aberta" | "diagnostico" | "aprovada" | "em_execucao" | "pronta" | "recebimento" | "entregue";
  label: string;
  estado: "feito" | "atual" | "falta";
  detalhe: string;
}

const PASSO_ATUAL: Record<OperacaoStatusV3, number> = {
  aberta: 0,
  diagnostico: 1,
  aguardando_aprovacao: 1,
  aprovado: 2,
  aguardando_peca: 3,
  em_execucao: 3,
  pronta: 4,
  recebida: 5,
  entregue: 6,
  cancelada: -1,
};

export function passosDaOSV3(os: OrdemServico): PassoOSV3[] {
  const status = statusV3FromOS(os);
  const atual = PASSO_ATUAL[status];
  const etapas = new Map(construirTimelineOperacionalV3(os).map((e) => [e.key, e]));
  const quando = (key: TimelineStepV3["key"]) => dataCurtaV3(etapas.get(key)?.em);
  const prazo = prazoTextoV3(os);
  // Entrada e entrega valem pela data em que aconteceram, mesmo lançadas depois.
  const datas = lerDatasOSV3(os);
  const pagamento = lerPagamentoV3(os);
  const aPrazo = aPrazoVisivelV3(os, pagamento.saldo);
  const evRecebimento = lerHistoricoV3(os).find(
    (e) =>
      e.tipo === "operacao_cobranca_gerada" ||
      (e.tipo === "mudanca_status" && (e.metadata as { para?: unknown } | undefined)?.para === "recebida"),
  );
  const dataRecebimento = dataCurtaV3(evRecebimento?.criadoEm);

  const passos: { id: PassoOSV3["id"]; label: string; key: TimelineStepV3["key"] | "recebimento"; data: string }[] = [
    { id: "aberta", label: "Aberta", key: "criada", data: dataDe(datas.entrada) || quando("criada") },
    { id: "diagnostico", label: "Diagnóstico", key: "diagnostico", data: quando("diagnostico") },
    { id: "aprovada", label: "Aprovada", key: "aprovada", data: quando("aprovada") },
    { id: "em_execucao", label: "Em execução", key: "em_reparo", data: quando("em_reparo") },
    { id: "pronta", label: "Pronta", key: "pronta", data: quando("pronta") },
    { id: "recebimento", label: "Recebimento", key: "recebimento", data: dataRecebimento },
    { id: "entregue", label: "Entregue", key: "entregue", data: dataDe(datas.entrega) || quando("entregue") },
  ];

  return passos.map(({ id, label, key, data }, i) => {
    // Cancelada não tem passo atual: fica aceso só o que chegou a acontecer.
    const atingidoCancelada =
      key === "recebimento"
        ? !!evRecebimento || pagamento.recebido > 0
        : !!etapas.get(key)?.atingido;
    const feito = status === "cancelada" ? atingidoCancelada : status === "entregue" || i < atual;
    const estado = feito ? "feito" : i === atual ? "atual" : "falta";
    let detalhe = estado === "falta" ? "" : data;
    if (estado === "atual" && id === "em_execucao" && status === "aguardando_peca") detalhe = "esperando a peça";
    else if (estado === "atual" && id === "em_execucao" && data) detalhe = `desde ${data}`;
    if (estado === "falta" && id === "pronta" && prazo && status !== "cancelada") detalhe = `prazo ${prazo}`;
    if (id === "recebimento" && status !== "cancelada") {
      if (pagamento.status === "quitado") {
        detalhe = data || "quitada";
      } else if (aPrazo && aPrazo.valor >= pagamento.saldo - 0.009 && pagamento.saldo > 0) {
        detalhe = "a prazo";
      } else if (estado === "falta" && status === "pronta" && pagamento.saldo > 0) {
        detalhe = pagamento.recebido > 0 ? "parcial" : "pendente";
      }
    }
    return { id, label, estado, detalhe };
  });
}

// ----------------------------------------------------------------------------
// Falta fazer
// ----------------------------------------------------------------------------

export interface PendenciaOSV3 {
  id: "lista" | "foto" | "assinatura" | "orcamento" | "devolver" | "receber";
  aba: AbaOSV3;
  label: string;
  acao: string;
}

/** Entrada só é cobrada enquanto o conserto não terminou: depois disso não há mais o que registrar da chegada. */
const ENTRADA_ABERTA = new Set<OperacaoStatusV3>(["aberta", "diagnostico", "aguardando_aprovacao", "aprovado", "aguardando_peca", "em_execucao"]);
const COBRAVEL = new Set<OperacaoStatusV3>(["aprovado", "aguardando_peca", "em_execucao", "pronta", "recebida", "entregue"]);

export function pendenciasDaOSV3(os: OrdemServico, saldo: number): PendenciaOSV3[] {
  const status = statusV3FromOS(os);
  const lista: PendenciaOSV3[] = [];
  // O cliente recusou: não há conserto, preço nem entrada a completar. Falta só devolver o aparelho.
  if (orcamentoRealV3(os)?.status === "recusado" && status !== "entregue" && status !== "cancelada") {
    return [{ id: "devolver", aba: "entrega", label: "Devolver o aparelho, o cliente recusou o orçamento", acao: "Devolver" }];
  }
  if (ENTRADA_ABERTA.has(status) && !lerDatasOSV3(os).semEntradaFisica && !isAtendimentoRapidoV3(os)) {
    const prova = lerProvaEntradaV3(os);
    if (!entradaConferidaV3(os)) lista.push({ id: "lista", aba: "entrada", label: "Conferir como o aparelho chegou", acao: "Conferir" });
    if (prova.fotos.length === 0) lista.push({ id: "foto", aba: "entrada", label: "Foto do aparelho na entrada", acao: "Tirar" });
    if (!prova.assinaturaCliente?.dataUrl) lista.push({ id: "assinatura", aba: "entrada", label: "Assinatura do cliente", acao: "Pegar" });
  }
  if (status === "aguardando_aprovacao") lista.push({ id: "orcamento", aba: "valores", label: "Resposta do cliente ao orçamento", acao: "Ver" });
  else if (status === "diagnostico" && !orcamentoRealV3(os)) lista.push({ id: "orcamento", aba: "valores", label: "Montar o orçamento", acao: "Montar" });
  if (saldo > 0 && COBRAVEL.has(status)) lista.push({ id: "receber", aba: "recebimento", label: "Receber o que falta", acao: "Receber" });
  return lista;
}

/** Quanto falta para o prazo, em palavras. "" sem prazo ou com a O.S. encerrada. */
export function faltaParaPrazoV3(os: OrdemServico, agora: Date = new Date()): { texto: string; atrasado: boolean } {
  const sla = lerSlaV3(os, agora);
  const status = statusV3FromOS(os);
  if (!sla.prazo || sla.restanteMs === undefined || status === "entregue" || status === "cancelada") return { texto: "", atrasado: false };
  const horas = Math.floor(Math.abs(sla.restanteMs) / 3_600_000);
  const dias = Math.floor(horas / 24);
  const tempo = dias > 0 ? `${dias} ${dias === 1 ? "dia" : "dias"}` : horas > 0 ? `${horas} ${horas === 1 ? "hora" : "horas"}` : "menos de 1 hora";
  return sla.restanteMs < 0 ? { texto: `atrasado há ${tempo}`, atrasado: true } : { texto: tempo, atrasado: false };
}

// ----------------------------------------------------------------------------
// Leituras do Resumo e de Valores
// ----------------------------------------------------------------------------

/** O que o cliente deixou junto: os acessórios marcados na entrada e o que foi escrito à mão na abertura. */
export function deixouJuntoV3(os: OrdemServico): string[] {
  const marcados = lerProvaEntradaV3(os).acessorios.filter((a) => a.presente).map((a) => acessorioEntradaLabelV3(a.id));
  const escritos = lerSenhaAcessoriosV3(os).acessorios.filter((t) => !ACESSORIOS_ENTRADA_V3.some((a) => a.termos.some((termo) => t.toLowerCase().includes(termo))));
  return [...marcados, ...escritos.map((t) => t.trim())];
}

export interface RecebimentoOSV3 {
  id: string;
  label: string;
  valor: number;
}

/**
 * Os recebimentos desta O.S., um por forma. Vêm do histórico; se a soma não bater com o
 * recebido (estorno, correção, O.S. antiga), mostra só o total recebido, que é o valor certo.
 */
export function recebimentosDaOSV3(os: OrdemServico, recebido: number): RecebimentoOSV3[] {
  if (!(recebido > 0)) return [];
  const linhas = [...lerHistoricoV3(os)].reverse().flatMap((ev) => {
    const formas = (ev.metadata as { comprovante?: { formas?: unknown } } | undefined)?.comprovante?.formas;
    if (ev.tipo !== "operacao_cobranca_gerada" || !Array.isArray(formas)) return [];
    return formas.map((f: { label?: unknown; valor?: unknown }, i): RecebimentoOSV3 => ({
      id: `${ev.id}-${i}`,
      label: [typeof f?.label === "string" ? f.label.replace(/^PIX\b/, "Pix") : "Recebido", dataCurtaV3(ev.criadoEm)].filter(Boolean).join(", "),
      valor: Number(f?.valor) || 0,
    }));
  });
  const soma = linhas.reduce((total, l) => total + l.valor, 0);
  return Math.abs(soma - recebido) < 0.01 ? linhas : [{ id: "total", label: "Já recebido", valor: recebido }];
}

const REAIS = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const COMO_PAGOU: Record<string, string> = { pix: "no Pix", dinheiro: "em dinheiro", debito: "no débito", credito: "no crédito" };

/** O acontecimento em uma frase curta. O texto gravado na auditoria não muda, só a forma de mostrar. */
export function textoDoEventoV3(ev: { tipo?: string; conteudo: string; metadata?: unknown }): string {
  const c = (ev.metadata as { comprovante?: { formas?: unknown; saldoRestante?: unknown } } | undefined)?.comprovante;
  if (ev.tipo === "operacao_cobranca_gerada" && Array.isArray(c?.formas) && c.formas.length > 0) {
    const formas = c.formas.map((f: { forma?: unknown; label?: unknown; valor?: unknown }) => `${REAIS.format(Number(f?.valor) || 0)} ${COMO_PAGOU[String(f?.forma)] ?? `(${String(f?.label ?? "outra forma")})`}`);
    const falta = Number(c.saldoRestante) || 0;
    return `Recebeu ${formas.join(" e ")}${falta > 0 ? `, falta ${REAIS.format(falta)}` : ""}`;
  }
  return ev.conteudo.replace(/R\$\s?(\d+\.\d{2})(?!\d)/g, (_, valor: string) => REAIS.format(Number(valor)));
}

/**
 * O que o valor da O.S. significa enquanto o cliente não aprovou e nada foi pago:
 * proposta esperando resposta ou proposta recusada. null = é mesmo valor a cobrar.
 */
export function propostaDaOSV3(os: OrdemServico, recebido: number): "aberta" | "recusada" | null {
  const orc = orcamentoRealV3(os);
  if (!orc || recebido > 0) return null;
  if (orc.status === "recusado") return "recusada";
  if (COBRAVEL.has(statusV3FromOS(os))) return null;
  return orc.status === "rascunho" || orc.status === "enviado" ? "aberta" : null;
}

/** Quando e quem registrou a aprovação do orçamento. null sem registro. */
export function aprovacaoDaOSV3(os: OrdemServico): { em: string; por: string } | null {
  const ev = lerHistoricoV3(os).find((e) => e.tipo === "orcamento_aprovado");
  return ev ? { em: dataCurtaV3(ev.criadoEm), por: ev.autor?.trim() ?? "" } : null;
}
