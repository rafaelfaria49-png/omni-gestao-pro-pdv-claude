import { Prisma } from "@/generated/prisma"
import { resolverEntitlement, type AssinaturaEntitlementInput, type Entitlement } from "@/lib/saas/entitlement"
import { CODIGO_MODO_BLOQUEADO, CODIGO_MODO_LIMITADO, mensagemRestricao, TETO_CAIXA_APOS_LIMITE_MS } from "@/lib/saas/enforcement"
import { lerSaasFlags } from "@/lib/saas/flags"

/**
 * Segunda checagem do direito de uso DENTRO da transação da escrita (SAAS-ADR-02 · arquitetura §4
 * "defesa em profundidade" · §6.3 "vencimento no meio de uma operação").
 *
 * O gate da rota usa o claim do JWT; aqui a fonte é o BANCO, na mesma transação da mutação:
 *   · lê `stores.organizationId` (NULL = legado → nada a fazer, nenhuma outra consulta);
 *   · lê a assinatura com `FOR SHARE`: uma mudança concorrente de assinatura (suspensão, extensão,
 *     cron) espera esta escrita terminar, ou esta escrita enxerga a versão já confirmada — nunca
 *     uma decisão baseada em estado velho;
 *   · o relógio é o `now()` do banco nesta transação (mesma fonte para todas as instâncias; o
 *     navegador nunca informa a hora);
 *   · roda ANTES de qualquer mutação do chamador: a recusa nunca acontece depois de escrita parcial.
 *
 * Regra do caixa aberto (§6.3, D-09 PROPOSTA 24 h):
 *   · abrir caixa novo em modo limitado/bloqueado → recusado;
 *   · venda / recebimento / sangria / suprimento / devolução em modo LIMITADO só numa sessão de caixa
 *     aberta ANTES de `limitedSince` e enquanto `agora < limitedSince + 24 h`;
 *   · fechamento: sempre permitido (limitado ou bloqueado), mesmo depois do teto;
 *   · fora da janela: recusa com código próprio; a fila offline do PDV não descarta a venda — fica
 *     pendente até a assinatura voltar ao modo pleno (contratação ou cortesia auditada da plataforma).
 *
 * Com `SAAS_ENTITLEMENT_ENFORCE` desligada não faz NENHUMA consulta (comportamento idêntico).
 */

export type ContextoEscrita =
  | { tipo: "operacional"; acao: string }
  | { tipo: "abrir_caixa" }
  | {
      tipo: "movimento_caixa"
      acao: "venda" | "recebimento" | "sangria" | "suprimento" | "devolucao" | "troca"
      sessaoId?: string | null
      terminalId?: string | null
      /**
       * Só o caminho EXPLÍCITO de regularização (venda pendente com `allowClosedOriginalSession`,
       * troca com `regularizacao`) aceita sessão já FECHADA. Nos demais, a sessão referenciada
       * precisa estar ABERTA — sem isso, um `sessaoId` de caixa fechado abriria a janela sem caixa.
       */
      aceitaSessaoFechada?: boolean
    }
  | { tipo: "fechar_caixa" }

export const CODIGO_CAIXA_NOVO_BLOQUEADO = "ASSINATURA_CAIXA_NOVO_BLOQUEADO"
export const CODIGO_CAIXA_ABERTO_DEPOIS = "ASSINATURA_CAIXA_ABERTO_APOS_LIMITE"
export const CODIGO_JANELA_ENCERRADA = "ASSINATURA_JANELA_CAIXA_ENCERRADA"
export const CODIGO_SEM_CAIXA_ANTERIOR = "ASSINATURA_SEM_CAIXA_ANTERIOR"

export class EscritaRecusadaPorAssinatura extends Error {
  readonly status = 403
  constructor(
    readonly codigo: string,
    mensagem: string,
    /** A operação pode ser regularizada depois (fila offline deve manter a pendência). */
    readonly regularizavel: boolean = false,
  ) {
    super(mensagem)
    this.name = "EscritaRecusadaPorAssinatura"
  }
}

export function ehRecusaPorAssinatura(e: unknown): e is EscritaRecusadaPorAssinatura {
  // `name` também: instância de outro chunk do bundle não passa no instanceof.
  return e instanceof EscritaRecusadaPorAssinatura || (e instanceof Error && e.name === "EscritaRecusadaPorAssinatura" && typeof (e as { codigo?: unknown }).codigo === "string")
}

/** Porta mínima (TransactionClient real ou falso em teste). */
export type TxEscrita = {
  $queryRaw<T = unknown>(query: Prisma.Sql): Promise<T>
  sessaoCaixa: {
    findFirst(args: {
      where: { id?: string; storeId: string; status?: "ABERTA"; terminalId?: string }
      orderBy?: { abertaEm: "desc" }
      select: { id: true; status: true; abertaEm: true }
    }): Promise<{ id: string; status: string; abertaEm: Date } | null>
  }
}

