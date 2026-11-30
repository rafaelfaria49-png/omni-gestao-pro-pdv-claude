/**
 * Cadastro rápido de aparelho durante a venda (`sales.quickDeviceRegistration` ·
 * OMNI-COMMERCIAL-ENTERPRISE-EVOLUTION-001).
 *
 * A unidade nasce identificada, fora do saldo, com reserva privada para concluir a venda.
 * Expiração e fechamento do terminal deixam a unidade pendente. A venda ou a liberação
 * explícita faz a entrada pelo motor canônico, e cada decisão acrescenta seu evento.
 */
import { randomUUID } from "node:crypto"
import type { Prisma, AparelhoFisico } from "@/generated/prisma"
import { prisma } from "@/lib/prisma"
import {
  AparelhoFailError, aparelhoDto, criarUnidadeTx, eventoTx, fail, liberarTx, lockUnitTx, parseAparelhoInput, runAparelhoTx, transicionarTx, validarLiberacaoTx,
  type AparelhoCtx, type AparelhoInput, type Fail,
} from "@/lib/aparelhos/service"
import { getPoliticaTx } from "@/lib/aparelhos/policy"
import { sha256Json } from "@/lib/aparelhos/sale-hook-shared"
import { comercialInstalado } from "./instalacao"
import { JUSTIFICATIVA_CUSTO_ZERO_MIN, isCustoStatus, type CustoStatus } from "./custos/contracts"
import { DESTINO_SE_ABANDONAR, DESTINOS_CADASTRO_RAPIDO, temReservaCadastroRapido, type DestinoCadastroRapido } from "./cadastro-rapido-contract"

type Db = typeof prisma

export const CADASTRO_RAPIDO_RESERVA_MINUTOS = 30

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
  const operationId = typeof r.operationId === "string" ? r.operationId.trim() : ""
  if (!OPERATION_ID.test(operationId)) return fail(400, "OPERACAO_INVALIDA", "operationId inválido (8–100 caracteres A-Z, 0-9, _ ou -).", "operationId")
  const tokenRaw = typeof r.reservaToken === "string" ? r.reservaToken.trim() : ""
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
export function hashCadastroRapido(storeId: string, i: CadastroRapidoInput, formatoLegado = false): string {
  const a = i.aparelho
  return sha256Json(["cadastro-rapido", storeId, i.operationId, {
    ...(!formatoLegado && a.produtoId ? { produtoId: a.produtoId } : {}),
    marca: a.marca, modelo: a.modelo, variante: a.variante, armazenamento: a.armazenamento, memoriaRam: a.memoriaRam, cor: a.cor,
    condicao: a.condicao, imei1: a.imei1, imei2: a.imei2, serial: a.serial, ean: a.ean,
    custoAquisicao: a.custoAquisicao, precoSugerido: a.precoSugerido, precoVenda: a.precoVenda, garantiaContratualDias: a.garantiaContratualDias,
    acessorios: a.acessorios, estadoFisico: a.estadoFisico, checklist: a.checklist, bateriaSaude: a.bateriaSaude, bateriaFonte: a.bateriaFonte,
    observacoes: a.observacoes,
  }, i.conferencia, i.custoStatus, i.custoJustificativa, i.preexistente])
}

function dadosCadastroRapido(dados: unknown) {
  return (dados as { cadastroRapido?: { payloadHash?: string; reservaHash?: string; destinoSeAbandonar?: string } } | null)?.cadastroRapido
}

