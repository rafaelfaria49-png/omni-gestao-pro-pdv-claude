/**
 * Cadastro rápido de aparelho durante a venda (`sales.quickDeviceRegistration` ·
 * OMNI-COMMERCIAL-ENTERPRISE-EVOLUTION-001).
 *
 * UMA transação: valida a unidade (IMEI/série OBRIGATÓRIO — unidade vendida nunca fica com
 * identificação pendente) → cria a unidade da LOJA (`cadastro_manual`, `aguardando_conferencia`)
 * → registra a conferência manual de restrição → (opcional) perfil comercial do custo →
 * libera para venda (segregação: só quem tem `alterarStatus`) → reserva para ESTA venda (token, 30 min).
 *
 * Idempotência: `operationId` do cliente vira a `idempotencyKey` do evento de criação
 * (`cadastro-rapido:{operationId}`). Repetir = mesma unidade (reserva renovada); mesma chave com
 * outro conteúdo = 409. Nunca cria segunda unidade.
 *
 * Venda abandonada: a unidade é mercadoria física que JÁ está na loja → ao vencer/cancelar a
 * reserva ela fica como estoque `disponivel` (uma única entrada no saldo, criada na liberação).
 */
import { randomUUID } from "node:crypto"
import type { Prisma, AparelhoFisico } from "@/generated/prisma"
import { prisma } from "@/lib/prisma"
import {
  AparelhoFailError, aparelhoDto, criarUnidadeTx, eventoTx, fail, liberarTx, lockUnitTx, parseAparelhoInput, runAparelhoTx, transicionarTx,
  type AparelhoCtx, type AparelhoInput, type Fail,
} from "@/lib/aparelhos/service"
import { getPoliticaTx } from "@/lib/aparelhos/policy"
import { sha256Json } from "@/lib/aparelhos/sale-hook-shared"
import { comercialInstalado } from "./instalacao"
import { JUSTIFICATIVA_CUSTO_ZERO_MIN, isCustoStatus, type CustoStatus } from "./custos/contracts"

type Db = typeof prisma

export const CADASTRO_RAPIDO_RESERVA_MINUTOS = 30
/** Destino da unidade se a venda for abandonada (reserva vencida ou cancelada). */
export const DESTINO_SE_ABANDONAR = "estoque_disponivel" as const

const OPERATION_ID = /^[A-Za-z0-9_-]{8,100}$/
const TOKEN = /^[A-Za-z0-9_-]{8,128}$/
const JUSTIFICATIVA_MIN = 10
const str = (v: unknown, max = 200) => (typeof v === "string" ? v.trim().slice(0, max) : "")

function stop(status: number, code: string, message: string, field?: string): never {
  throw new AparelhoFailError(fail(status, code, message, field))
}

export type CadastroRapidoInput = {
  operationId: string
  /** Token da reserva gerado pelo cliente (uma vez por formulário); null = o servidor gera. */
  reservaToken: string | null
  aparelho: AparelhoInput
  conferencia: { resultado: "sem_restricao"; fonte: string; observacao: string } | null
  /** null = não informado (perfil comercial não é escrito para o custo). */
  custoStatus: CustoStatus | null
  custoJustificativa: string
  preexistente: boolean
}

export function chaveCadastroRapido(operationId: string): string {
  return `cadastro-rapido:${operationId}`
}

