/** WhatsApp HUB · leitura, pedido e envio de modelos na conta da loja na Meta. Só no servidor. */
import { graphGet, graphPost } from "@/lib/whatsapp"
import { componentesDoModelo, lerModelo, pedidoDeModelo, SUGESTOES, textoDoModelo, type Modelo, type ModeloDaMeta } from "@/lib/whatsapp/modelos"
import { resolveStoreWhatsAppAccount } from "@/lib/whatsapp/store-credentials"
import { sendCloudApiTemplateAndRecord } from "@/lib/whatsapp/whatsapp-service"

export class ModeloError extends Error {}

async function conta(storeId: string) {
  const c = await resolveStoreWhatsAppAccount(storeId)
  if (!c?.wabaId) throw new ModeloError("O WhatsApp desta loja ainda não está conectado.")
  return { creds: c.creds, caminho: `${encodeURIComponent(c.wabaId)}/message_templates` }
}

export async function listarModelos(storeId: string): Promise<Modelo[]> {
  const { creds, caminho } = await conta(storeId)
  const r = await graphGet<{ data?: ModeloDaMeta[] }>(creds, `${caminho}?fields=name,language,status,category,parameter_format,components&limit=250`, AbortSignal.timeout(15_000))
  return (r.data ?? []).flatMap((m) => lerModelo(m) ?? []).sort((a, b) => Number(b.enviavel) - Number(a.enviavel) || a.nome.localeCompare(b.nome))
}

/** Pede à Meta a análise de um modelo sugerido. O texto é o daqui, nunca o que o navegador mandar. */
export async function pedirModelo(storeId: string, nome: string): Promise<void> {
  const sugestao = SUGESTOES.find((s) => s.nome === nome)
  if (!sugestao) throw new ModeloError("Modelo desconhecido.")
  const { creds, caminho } = await conta(storeId)
  await graphPost(creds, caminho, pedidoDeModelo(sugestao), AbortSignal.timeout(20_000))
}

/** Lê o modelo na Meta na hora de enviar: o texto gravado na conversa é o que o cliente recebe. */
export async function enviarModelo(storeId: string, conversationId: string, pedido: { nome: string; idioma: string; valores: string[] }) {
  const modelo = (await listarModelos(storeId)).find((m) => m.nome === pedido.nome && m.idioma === pedido.idioma)
  if (!modelo?.enviavel) throw new ModeloError("Este modelo não está disponível para envio.")
  const components = componentesDoModelo(modelo, pedido.valores)
  if (!components) throw new ModeloError("Preencha todos os campos do modelo.")
  return sendCloudApiTemplateAndRecord(storeId, conversationId, {
    templateName: modelo.nome, languageCode: modelo.idioma, components, texto: textoDoModelo(modelo, pedido.valores),
  })
}
