"use server";
import { requireModuleAction } from "@/lib/auth/module-access"

// ============================================================================
// Operações V3 — Atendimento Rápido · write-path REAL (serviço de balcão)
// ----------------------------------------------------------------------------
// Registra um serviço rápido concluído REUSANDO a espinha existente, sem motor
// novo e sem tocar schema:
//   1. resolve o cliente (Cliente Balcão singleton / novo / existente);
//   2. cria a OS pelo caminho seguro `criarOSEnterpriseV3` (Nova OS write-path);
//   3. recebe o pagamento por `receberOSV3` → entra no caixa/fechamento;
//   4. conclui: libera ("pronta" + tag `atendimentoRapidoV3`) e entrega pelo writer OFICIAL
//      `registrarEntregaV3` (guarda financeira, termo de garantia, estoque, evento) — A3.
//
// NÃO modifica PDV de produtos/finalizeSaleTransaction, Financeiro, estoque,
// WhatsApp/Portal, BL-07, Marketplace nem Fiscal — só CHAMA serviços existentes.
// Serviço rápido é só serviço (sem peça) → nenhuma baixa de estoque acontece.
//
// OPS-V3-CRITICAL-INTEGRITY-HARDENING-A1-001:
//   - F03: TODA a autorização do fluxo (abrir, cobrar e entregar OS) é exigida ANTES
//     de qualquer efeito (cliente, OS, orçamento, caixa).
//   - F01: a saga não é atômica (cada passo tem a sua transação), então:
//       · a `operacaoId` do atendimento é reivindicada na OS sob trava consultiva antes
//         de qualquer dinheiro: duas submissões da mesma operação nunca recebem duas vezes;
//       · reenviar a MESMA `operacaoId` depois de um recebimento já gravado RETOMA a OS
//         original (replay do recebimento + conclusão), nunca cria outra OS nem cobra de novo;
//       · a compensação consulta o título (ledger) sob a trava da OS: sem recebimento a OS é
//         cancelada (payload + coluna + título); com recebimento ela é MANTIDA para conclusão —
//         nunca "OS cancelada com dinheiro no caixa";
//       · a conclusão grava também a coluna `status` (sem divergência Prisma × payload).
// ============================================================================

import { revalidatePath } from "next/cache";
import type { Session } from "next-auth";
import type { EventoTimeline, OrdemServico } from "@/types/os";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { requireEnterpriseWith } from "@/lib/auth/guard-enterprise";
import { recebimentoLoteAdvisoryLock } from "@/lib/financeiro/services/recebimento-lote-service";
import { assertActiveStoreId } from "@/lib/operacoes/assert-active-store";
import { operacaoStatusToPrismaStatus } from "@/components/operacoes/lovable/utils/os-status";
import { criarOSEnterpriseV3 } from "./nova-os-actions";
import { getCaixaSessaoAbertaV3, receberOSV3 } from "./pdv-servico-actions";
import { gerarOrcamentoDaOS, aprovarOrcamentoV3 } from "./orcamento-actions";
import { projetarStatusV2, statusV3FromOS } from "./status-machine";
import { mutarPayloadOSV3, type OSPayloadV3 } from "./os-payload-lock";
import { compensarOSIncompletaV3 } from "./compensacao-os";
import { registrarEntregaV3 } from "./entrega-actions";
import { resolverClienteOperacoesV3, type ClienteResolvidoOperacoesV3 } from "./cliente-resolver";
import {
  chavePedidoAtendimentoRapidoV3,
  montarDraftAtendimentoRapidoV3,
  normalizarDatasAtendimentoRapidoV3,
  validarAtendimentoRapidoV3,
  type AtendimentoRapidoInputV3,
} from "./atendimento-rapido-model";
import type { ComprovanteReciboV3 } from "./payment-model";
import type { DataOperacionalMetaV3 } from "./datas-operacionais-model";
import { OPERACAO_ID_PATTERN_V3, gerarOperacaoIdV3 } from "./recebimento-misto-model";

