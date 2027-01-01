/**
 * WhatsApp HUB · resposta automática. Roda depois que a mensagem do cliente já está gravada; se algo falhar aqui,
 * a conversa continua esperando uma pessoa, como sempre foi.
 *
 * Para uma mensagem sair, três coisas precisam estar ligadas: o servidor (`WHATSAPP_RESPOSTA_AUTOMATICA_ENVIO=ligado`),
 * a loja (modo "ligado") e o assunto. Sem a primeira, a loja fica em ensaio.
 */
import type { Prisma } from "@/generated/prisma"
import { prisma } from "@/lib/prisma"
import { sendCloudApiMediaAndRecord, sendCloudApiTextAndRecord } from "@/lib/whatsapp/whatsapp-service"
import { montarResposta } from "./dados"
import { ATRASO_MAXIMO_MS, AVISO_AUTOMATICO, lerAjuste, lerAssunto, NOME_ASSUNTO, podeResponder, problemaDoAjuste, type AjusteAutomatico, type Assunto } from "./regra"

const ACAO = "resposta_automatica"
const MARCA = { automatica: true } as const

/** Freio geral do sistema. Ausente = ninguém envia sozinho. */
export const envioLiberado = (env: Record<string, string | undefined> = process.env) => (env.WHATSAPP_RESPOSTA_AUTOMATICA_ENVIO ?? "").trim() === "ligado"

export async function lerAjusteDaLoja(storeId: string): Promise<AjusteAutomatico> {
  const linha = await prisma.whatsAppRespostaAutomatica.findUnique({ where: { storeId }, select: { modo: true, config: true } })
  return lerAjuste(linha?.modo, linha?.config)
}

export async function salvarAjusteDaLoja(storeId: string, ajuste: AjusteAutomatico, quem: { id: string; nome: string }): Promise<string | null> {
  const problema = problemaDoAjuste(ajuste)
  if (problema) return problema
  const dados = { modo: ajuste.modo, config: ajuste.config as unknown as Prisma.InputJsonObject, atualizadoPorId: quem.id }
  const ligados = (Object.keys(ajuste.config.assuntos) as Assunto[]).filter((a) => ajuste.config.assuntos[a])
  await prisma.$transaction([
    prisma.whatsAppRespostaAutomatica.upsert({ where: { storeId }, create: { storeId, ...dados }, update: dados }),
    prisma.logsAuditoria.create({ data: {
      action: "whatsapp_resposta_automatica_ajuste", userLabel: `store:${storeId} · ${quem.nome}`.slice(0, 200), source: "dashboard",
      detail: `Modo: ${ajuste.modo}. Assuntos: ${ligados.join(", ") || "nenhum"}.`,
    } }),
  ])
  return null
}

export type RegistroAutomatico = { id: string; em: string; assunto: string; pergunta: string; resposta: string; conversaId: string; cliente: string; resultado: "ensaio" | "enviada" | "falhou" }

export async function ultimosRegistros(storeId: string): Promise<RegistroAutomatico[]> {
  const linhas = await prisma.whatsAppAutomationLog.findMany({
    where: { storeId, action: ACAO }, orderBy: { createdAt: "desc" }, take: 30, select: { id: true, createdAt: true, payload: true },
  })
  return linhas.flatMap((l) => {
    const p = l.payload as Partial<Omit<RegistroAutomatico, "id" | "em">> | null
    return p?.pergunta && p.resposta ? [{ id: l.id, em: l.createdAt.toISOString(), assunto: p.assunto ?? "", pergunta: p.pergunta, resposta: p.resposta, conversaId: p.conversaId ?? "", cliente: p.cliente ?? "", resultado: p.resultado ?? "ensaio" }] : []
  })
}

const ehAutomatica = (payload: unknown) => (payload as { automatica?: unknown } | null)?.automatica === true

/** Responde, ensaia ou não faz nada. Nunca lança. */
export async function responderSozinho(m: { storeId: string; conversationId: string; texto: string; enviadaEm: Date }, agora = new Date()): Promise<"enviada" | "ensaio" | "falhou" | null> {
  try {
    const leitura = lerAssunto(m.texto)
    if (!leitura || agora.getTime() - m.enviadaEm.getTime() > ATRASO_MAXIMO_MS) return null
    const ajuste = await lerAjusteDaLoja(m.storeId)
    if (ajuste.modo === "desligado" || !ajuste.config.assuntos[leitura.assunto]) return null
    const conversa = await prisma.whatsAppConversation.findFirst({
      where: { id: m.conversationId, storeId: m.storeId },
      select: { id: true, clienteId: true, humanMode: true, contact: { select: { phoneDigits: true, displayName: true } } },
    })
    if (!conversa || conversa.humanMode) return null
    const r = await montarResposta(m.storeId, { id: conversa.id, clienteId: conversa.clienteId, phoneDigits: conversa.contact.phoneDigits }, leitura.assunto, m.texto, leitura.entidades, ajuste.config)
    if (!r?.texto) return null
    const texto = `${r.texto}\n\n${AVISO_AUTOMATICO}`
    // Saída sem id da Meta é anotação interna: o cliente nunca viu.
    const recentes = await prisma.whatsAppMessage.findMany({
      where: { storeId: m.storeId, conversationId: conversa.id, createdAt: { gte: new Date(agora.getTime() - 24 * 3_600_000) }, OR: [{ direction: "inbound" }, { externalMessageId: { not: "" } }] },
      select: { createdAt: true, body: true, payload: true, direction: true },
    })
    if (!podeResponder(recentes.map((r) => ({ createdAt: r.createdAt, body: r.body, de: r.direction === "inbound" ? "cliente" as const : ehAutomatica(r.payload) ? "automatica" as const : "loja" as const })), texto, agora)) return null

    let resultado: RegistroAutomatico["resultado"] = "ensaio"
    if (ajuste.modo === "ligado" && envioLiberado()) {
      resultado = await (r.foto
        ? sendCloudApiMediaAndRecord(m.storeId, conversa.id, { mediaType: "image", link: r.foto, caption: texto, marca: MARCA })
        : sendCloudApiTextAndRecord(m.storeId, conversa.id, texto, MARCA)).then(() => "enviada" as const, () => "falhou" as const)
    }
    await prisma.whatsAppAutomationLog.create({ data: {
      storeId: m.storeId, action: ACAO, level: resultado === "falhou" ? "error" : "info", message: `${NOME_ASSUNTO[leitura.assunto]}: ${resultado}`,
      payload: { assunto: leitura.assunto, pergunta: m.texto, resposta: texto, conversaId: conversa.id, cliente: conversa.contact.displayName, resultado },
    } }).catch(() => undefined)
    return resultado
  } catch (e) {
    console.error("[whatsapp/resposta-automatica] não respondeu storeId=%s code=%s", m.storeId, (e as { code?: string } | null)?.code ?? "erro")
    return null
  }
}
