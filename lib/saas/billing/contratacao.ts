import { randomUUID } from "node:crypto"
import { Prisma, type PrismaClient } from "@/generated/prisma"
import { conciliarOrganizacao, gravarTransicaoCobranca, travarAssinaturaCobranca, type ResumoConciliacao } from "@/lib/saas/billing/conciliacao"
import { diaSaoPaulo, fimDaCarencia, primeiroVencimento } from "@/lib/saas/billing/datas"
import type { CamposTransicao, ModeloNotificacaoCobranca } from "@/lib/saas/billing/maquina"
import { concluirOperacao, executarCriacao, marcarOperacaoEmRevisao, MAX_CONCILIACOES, operacaoPendenteDaOrganizacao, reservarOperacao } from "@/lib/saas/billing/operacoes"
import type { AdaptadorCobranca, AssinaturaProvedor } from "@/lib/saas/billing/tipos"
import { cnpjValido, cpfValido } from "@/lib/saas/cadastro/contrato"
import { enfileirarNotificacao } from "@/lib/saas/outbox"
import { obterPlanoSaas } from "@/lib/saas/planos"
import { calcularPrecoEfetivoAssinatura, montarDescontoDeColunas } from "@/lib/saas/preco-comercial"

/**
 * Contratar · regularizar · cancelar renovação · reativar — SAAS-003 (§6 do GOAL).
 *
 * Regras (propostas D-01/D-03/D-06/D-07/D-13 — aceite comercial do Founder pendente):
 *   · preço, lojas, vagas e condições SEMPRE resolvidos no servidor (catálogo + lojas da organização);
 *     o cliente só escolhe a modalidade (`pix` | `cartao`) e confirma;
 *   · contratar no teste preserva os dias grátis: 1º vencimento = dia do fim do teste; status segue
 *     `trialing`; a carência (D-07) já fica gravada em `graceEndsAt`;
 *   · teste vencido / cancelada vencida: 1º vencimento hoje → `pending_payment` (continua limitado
 *     até o pagamento conciliado);
 *   · cancelada ainda no período pago: REATIVAÇÃO — nova assinatura começa no fim do período, sem
 *     cobrar de novo o que já foi pago;
 *   · suspensa: pode contratar/pagar; o efeito vai para `statusAntesSuspensao` (pagamento não levanta
 *     suspensão administrativa);
 *   · cartão só por checkout HOSPEDADO, e NUNCA quando o início é futuro sem prova de que o
 *     provedor não cobra antes (capacidade `cartaoPreservaInicioFuturo`);
 *   · a assinatura é da ORGANIZAÇÃO: trocar o administrador não duplica, não cancela nem transfere.
 *
 * Idempotência: intenção durável (`billing_operations`) por geração de contrato — UMA chave por
 * geração (`contrato:<org>:<g>`) para Pix e cartão: duas modalidades nunca criam duas recorrências.
 * Nenhuma transação fica aberta durante a chamada ao provedor.
 */

export type ContextoCobranca = { organizationId: string; adminUserId: string; /** Ator do histórico quando não é a loja (ex.: cron). */ ator?: string }
export type MetodoContratacao = "pix" | "cartao"

export type Recusa = { ok: false; codigo: string; mensagem: string; status: number }
export type ResultadoContratacao =
  | { ok: true; estado: "contratada" | "ja_contratada" | "checkout" | "cancelada" | "ja_cancelada"; checkoutUrl?: string; conciliacao?: ResumoConciliacao | null }
  | Recusa

const recusa = (codigo: string, mensagem: string, status = 409): Recusa => ({ ok: false, codigo, mensagem, status })

const ATOR = (c: ContextoCobranca) => c.ator ?? `loja:${c.adminUserId}`
const chaveContrato = (organizationId: string, geracao: number) => `contrato:${organizationId}:${geracao}`
/** Checkout hospedado expira em 60 min (`minutesToExpire`); margem para o fim do pagamento em curso. */
export const VALIDADE_CHECKOUT_MS = 70 * 60 * 1000

type Snapshot = {
  id: string
  status: string
  statusAntesSuspensao: string | null
  version: number
  trialEndsAt: Date | null
  currentPeriodEnd: Date | null
  graceEndsAt: Date | null
  planoId: string
  planoVersao: number
  precoPersonalizadoPorLojaCentavos?: number | null
  descontoTipo?: string | null
  descontoValor?: number | null
  descontoEscopo?: string | null
  descontoValidoAte?: Date | null
  geracaoCobranca: number
  provedor: string | null
  provedorAmbiente: string | null
  provedorCustomerId: string | null
  provedorSubscriptionId: string | null
  metodoPagamento: string | null
  agora: Date
}

