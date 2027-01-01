"use server";

// ============================================================================
// Operações V3 — GOAL OMNI-OPERACOES-ORCAMENTO-RAPIDO-PREMIUM-001
// Server Actions do Orçamento Rápido / Direto (zero migration, reuso total).
// ----------------------------------------------------------------------------
// • Reusa `resolverClienteOperacoesV3`, `criarOSPreOrcamentoV3`,
//   `gerarOrcamentoDaOS`, `salvarOrcamentoV3`, `aprovarOrcamentoV3`,
//   `recusarOrcamentoV3`, `enviarOrcamentoPorCanalV3`, `marcarOrcamentoPreOsV3`,
//   `atualizarStatusComercialV3` e `compensarOSIncompletaV3`.
// • Garantia legal CDC validada no servidor para serviços fixos e variantes.
// • WhatsApp Cloud API integrado: só marca como "enviado" quando a Meta
//   devolve `wamid` confirmado. Sem credencial ou em falha, não muda status e
//   devolve `fallbackManual: true` para uso honesto de wa.me / Copiar.
// • Custos internos sempre redigidos para perfis sem `operacoes.verCustos`.
// ============================================================================

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import type { OrdemServico } from "@/types/os";
import type { Prisma } from "@/generated/prisma";
import { auth } from "@/auth";
import { getOrdem } from "@/app/actions/ordens";
import { requireEnterpriseWith } from "@/lib/auth/guard-enterprise";
import { assertActiveStoreId } from "@/lib/operacoes/assert-active-store";
import { resolverClienteOperacoesV3 } from "./cliente-resolver";
import { criarOSPreOrcamentoV3 } from "./nova-os-actions";
import { aprovarOrcamentoV3, gerarOrcamentoDaOS, recusarOrcamentoV3, salvarOrcamentoV3 } from "./orcamento-actions";
import { enviarOrcamentoPorCanalV3 } from "./orcamento-envio-actions";
import { atualizarStatusComercialV3, marcarOrcamentoPreOsV3 } from "./comercial-pre-os-actions";
import { aplicarTransicaoStatusV3 } from "./status-actions";
import { compensarOSIncompletaV3 } from "./compensacao-os";
import { novaOSDraftVazioV3, type NovaOSDraftV3 } from "./nova-os-model";
import {
  limparNomeLojaClienteV3,
  montarLinhasOrcamentoDiretoV3,
  validarOrcamentoDiretoInputV3,
  type OrcamentoDiretoInputV3,
} from "./orcamento-direto-model";
import {
  orcamentoRealV3,
  VALIDADE_PADRAO_DIAS,
  type CanalEnvioOrcamentoV3,
  type RecusarOrcamentoV3Input,
} from "./orcamento-model";
import { redigirCustosOSV3 } from "./cost-privacy";
import {
  fimDoDiaLojaIsoV3,
  hojeNaLojaV3,
  montarDataOperacionalV3,
  somarDiasCivisV3,
} from "./datas-operacionais-model";
import { lerComercialV4 } from "@/lib/operacoes-v4/orcamento-pre-os";
import { montarOrcamentoClienteViewV4 } from "@/lib/operacoes-v4/orcamento-cliente-view";
import { montarMensagemOrcamentoDiretoV3 } from "./orcamento-mensagem-v3";
import { marcarSelecaoVarianteV4 } from "@/lib/operacoes-v4/orcamento-selecao";
import { phoneDigitsAll } from "@/lib/phone-br";
import { ForaDoPrazoError } from "@/lib/whatsapp/janela";
import { prisma } from "@/lib/prisma";
import { lerEmpresaTermoGarantiaV3 } from "./garantia-empresa-server";
import { WhatsAppCloudApiError } from "@/lib/whatsapp";
import { resolveStoreWhatsAppCredentials } from "@/lib/whatsapp/store-credentials";
import {
  createOrUpdateContact,
  findOrCreateOpenConversation,
  sendCloudApiTextAndRecord,
  WhatsAppPostSendPersistError,
} from "@/lib/whatsapp/whatsapp-service";

export interface OrcamentoDiretoResultV3 {
  osId: string;
  codigo?: string;
  clienteNome: string;
  os: OrdemServico;
}