/** Validação pura (sem I/O). Identificador SEMPRE obrigatório: `identificacaoPendente` é ignorado aqui. */
export function parseCadastroRapidoInput(raw: unknown): { ok: true; input: CadastroRapidoInput } | Fail {
  const r = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>
  const operationId = str(r.operationId, 100)
  if (!OPERATION_ID.test(operationId)) return fail(400, "OPERACAO_INVALIDA", "operationId inválido (8–100 caracteres A-Z, 0-9, _ ou -).", "operationId")
  const tokenRaw = str(r.reservaToken, 128)
  if (tokenRaw && !TOKEN.test(tokenRaw)) return fail(400, "VALIDACAO", "Token de reserva inválido.", "reservaToken")

  const aparelhoRaw = r.aparelho && typeof r.aparelho === "object" && !Array.isArray(r.aparelho) ? (r.aparelho as Record<string, unknown>) : null
  if (!aparelhoRaw) return fail(400, "VALIDACAO", "Dados do aparelho inválidos.")
  // Unidade que está sendo vendida nunca fica com IMEI/série pendente; fotos e despesas ficam para o prontuário.
  const parsed = parseAparelhoInput({ ...aparelhoRaw, identificacaoPendente: false, fotos: [], despesas: 0 }, { exigeIdentificador: true })
  if (!parsed.ok) return parsed
  const aparelho = parsed.input
  if (!(aparelho.precoVenda > 0)) return fail(400, "PRECO_OBRIGATORIO", "Informe o preço de venda.", "precoVenda")

  let conferencia: CadastroRapidoInput["conferencia"] = null
  if (r.conferencia !== undefined && r.conferencia !== null) {
    const c = (typeof r.conferencia === "object" && !Array.isArray(r.conferencia) ? r.conferencia : {}) as Record<string, unknown>
    if (c.resultado === "restricao_conhecida") {
      return fail(409, "RESTRICAO_CONHECIDA", "Aparelho com restrição não pode ser vendido. Registre-o pelo Cadastros HUB → Aparelhos para bloqueá-lo.", "conferencia.resultado")
    }
    if (c.resultado !== "sem_restricao") return fail(400, "VALIDACAO", "Informe o resultado da conferência de restrição.", "conferencia.resultado")
    const fonte = str(c.fonte, 120)
    if (!fonte) return fail(400, "VALIDACAO", "Informe a fonte consultada (ex.: consulta manual no portal oficial).", "conferencia.fonte")
    conferencia = { resultado: "sem_restricao", fonte, observacao: str(c.observacao, 300) }
  }

  let custoStatus: CustoStatus | null = null
  if (r.custoStatus !== undefined && r.custoStatus !== null && r.custoStatus !== "") {
    if (!isCustoStatus(r.custoStatus)) return fail(400, "CUSTO_STATUS_INVALIDO", "Situação do custo inválida.", "custoStatus")
    custoStatus = r.custoStatus
  }
  const custoJustificativa = str(r.custoJustificativa, 500)
  const custo = aparelho.custoAquisicao
  if (custoStatus === "desconhecido") {
    if (custo !== 0) return fail(400, "VALOR_COM_CUSTO_DESCONHECIDO", "Custo desconhecido não leva valor (desconhecido não é zero).", "custoAquisicao")
    if (custoJustificativa.length < JUSTIFICATIVA_MIN) return fail(400, "JUSTIFICATIVA_OBRIGATORIA", "Explique por que o custo de aquisição é desconhecido (mínimo 10 caracteres).", "custoJustificativa")
  } else if (custoStatus === "estimado") {
    if (!(custo > 0)) return fail(400, "VALOR_OBRIGATORIO", "Informe o custo estimado.", "custoAquisicao")
    if (custoJustificativa.length < JUSTIFICATIVA_MIN) return fail(400, "JUSTIFICATIVA_OBRIGATORIA", "Explique como o custo foi estimado (mínimo 10 caracteres).", "custoJustificativa")
  } else if (custoStatus === "conhecido" && custo === 0 && custoJustificativa.length < JUSTIFICATIVA_CUSTO_ZERO_MIN) {
    return fail(400, "JUSTIFICATIVA_OBRIGATORIA", "Custo zero exige justificativa (ex.: doação, troca em garantia). Se não sabe o custo, marque como desconhecido.", "custoJustificativa")
  }
  if (r.preexistente !== undefined && typeof r.preexistente !== "boolean") return fail(400, "CAMPO_INVALIDO", "preexistente deve ser verdadeiro ou falso.", "preexistente")

  return {
    ok: true,
    input: { operationId, reservaToken: tokenRaw || null, aparelho, conferencia, custoStatus, custoJustificativa, preexistente: r.preexistente === true },
  }
}

/** Impressão digital do conteúdo da operação: mesma chave + outro conteúdo = 409. Não inclui o token da reserva. */
export function hashCadastroRapido(storeId: string, i: CadastroRapidoInput): string {
  const a = i.aparelho
  return sha256Json(["cadastro-rapido", storeId, i.operationId, {
    marca: a.marca, modelo: a.modelo, variante: a.variante, armazenamento: a.armazenamento, memoriaRam: a.memoriaRam, cor: a.cor,
    condicao: a.condicao, imei1: a.imei1, imei2: a.imei2, serial: a.serial, ean: a.ean,
    custoAquisicao: a.custoAquisicao, precoSugerido: a.precoSugerido, precoVenda: a.precoVenda, garantiaContratualDias: a.garantiaContratualDias,
    acessorios: a.acessorios, estadoFisico: a.estadoFisico, checklist: a.checklist, bateriaSaude: a.bateriaSaude, bateriaFonte: a.bateriaFonte,
    observacoes: a.observacoes,
  }, i.conferencia, i.custoStatus, i.custoJustificativa, i.preexistente])
}

