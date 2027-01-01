"use server";

// ============================================================================
// Operações V3 — as ações das telas com o motivo da recusa DEVOLVIDO, em português.
// ----------------------------------------------------------------------------
// Em build de produção, o texto de um erro lançado numa Server Action chega ao navegador em
// inglês e sem o motivo. Mesma action, mesma autorização e mesmas regras: só a forma do erro
// muda (ver `resultado-acao.ts`). Nas telas, `valorOuErroV3` abre o resultado.
// ============================================================================

import { comResultadoV3, type ResultadoAcaoV3 } from "./resultado-acao";
import { converterOrcamentoEmOSV3 } from "./comercial-pre-os-actions";
import { corrigirDatasOSV3 } from "./datas-correcao-actions";
import { salvarAssinaturaRetiradaV3 } from "./entrega-actions";
import { salvarGarantiaOSV3 } from "./garantia-actions";
import { criarOSPreOrcamentoV3 } from "./nova-os-actions";
import { criarOSComRecebimentoInicialV3 } from "./nova-os-upfront-actions";
import { aprovarOrcamentoV3, enviarOrcamentoV3, gerarOrcamentoDaOS, recusarOrcamentoV3, salvarOrcamentoV3 } from "./orcamento-actions";
import {
  aprovarOrcamentoComercialV3,
  atualizarOrcamentoDiretoV3,
  confirmarEnvioManualOrcamentoV3,
  criarOrcamentoDiretoV3,
  enviarOrcamentoWhatsAppIntegradoV3,
  recusarOrcamentoComercialV3,
  selecionarVarianteOrcamentoV3,
} from "./orcamento-direto-actions";
import { estornarRecebimentoOSV3 } from "./pdv-servico-actions";
import { atribuirTecnicoV3, definirLocalFisicoV3, definirPrioridadeV3, salvarChecklistTecnicoV3 } from "./producao-actions";
import { abrirRetornoV3, classificarRetornoV3, finalizarRetornoV3 } from "./retorno-actions";

type P<F extends (...args: never[]) => unknown> = Parameters<F>;
type R<F extends (...args: never[]) => Promise<unknown>> = Promise<ResultadoAcaoV3<Awaited<ReturnType<F>>>>;

const FALHA = {
  ORC: "Não foi possível concluir a ação do orçamento agora. Atualize a O.S. e tente de novo.",
  ORC_NOVO: "Não foi possível registrar o orçamento agora. Confira na lista se ele já foi criado antes de tentar de novo.",
  ENVIO: "Não foi possível registrar o envio do orçamento agora. Atualize a O.S. e tente de novo.",
  CONVERTER: "Não foi possível converter o orçamento em O.S. agora. Atualize a tela e tente de novo.",
  ABRIR: "Não foi possível abrir a O.S. agora. Tente de novo: a mesma abertura não cria duas O.S.",
  GARANTIA: "Não foi possível salvar a garantia agora. Atualize a O.S. e tente de novo.",
  DATAS: "Não foi possível corrigir as datas agora. Atualize a O.S. e tente de novo.",
  RETORNO: "Não foi possível registrar o retorno agora. Atualize a O.S. e tente de novo.",
  SALVAR: "Não foi possível salvar agora. Atualize a O.S. e tente de novo.",
  ESTORNO: "Não foi possível estornar agora. Atualize a O.S. e confira o pagamento antes de tentar de novo.",
} as const;

export async function gerarOrcamentoDaOSV3ComResultado(storeId: string, osId: string): R<typeof gerarOrcamentoDaOS> {
  return comResultadoV3(() => gerarOrcamentoDaOS(storeId, osId), FALHA.ORC, "gerarOrcamentoDaOS");
}

export async function salvarOrcamentoV3ComResultado(storeId: string, osId: string, input: P<typeof salvarOrcamentoV3>[2]): R<typeof salvarOrcamentoV3> {
  return comResultadoV3(() => salvarOrcamentoV3(storeId, osId, input), FALHA.ORC, "salvarOrcamentoV3");
}

export async function enviarOrcamentoV3ComResultado(storeId: string, osId: string): R<typeof enviarOrcamentoV3> {
  return comResultadoV3(() => enviarOrcamentoV3(storeId, osId), FALHA.ORC, "enviarOrcamentoV3");
}