function normalizarTelefoneWhatsApp(raw: string | undefined): string | null {
  const digitos = phoneDigitsAll(raw ?? "");
  if (!digitos) return null;
  if (digitos.length === 10 || digitos.length === 11) return `55${digitos}`;
  if ((digitos.length === 12 || digitos.length === 13) && digitos.startsWith("55")) return digitos;
  return null;
}

async function autorizarCriacao(storeId: string) {
  const sid = (storeId ?? "").trim();
  assertActiveStoreId(sid, "Operações V3");
  const session = await auth();
  if (!session?.user?.id) throw new Error("Faça login para criar o orçamento.");
  const guard = await requireEnterpriseWith(sid, (p) => p.operacoes.criarOs, "Sem permissão para abrir orçamento nesta unidade.");
  if (!guard.ok) throw new Error(guard.error);
  return {
    sid,
    session,
    podeVerCustos: Boolean(guard.permissions?.operacoes?.verCustos),
  };
}

async function autorizarEdicao(storeId: string) {
  const sid = (storeId ?? "").trim();
  assertActiveStoreId(sid, "Operações V3");
  const session = await auth();
  if (!session?.user?.id) throw new Error("Faça login para gerenciar o orçamento.");
  const guard = await requireEnterpriseWith(sid, (p) => p.operacoes.editarOs, "Sem permissão para editar orçamento nesta unidade.");
  if (!guard.ok) throw new Error(guard.error);
  return {
    sid,
    session,
    podeVerCustos: Boolean(guard.permissions?.operacoes?.verCustos),
  };
}

/**
 * Cria uma pré-OS leve e já materializa o orçamento pronto em rascunho — sem
 * exigir IMEI, senha, acessórios, endereço ou entrada física do aparelho.
 */
