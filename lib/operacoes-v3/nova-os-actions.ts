"use server";

// ============================================================================
// Operações V3 — Nova OS Enterprise · write-path de ABERTURA (caminho seguro)
// ----------------------------------------------------------------------------
// Cria a OS REAL reutilizando o caminho seguro existente do HUB:
//   • cliente novo  → `criarCliente` (@/api/clientes → createCliente do Cadastros).
//   • OS            → `criarOS` (@/api/os → createOS), que numera, audita e
//     persiste o payload. Campos extras da V3 viajam no payload (JSONB) e
//     sobrevivem à hidratação pelo spread — mesma disciplina de
//     `operacaoStatusV3` (Fase 1B) e do orçamento (Fase 1C).
//
// NÃO faz nesta fase (por decisão de escopo): baixa de estoque, criação de
// Conta a Receber, recebimento no caixa, disparo de WhatsApp. O pagamento é
// apenas PREVISTO; o recebimento real acontece depois no PDV de Serviço.
// ============================================================================

import { comPadroesGarantiaServicosV3 } from "./garantia-servicos-model";
import { prepararGarantiasAberturaV3 } from "./garantia-abertura-server";
import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import type { Session } from "next-auth";
import { prisma } from "@/lib/prisma";
import { redigirCustosOSV3 } from "./cost-privacy";
import type { OrdemServico } from "@/types/os";
import { auth } from "@/auth";
import { requireEnterpriseWith } from "@/lib/auth/guard-enterprise";
import { assertActiveStoreId } from "@/lib/operacoes/assert-active-store";
import { criarOS as criarOSImpl } from "@/components/operacoes/lovable/api/os";
import { resolverClienteOperacoesV3 } from "./cliente-resolver";
import {
  computeTotaisNovaOSV3,
  garantiaModeloV3,
  mapItensParaServicosCatalogoV3,
  normalizarDatasRecepcaoV3,
  type NovaOSDraftV3,
  validarNovaOSDraftV3,
} from "./nova-os-model";
import {
  erroFatoFuturoV3,
  limitarFatoAoAgoraV3,
  prazoInternoPadraoIsoV3,
  prazoSlaDaPrevisaoV3,
  ROTULO_DATA_ORCAMENTO_V3,
  validarEntradaDataV3,
  type DataOperacionalMetaV3,
} from "./datas-operacionais-model";
import type { ComercialV4 } from "@/lib/operacoes-v4/orcamento-pre-os";
import { emitirEventoOperacaoV3 } from "./event-publisher";
import { buildOrcamentoRascunhoFromOS } from "@/lib/operacoes/services/orcamento-builder";
import { recalcOrcamentoV3, type OrcamentoV3, type OrcamentoVersaoV3 } from "./orcamento-model";
import { projetarStatusV2 } from "./status-machine";

function operadorLabel(session: Session | null): string {
  const u = session?.user;
  return (u?.name || u?.email || "Você").trim() || "Você";
}

function nowIso(): string {
  return new Date().toISOString();
}

/** Origem rica da V3 → OSOrigem válida do V2 (a versão completa fica no payload). */
function origemV2(origem: NovaOSDraftV3["recepcao"]["origem"]): "whatsapp" | "balcao" {
  return origem === "whatsapp" ? "whatsapp" : "balcao";
}

export interface CriarOSEnterpriseV3Result {
  os: OrdemServico;
  /** C6: a mesma chave de abertura já tinha criado esta OS (nada novo foi gravado). */
  aberturaReplay?: true;
}

/**
 * Abre uma OS completa a partir do rascunho da Nova OS Enterprise.
 * Lança Error com mensagem amigável em falha de validação/permissão.
 */
export async function criarOSEnterpriseV3(
  storeId: string,
  draft: NovaOSDraftV3,
  extras?: Record<string, unknown>,
): Promise<CriarOSEnterpriseV3Result> {
  return criarOSCore(storeId, draft, false, extras);
}

/** A escolha explícita de serviço já autorizado chega a createOS com o estado comercial final. */
export async function criarOSServicoAutorizadoV3(
  storeId: string,
  draft: NovaOSDraftV3,
): Promise<CriarOSEnterpriseV3Result> {
  return criarOSCore(storeId, draft, true);
}

/** Proposta do orçamento pré-OS: data REAL da proposta + validade em dias. */
export interface PropostaPreOsV3 {
  dataProposta: { iso: string; meta: DataOperacionalMetaV3 | null };
  validadeDias: number;
}