function operadorLabel(session: Session | null): string {
  const u = session?.user;
  return (u?.name || u?.email || "Você").trim() || "Você";
}
function nowIso(): string {
  return new Date().toISOString();
}
function eventId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `ev_${Date.now()}`;
}
function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

export interface FinalizarAtendimentoRapidoResultV3 {
  osId: string;
  codigo?: string;
  clienteNome: string;
  valorRecebido: number;
  recibo: ComprovanteReciboV3;
}

const SEM_PERMISSAO_ATENDIMENTO_RAPIDO_V3 =
  "Sem permissão para o atendimento rápido: é preciso poder abrir, cobrar e entregar OS nesta unidade.";

/**
 * Finaliza um serviço rápido: cria a OS, recebe no caixa e conclui. Lança Error
 * com mensagem amigável em qualquer falha (a UI mantém os dados preenchidos).
 * `input.operacaoId` (opcional, gerado pela tela uma vez por atendimento) torna o
 * reenvio idempotente: a mesma operação nunca abre outra OS nem cobra duas vezes.
 */
export async function finalizarAtendimentoRapidoV3(
  storeId: string,
  input: AtendimentoRapidoInputV3,
): Promise<FinalizarAtendimentoRapidoResultV3> {
  await requireModuleAction(storeId, "service")
  const sid = (storeId ?? "").trim();
  assertActiveStoreId(sid, "Operações V3");

  const session = await auth();
  if (!session?.user?.id) throw new Error("Faça login para finalizar o atendimento.");
  // F03: o fluxo abre OS, cobra e entrega — autorização completa antes de qualquer efeito.
  const guard = await requireEnterpriseWith(
    sid,
    (p) => p.operacoes.criarOs && p.operacoes.editarOs && p.operacoes.gerarCobranca && p.operacoes.entregarOs,
    SEM_PERMISSAO_ATENDIMENTO_RAPIDO_V3,
  );
  if (!guard.ok) throw new Error(guard.error);

  const erro = validarAtendimentoRapidoV3(input);
  if (erro) throw new Error(erro);
  // Datas do SERVIÇO validadas antes de qualquer efeito (caixa, cliente, OS,
  // recebimento). Elas nunca mudam a data do pagamento: o recebimento é sempre
  // registrado agora, na sessão de caixa aberta.
  const datas = normalizarDatasAtendimentoRapidoV3(input);
  if (!datas.ok) throw new Error(datas.erros[0]!.mensagem);

  const operacaoInformada = typeof input.operacaoId === "string" ? input.operacaoId.trim() : "";
  if (operacaoInformada && !OPERACAO_ID_PATTERN_V3.test(operacaoInformada)) throw new Error("Identificador do atendimento inválido.");
  const operacaoId = operacaoInformada || gerarOperacaoIdV3();

  const operador = operadorLabel(session);
  const valor = Math.round(Number(input.servico.valor) * 100) / 100;
  const concluidoEm = datas.datas.conclusao.iso;
  const conclusao: ConcluirInfoV3 = {
    operador,
    servico: input.servico.nome.trim(),
    valor,
    forma: input.formaPagamento,
    concluidoEm,
    concluidoEmMeta: datas.datas.conclusao.meta,
    entregaInformada: (input.dataConclusao ?? "").trim() !== "",
  };
  const observacaoRecebimento = `Atendimento rápido: ${input.servico.nome.trim()}`;
  const chavePedido = chavePedidoAtendimentoRapidoV3(input);

  // Reenvio da MESMA operação: retoma a OS original (nunca outra OS, nunca outra cobrança).
  if (operacaoInformada) {
    const retomado = await retomarAtendimentoRapidoV3(sid, operacaoId, chavePedido, input, valor, observacaoRecebimento, conclusao);
    if (retomado) {
      revalidatePath("/dashboard/operacoes-v3");
      return retomado;
    }
  }

  // Caixa precisa estar ABERTO (o recebimento entra no fechamento).
  const sessao = await getCaixaSessaoAbertaV3(sid);
  if (!sessao.aberta || !sessao.sessaoId) {
    throw new Error("Abra o caixa no PDV para finalizar o serviço rápido (o recebimento entra no fechamento).");
  }

  // 1. Cliente (sem duplicar): balcão singleton / novo / existente.
  //    GOAL 022: helper único (`resolverClienteOperacoesV3`), Cliente Balcão
  //    permitido (`permitirBalcao: true`) e sem campos estendidos (`permitirCamposEstendidos: false`,
  //    igual a hoje — sempre PF, sem documento/email). As validações e o fallback
  //    de nome ("Cliente") continuam aqui, com as MESMAS mensagens de antes.
  let cliente: ClienteResolvidoOperacoesV3;
  const opts = { permitirBalcao: true, permitirCamposEstendidos: false };
  if (input.cliente.modo === "existente") {
    const id = input.cliente.clienteId?.trim();
    if (!id) throw new Error("Selecione o cliente existente ou use Cliente balcão.");
    cliente = await resolverClienteOperacoesV3(
      sid,
      { modo: "existente", clienteId: id, nome: input.cliente.nome?.trim() || "Cliente", telefone: input.cliente.telefone?.trim() || undefined },
      opts,
    );
  } else if (input.cliente.modo === "novo") {
    const nome = input.cliente.nome?.trim();
    if (!nome) throw new Error("Informe o nome do novo cliente ou use Cliente balcão.");
    // D-AR-CLIENTE: o cliente novo é idempotente por loja + operação — o reenvio do MESMO
    // atendimento (ex.: após falha antes do recebimento) nunca cadastra um 2º cliente.
    cliente = await resolverClienteOperacoesV3(
      sid,
      { modo: "novo", nome, telefone: input.cliente.telefone?.trim() || undefined },
      { ...opts, chaveIdempotencia: `atendimento-rapido:${operacaoId}` },
    );
  } else {
    cliente = await resolverClienteOperacoesV3(sid, { modo: "balcao" }, opts);
  }

  // 2. Cria a OS reusando a Nova OS Enterprise (caminho seguro, audita + numera).
  const draft = montarDraftAtendimentoRapidoV3(
    { ...input, dataEntrada: datas.datas.entrada.iso, dataEntradaMeta: datas.datas.entrada.meta ?? undefined },
    cliente,
  );
  const { os } = await criarOSEnterpriseV3(sid, draft);
  const osId = os.id;
  const codigo = (os as OrdemServico).codigo;

  try {
    // 2a. Reivindica a operação nesta OS ANTES de qualquer dinheiro (trava consultiva por
    //     loja + operação): uma submissão concorrente da mesma operação desiste aqui.
    await reivindicarOperacaoAtendimentoRapidoV3(sid, osId, operacaoId, chavePedido, operador);

    // 2b. (Opção B) Materializa e APROVA o orçamento REAL da OS → o recebimento passa a
    //     enxergar o total cobrável pelo MESMO caminho do fluxo normal (`orcamentoRealV3`),
    //     sem workaround em `payload.valorTotal`. `gerarOrcamentoDaOS` monta os serviços a
    //     partir do `servicosCatalogo`; `aprovarOrcamentoV3` aprova e fixa o `valorTotal`.
    await gerarOrcamentoDaOS(sid, osId);
    await aprovarOrcamentoV3(sid, osId);

    // 3. Recebe o pagamento (forma única) → conta a receber + caixaOperacao no fechamento.
    //    A `operacaoId` do atendimento é a do recebimento: reenvio = replay, nunca 2ª baixa.
    const receb = await receberOSV3(sid, osId, {
      forma: input.formaPagamento,
      parcelasCartao: input.parcelasCartao,
      valor,
      sessaoId: sessao.sessaoId,
      observacao: observacaoRecebimento,
      operacaoId,
    });

    // 4. Conclui pela ENTREGA OFICIAL (guarda financeira + garantia + evento). Serviço-only → sem estoque.
    await concluirAtendimentoRapidoV3(sid, osId, conclusao);

    revalidatePath("/dashboard/operacoes-v3");
    return {
      osId,
      codigo,
      clienteNome: cliente.nome,
      valorRecebido: receb.valorRecebido,
      recibo: receb.recibo,
    };
  } catch (e) {
    // Compensação consultando o LEDGER sob a trava da OS: sem recebimento → cancela a OS
    // (e o título); com recebimento → a OS fica (nunca dinheiro em OS cancelada).
    const msg = e instanceof Error ? e.message : String(e);
    let estado: Awaited<ReturnType<typeof compensarOSIncompletaV3>> | "falhou" = "falhou";
    try {
      estado = await compensarOSIncompletaV3({
        storeId: sid,
        osId,
        operador,
        motivo: `Atendimento rápido não concluído (${msg})`,
        marcar: (payload, decisao) => {
          const prev = isRecord(payload.atendimentoRapidoV3) ? payload.atendimentoRapidoV3 : {};
          // OS cancelada SEM dinheiro libera a operação: o reenvio do mesmo pedido abre outra OS
          // (revisão P1-1). Com recebimento a operação fica presa a esta OS (retomada).
          const { operacaoId: operacaoLiberada, ...semOperacao } = prev;
          const base = decisao === "cancelada" ? { ...semOperacao, ...(operacaoLiberada ? { operacaoIdLiberada: operacaoLiberada } : {}) } : prev;
          return {
            atendimentoRapidoV3: {
              ...base,
              erroMensagem: msg,
              erroEm: nowIso(),
              ...(decisao === "cancelada" ? { erroRecebimento: true } : { conclusaoPendente: true }),
            },
          };
        },
      });
    } catch (err) {
      console.error("[atendimento-rapido] compensação falhou", err);
    }
    if (estado === "mantida_com_recebimento") {
      throw new Error(
        `O pagamento foi registrado na OS ${codigo ?? osId}, mas a conclusão falhou (${msg}). Não refaça o atendimento: clique em finalizar novamente para concluir esta mesma OS.`,
      );
    }
    throw e;
  }
}