export async function criarOrcamentoDiretoV3(
  storeId: string,
  input: OrcamentoDiretoInputV3,
): Promise<OrcamentoDiretoResultV3> {
  const { sid, session, podeVerCustos } = await autorizarCriacao(storeId);
  const erro = validarOrcamentoDiretoInputV3(input, { modo: "criar" });
  if (erro) throw new Error(erro);

  const hoje = hojeNaLojaV3();
  const diaProposta = input.dataPropostaDia?.trim() || hoje;
  const propostaRes = montarDataOperacionalV3({ dia: diaProposta, hora: "" });
  if (!propostaRes.ok) throw new Error(propostaRes.mensagem);
  const validadeDias = Math.max(1, Math.min(90, Math.trunc(Number(input.validadeDias) || VALIDADE_PADRAO_DIAS)));
  const validoAte = fimDoDiaLojaIsoV3(somarDiasCivisV3(diaProposta, validadeDias));

  const opts = { permitirBalcao: false, permitirCamposEstendidos: false };
  const cliente =
    input.cliente.modo === "existente"
      ? await resolverClienteOperacoesV3(
          sid,
          {
            modo: "existente",
            clienteId: input.cliente.clienteId,
            nome: input.cliente.nome?.trim() || "",
            telefone: input.cliente.telefone?.trim() || undefined,
          },
          opts,
        )
      : await resolverClienteOperacoesV3(
          sid,
          {
            modo: "novo",
            nome: input.cliente.nome?.trim(),
            telefone: input.cliente.telefone?.trim() || undefined,
          },
          opts,
        );

  const primeiroItemDesc =
    input.servicos.find((s) => s.descricao.trim())?.descricao.trim() ||
    input.grupos.find((g) => g.rotulo.trim())?.rotulo.trim() ||
    input.pecas.find((p) => p.nome.trim())?.nome.trim() ||
    "Solicitação de orçamento";
  const defeitoFinal = input.defeitoRelatado.trim() || primeiroItemDesc;

  const base = novaOSDraftVazioV3();
  const draft: NovaOSDraftV3 = {
    ...base,
    cliente: { id: cliente.id, nome: cliente.nome, telefone: cliente.telefone, tipo: "PF" },
    equipamento: {
      tipo: "",
      marca: input.aparelho.marca.trim(),
      modelo: input.aparelho.modelo.trim(),
      senhaTipo: "numerica",
      acessorios: [],
    },
    problema: { defeitoRelatado: defeitoFinal },
    // Orçamento nunca fabrica entrada física do aparelho.
    recepcao: { ...base.recepcao, dataEntrada: "" },
  };

  const { os } = await criarOSPreOrcamentoV3(sid, draft, {
    dataProposta: propostaRes.valor,
    validadeDias,
  });
  const osId = os.id;

  try {
    await gerarOrcamentoDaOS(sid, osId);
    const { servicos, pecas, gruposV3 } = montarLinhasOrcamentoDiretoV3(input);
    const servicosSeguros = podeVerCustos ? servicos : servicos.map(({ custoV3: _c, ...rest }) => rest);
    const pecasSeguras = podeVerCustos ? pecas : pecas.map(({ custoUnitario: _c, ...rest }) => rest);
    const prazoResumo =
      input.servicos.find((s) => s.prazoTextoV3.trim())?.prazoTextoV3.trim() ||
      input.grupos.flatMap((g) => g.variantes).find((v) => v.prazoTexto.trim())?.prazoTexto.trim() ||
      undefined;

    await salvarOrcamentoV3(sid, osId, {
      servicos: servicosSeguros,
      pecas: pecasSeguras,
      desconto: Math.max(0, Number(input.desconto) || 0),
      observacao: input.observacaoCliente?.trim() || undefined,
      gruposV3,
      validoAte,
    });

    const osCarimbada = await marcarOrcamentoPreOsV3(sid, osId, {
      origemAtendimento: input.origemAtendimento,
      validadeDias,
      prazoEstimado: prazoResumo,
      observacaoCliente: input.observacaoCliente?.trim() || undefined,
      observacaoInterna: podeVerCustos ? input.observacaoInterna?.trim() || undefined : undefined,
      statusComercial: "rascunho",
    });

    revalidatePath("/dashboard/operacoes-v3");
    return {
      osId,
      codigo: (os as OrdemServico).codigo,
      clienteNome: cliente.nome,
      os: redigirCustosOSV3(osCarimbada, podeVerCustos),
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const motivo = `Orçamento rápido: falha ao materializar proposta (${msg}).`;
    await aplicarTransicaoStatusV3(sid, osId, "cancelada", { motivo }).catch(async () => {
      await compensarOSIncompletaV3({
        storeId: sid,
        osId,
        operador: session.user.name || session.user.email || "Sistema",
        motivo,
      }).catch((err2) => console.error("[orcamento-direto] compensação falhou", err2));
    });
    throw new Error(`Não foi possível criar o orçamento: ${msg}`);
  }
}

/**
 * Edita um orçamento existente em `rascunho` ou `enviado`.
 * Preserva automaticamente a versão anterior em `orcamentoVersoesV3`,
 * mantém a `validoAte` já definida e protege custos internos quando `!podeVerCustos`.
 */
export async function atualizarOrcamentoDiretoV3(
  storeId: string,
  osId: string,
  input: OrcamentoDiretoInputV3,
): Promise<{ os: OrdemServico }> {
  const { sid, podeVerCustos } = await autorizarEdicao(storeId);
  const id = (osId ?? "").trim();
  if (!id) throw new Error("Orçamento não informado.");

  const erro = validarOrcamentoDiretoInputV3(input, { modo: "editar" });
  if (erro) throw new Error(erro);

  const { servicos, pecas, gruposV3 } = montarLinhasOrcamentoDiretoV3(input);
  await salvarOrcamentoV3(sid, id, {
    servicos,
    pecas,
    desconto: Math.max(0, Number(input.desconto) || 0),
    observacao: input.observacaoCliente?.trim() ?? "",
    gruposV3,
  });

  const osAtual = await getOrdem(sid, id, { readOnly: true });
  const comercial = lerComercialV4(osAtual);
  if (comercial?.tipo === "orcamento_pre_os" && comercial.statusComercial !== "convertido") {
    await marcarOrcamentoPreOsV3(sid, id, {
      origemAtendimento: input.origemAtendimento,
      observacaoCliente: input.observacaoCliente?.trim() || undefined,
      ...(podeVerCustos ? { observacaoInterna: input.observacaoInterna?.trim() || undefined } : {}),
    });
  }

  const osFinal = await getOrdem(sid, id, { readOnly: true });
  if (!osFinal) throw new Error("Não foi possível recarregar o orçamento atualizado.");
  revalidatePath("/dashboard/operacoes-v3");
  return { os: redigirCustosOSV3(osFinal, podeVerCustos) };
}

/** Registra qual opção (variante) o cliente escolheu dentro de um grupo. */
export async function selecionarVarianteOrcamentoV3(
  storeId: string,
  osId: string,
  grupoId: string,
  itemId: string,
): Promise<{ os: OrdemServico }> {
  const { sid, podeVerCustos } = await autorizarEdicao(storeId);
  const os = await getOrdem(sid, osId, { readOnly: true });
  if (!os) throw new Error("Orçamento não encontrado.");
  const orc = orcamentoRealV3(os);
  if (!orc) throw new Error("Este registro ainda não tem orçamento materializado.");

  const marcado = marcarSelecaoVarianteV4(
    { servicos: orc.servicos ?? [], pecas: orc.pecas ?? [] },
    grupoId,
    itemId,
  );
  const salvo = await salvarOrcamentoV3(sid, osId, {
    servicos: marcado.servicos,
    pecas: marcado.pecas,
    desconto: orc.desconto ?? 0,
    gruposV3: orc.gruposV3,
  });
  revalidatePath("/dashboard/operacoes-v3");
  return { os: redigirCustosOSV3(salvo, podeVerCustos) };
}

/**
 * Aprova o orçamento comercialmente — independente do recebimento físico do aparelho.
 * Não cria cobrança, não movimenta estoque e não converte automaticamente em OS.
 */
export async function aprovarOrcamentoComercialV3(
  storeId: string,
  osId: string,
): Promise<{ os: OrdemServico }> {
  const { sid, podeVerCustos } = await autorizarEdicao(storeId);
  const osAprovada = await aprovarOrcamentoV3(sid, osId);

  const comercial = lerComercialV4(osAprovada);
  if (comercial?.tipo === "orcamento_pre_os" && comercial.statusComercial !== "convertido") {
    const orc = orcamentoRealV3(osAprovada);
    const escolhida = [...(orc?.servicos ?? []), ...(orc?.pecas ?? [])].find((l) => l.selecionadaV3 === true);
    await atualizarStatusComercialV3(sid, osId, "aprovado", {
      ...(escolhida ? { opcaoAprovadaId: escolhida.id, opcaoAprovadaRotulo: escolhida.varianteV3?.rotulo } : {}),
    });
  }

  const osFinal = await getOrdem(sid, osId, { readOnly: true });
  revalidatePath("/dashboard/operacoes-v3");
  return { os: redigirCustosOSV3(osFinal ?? osAprovada, podeVerCustos) };
}

/** Recusa o orçamento com motivo estruturado (mantém pré-OS sincronizada). */
export async function recusarOrcamentoComercialV3(
  storeId: string,
  osId: string,
  input: RecusarOrcamentoV3Input,
): Promise<{ os: OrdemServico }> {
  const { sid, podeVerCustos } = await autorizarEdicao(storeId);
  const osRecusada = await recusarOrcamentoV3(sid, osId, input);
  const comercial = lerComercialV4(osRecusada);
  if (comercial?.tipo === "orcamento_pre_os" && comercial.statusComercial !== "convertido") {
    await atualizarStatusComercialV3(sid, osId, "recusado");
  }
  const osFinal = await getOrdem(sid, osId, { readOnly: true });
  revalidatePath("/dashboard/operacoes-v3");
  return { os: redigirCustosOSV3(osFinal ?? osRecusada, podeVerCustos) };
}

/** Verifica se a integração oficial do WhatsApp Cloud API está ativa nesta loja (sem vazar segredos). */
export async function verificarWhatsAppOrcamentoV3(
  storeId: string,
): Promise<{ disponivel: boolean; motivo?: string }> {
  const sid = (storeId ?? "").trim();
  if (!sid) return { disponivel: false, motivo: "Unidade não selecionada." };
  const session = await auth();
  if (!session?.user?.id) return { disponivel: false, motivo: "Não autenticado." };
  const guard = await requireEnterpriseWith(sid, (p) => p.hubs.operacoes, "Sem permissão.");
  if (!guard.ok) return { disponivel: false, motivo: guard.error };
  const creds = await resolveStoreWhatsAppCredentials(sid);
  if (!creds) {
    return {
      disponivel: false,
      motivo: "WhatsApp oficial não configurado nesta unidade. Use wa.me ou Copiar mensagem.",
    };
  }
  return { disponivel: true };
}

export type EnvioWhatsAppIntegradoResultV3 =
  | {
      ok: true;
      estado: "enviado";
      wamid: string;
      conversationId: string;
      reenvio: boolean;
      avisoRegistro: boolean;
      reconciliado?: boolean;
      os: OrdemServico;
    }
  | {
      ok: true;
      estado: "enviado_registro_pendente";
      wamid: string;
      conversationId: string;
      reenvio: boolean;
      avisoRegistro: true;
      mensagem: string;
      os: OrdemServico;
    }
  | {
      ok: false;
      codigo:
        | "validacao"
        | "sem_credencial"
        | "sem_wamid"
        | "concorrencia"
        | "duplicado_recente"
        | "resultado_indeterminado"
        | "erro_envio";
      error: string;
      fallbackManual: boolean;
      wamidExistente?: string;
    };

const ENVIO_WA_LOCK_TTL_MS = 45_000;
const JANELA_DEDUPE_WA_MS = 120_000;
const enviosWaEmAndamento = new Set<string>();

interface EnvioWaLockPayloadV3 {
  token: string;
  expiraEm: string;
}

function asPayloadRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? { ...(v as Record<string, unknown>) } : {};
}