export async function aprovarOrcamentoV3ComResultado(storeId: string, osId: string): R<typeof aprovarOrcamentoV3> {
  return comResultadoV3(() => aprovarOrcamentoV3(storeId, osId), FALHA.ORC, "aprovarOrcamentoV3");
}

export async function recusarOrcamentoV3ComResultado(storeId: string, osId: string, motivo?: P<typeof recusarOrcamentoV3>[2]): R<typeof recusarOrcamentoV3> {
  return comResultadoV3(() => recusarOrcamentoV3(storeId, osId, motivo), FALHA.ORC, "recusarOrcamentoV3");
}

export async function criarOrcamentoDiretoV3ComResultado(storeId: string, input: P<typeof criarOrcamentoDiretoV3>[1]): R<typeof criarOrcamentoDiretoV3> {
  return comResultadoV3(() => criarOrcamentoDiretoV3(storeId, input), FALHA.ORC_NOVO, "criarOrcamentoDiretoV3");
}

export async function atualizarOrcamentoDiretoV3ComResultado(storeId: string, osId: string, input: P<typeof atualizarOrcamentoDiretoV3>[2]): R<typeof atualizarOrcamentoDiretoV3> {
  return comResultadoV3(() => atualizarOrcamentoDiretoV3(storeId, osId, input), FALHA.ORC, "atualizarOrcamentoDiretoV3");
}

export async function selecionarVarianteOrcamentoV3ComResultado(storeId: string, osId: string, grupoId: string, itemId: string): R<typeof selecionarVarianteOrcamentoV3> {
  return comResultadoV3(() => selecionarVarianteOrcamentoV3(storeId, osId, grupoId, itemId), FALHA.ORC, "selecionarVarianteOrcamentoV3");
}

export async function aprovarOrcamentoComercialV3ComResultado(storeId: string, osId: string): R<typeof aprovarOrcamentoComercialV3> {
  return comResultadoV3(() => aprovarOrcamentoComercialV3(storeId, osId), FALHA.ORC, "aprovarOrcamentoComercialV3");
}

export async function recusarOrcamentoComercialV3ComResultado(storeId: string, osId: string, input: P<typeof recusarOrcamentoComercialV3>[2]): R<typeof recusarOrcamentoComercialV3> {
  return comResultadoV3(() => recusarOrcamentoComercialV3(storeId, osId, input), FALHA.ORC, "recusarOrcamentoComercialV3");
}

export async function enviarOrcamentoWhatsAppIntegradoV3ComResultado(storeId: string, osId: string): R<typeof enviarOrcamentoWhatsAppIntegradoV3> {
  return comResultadoV3(() => enviarOrcamentoWhatsAppIntegradoV3(storeId, osId), FALHA.ENVIO, "enviarOrcamentoWhatsAppIntegradoV3");
}

export async function confirmarEnvioManualOrcamentoV3ComResultado(storeId: string, osId: string, canal: P<typeof confirmarEnvioManualOrcamentoV3>[2]): R<typeof confirmarEnvioManualOrcamentoV3> {
  return comResultadoV3(() => confirmarEnvioManualOrcamentoV3(storeId, osId, canal), FALHA.ENVIO, "confirmarEnvioManualOrcamentoV3");
}

export async function converterOrcamentoEmOSV3ComResultado(storeId: string, osId: string, input: P<typeof converterOrcamentoEmOSV3>[2]): R<typeof converterOrcamentoEmOSV3> {
  return comResultadoV3(() => converterOrcamentoEmOSV3(storeId, osId, input), FALHA.CONVERTER, "converterOrcamentoEmOSV3");
}

export async function criarOSPreOrcamentoV3ComResultado(storeId: string, draft: P<typeof criarOSPreOrcamentoV3>[1], proposta: P<typeof criarOSPreOrcamentoV3>[2]): R<typeof criarOSPreOrcamentoV3> {
  return comResultadoV3(() => criarOSPreOrcamentoV3(storeId, draft, proposta), FALHA.ORC_NOVO, "criarOSPreOrcamentoV3");
}