/**
 * Registro mínimo de um ORÇAMENTO (pré-OS). Única diferença da Nova OS: a
 * entrada do aparelho pode faltar — consulta de preço não fabrica entrada física.
 * Recebe só a proposta (nada de payload livre): a data é validada aqui, antes de
 * qualquer efeito, e o registro comercial é montado no servidor.
 */
export async function criarOSPreOrcamentoV3(
  storeId: string,
  draft: NovaOSDraftV3,
  proposta: PropostaPreOsV3,
): Promise<CriarOSEnterpriseV3Result> {
  const v = validarEntradaDataV3(proposta?.dataProposta?.iso, proposta?.dataProposta?.meta, ROTULO_DATA_ORCAMENTO_V3);
  if (!v.ok) throw new Error(v.mensagem);
  const agora = new Date();
  const futura = erroFatoFuturoV3("dataProposta", ROTULO_DATA_ORCAMENTO_V3, v.data, agora);
  if (futura) throw new Error(futura.mensagem);
  const validadeDias = proposta?.validadeDias;
  if (typeof validadeDias !== "number" || !Number.isInteger(validadeDias) || validadeDias < 0) {
    throw new Error("Validade do orçamento inválida.");
  }
  // Dentro da folga do relógio, a proposta é gravada no "agora" do servidor.
  const data = limitarFatoAoAgoraV3({ iso: v.data.iso, meta: v.meta }, agora);
  const comercialV4: ComercialV4 = {
    tipo: "orcamento_pre_os",
    statusComercial: "rascunho",
    dataProposta: data.iso,
    ...(data.meta ? { dataPropostaMeta: data.meta } : {}),
    validadeDias,
  };
  return criarOSCore(storeId, draft, false, undefined, { entradaOpcional: true, comercialV4 });
}

/**
 * Extras que um chamador pode anexar ao payload da OS nova — lista FECHADA.
 * Datas, SLA, status e registro comercial nunca vêm de fora: são validados ou
 * derivados aqui. Hoje: o vínculo do atendimento de retorno.
 */
const EXTRAS_PERMITIDOS_V3: readonly string[] = ["tags", "vinculoRetornoV3"];
// `aberturaOperacaoIdV3` (extra de controle, NÃO vai ao payload): vira `aberturaIdempotenciaV3`.