async function lerSnapshot(tx: Prisma.TransactionClient, organizationId: string): Promise<Snapshot | null> {
  const [l] = await tx.$queryRaw<Snapshot[]>(Prisma.sql`
    SELECT "id", "status", "statusAntesSuspensao", "version", "trialEndsAt", "currentPeriodEnd", "graceEndsAt", "planoId", "planoVersao",
           "precoPersonalizadoPorLojaCentavos", "descontoTipo", "descontoValor", "descontoEscopo", "descontoValidoAte",
           "geracaoCobranca", "provedor", "provedorAmbiente", "provedorCustomerId", "provedorSubscriptionId", "metodoPagamento", now() AS "agora"
      FROM "subscriptions" WHERE "organizationId" = ${organizationId} FOR UPDATE`)
  return l ?? null
}

const baseComercial = (s: { status: string; statusAntesSuspensao: string | null }) =>
  s.status === "suspended" ? (s.statusAntesSuspensao ?? "trial_expired") : s.status

type Plano = {
  modo: "teste" | "reativacao" | "imediata"
  primeiroVencimento: string
  valorCentavos: number
  para: string
  graceEndsAt: Date | null
}

/** Decide a contratação a partir da linha travada (pura, sem I/O). Preserva preço personalizado e desconto ativo (SAAS-004B §7). */
export function planejarContratacao(s: Snapshot, lojas: number, precoPorLoja: number): Plano | Recusa {
  if (!Number.isInteger(lojas) || lojas < 1) return recusa("SEM_LOJAS", "A organização não tem lojas para assinar.")
  const base = baseComercial(s)
  const descontoObj = montarDescontoDeColunas({
    descontoTipo: s.descontoTipo ?? null,
    descontoValor: s.descontoValor ?? null,
    descontoEscopo: s.descontoEscopo ?? null,
    descontoValidoAte: s.descontoValidoAte ?? null,
  })
  const calc = calcularPrecoEfetivoAssinatura({
    precoPlanoPorLojaCentavos: precoPorLoja,
    lojas,
    precoPersonalizadoPorLojaCentavos: s.precoPersonalizadoPorLojaCentavos ?? null,
    desconto: descontoObj,
    agora: s.agora,
  })
  // SAAS-004B (P1-4): desconto com data de término não pode criar recorrência permanente no provedor
  // antes de a atualização remota de recorrência ser homologada no Sandbox Asaas.
  if (calc.descontoAtivo && descontoObj?.validoAte !== null) {
    return recusa(
      "DESCONTO_TEMPORARIO_NAO_HOMOLOGADO",
      "Esta assinatura possui desconto com data de validade, ainda não homologado para recorrência automática no provedor. Fale com a equipe OmniGestão.",
      409,
    )
  }
  const valorCentavos = calc.valorFinalCentavos
  if (s.provedorSubscriptionId) return recusa("JA_CONTRATADA", "A assinatura já está contratada.", 200)
  const testeVigente = s.trialEndsAt !== null && s.trialEndsAt.getTime() > s.agora.getTime()
  if (base === "trialing" && testeVigente) {
    const venc = primeiroVencimento(s.agora, s.trialEndsAt)
    return { modo: "teste", primeiroVencimento: venc, valorCentavos, para: "trialing", graceEndsAt: fimDaCarencia(venc) }
  }
  if (base === "canceled" && s.currentPeriodEnd && s.currentPeriodEnd.getTime() > s.agora.getTime()) {
    const venc = diaSaoPaulo(s.currentPeriodEnd)
    return { modo: "reativacao", primeiroVencimento: venc, valorCentavos, para: "active", graceEndsAt: fimDaCarencia(venc) }
  }
  if (["trialing", "trial_expired", "pending_payment", "canceled"].includes(base)) {
    return { modo: "imediata", primeiroVencimento: diaSaoPaulo(s.agora), valorCentavos, para: "pending_payment", graceEndsAt: null }
  }
  // active/past_due sem assinatura no provedor: estado manual da plataforma — não se cobra por cima.
  return recusa("ESTADO_NAO_CONTRATAVEL", "Esta assinatura é gerida pela equipe OmniGestão. Fale com o suporte.")
}

export function documentoValido(doc: string): boolean {
  return cpfValido(doc) || cnpjValido(doc)
}