// ----------------------------------------------------------------------------
// Reivindicação, retomada, conclusão (patch de payload — serviço-only, sem estoque)
// ----------------------------------------------------------------------------

interface ConcluirInfoV3 {
  operador: string;
  servico: string;
  valor: number;
  forma: string;
  /** Saída EFETIVA do atendimento (pode ser anterior ao registro). */
  concluidoEm: string;
  concluidoEmMeta: DataOperacionalMetaV3 | null;
  /** O operador informou a data de conclusão: ela vira a data efetiva da entrega oficial. */
  entregaInformada: boolean;
}

function chaveLockAtendimentoRapidoV3(storeId: string, operacaoId: string): string {
  return `ops-v3-atendimento-rapido:${storeId}:${operacaoId}`;
}

/**
 * Grava `atendimentoRapidoV3.operacaoId` na OS recém-criada, sob trava consultiva da
 * operação na loja: se OUTRA OS da loja já reivindicou a mesma operação, desiste (a
 * compensação do chamador cancela esta OS, que ainda não tem dinheiro).
 */
async function reivindicarOperacaoAtendimentoRapidoV3(sid: string, osId: string, operacaoId: string, chavePedido: string, operador: string): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await recebimentoLoteAdvisoryLock(tx, chaveLockAtendimentoRapidoV3(sid, operacaoId));
    const outra = await tx.ordemServico.findFirst({
      where: { storeId: sid, id: { not: osId }, payload: { path: ["atendimentoRapidoV3", "operacaoId"], equals: operacaoId } },
      select: { id: true, numero: true },
    });
    if (outra) {
      throw new Error(`Este atendimento já está sendo registrado (OS ${outra.numero ?? outra.id}). Confira a OS antes de tentar de novo.`);
    }
    await mutarPayloadOSV3({
      storeId: sid,
      osId,
      tx,
      aceitarPayloadVazio: true,
      mutate: ({ payload }) => {
        const prev = isRecord(payload.atendimentoRapidoV3) ? payload.atendimentoRapidoV3 : {};
        return {
          payload: { ...payload, atendimentoRapidoV3: { ...prev, versao: 1, operacaoId, pedido: chavePedido, iniciadoEm: nowIso(), operador } } as OSPayloadV3,
          resultado: undefined,
        };
      },
    });
  });
}