export async function criarOSComRecebimentoInicialV3ComResultado(storeId: string, draft: P<typeof criarOSComRecebimentoInicialV3>[1], recebimento: P<typeof criarOSComRecebimentoInicialV3>[2], opts?: P<typeof criarOSComRecebimentoInicialV3>[3]): R<typeof criarOSComRecebimentoInicialV3> {
  return comResultadoV3(() => criarOSComRecebimentoInicialV3(storeId, draft, recebimento, opts), FALHA.ABRIR, "criarOSComRecebimentoInicialV3");
}

export async function salvarGarantiaOSV3ComResultado(storeId: string, osId: string, input: P<typeof salvarGarantiaOSV3>[2]): R<typeof salvarGarantiaOSV3> {
  return comResultadoV3(() => salvarGarantiaOSV3(storeId, osId, input), FALHA.GARANTIA, "salvarGarantiaOSV3");
}

export async function corrigirDatasOSV3ComResultado(storeId: string, osId: string, input: P<typeof corrigirDatasOSV3>[2]): R<typeof corrigirDatasOSV3> {
  return comResultadoV3(() => corrigirDatasOSV3(storeId, osId, input), FALHA.DATAS, "corrigirDatasOSV3");
}

export async function abrirRetornoV3ComResultado(storeId: string, osId: string, input: P<typeof abrirRetornoV3>[2]): R<typeof abrirRetornoV3> {
  return comResultadoV3(() => abrirRetornoV3(storeId, osId, input), FALHA.RETORNO, "abrirRetornoV3");
}

export async function finalizarRetornoV3ComResultado(storeId: string, osId: string, retornoId: string, input?: P<typeof finalizarRetornoV3>[3]): R<typeof finalizarRetornoV3> {
  return comResultadoV3(() => finalizarRetornoV3(storeId, osId, retornoId, input), FALHA.RETORNO, "finalizarRetornoV3");
}

export async function classificarRetornoV3ComResultado(storeId: string, osId: string, retornoId: string, input: P<typeof classificarRetornoV3>[3]): R<typeof classificarRetornoV3> {
  return comResultadoV3(() => classificarRetornoV3(storeId, osId, retornoId, input), FALHA.RETORNO, "classificarRetornoV3");
}

export async function salvarAssinaturaRetiradaV3ComResultado(storeId: string, osId: string, dataUrl: string, por?: string): R<typeof salvarAssinaturaRetiradaV3> {
  return comResultadoV3(() => salvarAssinaturaRetiradaV3(storeId, osId, dataUrl, por), FALHA.SALVAR, "salvarAssinaturaRetiradaV3");
}

export async function atribuirTecnicoV3ComResultado(storeId: string, osId: string, input: P<typeof atribuirTecnicoV3>[2]): R<typeof atribuirTecnicoV3> {
  return comResultadoV3(() => atribuirTecnicoV3(storeId, osId, input), FALHA.SALVAR, "atribuirTecnicoV3");
}

export async function definirPrioridadeV3ComResultado(storeId: string, osId: string, prioridade: P<typeof definirPrioridadeV3>[2]): R<typeof definirPrioridadeV3> {
  return comResultadoV3(() => definirPrioridadeV3(storeId, osId, prioridade), FALHA.SALVAR, "definirPrioridadeV3");
}

export async function definirLocalFisicoV3ComResultado(storeId: string, osId: string, local: P<typeof definirLocalFisicoV3>[2]): R<typeof definirLocalFisicoV3> {
  return comResultadoV3(() => definirLocalFisicoV3(storeId, osId, local), FALHA.SALVAR, "definirLocalFisicoV3");
}

export async function salvarChecklistTecnicoV3ComResultado(storeId: string, osId: string, itens: P<typeof salvarChecklistTecnicoV3>[2]): R<typeof salvarChecklistTecnicoV3> {
  return comResultadoV3(() => salvarChecklistTecnicoV3(storeId, osId, itens), FALHA.SALVAR, "salvarChecklistTecnicoV3");
}

export async function estornarRecebimentoOSV3ComResultado(storeId: string, osId: string, input: P<typeof estornarRecebimentoOSV3>[2]): R<typeof estornarRecebimentoOSV3> {
  return comResultadoV3(() => estornarRecebimentoOSV3(storeId, osId, input), FALHA.ESTORNO, "estornarRecebimentoOSV3");
}
