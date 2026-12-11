/**
 * B-2 (OMNI-SUPERVISOR-PIN-STRUCTURAL-SECURITY-004) — posse da sessão de caixa nas rotas FORA da Operações V3.
 *
 * Reaproveita o contrato canônico da V3 (`lib/operacoes-v3/caixa-sessao-autorizacao.ts`), sem regra nova:
 *   • sessão PRÓPRIA (autoria gravada por `/api/ops/caixa/abrir` em `payload.aberturaV3.usuarioId`) ⇒ liberada;
 *   • sessão de OUTRO operador ou LEGADA (sem autoria) ⇒ só com o token de supervisor escopado a ESTA sessão
 *     (`caixa_os_sessao_compartilhada` / `sessao:<loja>:<sessão>`), revalidado DENTRO da transação;
 *   • sessão fechada, de outra loja ou inexistente ⇒ recusada.
 * O servidor NUNCA escolhe "a sessão aberta mais recente da loja" para lançar dinheiro.
 *
 * Fora daqui, de propósito (contratos próprios): sincronização de venda (`lib/ops-upsert-venda.ts` — offline e
 * retroativa só CONFEREM que há caixa; a venda carrega a própria sessão), devolução (`/api/ops/devolucao`),
 * cancelamento/estorno de venda e replays idempotentes de operações já gravadas.
 */
import type { Session } from "next-auth"
import type { Prisma } from "@/generated/prisma"
import { prisma } from "@/lib/prisma"
import { verifyScopedSupervisorAuthorization } from "@/lib/auth/supervisor-authorization"
import {
  ACAO_CAIXA_SESSAO_COMPARTILHADA_V3,
  exigirSessaoCaixaAutorizadaV3,
  lerAberturaSessaoCaixaV3,
  recursoSessaoCaixaV3,
  SessaoCaixaNaoAutorizadaV3,
  type AutorizacaoSessaoCaixaV3,
} from "@/lib/operacoes-v3/caixa-sessao-autorizacao"

export { SessaoCaixaNaoAutorizadaV3 }

export type SupervisorSessaoCaixa = Extract<Awaited<ReturnType<typeof verifyScopedSupervisorAuthorization>>, { ok: true }>

/** Código estável devolvido pelas rotas quando a sessão não é do usuário nem foi autorizada. */
export const CODIGO_SESSAO_CAIXA_NAO_AUTORIZADA = "sessao_caixa_nao_autorizada"

/**
 * Fora da transação: lê o token de supervisor SÓ quando a sessão é aberta e de outro operador. A decisão final é
 * sempre de `autorizarSessaoCaixaNaTx`, dentro da transação e depois da trava da sessão.
 */
export async function supervisorDoTokenParaSessaoCaixa(
  session: Session | null,
  storeId: string,
  sessaoId: string | null | undefined,
): Promise<SupervisorSessaoCaixa | null> {
  const sessao = (sessaoId ?? "").trim()
  const usuarioId = session?.user?.id
  if (!sessao || !usuarioId) return null
  const row = await prisma.sessaoCaixa.findFirst({ where: { id: sessao, storeId }, select: { payload: true, status: true } })
  if (!row || row.status !== "ABERTA" || lerAberturaSessaoCaixaV3(row.payload)?.usuarioId === usuarioId) return null
  const pin = await verifyScopedSupervisorAuthorization({
    session,
    storeId,
    action: ACAO_CAIXA_SESSAO_COMPARTILHADA_V3,
    resource: recursoSessaoCaixaV3(storeId, sessao),
    // Sessão de outro operador sob o PIN global: só em loja LISTADA (mesma regra da V3, B-1).
    exigirLojaListada: true,
  })
  return pin.ok ? pin : null
}

/** Dentro da transação (depois da trava da sessão): própria ⇒ ok; compartilhada ⇒ só com supervisor válido. */
export async function autorizarSessaoCaixaNaTx(
  tx: Prisma.TransactionClient,
  p: { storeId: string; sessaoId: string; usuarioId: string | null | undefined; supervisorDoToken: SupervisorSessaoCaixa | null },
): Promise<AutorizacaoSessaoCaixaV3> {
  const usuarioId = (p.usuarioId ?? "").trim()
  if (!usuarioId) throw new SessaoCaixaNaoAutorizadaV3("Sessão de login sem usuário identificado: entre de novo para receber no caixa.")
  const supervisor = p.supervisorDoToken
  const entrada = {
    storeId: p.storeId,
    sessaoId: p.sessaoId,
    usuarioId,
    // A 004 consome a referência completa. A versão anterior da V3 usa apenas o ID do PIN global.
    supervisorDoToken: supervisor && "ref" in supervisor ? supervisor.ref : null,
    supervisorIdDoToken: supervisor?.supervisorId ?? null,
  }
  return exigirSessaoCaixaAutorizadaV3(tx, entrada)
}

/**
 * Sessão ABERTA do PRÓPRIO usuário na loja (no terminal, se informado). Substitui "a mais recente da loja" no
 * espelho do Financeiro: sem sessão própria, o recebimento NÃO cai no caixa de outra pessoa.
 * Sessões legadas (sem autoria) não são próprias de ninguém.
 */
export async function sessaoCaixaPropriaAberta(
  storeId: string,
  usuarioId: string | null | undefined,
  terminalId?: string | null,
  db: Pick<Prisma.TransactionClient, "sessaoCaixa"> = prisma,
): Promise<{ id: string } | null> {
  const uid = (usuarioId ?? "").trim()
  const sid = (storeId ?? "").trim()
  if (!uid || !sid) return null
  const term = (terminalId ?? "").trim()
  const abertas = await db.sessaoCaixa.findMany({
    where: { storeId: sid, status: "ABERTA", ...(term ? { terminalId: term } : {}) },
    orderBy: { abertaEm: "desc" },
    select: { id: true, payload: true },
    take: 50,
  })
  const propria = abertas.find((s) => lerAberturaSessaoCaixaV3(s.payload)?.usuarioId === uid)
  return propria ? { id: propria.id } : null
}