type Db = PrismaClient

export async function contratarAssinatura(
  db: Db,
  adaptador: AdaptadorCobranca,
  ctx: ContextoCobranca,
  pedido: { metodo: MetodoContratacao; documento?: string | null; urlBase: string; /** Cron: só vincula a assinatura Pix já CONCLUÍDA desta geração; nunca cria. */ apenasVincular?: boolean },
): Promise<ResultadoContratacao> {
  const workerId = `contratar-${randomUUID()}`
  // Checkout de cartão em aberto: confere no provedor ANTES (pago → vincula; expirado só vale com
  // conferência bem-sucedida — senão um checkout pago e não vinculado viraria 2ª recorrência).
  let checkoutConferido = false
  if (!pedido.apenasVincular) {
    const [pre] = await db.$queryRaw<{ metodoPagamento: string | null; provedorSubscriptionId: string | null }[]>(Prisma.sql`
      SELECT "metodoPagamento", "provedorSubscriptionId" FROM "subscriptions" WHERE "organizationId" = ${ctx.organizationId}`)
    if (pre?.metodoPagamento === "cartao" && !pre.provedorSubscriptionId) {
      const c = await conciliarOrganizacao(db, adaptador, ctx.organizationId, ATOR(ctx)).catch(() => null)
      checkoutConferido = c !== null && c.erro === null
    }
  }
  // ── 1. Transação curta: trava, valida, resolve preço e chave (sem I/O externo) ──────────────
  type Preparo = Recusa | { ok: true; fim: Extract<ResultadoContratacao, { ok: true }> } | { ok: true; fim: null; s: Snapshot; p: Plano; geracao: number; nome: string; documento: string }
  const prep = await db.$transaction(async (tx): Promise<Preparo> => {
    const s = await lerSnapshot(tx, ctx.organizationId)
    if (!s) return recusa("SEM_ASSINATURA", "A organização não tem assinatura.", 404)
    if (s.provedor && (s.provedor !== adaptador.provedor || s.provedorAmbiente !== adaptador.ambiente)) {
      return recusa("AMBIENTE_DIVERGENTE", "Esta assinatura pertence a outro ambiente de cobrança.")
    }
    const pendente = await operacaoPendenteDaOrganizacao(tx, ctx.organizationId)
    if (pendente?.status === "revisao") return recusa("COBRANCA_EM_REVISAO", "Há uma operação de cobrança em revisão pela equipe. Nenhuma nova cobrança será criada até a conferência.")
    const plano = obterPlanoSaas(s.planoId, s.planoVersao)
    if (!plano) return recusa("PLANO_INDISPONIVEL", "Plano indisponível.")
    const [{ lojas }] = await tx.$queryRaw<{ lojas: number }[]>(Prisma.sql`SELECT count(*)::int AS "lojas" FROM "stores" WHERE "organizationId" = ${ctx.organizationId}`)
    const p = planejarContratacao(s, lojas, plano.precoMensalCentavos)
    if ("ok" in p) return p.codigo === "JA_CONTRATADA" ? { ok: true, fim: { ok: true, estado: "ja_contratada" } } : p
    if (pedido.metodo === "cartao") {
      if (!adaptador.capacidades.cartaoRecorrente) return recusa("CARTAO_INDISPONIVEL", "Cartão ainda não está disponível neste ambiente. Use Pix.")
      // Teste vigente (inclusive no último dia) ou período pago restante: o início é futuro.
      if (p.modo !== "imediata" && !adaptador.capacidades.cartaoPreservaInicioFuturo) {
        return recusa("CARTAO_INDISPONIVEL_COM_INICIO_FUTURO", "Para manter seus dias grátis (ou o período já pago), contrate com Pix. O cartão fica disponível quando o início da cobrança for hoje.")
      }
    }
    // UMA operação de contrato por geração (Pix ou cartão). Checkout expirado e conferido, ou criação
    // recusada de outra modalidade → nova geração (a chave antiga nunca é reaproveitada).
    let geracao = s.geracaoCobranca
    const [contrato] = await tx.$queryRaw<{ tipo: string; createdAt: Date; status: string; resultado: { url?: unknown } | null }[]>(Prisma.sql`
      SELECT "tipo", "createdAt", "status", "resultado" FROM "billing_operations" WHERE "chave" = ${chaveContrato(ctx.organizationId, geracao)}`)
    if (pedido.apenasVincular && !(contrato?.tipo === "criar_assinatura" && contrato.status === "concluida")) {
      return recusa("NADA_A_VINCULAR", "Nenhuma assinatura concluída a vincular nesta geração.")
    }
    let novaGeracao = false
    if (contrato?.tipo === "criar_checkout") {
      const vencido = contrato.status === "concluida" && s.agora.getTime() - contrato.createdAt.getTime() > VALIDADE_CHECKOUT_MS
      if (vencido && !checkoutConferido) {
        return recusa("VERIFICANDO_CHECKOUT", "Ainda não confirmamos no provedor se o pagamento com cartão anterior foi concluído. Tente de novo em instantes.", 503)
      }
      if (!vencido) {
        // Clique duplo / outra aba no cartão: devolve o MESMO checkout (nada novo no provedor).
        if (contrato.status === "concluida" && pedido.metodo === "cartao" && typeof contrato.resultado?.url === "string" && contrato.resultado.url) {
          return { ok: true, fim: { ok: true, estado: "checkout", checkoutUrl: contrato.resultado.url } }
        }
        if (contrato.status === "concluida" || contrato.status === "executando") return recusa("CHECKOUT_EM_ANDAMENTO", "Há um pagamento com cartão em andamento. Conclua-o ou aguarde 1 hora para escolher outra forma.")
        if (contrato.status !== "falhou") return recusa("COBRANCA_EM_REVISAO", "Há uma operação de cobrança sem confirmação. Aguarde a verificação.")
      }
      novaGeracao = true
    } else if (contrato?.tipo === "criar_assinatura" && pedido.metodo === "cartao") {
      // Pix desta geração em andamento, incerto ou criado e ainda não vinculado: cartão criaria a 2ª.
      if (contrato.status !== "falhou") return recusa("CONTRATACAO_PIX_EM_ANDAMENTO", "Já existe uma contratação com Pix registrada. Conclua-a pelo Pix ou aguarde a verificação antes de escolher cartão.")
      novaGeracao = true
    }
    if (novaGeracao) {
      geracao += 1
      await gravarTransicaoCobranca(tx, { id: s.id, version: s.version, status: s.status }, { para: s.status, campos: {}, motivo: "contrato_anterior_sem_efeito_nova_geracao" }, ATOR(ctx), null,
        [Prisma.sql`"geracaoCobranca" = ${geracao}`])
    }
    const [org] = await tx.$queryRaw<{ nome: string; documento: string | null }[]>(Prisma.sql`SELECT "nome", "documento" FROM "organizations" WHERE "id" = ${ctx.organizationId}`)
    let documento = org.documento
    if (!documento) {
      const d = (pedido.documento ?? "").replace(/\D/g, "")
      if (!documentoValido(d)) return recusa("DOCUMENTO_OBRIGATORIO", "Informe o CPF ou CNPJ do responsável pela assinatura.", 422)
      // Conferência ANTES do UPDATE: violar o índice único abortaria a transação inteira.
      const [usado] = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`SELECT "id" FROM "organizations" WHERE "documento" = ${d} AND "id" <> ${ctx.organizationId}`)
      if (usado) return recusa("DOCUMENTO_EM_USO", "Este CPF/CNPJ já está vinculado a outra conta. Fale com o suporte.", 409)
      await tx.$executeRaw(Prisma.sql`UPDATE "organizations" SET "documento" = ${d}, "updatedAt" = now() WHERE "id" = ${ctx.organizationId} AND "documento" IS NULL`)
      documento = d
    }
    return { ok: true, fim: null, s, p, geracao, nome: org.nome, documento }
  })
  if (!prep.ok) return prep
  if (prep.fim) return prep.fim
  const { s, p, geracao, nome, documento } = prep

  // ── 2. Cliente no provedor (= organização) ─────────────────────────────────────────────────
  let clienteId = s.provedorCustomerId
  if (!clienteId && pedido.apenasVincular) return recusa("NADA_A_VINCULAR", "Organização sem cliente no provedor.")
  if (!clienteId) {
    const refCliente = `omni-org:${ctx.organizationId}`
    const r = await reservarOperacao(db, { organizationId: ctx.organizationId, tipo: "criar_cliente", chave: `cliente:${adaptador.ambiente}:${ctx.organizationId}`, referenciaExterna: refCliente, provedor: adaptador.provedor, ambiente: adaptador.ambiente, workerId })
    if (r.estado === "ocupada") return recusa("EM_ANDAMENTO", "A contratação já está em andamento. Aguarde alguns segundos.")
    if (r.estado === "revisao") return recusa("COBRANCA_EM_REVISAO", "Há uma operação de cobrança em revisão pela equipe.")
    if (r.estado === "concluida") clienteId = r.op.resultadoId
    else {
      const c = await executarCriacao(db, r, {
        buscar: async () => {
          const b = await adaptador.buscarClientesPorReferencia(refCliente)
          return b.ok ? { ok: true, valor: b.valor.filter((x) => !x.removido) } : b
        },
        criar: () => adaptador.criarCliente({ nome, documento, referenciaExterna: refCliente }),
      })
      if (!c.ok) return resultadoIncerto(c.estado)
      clienteId = c.valor.id
    }
    if (!clienteId) return recusa("COBRANCA_EM_REVISAO", "Cliente do provedor sem identificação.")
    await db.$executeRaw(Prisma.sql`
      UPDATE "subscriptions" SET "provedorCustomerId" = ${clienteId}, "provedor" = ${adaptador.provedor}, "provedorAmbiente" = ${adaptador.ambiente}, "updatedAt" = now()
       WHERE "organizationId" = ${ctx.organizationId} AND ("provedorCustomerId" IS NULL OR "provedorCustomerId" = ${clienteId})`)
  }

  // ── 3. Assinatura Pix ou checkout de cartão (intenção durável + conciliação prévia) ───────────
  const ref = `omni:${ctx.organizationId}:${geracao}`
  const descricao = "OmniGestão — plano Vendas e Estoque (mensalidade)"
  if (pedido.metodo === "pix") {
    const r = await reservarOperacao(db, { organizationId: ctx.organizationId, tipo: "criar_assinatura", chave: chaveContrato(ctx.organizationId, geracao), referenciaExterna: ref, provedor: adaptador.provedor, ambiente: adaptador.ambiente, workerId })
    if (r.estado === "ocupada") return recusa("EM_ANDAMENTO", "A contratação já está em andamento. Aguarde alguns segundos.")
    if (r.estado === "revisao") return recusa("COBRANCA_EM_REVISAO", "Há uma operação de cobrança em revisão pela equipe.")
    if (r.estado === "reservada" && pedido.apenasVincular) {
      // Inalcançável (a preparação exigiu operação concluída); se acontecer, nada é criado.
      await concluirOperacao(db, r.op, workerId, { status: "desconhecida", erro: "apenas_vincular_sem_conclusao" })
      return recusa("NADA_A_VINCULAR", "Nenhuma assinatura concluída a vincular nesta geração.")
    }
    let assinatura: AssinaturaProvedor
    let opId: string
    if (r.estado === "concluida") {
      // Concluída antes (clique anterior, conciliação do cron): a prova é a reconsulta, não a linha.
      opId = r.op.id
      if (!r.op.resultadoId) return recusa("COBRANCA_EM_REVISAO", "Assinatura do provedor sem identificação.")
      const c = await adaptador.consultarAssinatura(r.op.resultadoId)
      if (!c.ok) return resultadoIncerto("desconhecida")
      if (!c.valor || c.valor.removida) {
        await marcarOperacaoEmRevisao(db, opId, "assinatura_ausente_no_provedor")
        return recusa("COBRANCA_EM_REVISAO", "A assinatura registrada não foi encontrada no provedor. A equipe vai revisar.")
      }
      assinatura = c.valor
    } else {
      opId = r.op.id
      const a = await executarCriacao(db, r, {
        buscar: () => adaptador.buscarAssinaturasPorReferencia(ref),
        criar: () => adaptador.criarAssinaturaPix({ clienteId, valorCentavos: p.valorCentavos, primeiroVencimento: p.primeiroVencimento, descricao, referenciaExterna: ref }),
      })
      if (!a.ok) return resultadoIncerto(a.estado)
      assinatura = a.valor
    }
    if (assinatura.clienteId !== clienteId || assinatura.valorCentavos !== p.valorCentavos || (assinatura.referenciaExterna !== null && assinatura.referenciaExterna !== ref)) {
      // Não confere com o contrato: nunca vincular, e sai das provas de propriedade (revisão humana).
      await marcarOperacaoEmRevisao(db, opId, "assinatura_divergente_do_contrato")
      return recusa("COBRANCA_EM_REVISAO", "A assinatura encontrada no provedor não confere com o contrato. A equipe vai revisar.")
    }
    const assinaturaId = assinatura.id
    const vinculo = await vincularContrato(db, ctx, p, { clienteId, assinaturaId, metodo: "pix", adaptador, opId, geracao })
    if (!vinculo.ok) return vinculo
    const conciliacao = await conciliarOrganizacao(db, adaptador, ctx.organizationId, ATOR(ctx)).catch(() => null)
    return { ok: true, estado: vinculo.estado, conciliacao }
  }

  const r = await reservarOperacao(db, { organizationId: ctx.organizationId, tipo: "criar_checkout", chave: chaveContrato(ctx.organizationId, geracao), referenciaExterna: ref, provedor: adaptador.provedor, ambiente: adaptador.ambiente, workerId })
  if (r.estado === "ocupada") return recusa("EM_ANDAMENTO", "A contratação já está em andamento. Aguarde alguns segundos.")
  if (r.estado === "revisao") return recusa("COBRANCA_EM_REVISAO", "Há uma operação de cobrança em revisão pela equipe.")
  if (r.estado === "concluida") return { ok: true, estado: "checkout", checkoutUrl: String((r.op.resultado as { url?: string }).url ?? "") }
  const urls = {
    sucesso: `${pedido.urlBase}/dashboard/assinatura?checkout=concluido`,
    cancelado: `${pedido.urlBase}/dashboard/assinatura?checkout=cancelado`,
    expirado: `${pedido.urlBase}/dashboard/assinatura?checkout=expirado`,
  }
  // Checkout não tem busca por referência no contrato: incerto nunca recria (vai para revisão).
  // A URL é gravada JUNTO com a conclusão, sob a mesma cerca (nunca um UPDATE solto depois).
  const k = await executarCriacao(db, r, {
    buscar: async () => ({ ok: true, valor: [] }),
    criar: () => adaptador.criarCheckoutCartao({ clienteId, valorCentavos: p.valorCentavos, primeiroVencimento: p.primeiroVencimento, descricao, referenciaExterna: ref, urls }),
    resultado: (c) => ({ url: c.url }),
  })
  if (!k.ok) return resultadoIncerto(k.estado)
  const checkoutUrl = k.valor.url
  const vinculo = await vincularContrato(db, ctx, p, { clienteId, assinaturaId: null, metodo: "cartao", adaptador, opId: r.op.id, geracao })
  if (!vinculo.ok) return vinculo
  return { ok: true, estado: "checkout", checkoutUrl }
}