function resposta(unit: AparelhoFisico, ctx: AparelhoCtx, input: CadastroRapidoInput, replay: boolean) {
  return {
    ok: true as const,
    replay,
    aparelho: aparelhoDto(unit, ctx.perms),
    produtoId: unit.produtoId,
    reservaToken: unit.reservaToken as string,
    reservadoAte: unit.reservadoAte,
    operationId: input.operationId,
    destinoSeAbandonar: temReservaCadastroRapido(unit) ? DESTINO_SE_ABANDONAR : "estoque_disponivel" as const,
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
      const registro = dadosCadastroRapido(anterior.dados)
      const hashEsperado = registro?.destinoSeAbandonar === "estoque_disponivel" ? hashCadastroRapido(ctx.storeId, input, true) : hash
      if (registro?.payloadHash !== hashEsperado) stop(409, "OPERACAO_REUTILIZADA", "Esta operação já foi registrada com outro conteúdo. Recarregue o formulário.")
      const unit = await lockUnitTx(tx, ctx.storeId, anterior.aparelhoId)
      if (unit.status === "vendido") stop(409, "APARELHO_JA_VENDIDO", "Este aparelho já foi vendido.")
      if (unit.createdBy !== ctx.actorId) {
        stop(409, "APARELHO_RESERVADO", "Este cadastro pertence a outro atendimento.")
      }
      if ((!temReservaCadastroRapido(unit) && unit.status !== "reservado") || !unit.reservaToken) {
        stop(409, "CADASTRO_RAPIDO_ENCERRADO", "Este cadastro saiu do atendimento. Consulte a unidade em Cadastros HUB → Aparelhos.")
      }
      if (input.reservaToken && input.reservaToken !== unit.reservaToken) stop(409, "APARELHO_RESERVADO", "Este cadastro pertence a outro atendimento.")
      if (!unit.reservadoAte || unit.reservadoAte.getTime() <= Date.now()) {
        stop(409, "CADASTRO_RAPIDO_EXPIRADO", "O prazo do atendimento terminou. Consulte a unidade em Cadastros HUB → Aparelhos.")
      }
      return resposta(unit, ctx, input, true)
    }

    const politica = await getPoliticaTx(tx, ctx.storeId)
    if (politica.liberacaoExigeConferencia && input.aparelho.condicao !== "novo_lacrado" && !input.conferencia) {
      stop(409, "CONFERENCIA_PENDENTE", "A loja exige a conferência de restrição do IMEI antes da venda. Consulte o portal oficial (Consulta Aparelho Impedido) e informe o resultado e a fonte consultada.", "conferencia")
    }

    let unit = await criarUnidadeTx(tx, ctx, input.aparelho, { origem: "cadastro_manual", propriedade: "loja", status: "aguardando_conferencia" })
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

    // Valida as mesmas condições da liberação, mas ainda não registra entrada de estoque.
    await validarLiberacaoTx(tx, ctx, unit)
    const token = input.reservaToken ?? randomUUID()
    unit = await tx.aparelhoFisico.update({
      where: { id: unit.id },
      data: { reservaToken: token, reservadoAte: new Date(Date.now() + CADASTRO_RAPIDO_RESERVA_MINUTOS * 60_000), reservadoPor: ctx.actorLabel },
    })
    // O hash da reserva permite confirmar a mesma decisão após limpar o token da unidade.
    await eventoTx(tx, ctx, unit.id, "cadastro_rapido", unit.status, unit.status,
      { cadastroRapido: { operationId: input.operationId, payloadHash: hash, reservaHash: sha256Json(token), destinoSeAbandonar: DESTINO_SE_ABANDONAR } },
      { idempotencyKey: key })
    return resposta(unit, ctx, input, false)
  }, db)
}

export async function decidirDestinoCadastroRapido(ctx: AparelhoCtx, raw: unknown, db: Db = prisma) {
  if (!ctx.perms.cadastrar || !ctx.perms.alterarStatus || !ctx.perms.reservar) {
    return fail(403, "SEM_PERMISSAO", "Somente gerente ou proprietário pode decidir o destino do cadastro rápido.")
  }
  const r = (raw ?? {}) as Record<string, unknown>
  const operationId = typeof r.operationId === "string" ? r.operationId.trim() : ""
  const token = typeof r.reservaToken === "string" ? r.reservaToken.trim() : ""
  const aparelhoId = str(r.aparelhoId, 64)
  const destino = r.destino as DestinoCadastroRapido
  if (!OPERATION_ID.test(operationId) || !TOKEN.test(token) || !aparelhoId || !DESTINOS_CADASTRO_RAPIDO.includes(destino)) {
    return fail(400, "VALIDACAO", "Identifique o cadastro, a reserva e a decisão.")
  }
  return runAparelhoTx(async (tx) => {
    const cadastro = await tx.aparelhoEvento.findUnique({
      where: { storeId_idempotencyKey: { storeId: ctx.storeId, idempotencyKey: chaveCadastroRapido(operationId) } },
    })
    if (!cadastro || cadastro.aparelhoId !== aparelhoId) stop(404, "NAO_ENCONTRADO", "Cadastro rápido não encontrado nesta loja.")
    const unit = await lockUnitTx(tx, ctx.storeId, cadastro.aparelhoId)
    if (unit.createdBy !== ctx.actorId || dadosCadastroRapido(cadastro.dados)?.reservaHash !== sha256Json(token)) {
      stop(403, "RESERVA_DE_OUTRO", "Este cadastro pertence a outro atendimento.")
    }
    const key = `cadastro-rapido-destino:${operationId}`
    const anterior = await tx.aparelhoEvento.findUnique({ where: { storeId_idempotencyKey: { storeId: ctx.storeId, idempotencyKey: key } } })
    if (anterior) {
      if ((anterior.dados as { destino?: unknown })?.destino !== destino) stop(409, "CADASTRO_RAPIDO_ENCERRADO", "O destino deste cadastro já foi decidido. Consulte a unidade em Cadastros HUB → Aparelhos.")
      return { ok: true as const, replay: true, destino }
    }
    if (!temReservaCadastroRapido(unit) || unit.reservaToken !== token) {
      stop(409, "CADASTRO_RAPIDO_ENCERRADO", "Este cadastro saiu do atendimento. Consulte a unidade em Cadastros HUB → Aparelhos.")
    }
    let atual: AparelhoFisico
    if (destino === "estoque") {
      atual = await liberarTx(tx, ctx, unit, { origem: "cadastro_rapido", operationId })
    } else if (destino === "cancelar") {
      atual = await transicionarTx(tx, ctx, unit, "baixado", "status", { motivo: "Cadastro rápido cancelado no abandono da venda" })
    } else {
      atual = await tx.aparelhoFisico.update({
        where: { id: unit.id },
        data: { reservaToken: null, reservadoAte: null, reservadoPor: null, version: { increment: 1 } },
      })
    }
    await eventoTx(tx, ctx, unit.id, "cadastro_rapido_destino", unit.status, atual.status, { destino, operationId }, { idempotencyKey: key })
    return { ok: true as const, replay: false, destino }
  }, db)
}
