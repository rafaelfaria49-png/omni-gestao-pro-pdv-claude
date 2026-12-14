import { Prisma } from "@/generated/prisma"
import { CODIGO_MODO_BLOQUEADO, CODIGO_MODO_LIMITADO, mensagemRestricao } from "@/lib/saas/enforcement"
import { entitlementDaLojaNaTx, EscritaRecusadaPorAssinatura } from "@/lib/saas/escrita-permitida"
import { lerSaasFlags } from "@/lib/saas/flags"

/**
 * Limite de usuários por loja (SAAS-002 · segurança §1.1). Chamada DENTRO da transação que vai deixar
 * um usuário ATIVO vinculado a uma ou mais lojas (criar, reativar, trocar de loja, acrescentar
 * vínculo, provisionar).
 *
 * Critério de contagem (por loja), documentado em docs/comercial/SAAS_002_ENTITLEMENT_TESTE_LIMITE.md:
 *   · conta: `admin_users.active = true`, vinculado à loja por `admin_user_stores` — ou, sem nenhum
 *     vínculo, por `lojaId` (mesma regra do callback `jwt`);
 *   · NÃO conta: usuário desativado, autoridade de plataforma (`accessScope = PLATFORM`, ou `NULL`
 *     com papel ADMIN/SUPER_ADMIN — legado de plataforma), e o próprio usuário que está sendo
 *     alterado (reativar/mover não conta duas vezes);
 *   · o ADMIN da loja CONTA (D-04 — PROPOSTA: ADMIN + 1 funcionário = 2);
 *   · usuário com várias lojas ocupa uma vaga em CADA loja.
 *
 * Concorrência: `pg_advisory_xact_lock(hashtextextended('saas-vagas:' || storeId, 0))` por loja, em
 * ordem lexicográfica (duas operações multiloja nunca se travam em ordem cruzada). Duas criações
 * disputando a última vaga: a segunda espera a primeira terminar e já conta o usuário criado.
 * (SERIALIZABLE foi evitado de propósito: colide em tabela pequena.)
 *
 * Dados preexistentes acima do limite: nada é desativado automaticamente. Só novas
 * criações/reativações/vínculos ficam recusados até a contagem voltar a caber.
 *
 * Loja legada (`organizationId = NULL`): sem limite e sem consulta extra além da leitura da loja.
 * Flag `SAAS_ENTITLEMENT_ENFORCE` desligada: não faz nada.
 */

export const CODIGO_LIMITE_USUARIOS = "ASSINATURA_LIMITE_USUARIOS"

type TxVagas = { $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T> }

export async function contarUsuariosDaLoja(tx: TxVagas, storeId: string, ignorarAdminUserId?: string | null): Promise<number> {
  const linhas = await tx.$queryRaw<{ total: bigint | number }[]>(Prisma.sql`
    SELECT count(*)::int AS "total"
      FROM "admin_users" u
     WHERE u."active" = true
       AND NOT (u."accessScope" = 'PLATFORM' OR (u."accessScope" IS NULL AND u."role"::text IN ('ADMIN', 'SUPER_ADMIN')))
       AND (${ignorarAdminUserId ?? null}::text IS NULL OR u."id" <> ${ignorarAdminUserId ?? null}::text)
       AND (
         EXISTS (SELECT 1 FROM "admin_user_stores" s WHERE s."adminUserId" = u."id" AND s."storeId" = ${storeId})
         OR (u."lojaId" = ${storeId} AND NOT EXISTS (SELECT 1 FROM "admin_user_stores" s2 WHERE s2."adminUserId" = u."id"))
       )`)
  return Number(linhas[0]?.total ?? 0)
}

/**
 * Garante vaga para `adminUserId` (null = usuário novo) em cada loja de `storeIds`.
 * Lança `EscritaRecusadaPorAssinatura` antes de qualquer mutação do chamador.
 *
 * `titularDaLoja`: SÓ o provisionamento (assistido ou self-service) ao criar o titular da loja
 * nova. Confere o limite mas não o modo — sem isso, quem já usou o teste (loja nasce limitada)
 * nunca teria conta para consultar, falar com a equipe ou contratar.
 */
export async function assertVagaUsuario(
  tx: TxVagas,
  storeIds: readonly string[],
  opcoes: { adminUserId?: string | null; titularDaLoja?: boolean; env?: Record<string, string | undefined> } = {},
): Promise<void> {
  if (!lerSaasFlags(opcoes.env ?? process.env).entitlementEnforceEfetivo) return
  const lojas = [...new Set(storeIds.filter((s) => typeof s === "string" && s.trim()))].sort()
  for (const storeId of lojas) {
    await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${"saas-vagas:" + storeId}, 0))::text AS "trava"`)
  }
  for (const storeId of lojas) {
    const lido = await entitlementDaLojaNaTx(tx, storeId)
    if (!lido) continue // legado: sem limite
    const e = lido.entitlement
    if (e.modo !== "pleno" && !opcoes.titularDaLoja) {
      throw new EscritaRecusadaPorAssinatura(
        e.modo === "bloqueado" ? CODIGO_MODO_BLOQUEADO : CODIGO_MODO_LIMITADO,
        `Não é possível criar ou reativar usuários agora. ${mensagemRestricao(e.modo, e.motivo)}`,
      )
    }
    const limite = e.limiteUsuariosPorLoja
    if (limite === null) continue
    const ocupadas = await contarUsuariosDaLoja(tx, storeId, opcoes.adminUserId)
    if (ocupadas + 1 > limite) {
      throw new EscritaRecusadaPorAssinatura(
        CODIGO_LIMITE_USUARIOS,
        `O plano permite ${limite} usuários por loja e a loja já tem ${ocupadas} ativo${ocupadas === 1 ? "" : "s"}. ` +
          "Desative um usuário para liberar a vaga ou fale com a equipe OmniGestão.",
      )
    }
  }
}