function resultadoIncerto(estado: string): Recusa {
  if (estado === "falhou") return recusa("PROVEDOR_RECUSOU", "O provedor de pagamento recusou a operação. Confira os dados e tente de novo.", 502)
  if (estado === "revisao") return recusa("COBRANCA_EM_REVISAO", "Não foi possível confirmar a operação no provedor. A equipe vai revisar antes de qualquer nova cobrança.", 409)
  return recusa("RESULTADO_DESCONHECIDO", "Não recebemos a confirmação do provedor. Nada será cobrado em duplicidade: verificaremos antes de tentar de novo.", 202)
}

/** Transação curta pós-provedor: vincula o contrato à assinatura com CAS + histórico + outbox. */
async function vincularContrato(
  db: Db,
  ctx: ContextoCobranca,
  p: Plano,
  v: { clienteId: string; assinaturaId: string | null; metodo: MetodoContratacao; adaptador: AdaptadorCobranca; opId: string; geracao: number },
): Promise<{ ok: true; estado: "contratada" | "ja_contratada" } | Recusa> {
  for (let tentativa = 1; tentativa <= 3; tentativa++) {
    try {
      return await db.$transaction(async (tx) => {
        const l = await travarAssinaturaCobranca(tx, ctx.organizationId)
        if (!l) return recusa("SEM_ASSINATURA", "A organização não tem assinatura.", 404)
        if (l.provedorSubscriptionId) {
          if (l.provedorSubscriptionId === v.assinaturaId) return { ok: true, estado: "ja_contratada" } as const
          // O efeito criado no provedor por ESTA operação ficaria sem dono: revisão humana.
          await marcarOperacaoEmRevisao(tx, v.opId, "outra_assinatura_vinculada")
          return recusa("COBRANCA_EM_REVISAO", "Outra assinatura já está vinculada. A equipe vai revisar.")
        }
        const s = (await lerSnapshot(tx, ctx.organizationId))!
        if (s.geracaoCobranca !== v.geracao) {
          // Outra contratação (outra modalidade) abriu nova geração enquanto esta falava com o provedor:
          // vincular agora deixaria duas recorrências. A desta operação vai para revisão.
          await marcarOperacaoEmRevisao(tx, v.opId, "geracao_superada")
          return recusa("COBRANCA_EM_REVISAO", "Outra contratação foi iniciada ao mesmo tempo. A equipe vai revisar antes de qualquer nova cobrança.")
        }
        const base = baseComercial(s)
        // O estado pode ter mudado entre a preparação e agora (ex.: teste venceu): recalcula o destino.
        const para = p.modo === "teste" && base !== "trialing" ? "pending_payment" : p.para
        const campos: CamposTransicao = {}
        if (p.graceEndsAt && para !== "pending_payment") campos.graceEndsAt = p.graceEndsAt
        if (para === "active") {
          campos.limitedSince = null
          campos.cancelAtPeriodEnd = false
        }
        const suspensa = s.status === "suspended"
        if (suspensa) {
          campos.statusAntesSuspensao = para
          delete campos.limitedSince
        } else campos.status = para
        await gravarTransicaoCobranca(
          tx,
          l,
          { para: suspensa ? "suspended" : para, campos, motivo: `${p.modo === "reativacao" ? "reativacao" : "contratacao"}_${v.metodo}${suspensa ? "_durante_suspensao" : ""}` },
          ATOR(ctx),
          null,
          [
            Prisma.sql`"provedor" = ${v.adaptador.provedor}`,
            Prisma.sql`"provedorAmbiente" = ${v.adaptador.ambiente}`,
            Prisma.sql`"provedorCustomerId" = ${v.clienteId}`,
            Prisma.sql`"provedorSubscriptionId" = ${v.assinaturaId}`,
            Prisma.sql`"metodoPagamento" = ${v.metodo}`,
            Prisma.sql`"precoContratadoCentavos" = ${p.valorCentavos}`,
          ],
        )
        const modelo: ModeloNotificacaoCobranca | null = p.modo === "reativacao" ? "cobranca_reativacao" : null
        if (modelo) {
          await enfileirarNotificacao(tx, {
            dedupeKey: `cobranca:${modelo}:${ctx.organizationId}:${v.assinaturaId ?? "checkout"}`,
            canal: "interno", modelo, destino: `organizacao:${ctx.organizationId}`, organizationId: ctx.organizationId,
            dados: { primeiroVencimento: p.primeiroVencimento },
          })
        }
        return { ok: true, estado: "contratada" } as const
      })
    } catch (e) {
      if (tentativa >= 3 || !(e instanceof Error) || e.message !== "CONFLITO_VERSAO") throw e
    }
  }
  return recusa("CONFLITO_VERSAO", "A assinatura mudou durante a operação. Recarregue.")
}

