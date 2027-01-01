import "server-only"

import { randomUUID } from "node:crypto"
import { reservarLeituraIa } from "@/lib/gestor-money/liberacao/uso-ia"
import { prisma } from "@/lib/prisma"
import { LIMITES_MIDIA } from "../multimodal/contratos"

export const MENSAGEM_LIMITE_MIDIA_WEB =
  "Você atingiu o limite horário de leitura de áudios e documentos. Aguarde alguns minutos ou envie os dados por texto."

/**
 * Limite horário de processamento multimodal por usuário na interface web,
 * espelhando o controle de custo/abuso do gateway WhatsApp (`gm_assist_eventos`).
 */
export async function atingiuLimiteMidiaWeb(userId: string, agora: Date = new Date()): Promise<boolean> {
  const ultimaHora = new Date(agora.getTime() - 60 * 60_000)
  const qtd = await prisma.gmAssistEvento.count({
    where: {
      adminUserId: userId,
      tipo: "MIDIA_PROCESSADA",
      criadoEm: { gt: ultimaHora },
    },
  })
  return qtd >= LIMITES_MIDIA.MAX_MIDIAS_POR_HORA_USUARIO
}

/** Falso = acabaram as leituras de IA do mês da loja. */
export async function reservarMidiaWeb(userId: string, tipo: "audio" | "documento"): Promise<boolean> {
  return reservarLeituraIa(prisma, userId, tipo === "audio" ? "audios" : "arquivos")
}

export async function registrarMidiaProcessadaWeb(userId: string): Promise<void> {
  await prisma.gmAssistEvento.create({
    data: {
      id: randomUUID(),
      tipo: "MIDIA_PROCESSADA",
      adminUserId: userId,
    },
  })
}
