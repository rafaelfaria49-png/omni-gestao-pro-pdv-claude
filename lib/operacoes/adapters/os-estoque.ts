import type { Prisma } from "@/generated/prisma";
import type { OrdemServico, Orcamento, PecaUsada, EventoTimeline } from "@/types/os";
import { prisma } from "@/lib/prisma";
import { nowIso } from "@/lib/operacoes/services/os-helpers";
import { selectEstoquePecaSource } from "@/lib/operacoes/services/orcamento-builder";
import { StockIdempotency } from "@/lib/estoque/stock-ledger-contract";
import { applyStockMutationTx, type StockLedgerTx } from "@/lib/estoque/stock-ledger-service";
import { lerOSTravadaV3 } from "@/lib/operacoes-v3/os-payload-lock";
import { assertProductCommercialSaleSupported } from "@/lib/cadastros/product-commercial-contract";
import { pecaPodeMovimentarEstoqueV3 } from "@/lib/operacoes-v3/movimenta-estoque-model";

export type EstoqueMovimentoPayload = {
  id: string;
  produtoId: string;
  nome: string;
  quantidade: number;
  estoqueAnterior: number;
  estoqueDepois: number;
  origem: "operacoes-hub-v2";
  ordemServicoId: string;
  createdAt: string;
};

export type EstoqueBuildIgnored = {
  source: "payload.pecas" | "payload.orcamento.pecas";
  ref: string;
  /** `sem_movimento_fisico`: peça com `movimentaEstoqueV3: "nao"` explícito (D-ESTOQUE, A3). */
  reason: "no_produto_match" | "invalid_qty" | "sem_movimento_fisico";
};

export type EstoqueBuildItem = {
  source: "payload.pecas" | "payload.orcamento.pecas";
  produtoId: string;
  nome: string;
  quantidade: number;
  precoUnitario?: number;
};

function isRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function safeStr(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function safeQty(v: unknown): number {
  const n = Math.floor(Number(v));
  return Number.isFinite(n) ? n : 0;
}

export function getEstoqueLocalKey(storeId: string, ordemServicoId: string): string {
  return `os-estoque:${storeId}:${ordemServicoId}`;
}

export function hasEstoqueAlreadyConsumed(os: Partial<OrdemServico> & { estoqueConsumido?: unknown }): boolean {
  return os.estoqueConsumido === true;
}

export function isOSEstoqueConsumivel(os: Partial<OrdemServico> & { storeId?: unknown; id?: unknown; status?: unknown }): boolean {
  return typeof os?.storeId === "string" && typeof os?.id === "string";
}

function listCandidatePecas(os: Partial<OrdemServico>): { source: EstoqueBuildItem["source"]; rows: PecaUsada[] }[] {
  const direct = Array.isArray((os as { pecas?: unknown }).pecas) ? ((os as { pecas?: unknown }).pecas as PecaUsada[]) : [];
  const orc: Orcamento | undefined = isRecord((os as { orcamento?: unknown }).orcamento) ? ((os as { orcamento?: unknown }).orcamento as Orcamento) : undefined;
  const orcPecas = Array.isArray((orc as { pecas?: unknown } | undefined)?.pecas) ? ((orc as { pecas?: unknown }).pecas as PecaUsada[]) : [];
  // Fonte ÚNICA de peças (anti dupla-baixa): o orçamento é autoritativo quando tem peças
  // (pode ter sido editado); senão usa payload.pecas. Antes, ambas eram somadas por produtoId.
  return [selectEstoquePecaSource(direct, orcPecas)];
}

/** Cliente de leitura de produtos: a transação do chamador (nunca o pool global dentro dela). */
type EstoqueProdutoDb = Pick<Prisma.TransactionClient, "produto">;

async function resolveProdutoId(params: { storeId: string; peca: PecaUsada; db: EstoqueProdutoDb }): Promise<{ produtoId: string; nome: string; precoUnitario?: number } | null> {
  // 1) tentativa por produtoId (novo padrão)
  const produtoId = safeStr((params.peca as unknown as { produtoId?: unknown }).produtoId);
  if (produtoId) {
    const byProdutoId = await params.db.produto.findFirst({
      where: { id: produtoId, storeId: params.storeId },
      select: { id: true, name: true, price: true },
    });
    if (byProdutoId) return { produtoId: byProdutoId.id, nome: byProdutoId.name, precoUnitario: byProdutoId.price };
  }

  // 2) tentativa por id direto (legado: algumas peças usam `id` como Produto.id)
  const byId = await params.db.produto.findFirst({
    where: { id: params.peca.id, storeId: params.storeId },
    select: { id: true, name: true, price: true },
  });
  if (byId) return { produtoId: byId.id, nome: byId.name, precoUnitario: byId.price };

  // 3) tentativa por SKU (fallback obrigatório)
  const sku = safeStr((params.peca as { sku?: unknown }).sku);
  if (sku) {
    const bySku = await params.db.produto.findFirst({
      where: { sku, storeId: params.storeId },
      select: { id: true, name: true, price: true },
    });
    if (bySku) return { produtoId: bySku.id, nome: bySku.name, precoUnitario: bySku.price };
  }

  return null;
}

// A1-001 (F11): `db` = transação do chamador quando chamado dentro dela (consumo/delta); o
// default (pool global) vale só para chamadas fora de transação.
export async function buildEstoqueMovimentosFromOS(os: OrdemServico, db: EstoqueProdutoDb = prisma): Promise<{
  items: EstoqueBuildItem[];
  ignored: EstoqueBuildIgnored[];
}> {
  const storeId = os.storeId;
  const items: EstoqueBuildItem[] = [];
  const ignored: EstoqueBuildIgnored[] = [];

  for (const group of listCandidatePecas(os)) {
    for (const p of group.rows) {
      // A3 · D-ESTOQUE: "nao" explícito nunca movimenta. Consumo e delta passam por aqui; a
      // restauração parte do ledger consumido, então nunca devolve o que não foi baixado.
      if (!pecaPodeMovimentarEstoqueV3(p)) {
        ignored.push({ source: group.source, ref: p.id || p.nome, reason: "sem_movimento_fisico" });
        continue;
      }
      const quantidade = safeQty(p.quantidade);
      if (quantidade < 1) {
        ignored.push({ source: group.source, ref: p.id, reason: "invalid_qty" });
        continue;
      }
      const resolved = await resolveProdutoId({ storeId, peca: p, db });
      if (!resolved) {
        ignored.push({ source: group.source, ref: p.id || p.nome, reason: "no_produto_match" });
        continue;
      }
      const unitFromPeca =
        typeof (p as { valorUnitario?: unknown }).valorUnitario === "number"
          ? Number((p as { valorUnitario?: number }).valorUnitario)
          : undefined;
      items.push({
        source: group.source,
        produtoId: resolved.produtoId,
        nome: resolved.nome,
        quantidade,
        precoUnitario:
          unitFromPeca !== undefined && Number.isFinite(unitFromPeca) && unitFromPeca >= 0
            ? unitFromPeca
            : resolved.precoUnitario,
      });
    }
  }

  // merge por produtoId (evita duplicidade)
  const m = new Map<string, EstoqueBuildItem>();
  for (const it of items) {
    const prev = m.get(it.produtoId);
    if (!prev) {
      m.set(it.produtoId, { ...it });
    } else {
      m.set(it.produtoId, { ...prev, quantidade: prev.quantidade + it.quantidade });
    }
  }

  return { items: [...m.values()], ignored };
}

type ConsumeResult =
  | { ok: true; status: "consumed" | "already_consumed" | "nothing_to_consume"; movimentos: EstoqueMovimentoPayload[]; ignored: EstoqueBuildIgnored[] }
  | { ok: false; status: "error"; error: string; ignored: EstoqueBuildIgnored[] };

function newId(prefix: string) {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? `${prefix}_${(crypto as Crypto).randomUUID()}` : `${prefix}_${Date.now()}`;
}

function makeEv(tipo: EventoTimeline["tipo"], conteudo: string, metadata?: Record<string, unknown>): EventoTimeline {
  return { id: newId("ev"), tipo, autor: "Sistema", autorTipo: "sistema", conteudo, metadata, criadoEm: nowIso() };
}

/**
 * CAD-R2-009: baixa/retorno de OS pelo boundary canônico.
 * `registrarLedgerOS` (best-effort, sem depósito, sem lock, com erros engolidos)
 * foi removido: cada baixa/retorno agora é `applyStockMutationTx` (lock FOR
 * UPDATE + ownership + ProdutoDeposito + ledger append-only) na MESMA transação
 * da OS. Falha de ledger falha a operação (visível na timeline) em vez de
 * mascarar divergência — o caller decide não quebrar a transição de status.
 */
function ledgerContext(storeId: string, operador?: string | null) {
  return {
    storeId,
    principal: null,
    source: "os-estoque",
    operatorLabel: (operador ?? "").trim() || null,
  } as const;
}

export async function consumeEstoqueFromOS(params: { storeId: string; osId: string; osPayload?: OrdemServico; operador?: string | null }): Promise<ConsumeResult> {
  if (!params.storeId || !params.osId) return { ok: false, status: "error", error: "Parâmetros inválidos", ignored: [] };

  try {
    const result = await prisma.$transaction(async (tx) => {
      // Trava da OS ANTES de ler (ordem: OS → produtos). O payload gravado no fim é o MAIS
      // RECENTE desta linha; `osPayload` do chamador só define as peças a consumir.
      const row = await lerOSTravadaV3(tx, params.storeId, params.osId);
      if (!row) throw new Error("OS não encontrada");
      const osNumero = row.numero ?? null;
      const latest = row.payload as OrdemServico & Record<string, unknown>;

      const payload = (params.osPayload ?? (latest as OrdemServico)) as OrdemServico;
      if (!isOSEstoqueConsumivel(payload)) throw new Error("OS inválida para consumo de estoque");

      if (hasEstoqueAlreadyConsumed(latest) || hasEstoqueAlreadyConsumed(payload)) {
        return { ok: true as const, status: "already_consumed" as const, movimentos: [] as EstoqueMovimentoPayload[], ignored: [] as EstoqueBuildIgnored[] };
      }

      const { items, ignored } = await buildEstoqueMovimentosFromOS(payload, tx);
      if (items.length === 0) {
        // Marca como consumido só se não houver nada para consumir? Nesta fase, não: evita bloquear consumo futuro quando IDs forem normalizados.
        return { ok: true as const, status: "nothing_to_consume" as const, movimentos: [] as EstoqueMovimentoPayload[], ignored };
      }

      const movimentos: EstoqueMovimentoPayload[] = [];

      // Antes da baixa, itens com produto são só rascunho da sync (pré-baixa). A baixa os
      // SUBSTITUI pelo ledger real: a restauração/delta somam os itens com produto, e um
      // rascunho que sobrasse ao lado do ledger seria devolvido ao estoque como consumido.
      await tx.ordemServicoItem.deleteMany({ where: { ordemServicoId: params.osId, produtoId: { not: null } } });

      // Aplica baixa pelo boundary canônico (uma chamada por produto — items já
      // vêm agregados de buildEstoqueMovimentosFromOS). Tudo na mesma tx: falha
      // em qualquer item aborta a OS inteira (sem baixa parcial).
      for (const it of items) {
        const docLabel = osNumero?.trim() || `OS ${params.osId}`;
        // Preço é dado de negócio (não autoridade de estoque): leitura simples
        // para compor o OrdemServicoItem, como antes.
        const catalog = await tx.produto.findFirst({
          where: { id: it.produtoId, storeId: params.storeId },
          select: { id: true, name: true, price: true, metadata: true },
        });
        if (!catalog) throw new Error(`Produto não encontrado: ${it.produtoId}`);
        assertProductCommercialSaleSupported(catalog.metadata);
        const r = await applyStockMutationTx(
          tx as unknown as StockLedgerTx,
          ledgerContext(params.storeId, params.operador),
          {
            kind: "saida",
            produtoId: it.produtoId,
            quantidade: it.quantidade,
            origem: "os",
            documento: docLabel,
            motivo: docLabel,
            idempotencyKey: StockIdempotency.osConsumo(params.osId, it.produtoId),
          },
        );
        if (!r.ok) {
          if (r.code === "INSUFFICIENT_STOCK") {
            throw new Error(`Estoque insuficiente para "${catalog.name}" (disponível: ${r.estoqueAntes ?? 0}).`);
          }
          throw new Error(`[os-estoque] baixa falhou: ${r.code} ${r.message}`);
        }
        const unit =
          typeof it.precoUnitario === "number" && Number.isFinite(it.precoUnitario) && it.precoUnitario >= 0
            ? it.precoUnitario
            : catalog.price;
        await tx.ordemServicoItem.create({
          data: {
            ordemServicoId: params.osId,
            produtoId: catalog.id,
            tipo: "peca",
            descricao: it.nome || catalog.name,
            quantidade: it.quantidade,
            precoUnitario: unit,
            observacao: "",
          },
        });

        movimentos.push({
          id: newId("mov"),
          produtoId: catalog.id,
          nome: catalog.name,
          quantidade: it.quantidade,
          estoqueAnterior: r.estoqueAntes,
          estoqueDepois: r.estoqueDepois,
          origem: "operacoes-hub-v2",
          ordemServicoId: params.osId,
          createdAt: nowIso(),
        });
      }

      const ts = nowIso();
      const nextPayload: OrdemServico & Record<string, unknown> = {
        ...latest,
        estoqueConsumido: true,
        estoqueConsumidoEm: ts,
        estoqueMovimentos: [...(Array.isArray(latest.estoqueMovimentos) ? latest.estoqueMovimentos : []), ...movimentos],
        atualizadoEm: ts,
      };

      const timeline = Array.isArray((nextPayload as any).timeline) ? ((nextPayload as any).timeline as EventoTimeline[]) : [];
      const evs: EventoTimeline[] = [
        makeEv("estoque_consumido", "Estoque consumido (baixa real) da OS.", { count: movimentos.length, ignored: ignored.length, origem: "os" }),
        ...movimentos.map((m) => makeEv("estoque_item_consumido", `Item consumido: ${m.quantidade}× ${m.nome}.`, { produtoId: m.produtoId, quantidade: m.quantidade })),
      ];
      (nextPayload as any).timeline = [...timeline, ...evs];

      await tx.ordemServico.update({
        where: { id: params.osId },
        data: { payload: nextPayload as unknown as Prisma.InputJsonValue },
      });

      return { ok: true as const, status: "consumed" as const, movimentos, ignored };
    });

    return result;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // Não quebra o fluxo: quem chama decide como registrar.
    return { ok: false, status: "error", error: msg, ignored: [] };
  }
}

export async function restoreEstoqueFromOS(params: {
  storeId: string;
  osId: string;
  motivo?: "manual" | "automatico";
  operador?: string | null;
}): Promise<{ ok: boolean; status: string; error?: string }> {
  try {
    await prisma.$transaction(async (tx) => {
      // Trava da OS ANTES de ler (ordem: OS → produtos); decide e grava sobre o payload MAIS RECENTE.
      const row = await lerOSTravadaV3(tx, params.storeId, params.osId);
      if (!row) throw new Error("OS não encontrada");
      const osNumero = row.numero ?? null;
      const payload = row.payload as OrdemServico & Record<string, unknown>;
      if (payload.estoqueConsumido !== true) {
        return;
      }
      if (payload.estoqueRestaurado === true) {
        return;
      }

      // Restaura estoque a partir de OrdemServicoItem real, agregado por produto
      // (uma entrada compensatória por produto — retry dedupeia pela chave).
      const itens = await tx.ordemServicoItem.findMany({ where: { ordemServicoId: params.osId } });
      const qtdPorProduto = new Map<string, number>();
      for (const it of itens) {
        const pid = typeof it.produtoId === "string" ? it.produtoId.trim() : "";
        if (!pid) continue;
        const q = Math.floor(Number(it.quantidade) || 0);
        if (q <= 0) continue;
        qtdPorProduto.set(pid, (qtdPorProduto.get(pid) ?? 0) + q);
      }
      const docLabel = (osNumero ?? "").trim() || `OS ${params.osId}`;
      for (const [produtoId, qtd] of qtdPorProduto) {
        const r = await applyStockMutationTx(
          tx as unknown as StockLedgerTx,
          ledgerContext(params.storeId, params.operador),
          {
            kind: "entrada",
            produtoId,
            quantidade: qtd,
            origem: "os",
            documento: docLabel,
            motivo: docLabel,
            idempotencyKey: StockIdempotency.osEstorno(params.osId, produtoId),
          },
        );
        if (!r.ok) {
          throw new Error(`[os-estoque] estorno falhou: ${r.code} ${r.message}`);
        }
      }
      await tx.ordemServicoItem.deleteMany({ where: { ordemServicoId: params.osId } });

      const ts = nowIso();
      const timeline = Array.isArray(payload.timeline) ? (payload.timeline as EventoTimeline[]) : [];
      const nextPayload = {
        ...payload,
        estoqueRestaurado: true,
        estoqueRestauradoEm: ts,
        atualizadoEm: ts,
        timeline: [
          ...timeline,
          makeEv(
            params.motivo === "automatico" ? "estoque_restaurado_automaticamente" : "estoque_restaurado",
            params.motivo === "automatico"
              ? "Estoque restaurado automaticamente ao reabrir/cancelar a OS."
              : "Estoque restaurado (estorno) para a OS.",
            { count: itens.length }
          ),
        ],
      };
      await tx.ordemServico.update({ where: { id: params.osId }, data: { payload: nextPayload as unknown as Prisma.InputJsonValue } });
    });
    return { ok: true, status: "restored" };
  } catch (e) {
    return { ok: false, status: "error", error: e instanceof Error ? e.message : String(e) };
  }
}

export type EstoqueDeltaItem = {
  produtoId: string;
  quantidadeAnterior: number;
  quantidadeNova: number;
  diferenca: number;
  tipo: "consumo" | "restauracao";
  createdAt: string;
};

function sumByProdutoIdFromItens(itens: { produtoId: string | null; quantidade: number }[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const it of itens) {
    const pid = typeof it.produtoId === "string" ? it.produtoId.trim() : "";
    if (!pid) continue;
    const prev = m.get(pid) ?? 0;
    m.set(pid, prev + Math.floor(Number(it.quantidade) || 0));
  }
  return m;
}

export function computeEstoqueDelta(params: {
  consumedByProdutoId: Map<string, number>;
  desiredByProdutoId: Map<string, number>;
  createdAt?: string;
}): EstoqueDeltaItem[] {
  const ts = params.createdAt ?? nowIso();
  const keys = new Set<string>([...params.consumedByProdutoId.keys(), ...params.desiredByProdutoId.keys()]);
  const out: EstoqueDeltaItem[] = [];
  for (const produtoId of keys) {
    const anterior = params.consumedByProdutoId.get(produtoId) ?? 0;
    const nova = params.desiredByProdutoId.get(produtoId) ?? 0;
    const diff = nova - anterior;
    if (diff === 0) continue;
    out.push({
      produtoId,
      quantidadeAnterior: anterior,
      quantidadeNova: nova,
      diferenca: diff,
      tipo: diff > 0 ? "consumo" : "restauracao",
      createdAt: ts,
    });
  }
  return out;
}

type ApplyEstoqueDeltaParams = {
  storeId: string;
  osId: string;
  osPayload?: OrdemServico;
  revisaoKey: string; // idempotência por revisão (ex.: orcamentoRevisaoAtual.revisadoEm)
  operador?: string | null;
};

export async function applyEstoqueDelta(params: ApplyEstoqueDeltaParams): Promise<{ ok: boolean; status: "applied" | "no_delta" | "already_applied" | "skipped" | "error"; error?: string; delta?: EstoqueDeltaItem[] }> {
  try {
    return await prisma.$transaction((tx) => applyEstoqueDeltaTx(tx, params));
  } catch (e) {
    return { ok: false, status: "error", error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * Mesmo delta oficial, dentro da transação do CHAMADOR (C6 · Central de Correção): a escrita
 * da OS e o movimento de estoque entram juntos ou não entram. Lança em vez de devolver `error`.
 */
export async function applyEstoqueDeltaTx(
  tx: Prisma.TransactionClient,
  params: ApplyEstoqueDeltaParams,
): Promise<{ ok: true; status: "applied" | "no_delta" | "already_applied" | "skipped"; delta?: EstoqueDeltaItem[] }> {
  {
    {
      // Trava da OS ANTES de ler (ordem: OS → produtos). Flags/idempotência e o payload
      // gravado vêm do MAIS RECENTE; `osPayload` do chamador só define as peças desejadas.
      const row = await lerOSTravadaV3(tx, params.storeId, params.osId);
      if (!row) throw new Error("OS não encontrada");
      const osNumero = row.numero ?? null;
      const latest = row.payload as OrdemServico & Record<string, unknown>;
      const payload = (params.osPayload ?? latest) as (OrdemServico & Record<string, unknown>);

      if (latest.estoqueConsumido !== true) return { ok: true as const, status: "skipped" as const };
      if (latest.estoqueRestaurado === true) return { ok: true as const, status: "skipped" as const };

      const ultima = typeof latest.estoqueUltimaRevisaoEm === "string" ? latest.estoqueUltimaRevisaoEm : "";
      if (ultima && ultima === params.revisaoKey) {
        return { ok: true as const, status: "already_applied" as const };
      }

      const itens = await tx.ordemServicoItem.findMany({ where: { ordemServicoId: params.osId }, select: { id: true, produtoId: true, quantidade: true } });
      const consumed = sumByProdutoIdFromItens(itens);

      const { items } = await buildEstoqueMovimentosFromOS(payload as unknown as OrdemServico, tx);
      const desired = new Map<string, number>();
      for (const it of items) {
        const prev = desired.get(it.produtoId) ?? 0;
        desired.set(it.produtoId, prev + Math.floor(Number(it.quantidade) || 0));
      }

      const delta = computeEstoqueDelta({ consumedByProdutoId: consumed, desiredByProdutoId: desired, createdAt: nowIso() });
      if (delta.length === 0) {
        const ts = nowIso();
        const nextPayload = {
          ...latest,
          estoqueUltimaRevisaoEm: params.revisaoKey,
          atualizadoEm: ts,
        };
        await tx.ordemServico.update({ where: { id: params.osId }, data: { payload: nextPayload as unknown as Prisma.InputJsonValue } });
        return { ok: true as const, status: "no_delta" as const, delta };
      }

      // Aplica delta pelo boundary canônico (tudo na mesma tx: falha em
      // qualquer item aborta sem parcial). Chave por (OS, revisão, produto).
      const docLabel = (osNumero ?? "").trim() || `OS ${params.osId}`;
      for (const d of delta) {
        if (d.tipo === "consumo") {
          const catalog = await tx.produto.findFirst({
            where: { id: d.produtoId, storeId: params.storeId },
            select: { id: true, price: true, name: true, metadata: true },
          });
          if (!catalog) throw new Error(`Produto não encontrado: ${d.produtoId}`);
          assertProductCommercialSaleSupported(catalog.metadata);
          const r = await applyStockMutationTx(
            tx as unknown as StockLedgerTx,
            ledgerContext(params.storeId, params.operador),
            {
              kind: "saida",
              produtoId: d.produtoId,
              quantidade: d.diferenca,
              origem: "os",
              documento: docLabel,
              motivo: docLabel,
              idempotencyKey: StockIdempotency.osDelta(params.osId, params.revisaoKey, d.produtoId),
            },
          );
          if (!r.ok) {
            if (r.code === "INSUFFICIENT_STOCK") {
              throw new Error(`Estoque insuficiente para "${catalog.name}" (necessário: ${d.diferenca}, disponível: ${r.estoqueAntes ?? 0}).`);
            }
            throw new Error(`[os-estoque] delta de consumo falhou: ${r.code} ${r.message}`);
          }
          await tx.ordemServicoItem.create({
            data: {
              ordemServicoId: params.osId,
              produtoId: d.produtoId,
              tipo: "peca",
              descricao: "",
              quantidade: d.diferenca,
              precoUnitario: catalog.price,
              observacao: "",
            },
          });
        } else {
          const toRestore = Math.abs(d.diferenca);
          const r = await applyStockMutationTx(
            tx as unknown as StockLedgerTx,
            ledgerContext(params.storeId, params.operador),
            {
              kind: "entrada",
              produtoId: d.produtoId,
              quantidade: toRestore,
              origem: "os",
              documento: docLabel,
              motivo: docLabel,
              idempotencyKey: StockIdempotency.osDelta(params.osId, params.revisaoKey, d.produtoId),
            },
          );
          if (!r.ok) {
            throw new Error(`[os-estoque] delta de restauração falhou: ${r.code} ${r.message}`);
          }

          let remaining = toRestore;
          const rows = itens.filter((it) => it.produtoId && it.produtoId === d.produtoId);
          for (const it of rows) {
            if (remaining <= 0) break;
            const q = Math.floor(Number(it.quantidade) || 0);
            if (q <= 0) continue;
            if (q <= remaining) {
              await tx.ordemServicoItem.delete({ where: { id: it.id } });
              remaining -= q;
            } else {
              await tx.ordemServicoItem.update({ where: { id: it.id }, data: { quantidade: q - remaining } });
              remaining = 0;
            }
          }
        }
      }

      const ts = nowIso();
      const timeline = Array.isArray(latest.timeline) ? (latest.timeline as EventoTimeline[]) : [];
      const hist = Array.isArray(latest.estoqueDeltaHistorico) ? (latest.estoqueDeltaHistorico as EstoqueDeltaItem[]) : [];
      const nextPayload = {
        ...latest,
        estoqueUltimaRevisaoEm: params.revisaoKey,
        estoqueDeltaHistorico: [...hist, ...delta],
        atualizadoEm: ts,
        timeline: [
          ...timeline,
          makeEv("estoque_delta_aplicado", "Delta de estoque aplicado após revisão.", { revisaoKey: params.revisaoKey, itens: delta.length }),
        ],
      };

      await tx.ordemServico.update({ where: { id: params.osId }, data: { payload: nextPayload as unknown as Prisma.InputJsonValue } });
      return { ok: true as const, status: "applied" as const, delta };
    }
  }
}