/**
 * Reenvio de uma operação cujo recebimento JÁ foi gravado: devolve o recebimento original
 * (replay de `receberOSV3`, mesma `operacaoId`/sessão/forma/valor) e conclui a OS se ainda
 * não estiver concluída. `null` = esta operação não tem recebimento gravado (fluxo normal).
 */
async function retomarAtendimentoRapidoV3(
  sid: string,
  operacaoId: string,
  chavePedido: string,
  input: AtendimentoRapidoInputV3,
  valor: number,
  observacao: string,
  conclusao: ConcluirInfoV3,
): Promise<FinalizarAtendimentoRapidoResultV3 | null> {
  const gravada = await prisma.caixaOperacao.findFirst({
    where: { storeId: sid, tipo: "recebimento_cr", payload: { path: ["operacaoId"], equals: operacaoId } },
    orderBy: { at: "asc" },
    select: { sessaoId: true, payload: true },
  });
  if (!gravada) return null;
  const osId = isRecord(gravada.payload) && typeof gravada.payload.ordemServicoId === "string" ? gravada.payload.ordemServicoId : "";
  const row = osId ? await prisma.ordemServico.findFirst({ where: { id: osId, storeId: sid }, select: { payload: true } }) : null;
  const payload = isRecord(row?.payload) ? row.payload : null;
  const marcador = payload && isRecord(payload.atendimentoRapidoV3) ? payload.atendimentoRapidoV3 : null;
  if (!payload || marcador?.operacaoId !== operacaoId) {
    throw new Error("Este identificador de atendimento já foi usado em outro recebimento.");
  }
  // Revisão P2-1: o recebimento gravado é de OUTRO pedido (cliente/serviço/valor/forma) →
  // nunca concluir aquela OS em nome deste atendimento.
  if (typeof marcador.pedido === "string" && marcador.pedido !== chavePedido) {
    const os = payload as unknown as OrdemServico;
    throw new Error(
      `Este atendimento não confere com o pagamento já registrado na OS ${os.codigo ?? osId} (cliente, serviço, valor ou forma diferentes). Confira essa OS antes de registrar um novo atendimento.`,
    );
  }
  const receb = await receberOSV3(sid, osId, {
    forma: input.formaPagamento,
    parcelasCartao: input.parcelasCartao,
    valor,
    sessaoId: gravada.sessaoId,
    observacao,
    operacaoId,
  });
  await concluirAtendimentoRapidoV3(sid, osId, conclusao);
  const os = payload as unknown as OrdemServico;
  return {
    osId,
    codigo: os.codigo,
    clienteNome: os.cliente?.nome ?? "Cliente",
    valorRecebido: receb.valorRecebido,
    recibo: receb.recibo,
  };
}