function lerLockAtivo(payload: Record<string, unknown>, agoraMs: number): EnvioWaLockPayloadV3 | null {
  const raw = payload.envioWaLockV3;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const token = typeof rec.token === "string" ? rec.token.trim() : "";
  const expiraEm = typeof rec.expiraEm === "string" ? rec.expiraEm.trim() : "";
  if (!token || !expiraEm) return null;
  const expMs = Date.parse(expiraEm);
  if (!Number.isFinite(expMs) || expMs <= agoraMs) return null;
  return { token, expiraEm };
}

async function adquirirLeaseWa(
  storeId: string,
  osId: string,
  token: string,
  agoraMs: number,
): Promise<{ ok: true; adquirido: boolean } | { ok: false }> {
  if (
    typeof prisma?.ordemServico?.findFirst !== "function" ||
    typeof prisma?.ordemServico?.updateMany !== "function"
  ) {
    return { ok: true, adquirido: false };
  }
  const row = await prisma.ordemServico.findFirst({
    where: { id: osId, storeId },
    select: { updatedAt: true, payload: true },
  });
  if (!row) return { ok: true, adquirido: false };
  const payloadAtual = asPayloadRecord(row.payload);
  if (lerLockAtivo(payloadAtual, agoraMs)) {
    return { ok: false };
  }
  const novoPayload = {
    ...payloadAtual,
    envioWaLockV3: {
      token,
      expiraEm: new Date(agoraMs + ENVIO_WA_LOCK_TTL_MS).toISOString(),
    } satisfies EnvioWaLockPayloadV3,
  };
  const upd = await prisma.ordemServico.updateMany({
    where: { id: osId, storeId, updatedAt: row.updatedAt },
    data: { payload: novoPayload as unknown as Prisma.InputJsonValue },
  });
  if (upd.count === 0) return { ok: false };
  return { ok: true, adquirido: true };
}