async function criarOSCore(
  storeId: string,
  draft: NovaOSDraftV3,
  autorizado: boolean,
  extras?: Record<string, unknown>,
  opcoes?: { entradaOpcional?: boolean; comercialV4?: ComercialV4 },
): Promise<CriarOSEnterpriseV3Result> {
  const sid = (storeId ?? "").trim();
  assertActiveStoreId(sid, "Operações V3");

  const session = await auth();
  if (!session?.user?.id) throw new Error("Faça login para abrir uma OS.");
  const guard = await requireEnterpriseWith(sid, (p) => p.operacoes.criarOs, "Sem permissão para abrir OS nesta unidade.");
  if (!guard.ok) throw new Error(guard.error);

  const erro = validarNovaOSDraftV3(draft);
  if (erro) throw new Error(erro);
  // C6 · idempotência da abertura: a chave vem do chamador (estável na tela entre reenvios) e a
  // impressão digital é do rascunho RECEBIDO. Retentativa sequencial volta aqui, antes de criar
  // cliente/garantia; a concorrente é resolvida sob advisory lock dentro de `createOS`.
  const chaveAbertura = typeof extras?.aberturaOperacaoIdV3 === "string" ? extras.aberturaOperacaoIdV3.trim().slice(0, 120) : "";
  const aberturaIdempotenciaV3 = chaveAbertura
    ? { operacaoId: chaveAbertura, fingerprint: createHash("sha256").update(JSON.stringify([sid, draft, !!autorizado, opcoes ?? null])).digest("hex") }
    : null;
  if (aberturaIdempotenciaV3) {
    const ja = await prisma.ordemServico.findFirst({
      where: { storeId: sid, payload: { path: ["aberturaIdempotenciaV3", "operacaoId"], equals: chaveAbertura } },
      select: { payload: true },
    });
    if (ja) {
      const fp = (ja.payload as { aberturaIdempotenciaV3?: { fingerprint?: unknown } } | null)?.aberturaIdempotenciaV3?.fingerprint;
      if (fp !== aberturaIdempotenciaV3.fingerprint) throw new Error("Esta abertura de OS já foi registrada com outros dados. Reabra a Nova OS.");
      return { os: redigirCustosOSV3(ja.payload as unknown as OrdemServico, guard.permissions?.operacoes?.verCustos === true), aberturaReplay: true };
    }
  }
  // Datas validadas ANTES de qualquer efeito (cliente, OS, orçamento).
  const datas = normalizarDatasRecepcaoV3(draft.recepcao, { entradaObrigatoria: !opcoes?.entradaOpcional });
  if (!datas.ok) throw new Error(datas.erros[0]!.mensagem);
  if (autorizado) {
    if (!draft.itens.some((it) => it.categoria === "servico" && it.kind === "cobrado" && it.valorUnitario > 0)) {
      throw new Error("Informe ao menos um serviço autorizado com valor de venda.");
    }
    if (draft.itens.some((it) => it.categoria === "peca") || draft.desconto !== 0) {
      throw new Error("Esta abertura curta aceita serviços sem peças ou desconto; use o fluxo completo para outros itens.");
    }
  }

  const operador = operadorLabel(session);

  const garantiasAbertura = await prepararGarantiasAberturaV3(sid, draft, { id: session.user.id, nome: operador });
  draft = garantiasAbertura.draft;

  // 1. Resolve um cliente REAL — nunca um id temporário (evita violar a FK da OS).
  //    GOAL 022: helper único (`resolverClienteOperacoesV3`), sem Cliente Balcão
  //    aqui (`permitirBalcao: false`) e com documento/email/tipo PJ habilitados
  //    (`permitirCamposEstendidos: true`) — mesmo fallthrough de antes.
  const draftClienteId = draft.cliente.id?.trim() || undefined;
  const clienteResolvido = await resolverClienteOperacoesV3(
    sid,
    {
      modo: draftClienteId ? "existente" : "novo",
      clienteId: draftClienteId,
      nome: draft.cliente.nome.trim(),
      telefone: draft.cliente.telefone?.trim() || undefined,
      documento: draft.cliente.documento?.trim() || undefined,
      email: draft.cliente.email?.trim() || undefined,
      tipo: draft.cliente.tipo,
    },
    { permitirBalcao: false, permitirCamposEstendidos: true },
  );
  const clienteId = clienteResolvido.id;
  const nome = clienteResolvido.nome;
  const telefone = clienteResolvido.telefone;
  const documento = clienteResolvido.documento;
  const email = clienteResolvido.email;

  // 2. Itens → peças (PecaUsada + extras kindV3/baixaEstoqueV3) e serviços (servicosCatalogo + kindV3).
  //    Para brinde/interno o valor ao cliente é zerado na persistência (R$ 0,00 ao cliente),
  //    preservando o custo interno. createOS soma `servicosCatalogo.valorVenda` no valorTotal.
  //    O mapeamento de serviços é o helper puro `mapItensParaServicosCatalogoV3`
  //    (GOAL OPS-V4-MULTI-SERVICOS-CONTRACT-002: N itens, `prazoTexto` e
  //    `catalogoServicoId` aditivos; `servicoId` segue sendo o id da LINHA).
  const pecas = draft.itens
    .filter((it) => it.categoria === "peca")
    .map((it) => {
      // SPRINT_3D.1B — peça vinculada ao catálogo carrega produtoId/sku/barcode,
      // o que faz o adapter oficial baixar estoque na entrega (sem "nothing_to_consume").
      const produtoId = it.produtoId?.trim() || "";
      return {
        id: `nova-${it.id}`,
        nome: it.descricao.trim(),
        quantidade: Math.max(1, Math.trunc(it.quantidade) || 1),
        valorUnitario: it.kind === "cobrado" ? Math.max(0, it.valorUnitario) : 0,
        custoUnitario: Math.max(0, it.custoUnitario),
        produtoOrigem: produtoId ? ("prisma" as const) : ("manual" as const),
        ...(produtoId ? { produtoId } : {}),
        ...(it.sku?.trim() ? { sku: it.sku.trim() } : {}),
        ...(it.barcode?.trim() ? { barcode: it.barcode.trim() } : {}),
        kindV3: it.kind,
        baixaEstoqueV3: it.baixaEstoque,
        // A3 · D-ESTOQUE: só a escolha explícita é gravada; ausente segue o legado no adapter.
        ...(it.movimentaEstoque === "sim" || it.movimentaEstoque === "nao" ? { movimentaEstoqueV3: it.movimentaEstoque } : {}),
      };
    });

  const servicosCatalogo = mapItensParaServicosCatalogoV3(draft.itens, draft.garantia.prazoDias);

  // 3. Garantia prevista (snapshot para impressão/termo futuro).
  // "A definir" (sem reparo executado/sem classificação) não vira garantia prevista nem "sem garantia".
  const garantiaGeralDefinida = draft.garantia.modelo !== "nao_definida";
  const modeloGarantia = garantiaModeloV3(draft.garantia.modelo);
  const prazoGarantia = draft.garantia.prazoDias ?? modeloGarantia.prazoDias;
  const garantia =
    prazoGarantia && prazoGarantia > 0
      ? { ativa: false, prazoDias: prazoGarantia, termo: draft.garantia.termo?.trim() || undefined }
      : { ativa: false as const };

  // 4. SLA a partir da previsão de entrega (ou +2 dias como prazo INTERNO padrão).
  //    `origemV3` distingue a previsão combinada do prazo automático: o padrão
  //    nunca aparece como promessa ao cliente.
  const previsao = datas.previsao;
  const slaPrazo = previsao ? prazoSlaDaPrevisaoV3(previsao) : prazoInternoPadraoIsoV3(new Date().toISOString());

  // 5. Observações internas viram observação técnica interna (igual à V2).
  const observacoes = draft.problema.observacoesInternas?.trim()
    ? [
        {
          id: `obs-${Date.now()}`,
          autor: operador,
          conteudo: draft.problema.observacoesInternas.trim(),
          interna: true,
          criadoEm: nowIso(),
        },
      ]
    : [];

  const totais = computeTotaisNovaOSV3(draft.itens, draft.desconto);

  // 6. Extras V3 — viajam no payload (JSONB) sem tocar `@/types/os` nem o schema.
  const aberturaV3 = {
    versao: 1,
    criadoEm: nowIso(),
    criadoPor: operador,
    recepcao: {
      // Entrada efetiva informada (pode ser retroativa); o momento do cadastro
      // continua em `criadoEm` (servidor). Sem entrada = aparelho não está na loja.
      ...(datas.entrada ? { dataEntrada: datas.entrada.iso } : {}),
      ...(datas.entrada?.meta ? { dataEntradaMeta: datas.entrada.meta } : {}),
      previsaoEntrega: previsao?.iso,
      ...(previsao?.meta ? { previsaoEntregaMeta: previsao.meta } : {}),
      origem: draft.recepcao.origem,
      recebidoPor: draft.recepcao.recebidoPor?.trim() || operador,
      prioridade: draft.recepcao.prioridade,
      localFisico: draft.recepcao.localFisico,
    },
    diagnosticoInicial: {
      diagnosticoTecnico: draft.diagnostico.diagnosticoTecnico?.trim() || undefined,
      solucaoPrevista: draft.diagnostico.solucaoPrevista?.trim() || undefined,
    },
    condicaoAparelho: draft.problema.condicaoAparelho?.trim() || undefined,
    pagamentoPrevisto: {
      forma: draft.pagamento.forma,
      vencimentoPrevisto: draft.pagamento.vencimentoPrevisto,
      observacao: draft.pagamento.observacao?.trim() || undefined,
      sinal: draft.pagamento.sinal && draft.pagamento.sinal > 0 ? draft.pagamento.sinal : undefined,
    },
    ...(garantiaGeralDefinida
      ? {
          garantiaPrevista: {
            modelo: modeloGarantia.id,
            label: modeloGarantia.label,
            prazoDias: prazoGarantia,
            termo: draft.garantia.termo?.trim() || undefined,
          },
        }
      : {}),
    totaisPrevistos: totais,
    desconto: totais.desconto,
    // Snapshot do cadastro é só da tela (o servidor relê o cadastro): não vai ao payload.
    itensV3: draft.itens.map(({ garantiaCatalogoNome: _n, garantiaCatalogoDias: _d, ...item }) => item),
    ...(garantiasAbertura.auditoria.length ? { garantiasAuditoriaV3: garantiasAbertura.auditoria } : {}),
  };

  // Orçamento e autorização compõem o snapshot antes da única chamada de criação.
  // O total vem do cálculo canônico; autorização presencial não fabrica envio.
  const aprovadoEm = autorizado ? nowIso() : "";
  const orcamentoAprovado = autorizado
    ? recalcOrcamentoV3({
        ...(buildOrcamentoRascunhoFromOS(
          { servicosCatalogo, pecas, aberturaV3 } as Parameters<typeof buildOrcamentoRascunhoFromOS>[0],
          { uid: (prefix) => `${prefix}-${crypto.randomUUID()}`, nowIso: () => aprovadoEm },
        ) as OrcamentoV3),
        status: "aprovado",
        respondidoEm: aprovadoEm,
        atualizadoEm: aprovadoEm,
      })
    : null;
  const versaoAprovacao: OrcamentoVersaoV3[] = orcamentoAprovado
    ? [{
        versao: 1,
        status: "aprovado",
        total: orcamentoAprovado.total,
        desconto: orcamentoAprovado.desconto ?? 0,
        registradoEm: aprovadoEm,
        registradoPor: operador,
        snapshot: orcamentoAprovado,
      }]
    : [];

  const inputBase = {
    storeId: sid,
    clienteId,
    cliente: {
      id: clienteId,
      nome,
      telefone: telefone || undefined,
      whatsapp: telefone || undefined,
      documento: documento || undefined,
      email: email || undefined,
    },
    equipamento: {
      id: `eq-${Date.now()}`,
      tipo: draft.equipamento.tipo.trim() || "Equipamento",
      marca: draft.equipamento.marca.trim(),
      modelo: draft.equipamento.modelo.trim(),
      numeroSerie: draft.equipamento.imei?.trim() || undefined,
      // T07: cor em campo próprio — nunca em condicaoAparelho.
      cor: draft.equipamento.cor?.trim() || undefined,
      acessorios: draft.equipamento.acessorios.filter(Boolean),
      defeitoRelatado: draft.problema.defeitoRelatado.trim(),
    },
    status: autorizado ? projetarStatusV2("aprovado") : ("aberta" as const),
    prioridade: draft.recepcao.prioridade,
    origem: origemV2(draft.recepcao.origem),
    sla: { prazo: slaPrazo, status: "ok" as const, origemV3: previsao ? "informada" : "automatico" },
    pecas,
    observacoes,
    anexos: [],
    garantia,
    senhaEquipamento: draft.equipamento.senha?.trim() || undefined,
    senhaEquipamentoTipo: draft.equipamento.senha?.trim() ? draft.equipamento.senhaTipo : undefined,
    servicosCatalogo,
    // Extras V3 (sobrevivem ao spread do payload):
    operacaoStatusV3: autorizado ? "aprovado" : "aberta",
    aberturaV3,
    ...(orcamentoAprovado ? {
      orcamento: orcamentoAprovado,
      orcamentoVersoesV3: versaoAprovacao,
      valorTotal: orcamentoAprovado.total,
      autorizacaoComercialV3: {
        autorizada: true,
        registradaEm: aprovadoEm,
        registradaPor: operador,
        origem: draft.recepcao.origem,
        escopo: "servicos_da_abertura",
        total: orcamentoAprovado.total,
      },
    } : {}),
    ...Object.fromEntries(Object.entries(extras ?? {}).filter(([k]) => EXTRAS_PERMITIDOS_V3.includes(k))),
    ...(aberturaIdempotenciaV3 ? { aberturaIdempotenciaV3 } : {}),
    ...(opcoes?.comercialV4 ? { comercialV4: opcoes.comercialV4 } : {}),
  };

  // Sem orçamento aprovado a garantia é lida das linhas lançadas; gravar cobertura aqui a congelaria.
  const input = orcamentoAprovado ? comPadroesGarantiaServicosV3(inputBase as unknown as OrdemServico) : inputBase;
  const criada = await criarOSImpl(input as unknown as Parameters<typeof criarOSImpl>[0], operador);

  // Espinha de eventos (3C.0): anuncia a abertura — produtora-only, best-effort.
  emitirEventoOperacaoV3({
    tipo: "os_criada",
    os: criada as unknown as OrdemServico,
    storeId: sid,
    origem: "nova-os",
    metadata: { origemRecepcao: draft.recepcao.origem, total: totais.total },
  });

  revalidatePath("/dashboard/operacoes-v3");
  return { os: criada as unknown as OrdemServico };
}