/** Reserva desta venda dentro da transação (mesma regra de `reservarAparelho`). */
async function reservarParaVendaTx(tx: Prisma.TransactionClient, ctx: AparelhoCtx, unit: AparelhoFisico, token: string): Promise<AparelhoFisico> {
  const now = Date.now()
  const ate = new Date(now + CADASTRO_RAPIDO_RESERVA_MINUTOS * 60_000)
  if (unit.status === "reservado" && unit.reservaToken === token) {
    return tx.aparelhoFisico.update({ where: { id: unit.id }, data: { reservadoAte: ate } })
  }
  if (unit.status === "reservado" && unit.reservadoAte && unit.reservadoAte.getTime() > now) {
    stop(409, "APARELHO_RESERVADO", `Aparelho reservado por ${unit.reservadoPor || "outro atendimento"} até ${unit.reservadoAte.toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo" })}.`)
  }
  if (unit.status === "reservado") {
    const u = await tx.aparelhoFisico.update({ where: { id: unit.id }, data: { reservaToken: token, reservadoAte: ate, reservadoPor: ctx.actorLabel, version: { increment: 1 } } })
    await eventoTx(tx, ctx, unit.id, "reserva", "reservado", "reservado", { expirada: true, minutos: CADASTRO_RAPIDO_RESERVA_MINUTOS, cadastroRapido: true })
    return u
  }
  if (unit.status !== "disponivel") {
    stop(409, unit.status === "vendido" ? "APARELHO_JA_VENDIDO" : "APARELHO_INDISPONIVEL",
      unit.status === "vendido" ? "Este aparelho já foi vendido." : "Aparelho indisponível para reserva.")
  }
  return transicionarTx(tx, ctx, unit, "reservado", "reserva", { minutos: CADASTRO_RAPIDO_RESERVA_MINUTOS, cadastroRapido: true },
    { reservaToken: token, reservadoAte: ate, reservadoPor: ctx.actorLabel })
}

function resposta(unit: AparelhoFisico, ctx: AparelhoCtx, replay: boolean) {
  return {
    ok: true as const,
    replay,
    aparelho: aparelhoDto(unit, ctx.perms),
    produtoId: unit.produtoId,
    reservaToken: unit.reservaToken as string,
    reservadoAte: unit.reservadoAte,
    destinoSeAbandonar: DESTINO_SE_ABANDONAR,
  }
}

export type CadastroRapidoOpts = { implantacaoAtiva: boolean }