async function liberarLeaseWa(storeId: string, osId: string, token: string): Promise<void> {
  if (
    typeof prisma?.ordemServico?.findFirst !== "function" ||
    typeof prisma?.ordemServico?.updateMany !== "function"
  ) {
    return;
  }
  try {
    const row = await prisma.ordemServico.findFirst({
      where: { id: osId, storeId },
      select: { updatedAt: true, payload: true },
    });
    if (!row) return;
    const payloadAtual = asPayloadRecord(row.payload);
    const lock = payloadAtual.envioWaLockV3;
    if (!lock || typeof lock !== "object" || Array.isArray(lock)) return;
    if ((lock as Record<string, unknown>).token !== token) return;
    const semLock = { ...payloadAtual };
    delete semLock.envioWaLockV3;
    await prisma.ordemServico.updateMany({
      where: { id: osId, storeId, updatedAt: row.updatedAt },
      data: { payload: semLock as unknown as Prisma.InputJsonValue },
    });
  } catch {
    // Liberação é best-effort; TTL de 45s evita travamento eterno.
  }
}

async function buscarWamidRecente(
  storeId: string,
  conversationId: string,
  body: string,
  agoraMs: number,
): Promise<string | null> {
  if (typeof prisma?.whatsAppMessage?.findFirst !== "function") return null;
  const recente = await prisma.whatsAppMessage.findFirst({
    where: {
      storeId,
      conversationId,
      direction: "outbound",
      body,
      externalMessageId: { not: "" },
      createdAt: { gte: new Date(agoraMs - JANELA_DEDUPE_WA_MS) },
    },
    orderBy: { createdAt: "desc" },
    select: { externalMessageId: true },
  });
  const wamid = recente?.externalMessageId?.trim() ?? "";
  return wamid || null;
}