/**
 * OPS-V3-A3-001 — o Atendimento Rápido conclui pela ENTREGA OFICIAL (`registrarEntregaV3`):
 *   1. libera o serviço de balcão (status "pronta" + marcador `atendimentoRapidoV3`), sob a
 *      trava da OS; idempotente (retomada não duplica evento nem marcador);
 *   2. entrega pelo writer oficial — guarda financeira refeita no servidor, termo de garantia
 *      versionado, baixa de estoque pelo adapter oficial (serviço-only → nada a baixar),
 *      evento `os_entregue` e idempotência de entrega. Nada de "entregue" por patch direto.
 * A data efetiva informada pelo operador vira a data efetiva da entrega (validada pelo writer).
 */
async function concluirAtendimentoRapidoV3(sid: string, osId: string, info: ConcluirInfoV3): Promise<void> {
  const estado = await mutarPayloadOSV3<"entregue" | "liberada">({
    storeId: sid,
    osId,
    aceitarPayloadVazio: true,
    aoAusente: () => {
      throw new Error("OS do atendimento não encontrada.");
    },
    mutate: ({ payload }) => {
      // Idempotente: já entregue (retomada/duplo envio) = nada a gravar. Cancelada nunca é concluída.
      const atual = statusV3FromOS(payload);
      if (atual === "entregue") return { payload: null, resultado: "entregue" };
      if (atual === "cancelada") throw new Error("A OS deste atendimento foi cancelada; confira a OS antes de continuar.");
      const timeline = Array.isArray(payload.timeline) ? (payload.timeline as EventoTimeline[]) : [];
      const prev = isRecord(payload.atendimentoRapidoV3) ? payload.atendimentoRapidoV3 : {};
      const prevSemPendencia: Record<string, unknown> = { ...prev };
      delete prevSemPendencia.conclusaoPendente;
      const statusAlvo = atual === "pronta" || atual === "recebida" ? atual : "pronta";
      // Já liberada por uma tentativa anterior (a entrega falhou depois): sem 2º evento.
      const jaLiberada = statusAlvo === atual && typeof prev.registradoEm === "string";
      // Auditoria: o evento é do momento REAL do registro (servidor); a data efetiva
      // do atendimento fica em campo próprio — a timeline nunca é retrodatada.
      const registradoEm = jaLiberada ? (prev.registradoEm as string) : nowIso();
      const evento: EventoTimeline = {
        id: eventId(),
        tipo: "mudanca_status",
        autor: info.operador,
        autorTipo: "usuario",
        conteudo: `Atendimento rápido concluído (${info.servico}).`,
        metadata: {
          de: atual,
          para: statusAlvo,
          atendimentoRapido: true,
          concluidoEm: info.concluidoEm,
          ...(info.concluidoEmMeta ? { precisao: info.concluidoEmMeta.precisao } : {}),
        },
        criadoEm: registradoEm,
      };
      const statusV2 = projetarStatusV2(statusAlvo);
      const nextPayload: Record<string, unknown> = {
        ...payload,
        operacaoStatusV3: statusAlvo,
        status: statusV2,
        atendimentoRapidoV3: {
          ...prevSemPendencia,
          versao: 1,
          servico: info.servico,
          valor: info.valor,
          forma: info.forma,
          concluidoEm: info.concluidoEm,
          ...(info.concluidoEmMeta ? { concluidoEmMeta: info.concluidoEmMeta } : {}),
          registradoEm,
          operador: info.operador,
        },
        timeline: jaLiberada ? timeline : [...timeline, evento],
        atualizadoEm: nowIso(),
      };
      // F01: coluna Prisma `status` junto do payload (relatórios/V2 leem a coluna).
      return { payload: nextPayload as OSPayloadV3, colunas: { status: operacaoStatusToPrismaStatus(statusV2) }, resultado: "liberada" };
    },
  });
  if (estado === "entregue") return;

  await registrarEntregaV3(sid, osId, {
    observacao: `Atendimento rápido: ${info.servico}`,
    ...(info.entregaInformada ? { dataEntrega: { iso: info.concluidoEm, meta: info.concluidoEmMeta } } : {}),
  });
}