type LinhaAssinatura = AssinaturaEntitlementInput & { agora: Date }

/** Entitlement da loja lido do banco na transação. `null` = loja legada (ou inexistente). */
export async function entitlementDaLojaNaTx(tx: Pick<TxEscrita, "$queryRaw">, storeId: string): Promise<{ entitlement: Entitlement; agora: Date } | null> {
  const lojas = await tx.$queryRaw<{ organizationId: string | null }[]>(
    Prisma.sql`SELECT "organizationId" FROM "stores" WHERE "id" = ${storeId}`,
  )
  const organizationId = lojas[0]?.organizationId ?? null
  if (!organizationId) return null
  const subs = await tx.$queryRaw<LinhaAssinatura[]>(Prisma.sql`
    SELECT "organizationId", "planoId", "status", "trialEndsAt", "currentPeriodEnd", "graceEndsAt",
           "suspendedMode", "limitedSince", "limiteUsuariosPorLoja", "cortesiaAte", now() AS "agora"
      FROM "subscriptions" WHERE "organizationId" = ${organizationId}
       FOR SHARE`)
  let sub: LinhaAssinatura | null = subs[0] ?? null
  let agora: Date
  if (sub) {
    agora = sub.agora
  } else {
    const r = await tx.$queryRaw<{ agora: Date }[]>(Prisma.sql`SELECT now() AS "agora"`)
    agora = r[0].agora
    sub = null
  }
  return { entitlement: resolverEntitlement({ organizationId }, sub, agora), agora }
}

export async function assertEscritaPermitida(
  tx: TxEscrita,
  storeId: string,
  contexto: ContextoEscrita,
  env: Record<string, string | undefined> = process.env,
): Promise<void> {
  if (!lerSaasFlags(env).entitlementEnforceEfetivo) return
  const lido = await entitlementDaLojaNaTx(tx, storeId)
  if (!lido) return
  const { entitlement: e, agora } = lido
  if (e.modo === "pleno") return
  if (contexto.tipo === "fechar_caixa") return

  const codigoModo = e.modo === "bloqueado" ? CODIGO_MODO_BLOQUEADO : CODIGO_MODO_LIMITADO
  if (contexto.tipo === "operacional") throw new EscritaRecusadaPorAssinatura(codigoModo, mensagemRestricao(e.modo, e.motivo))
  if (contexto.tipo === "abrir_caixa") {
    throw new EscritaRecusadaPorAssinatura(
      CODIGO_CAIXA_NOVO_BLOQUEADO,
      `Não é possível abrir um caixa novo. ${mensagemRestricao(e.modo, e.motivo)}`,
    )
  }

  // movimento_caixa
  if (e.modo === "bloqueado") throw new EscritaRecusadaPorAssinatura(codigoModo, mensagemRestricao(e.modo, e.motivo), true)
  const limite = e.limitedSince ? new Date(e.limitedSince) : null
  if (!limite || !Number.isFinite(limite.getTime())) {
    throw new EscritaRecusadaPorAssinatura(codigoModo, mensagemRestricao(e.modo, e.motivo), true)
  }
  const sessao = contexto.sessaoId
    ? await tx.sessaoCaixa.findFirst({ where: { id: contexto.sessaoId, storeId }, select: { id: true, status: true, abertaEm: true } })
    : await tx.sessaoCaixa.findFirst({
        where: { storeId, status: "ABERTA", ...(contexto.terminalId ? { terminalId: contexto.terminalId } : {}) },
        orderBy: { abertaEm: "desc" },
        select: { id: true, status: true, abertaEm: true },
      })
  if (!sessao || (sessao.status !== "ABERTA" && !contexto.aceitaSessaoFechada)) {
    throw new EscritaRecusadaPorAssinatura(
      CODIGO_SEM_CAIXA_ANTERIOR,
      `Esta operação precisa de um caixa aberto antes do fim do acesso pleno. ${mensagemRestricao(e.modo, e.motivo)}`,
      true,
    )
  }
  if (!(sessao.abertaEm.getTime() < limite.getTime())) {
    throw new EscritaRecusadaPorAssinatura(
      CODIGO_CAIXA_ABERTO_DEPOIS,
      `Este caixa foi aberto depois do fim do acesso pleno. ${mensagemRestricao(e.modo, e.motivo)}`,
      true,
    )
  }
  if (!(agora.getTime() < limite.getTime() + TETO_CAIXA_APOS_LIMITE_MS)) {
    throw new EscritaRecusadaPorAssinatura(
      CODIGO_JANELA_ENCERRADA,
      "A janela de 24 horas para concluir as operações do caixa aberto antes do vencimento terminou. Feche o caixa (o fechamento continua disponível). " +
        "Vendas que ficaram pendentes de sincronização continuam guardadas neste aparelho e serão enviadas quando a assinatura for regularizada. " +
        "Fale com a equipe OmniGestão.",
      true,
    )
  }
}
