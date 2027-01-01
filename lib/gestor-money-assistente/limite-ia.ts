import { randomUUID } from "node:crypto"
import type { PrismaClient } from "@/generated/prisma"
import { reservarLeituraIa } from "@/lib/gestor-money/liberacao/uso-ia"
import type { PortaInterpretacaoIA } from "./tipos"

/** Só as frases que as regras não entendem chegam aqui; o teto segura custo e abuso. */
export const MAX_LEITURAS_IA_POR_HORA = 60

/**
 * Dois tetos: por hora, de cada pessoa (`gm_assist_eventos`), e por mês, da loja (`gm_ia_uso`).
 * Em qualquer um deles, ou sem banco, segue só com as regras.
 */
export function comLimiteHorario(db: Pick<PrismaClient, "gmAssistEvento" | "perfilMembro" | "gmIaUso" | "$queryRaw">, porta: PortaInterpretacaoIA | undefined,
  agora: () => Date = () => new Date()): PortaInterpretacaoIA | undefined {
  return porta && {
    async ler(input) {
      try {
        const feitas = await db.gmAssistEvento.count({
          where: { adminUserId: input.userId, tipo: "TEXTO_IA", criadoEm: { gt: new Date(agora().getTime() - 60 * 60_000) } },
        })
        if (feitas >= MAX_LEITURAS_IA_POR_HORA) return null
        if (!await reservarLeituraIa(db, input.userId, "textos", agora())) return null
        await db.gmAssistEvento.create({ data: { id: randomUUID(), tipo: "TEXTO_IA", adminUserId: input.userId } })
      } catch {
        return null
      }
      return porta.ler(input)
    },
  }
}