function isErroNaoEntregaDeterministico(err: unknown): boolean {
  if (err instanceof ForaDoPrazoError) return true;
  if (err instanceof WhatsAppCloudApiError) {
    return err.status >= 400 && err.status < 500 && err.status !== 408;
  }
  const msg = err instanceof Error ? err.message : "";
  return /Conversa não encontrada|WhatsApp não configurado|message vazio|Texto vazio|phoneNumberId|accessToken|inválid/i.test(
    msg,
  );
}

async function registrarPosWamid(params: {
  sid: string;
  id: string;
  os: OrdemServico;
  statusAnterior: string;
  wamid: string;
  conversationId: string;
  podeVerCustos: boolean;
  reconciliado?: boolean;
  avisoRegistroConversa?: boolean;
}): Promise<EnvioWhatsAppIntegradoResultV3> {
  const { sid, id, os, statusAnterior, wamid, conversationId, podeVerCustos, reconciliado, avisoRegistroConversa } = params;
  try {
    const resCanal = await enviarOrcamentoPorCanalV3(sid, id, "whatsapp");
    const comercial = lerComercialV4(resCanal.os);
    if (comercial?.tipo === "orcamento_pre_os" && comercial.statusComercial !== "convertido") {
      await atualizarStatusComercialV3(sid, id, "enviado").catch(() => undefined);
    }
    revalidatePath("/dashboard/operacoes-v3");
    return {
      ok: true,
      estado: "enviado",
      wamid,
      conversationId,
      reenvio: resCanal.reenvio,
      avisoRegistro: resCanal.avisoRegistro || Boolean(avisoRegistroConversa),
      ...(reconciliado ? { reconciliado: true } : {}),
      os: redigirCustosOSV3(resCanal.os, podeVerCustos),
    };
  } catch {
    // A Meta JÁ confirmou a entrega com `wamid`. Nunca informar que não enviou
    // nem incentivar reenvio/wa.me que duplicaria a mensagem ao cliente.
    return {
      ok: true,
      estado: "enviado_registro_pendente",
      wamid,
      conversationId,
      reenvio: statusAnterior === "enviado",
      avisoRegistro: true,
      mensagem: `Mensagem enviada ao cliente via WhatsApp (protocolo ${wamid}), mas houve falha ao atualizar o status do orçamento no sistema. Não reenvie a mensagem — clique em “Sincronizar status no sistema” para evitar duplicidade.`,
      os: redigirCustosOSV3(os, podeVerCustos),
    };
  }
}

/**
 * Envia o orçamento diretamente pela integração WhatsApp Cloud API existente.
 * Proteções contra envio incorreto e duplicidade:
 *  1. Single-flight em memória por `(storeId, osId)`.
 *  2. Lease atômico CAS em `payload.envioWaLockV3` (TTL 45s, zero migration).
 *  3. Deduplicação/reconciliação em janela de 2 min por `whatsAppMessage` com `wamid`.
 *  4. Persistência pós-`wamid` isolada: se o banco falhar após a Meta confirmar,
 *     retorna `ok: true, estado: "enviado_registro_pendente"` com protocolo `wamid`,
 *     sem incentivar reenvio ou `wa.me`.
 */