export async function cadastrarEVenderAgora(ctx: AparelhoCtx, raw: unknown, opts: CadastroRapidoOpts, db: Db = prisma) {
  if (!ctx.perms.cadastrar) return fail(403, "SEM_PERMISSAO", "Sem permissão para cadastrar aparelhos.")
  // Segregação de funções: quem cadastra sozinho não libera a própria unidade para venda.
  if (!ctx.perms.alterarStatus) {
    return fail(403, "SEGREGACAO_FUNCOES", "Somente gerente ou proprietário cadastra e libera um aparelho para venda na mesma operação. Peça a um gerente para concluir, ou cadastre no Cadastros HUB → Aparelhos e solicite a liberação.")
  }
  if (!ctx.perms.reservar) return fail(403, "SEM_PERMISSAO", "Sem permissão para reservar aparelhos.")
  const parsed = parseCadastroRapidoInput(raw)
  if (!parsed.ok) return parsed
  const input = parsed.input
  if ((input.custoStatus !== null || input.aparelho.custoAquisicao > 0) && !ctx.perms.definirCusto) {
    return fail(403, "SEM_PERMISSAO_CUSTO", "Sem permissão para definir custo.")
  }
  if (input.preexistente && !opts.implantacaoAtiva) {
    return fail(409, "IMPLANTACAO_DESLIGADA", "Ative o modo de implantação para registrar mercadoria anterior ao sistema.", "preexistente")
  }
  const hash = hashCadastroRapido(ctx.storeId, input)
  const key = chaveCadastroRapido(input.operationId)

  return runAparelhoTx(async (tx) => {
    // Clique duplo / nova tentativa simultânea: serializa pela chave; a segunda vê o evento da primeira.
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`cadastro-rapido:${ctx.storeId}:${input.operationId}`}))::text AS lock`
    const anterior = await tx.aparelhoEvento.findUnique({ where: { storeId_idempotencyKey: { storeId: ctx.storeId, idempotencyKey: key } } })
    if (anterior) {
      const h = ((anterior.dados ?? {}) as { cadastroRapido?: { payloadHash?: unknown } }).cadastroRapido?.payloadHash
      if (h !== hash) stop(409, "OPERACAO_REUTILIZADA", "Esta operação já foi registrada com outro conteúdo. Recarregue o formulário.")
      const unit = await lockUnitTx(tx, ctx.storeId, anterior.aparelhoId)
      const reservaValida = unit.status === "reservado" && !!unit.reservadoAte && unit.reservadoAte.getTime() > Date.now()
      const token = input.reservaToken ?? (reservaValida && unit.reservaToken ? unit.reservaToken : randomUUID())
      return resposta(await reservarParaVendaTx(tx, ctx, unit, token), ctx, true)
    }

    const politica = await getPoliticaTx(tx, ctx.storeId)
    if (politica.liberacaoExigeConferencia && input.aparelho.condicao !== "novo_lacrado" && !input.conferencia) {
      stop(409, "CONFERENCIA_PENDENTE", "A loja exige a conferência de restrição do IMEI antes da venda. Consulte o portal oficial (Consulta Aparelho Impedido) e informe o resultado e a fonte consultada.", "conferencia")
    }

    let unit = await criarUnidadeTx(tx, ctx, input.aparelho, { origem: "cadastro_manual", propriedade: "loja", status: "aguardando_conferencia" })
    // A chave da operação fica no PRÓPRIO evento de criação (mesma transação; ninguém o viu ainda).
    const criacao = await tx.aparelhoEvento.findFirstOrThrow({ where: { storeId: ctx.storeId, aparelhoId: unit.id, tipo: "cadastro" }, select: { id: true, dados: true } })
    await tx.aparelhoEvento.update({
      where: { id: criacao.id },
      data: {
        idempotencyKey: key,
        dados: { ...((criacao.dados ?? {}) as Record<string, unknown>), cadastroRapido: { operationId: input.operationId, payloadHash: hash, destinoSeAbandonar: DESTINO_SE_ABANDONAR } } as Prisma.InputJsonValue,
      },
    })

    if (input.conferencia) {
      unit = await tx.aparelhoFisico.update({
        where: { id: unit.id },
        data: {
          restricaoStatus: "conferido_sem_restricao",
          restricaoFonte: input.conferencia.fonte,
          restricaoConferidaEm: new Date(),
          restricaoConferidaPor: ctx.actorLabel,
          version: { increment: 1 },
        },
      })
      await eventoTx(tx, ctx, unit.id, "conferencia_restricao", unit.status, unit.status, {
        resultado: "sem_restricao", fonte: input.conferencia.fonte, observacao: input.conferencia.observacao, manual: true, cadastroRapido: true,
      })
    }

    // Perfil comercial (mesmas regras de `atualizarPerfil`): só quando há o que registrar e a migration existe.
    if ((input.custoStatus !== null || input.preexistente) && (await comercialInstalado(tx))) {
      const data: Partial<Prisma.ComercialPerfilUnidadeUncheckedCreateInput> = {
        ...(input.custoStatus !== null ? { custoAquisicaoStatus: input.custoStatus, custoAquisicaoJustificativa: input.custoJustificativa } : {}),
        ...(input.preexistente ? { preexistente: true } : {}),
      }
      await tx.comercialPerfilUnidade.create({ data: { storeId: ctx.storeId, aparelhoId: unit.id, updatedBy: ctx.actorLabel, ...data } })
      await eventoTx(tx, ctx, unit.id, "prontuario_atualizado", unit.status, unit.status, { campos: Object.keys(data), cadastroRapido: true })
    }

    unit = await liberarTx(tx, ctx, unit)
    unit = await reservarParaVendaTx(tx, ctx, unit, input.reservaToken ?? randomUUID())
    return resposta(unit, ctx, false)
  }, db)
}
