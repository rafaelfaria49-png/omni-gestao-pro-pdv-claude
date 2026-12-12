/**
 * OPS-V3-PRODUCT-CLOSURE-A3-001 · D-ENUM — núcleo do backfill/rollback da coluna `status`
 * das OS canceladas (coluna não-final `Aberto`/`EmAnalise`/`Pronto` → `Cancelada`). Sem dependência de app: só SQL parametrizado
 * sobre um cliente Prisma (`$queryRawUnsafe` / `$executeRawUnsafe`), para o CLI e os testes.
 *
 * Regra de "cancelada" = a MESMA do servidor (`statusV3FromOS`): se `payload.operacaoStatusV3`
 * é um status V3 válido ele decide; senão vale `payload.operacaoStatus ?? payload.status`.
 * Origem do apply: os valores NÃO-finais (`Aberto` e os colapsos antigos `EmAnalise`/`Pronto`, gravados
 * antes da correção F01). `Entregue` + V3 cancelada é contraditório (entrega é final) e fica para revisão
 * humana. Rollback: `Cancelada` → `Aberto`, o valor que o writer grava para cancelada com a flag desligada
 * (os colapsos antigos e errados não são restaurados).
 * Idempotente: só toca linhas ainda no valor de origem; reexecutar não muda nada.
 * Não altera `payload`, `updatedAt` nem qualquer outra coluna.
 */

export const STATUS_V3 = [
  "aberta", "diagnostico", "aguardando_aprovacao", "aprovado", "em_execucao",
  "aguardando_peca", "pronta", "recebida", "entregue", "cancelada",
];

const LISTA_V3 = STATUS_V3.map((s) => `'${s}'`).join(",");

export const COND_CANCELADA_SQL = `(CASE WHEN payload->>'operacaoStatusV3' IN (${LISTA_V3})
  THEN payload->>'operacaoStatusV3' = 'cancelada'
  ELSE btrim(COALESCE(payload->>'operacaoStatus', payload->>'status')) = 'cancelada' END)`;

/** O valor `Cancelada` já existe no enum (migration aplicada)? */
export async function enumTemCancelada(db) {
  const rows = await db.$queryRawUnsafe(
    `SELECT 1 AS ok FROM pg_enum e JOIN pg_type t ON t.oid = e.enumtypid
      WHERE t.typname = 'StatusOrdemServico' AND e.enumlabel = 'Cancelada'`,
  );
  return Array.isArray(rows) && rows.length > 0;
}

/**
 * @param {object} db cliente Prisma
 * @param {{ modo: "dry-run" | "apply" | "rollback", storeId?: string, lote?: number }} opts
 * @returns {Promise<{ modo: string, candidatas: number, alteradas: number, lotes: number, restantes: number }>}
 * `restantes` = recontagem DEPOIS do laço: linhas travadas por uma escrita concorrente são puladas
 * (`SKIP LOCKED`) e um writer ainda com a flag ligada pode gravar `Cancelada` durante o rollback —
 * só `restantes === 0` prova que não sobrou linha a converter.
 */
export async function executarBackfillCancelada(db, opts) {
  const modo = opts?.modo ?? "dry-run";
  if (!["dry-run", "apply", "rollback"].includes(modo)) throw new Error("MODO_INVALIDO");
  const lote = Math.max(1, Math.min(5000, Number(opts?.lote ?? 500) | 0));
  const storeId = typeof opts?.storeId === "string" && opts.storeId.trim() ? opts.storeId.trim() : null;
  if (!(await enumTemCancelada(db))) throw new Error("ENUM_SEM_CANCELADA: aplique a migration 20261207120000_ops_v3_os_status_cancelada antes.");

  const filtroLoja = storeId ? `AND "storeId" = $1` : "";
  const params = storeId ? [storeId] : [];
  const ORIGEM_APPLY_SQL = `status::text IN ('Aberto', 'EmAnalise', 'Pronto')`;
  const destino = modo === "rollback" ? "Aberto" : "Cancelada";
  // Rollback devolve TODAS as `Cancelada` ao valor histórico (a flag deve estar desligada antes).
  const condicao = modo === "rollback" ? `status::text = 'Cancelada'` : `${ORIGEM_APPLY_SQL} AND ${COND_CANCELADA_SQL}`;
  const guardaOrigem = modo === "rollback" ? `o.status::text = 'Cancelada'` : `o.${ORIGEM_APPLY_SQL}`;

  const [{ n }] = await db.$queryRawUnsafe(
    `SELECT count(*)::int AS n FROM ordens_servico WHERE ${condicao} ${filtroLoja}`,
    ...params,
  );
  if (modo === "dry-run") return { modo, candidatas: n, alteradas: 0, lotes: 0, restantes: n };

  let alteradas = 0;
  let lotes = 0;
  for (;;) {
    const feitas = await db.$executeRawUnsafe(
      `WITH alvo AS (
         SELECT id FROM ordens_servico WHERE ${condicao} ${filtroLoja}
         ORDER BY id LIMIT ${lote} FOR UPDATE SKIP LOCKED
       )
       UPDATE ordens_servico o SET status = '${destino}'::"StatusOrdemServico"
         FROM alvo WHERE o.id = alvo.id AND ${guardaOrigem}`,
      ...params,
    );
    if (!feitas) break;
    alteradas += feitas;
    lotes += 1;
  }
  const [{ n: restantes }] = await db.$queryRawUnsafe(
    `SELECT count(*)::int AS n FROM ordens_servico WHERE ${condicao} ${filtroLoja}`,
    ...params,
  );
  return { modo, candidatas: n, alteradas, lotes, restantes };
}