export async function enviarOrcamentoWhatsAppIntegradoV3(
  storeId: string,
  osId: string,
): Promise<EnvioWhatsAppIntegradoResultV3> {
  const { sid, podeVerCustos } = await autorizarEdicao(storeId);
  const id = (osId ?? "").trim();
  if (!id) {
    return {
      ok: false,
      codigo: "validacao",
      error: "Orçamento não informado.",
      fallbackManual: false,
    };
  }

  const flightKey = `${sid}:${id}`;
  if (enviosWaEmAndamento.has(flightKey)) {
    return {
      ok: false,
      codigo: "concorrencia",
      error: "Já existe um envio em andamento para este orçamento. Aguarde a conclusão para evitar envio duplicado.",
      fallbackManual: false,
    };
  }

  enviosWaEmAndamento.add(flightKey);
  const leaseToken = randomUUID();
  let leaseAdquirido = false;

  try {
    const creds = await resolveStoreWhatsAppCredentials(sid);
    if (!creds) {
      return {
        ok: false,
        codigo: "sem_credencial",
        error: "Integração oficial do WhatsApp não configurada nesta unidade. Use “Abrir no WhatsApp (wa.me)” ou “Copiar mensagem”.",
        fallbackManual: true,
      };
    }

    const os = await getOrdem(sid, id, { readOnly: true });
    if (!os) {
      return {
        ok: false,
        codigo: "validacao",
        error: "Orçamento não encontrado nesta unidade.",
        fallbackManual: false,
      };
    }

    const orc = orcamentoRealV3(os);
    if (!orc) {
      return {
        ok: false,
        codigo: "validacao",
        error: "Este registro não possui orçamento materializado.",
        fallbackManual: false,
      };
    }
    if (orc.status === "aprovado" || orc.status === "recusado") {
      return {
        ok: false,
        codigo: "validacao",
        error: `Não é possível enviar orçamento com status "${orc.status}".`,
        fallbackManual: false,
      };
    }

    const telefone = normalizarTelefoneWhatsApp(os.cliente?.whatsapp || os.cliente?.telefone);
    if (!telefone) {
      return {
        ok: false,
        codigo: "validacao",
        error: "Cliente sem telefone válido para WhatsApp.",
        fallbackManual: false,
      };
    }

    const empresaSnap = await lerEmpresaTermoGarantiaV3(prisma, sid);
    const view = montarOrcamentoClienteViewV4(os, {
      nomeFantasia: limparNomeLojaClienteV3(empresaSnap.nome !== "não informado" ? empresaSnap.nome : undefined),
      cnpj: empresaSnap.cnpj !== "não informado" ? empresaSnap.cnpj : undefined,
      contato: {
        telefone: empresaSnap.telefone !== "não informado" ? empresaSnap.telefone : undefined,
        email: empresaSnap.email !== "não informado" ? empresaSnap.email : undefined,
      },
    });
    if (!view) {
      return {
        ok: false,
        codigo: "validacao",
        error: "Não foi possível montar a mensagem do orçamento.",
        fallbackManual: false,
      };
    }

    const mensagem = montarMensagemOrcamentoDiretoV3(view);
    const agoraMs = Date.now();

    const lease = await adquirirLeaseWa(sid, id, leaseToken, agoraMs);
    if (!lease.ok) {
      return {
        ok: false,
        codigo: "concorrencia",
        error: "Já existe um envio em andamento para este orçamento em outra aba ou sessão. Aguarde alguns segundos antes de tentar novamente.",
        fallbackManual: false,
      };
    }
    leaseAdquirido = lease.adquirido;

    let conv: { id: string };
    try {
      const contact = await createOrUpdateContact(sid, {
        phoneDigits: telefone,
        displayName: os.cliente?.nome || undefined,
      });
      conv = await findOrCreateOpenConversation(sid, contact.id, telefone);

      const wamidRecente = await buscarWamidRecente(sid, conv.id, mensagem, agoraMs);
      if (wamidRecente) {
        if (orc.status === "rascunho") {
          return registrarPosWamid({
            sid,
            id,
            os,
            statusAnterior: orc.status,
            wamid: wamidRecente,
            conversationId: conv.id,
            podeVerCustos,
            reconciliado: true,
          });
        }
        return {
          ok: false,
          codigo: "duplicado_recente",
          error: `Esta mesma proposta já foi enviada por WhatsApp há instantes (protocolo ${wamidRecente}). Aguarde 2 minutos ou edite a proposta antes de reenviar.`,
          fallbackManual: false,
          wamidExistente: wamidRecente,
        };
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Falha ao preparar conversa do WhatsApp.";
      return {
        ok: false,
        codigo: "erro_envio",
        error: `${msg} O status do orçamento não foi alterado — você pode usar wa.me ou Copiar mensagem.`,
        fallbackManual: true,
      };
    }

    try {
      const envio = await sendCloudApiTextAndRecord(sid, conv.id, mensagem);
      const wamid = envio.wamid?.trim() ?? "";

      if (!wamid) {
        return {
          ok: false,
          codigo: "sem_wamid",
          error: "A API do WhatsApp não confirmou o envio (sem wamid). O status do orçamento não foi alterado. Tente novamente ou use wa.me.",
          fallbackManual: true,
        };
      }

      return registrarPosWamid({
        sid,
        id,
        os,
        statusAnterior: orc.status,
        wamid,
        conversationId: conv.id,
        podeVerCustos,
      });
    } catch (e) {
      // Meta confirmou o envio com `wamid`, mas `addMessage` falhou antes do retorno.
      if (e instanceof WhatsAppPostSendPersistError && e.wamid.trim()) {
        return registrarPosWamid({
          sid,
          id,
          os,
          statusAnterior: orc.status,
          wamid: e.wamid.trim(),
          conversationId: e.conversationId || conv.id,
          podeVerCustos,
          avisoRegistroConversa: true,
        });
      }

      if (isErroNaoEntregaDeterministico(e)) {
        const msg = e instanceof Error ? e.message : "Falha ao enviar pela API do WhatsApp.";
        return {
          ok: false,
          codigo: "erro_envio",
          error: `${msg} O status do orçamento não foi alterado — você pode usar wa.me ou Copiar mensagem.`,
          fallbackManual: true,
        };
      }

      // Timeout, queda de rede ou HTTP 408/5xx: entrega indeterminada — nunca
      // oferecer reenvio automático nem wa.me que duplicariam a mensagem ao cliente.
      return {
        ok: false,
        codigo: "resultado_indeterminado",
        error: "Não foi possível confirmar se a Meta entregou a mensagem (instabilidade ou tempo esgotado na resposta). Confira o WhatsApp do cliente antes de tentar novamente para evitar envio duplicado.",
        fallbackManual: false,
      };
    }
  } finally {
    if (leaseAdquirido) {
      await liberarLeaseWa(sid, id, leaseToken);
    }
    enviosWaEmAndamento.delete(flightKey);
  }
}

/**
 * Confirmação explícita de envio manual (pós wa.me, cópia de mensagem ou impresso/presencial).
 * NUNCA chamada automaticamente ao copiar ou abrir wa.me.
 */
export async function confirmarEnvioManualOrcamentoV3(
  storeId: string,
  osId: string,
  canal: CanalEnvioOrcamentoV3,
): Promise<{ ok: true; reenvio: boolean; avisoRegistro: boolean; os: OrdemServico }> {
  const { sid, podeVerCustos } = await autorizarEdicao(storeId);
  const res = await enviarOrcamentoPorCanalV3(sid, osId, canal);
  const comercial = lerComercialV4(res.os);
  if (comercial?.tipo === "orcamento_pre_os" && comercial.statusComercial !== "convertido") {
    await atualizarStatusComercialV3(sid, osId, "enviado").catch(() => undefined);
  }
  const osFinal = await getOrdem(sid, osId, { readOnly: true });
  revalidatePath("/dashboard/operacoes-v3");
  return {
    ok: true,
    reenvio: res.reenvio,
    avisoRegistro: res.avisoRegistro,
    os: redigirCustosOSV3(osFinal ?? res.os, podeVerCustos),
  };
}
