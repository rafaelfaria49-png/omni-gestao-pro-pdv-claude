import "server-only"

import type { Prisma } from "@/generated/prisma"
import type { FinanceiroContextoAutorizado } from "@/lib/gastos/types"
import { prisma } from "@/lib/prisma"
import type { ConversaWebSnapshot } from "@/lib/gestor-money/conversation"
import { diaCivil } from "../datas"
import { resumo } from "../motor"
import type { EstadoConversa, RepositorioConversa, RespostaAssistente } from "../tipos"
import { cartaoConfirmacao } from "./cartao"
import { ROTULO_TURNO } from "./rotulos"

const LIMITE_HISTORICO = 40

export type TurnoWebPersistido = {
  id: string
  entrada: string
  resposta: RespostaAssistente
}

type ConversaPersistida = {
  estado: EstadoConversa
  versaoEstado: number
  historico: TurnoWebPersistido[]
}

function origemDoTurno(entrada: string): ConversaWebSnapshot["historico"][number]["origem"] {
  if (entrada === ROTULO_TURNO.audio) return "audio"
  if (entrada === ROTULO_TURNO.documento) return "documento"
  return entrada === ROTULO_TURNO.confirmar ? "acao" : "texto"
}

export function snapshotConversa(
  historico: TurnoWebPersistido[],
  estado: EstadoConversa | null
): ConversaWebSnapshot {
  const r = estado?.rascunho
  const situacao = r?.estado
  const hoje = diaCivil(new Date())
  const aberta = r?.estado === "AGUARDANDO_CONFIRMACAO" && Date.parse(r.expiraEm) > Date.now() ? r : null
  return {
    historico: historico.map(turno => {
      const base = { id: turno.id, entrada: turno.entrada, origem: origemDoTurno(turno.entrada) }
      const cartao = aberta && turno.resposta.respostaId === aberta.confirmacaoMensagemId ? cartaoConfirmacao(aberta, hoje) : undefined
      // Proposta encerrada: fica o resumo; a pergunta já não espera resposta.
      if (!aberta || !cartao) return { ...base, resposta: turno.resposta.mensagens.filter(m => m !== "Confirma?") }
      const noCartao = new Set([...resumo(aberta, hoje), aberta.avisoDuplicidade, "Confirma?"])
      return { ...base, cartao, resposta: turno.resposta.mensagens.filter(m => !noCartao.has(m)) }
    }),
    rascunho: r && (
      situacao === "EM_EXECUCAO" || situacao === "INCERTO" ||
      ((situacao === "COLETANDO" || situacao === "AGUARDANDO_CONFIRMACAO") && Date.parse(r.expiraEm) > Date.now())
    ) ? {
      estado: situacao,
      valorCentavos: r.dados.valorCentavos ?? null,
      ...(r.estado === "AGUARDANDO_CONFIRMACAO" && r.confirmacaoToken && r.confirmacaoMensagemId &&
        historico.some(turno => turno.resposta.respostaId === r.confirmacaoMensagemId)
        ? { confirmacao: { token: r.confirmacaoToken, respondendoA: r.confirmacaoMensagemId } }
        : {}),
    } : null,
  }
}

/** Estado privado por usuário e perfil. O contexto vem da fronteira autenticada em cada requisição. */
export function repositorioConversaWebPg(ctx: FinanceiroContextoAutorizado, entrada: string) {
  const { userId, perfilId } = ctx
  function noEscopo<T>(executar: (tx: Prisma.TransactionClient) => Promise<T>) {
    return prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT set_config('app.gm_web_user', ${userId}, true),
        set_config('app.gm_web_perfil', ${perfilId}, true)`
      return executar(tx)
    })
  }

  async function ler(tx: Prisma.TransactionClient) {
    const [row] = await tx.$queryRaw<ConversaPersistida[]>`
      SELECT "estado", "versaoEstado", "historico" FROM "gm_assist_web_conversas"
      WHERE "userId" = ${userId} AND "perfilId" = ${perfilId}`
    return row ?? null
  }

  function acrescentar(tx: Prisma.TransactionClient, turno: TurnoWebPersistido) {
    const novo = JSON.stringify([turno])
    return tx.$executeRaw`
        UPDATE "gm_assist_web_conversas" AS conversa SET "historico" = (
          SELECT jsonb_agg(item ORDER BY pos) FROM (
            SELECT item, pos FROM jsonb_array_elements(conversa."historico" || ${novo}::jsonb)
              WITH ORDINALITY AS turnos(item, pos) ORDER BY pos DESC LIMIT ${LIMITE_HISTORICO}
          ) AS recentes
        )
        WHERE "userId" = ${userId} AND "perfilId" = ${perfilId}
          AND NOT conversa."historico" @> ${JSON.stringify([{ id: turno.id }])}::jsonb`
  }

  function salvar(estado: EstadoConversa, versaoAnterior: number, turno?: TurnoWebPersistido) {
    const json = JSON.stringify(estado)
    return noEscopo(async tx => {
      const escritos = versaoAnterior === 0
        ? await tx.$executeRaw`
          INSERT INTO "gm_assist_web_conversas" ("userId", "perfilId", "estado", "versaoEstado")
          VALUES (${userId}, ${perfilId}, ${json}::jsonb, ${estado.versaoEstado})
          ON CONFLICT ("userId", "perfilId") DO NOTHING`
        : await tx.$executeRaw`
          UPDATE "gm_assist_web_conversas" SET "estado" = ${json}::jsonb, "versaoEstado" = ${estado.versaoEstado}
          WHERE "userId" = ${userId} AND "perfilId" = ${perfilId} AND "versaoEstado" = ${versaoAnterior}
            AND NOT "historico" @> ${JSON.stringify([{ id: turno?.id ?? "" }])}::jsonb`
      if (escritos === 1 && turno) await acrescentar(tx, turno)
      return escritos === 1
    })
  }

  const repositorio: RepositorioConversa = {
    async carregar() {
      const row = await noEscopo(ler)
      return row ? { ...row.estado, versaoEstado: row.versaoEstado } : null
    },
    salvar: (_chave, estado, versaoAnterior) => salvar(estado, versaoAnterior),
    salvarComResposta: (_chave, estado, versaoAnterior, id, resposta) => salvar(estado, versaoAnterior, { id, entrada, resposta }),
    async respostaRegistrada(_chave, mensagemId) {
      const row = await noEscopo(ler)
      return row?.historico.find(turno => turno.id === mensagemId)?.resposta ?? null
    },
    async registrarResposta(_chave, id, resposta) {
      await noEscopo(tx => acrescentar(tx, { id, entrada, resposta }))
    },
  }

  return {
    repositorio,
    async snapshot() {
      const row = await noEscopo(ler)
      return snapshotConversa(row?.historico ?? [], row?.estado ?? null)
    },
  }
}