/**
 * Cancelar a renovação. Encerra a recorrência no provedor (cobranças pendentes são removidas lá; as
 * pagas ficam) e mantém o acesso até o fim do período pago. Nunca apaga dado nem desativa usuário.
 */
export async function cancelarRenovacao(
  db: Db,
  adaptador: AdaptadorCobranca,
  ctx: ContextoCobranca,
  /** Cron: só RETOMA o cancelamento já pedido (mesma chave, mesma assinatura); nunca inicia outro. */
  retomar?: { chave: string; assinaturaId: string },
): Promise<ResultadoContratacao> {
  const workerId = `cancelar-${randomUUID()}`
  type Preparo = Recusa | { ok: true; fim: Extract<ResultadoContratacao, { ok: true }> } | { ok: true; fim: null; s: Snapshot }
  const prep = await db.$transaction(async (tx): Promise<Preparo> => {
    const s = await lerSnapshot(tx, ctx.organizationId)
    if (!s) return recusa("SEM_ASSINATURA", "A organização não tem assinatura.", 404)
    if (baseComercial(s) === "canceled" && !s.provedorSubscriptionId) return { ok: true, fim: { ok: true, estado: "ja_cancelada" } }
    if (!s.provedorSubscriptionId) return recusa("NADA_A_CANCELAR", "Não há assinatura com renovação para cancelar.")
    if (s.provedor !== adaptador.provedor || s.provedorAmbiente !== adaptador.ambiente) return recusa("AMBIENTE_DIVERGENTE", "Esta assinatura pertence a outro ambiente de cobrança.")
    if (retomar && (retomar.assinaturaId !== s.provedorSubscriptionId || retomar.chave !== `cancelar:${ctx.organizationId}:${s.geracaoCobranca}`)) {
      return recusa("NADA_A_RETOMAR", "O cancelamento pendente não corresponde à assinatura vinculada.")
    }
    return { ok: true, fim: null, s }
  })
  if (!prep.ok) return prep
  if (prep.fim) return prep.fim
  const s = prep.s
  const assinaturaId = s.provedorSubscriptionId!
  const r = await reservarOperacao(db, {
    organizationId: ctx.organizationId, tipo: "cancelar_assinatura", chave: `cancelar:${ctx.organizationId}:${s.geracaoCobranca}`,
    referenciaExterna: assinaturaId, provedor: adaptador.provedor, ambiente: adaptador.ambiente, workerId,
  })
  if (r.estado === "ocupada") return recusa("EM_ANDAMENTO", "O cancelamento já está em andamento.")
  if (r.estado === "revisao") return recusa("COBRANCA_EM_REVISAO", "O cancelamento está em revisão pela equipe.")
  if (r.estado === "reservada") {
    let c = await adaptador.cancelarAssinatura(assinaturaId)
    if (!c.ok && c.tipo === "desconhecido") {
      // Resultado incerto: reconsulta antes de concluir (cancelar é idempotente no provedor).
      const a = await adaptador.consultarAssinatura(assinaturaId)
      c = a.ok && (a.valor === null || a.valor.removida) ? { ok: true, valor: { removida: true } } : c
    }
    if (!c.ok) {
      // Retomada sem prova conta conciliação; esgotou → revisão (visível à equipe, nunca fica órfã).
      const estado = c.tipo !== "desconhecido" ? "falhou" : r.op.incerta && r.op.conciliacoes + 1 >= MAX_CONCILIACOES ? "revisao" : "desconhecida"
      await concluirOperacao(db, r.op, workerId, { status: estado, erro: `cancelar:${c.codigo}`, conciliou: r.op.incerta && c.tipo === "desconhecido" })
      return estado === "falhou" ? recusa("PROVEDOR_RECUSOU", "O provedor recusou o cancelamento. Tente de novo.", 502) : resultadoIncerto(estado)
    }
    if (!(await concluirOperacao(db, r.op, workerId, { status: "concluida", resultadoId: assinaturaId }))) return recusa("EM_ANDAMENTO", "O cancelamento já está em andamento.")
  }
  for (let tentativa = 1; tentativa <= 3; tentativa++) {
    try {
      await db.$transaction(async (tx) => {
        const l = await travarAssinaturaCobranca(tx, ctx.organizationId)
        const atual = l ? (await lerSnapshot(tx, ctx.organizationId))! : null
        if (!l || !atual || atual.provedorSubscriptionId !== assinaturaId) return
        const base = baseComercial(atual)
        // Nunca pago (sem período) → teste vigente ou teste vencido; já houve período pago → cancelada.
        const testeVigente = atual.trialEndsAt !== null && atual.trialEndsAt.getTime() > atual.agora.getTime()
        const para = atual.currentPeriodEnd === null ? (base === "trialing" && testeVigente ? "trialing" : "trial_expired") : "canceled"
        const campos: CamposTransicao = {}
        const suspensa = atual.status === "suspended"
        if (suspensa) campos.statusAntesSuspensao = para
        else campos.status = para
        await gravarTransicaoCobranca(tx, l, { para: suspensa ? "suspended" : para, campos, motivo: "cancelamento_renovacao" }, ATOR(ctx), null, [
          Prisma.sql`"provedorSubscriptionId" = NULL`,
          Prisma.sql`"metodoPagamento" = NULL`,
          Prisma.sql`"geracaoCobranca" = "geracaoCobranca" + 1`,
          Prisma.sql`"graceEndsAt" = NULL`,
          ...(para === "canceled" ? [Prisma.sql`"canceledAt" = now()`, Prisma.sql`"cancelAtPeriodEnd" = true`] : []),
        ])
        await enfileirarNotificacao(tx, {
          dedupeKey: `cobranca:cobranca_cancelamento:${ctx.organizationId}:${assinaturaId}`,
          canal: "interno", modelo: "cobranca_cancelamento", destino: `organizacao:${ctx.organizationId}`, organizationId: ctx.organizationId,
          dados: { acessoAte: atual.currentPeriodEnd?.toISOString() ?? null },
        })
      })
      return { ok: true, estado: "cancelada" }
    } catch (e) {
      if (tentativa >= 3 || !(e instanceof Error) || e.message !== "CONFLITO_VERSAO") throw e
    }
  }
  return recusa("CONFLITO_VERSAO", "A assinatura mudou durante a operação. Recarregue.")
}
