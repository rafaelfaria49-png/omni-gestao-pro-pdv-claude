/**
 * WhatsApp da loja · o que falta para o número funcionar, em palavras de loja.
 *
 * Lê `health_status` do número na Meta (só leitura) e traduz os bloqueios conhecidos. Nada aqui envia mensagem,
 * muda o número ou devolve a chave.
 */
import { graphGet, WhatsAppCloudApiError, type WhatsAppCloudCredentials } from "@/lib/whatsapp"

export type SituacaoConexao = {
  /** `vencida` = a Meta não aceita mais a chave da loja; só conectar de novo resolve. */
  estado: "pronta" | "atencao" | "bloqueada" | "vencida"
  pendencias: { codigo: number | null; texto: string; cartao: boolean }[]
}

type Entidade = { entity_type?: string; can_send_message?: string; errors?: { error_code?: number; error_description?: string }[] }
export type SaudeDaMeta = { health_status?: { can_send_message?: string; entities?: Entidade[] } }

const CONHECIDAS: Record<number, { texto: string; cartao?: boolean }> = {
  141006: { texto: "Falta cadastrar um cartão na conta da Meta desta loja. Sem ele a loja responde quem escreve, mas não consegue puxar conversa.", cartao: true },
  141010: { texto: "A Meta ainda não verificou a empresa. Até lá, a loja só pode começar poucas conversas por dia." },
}

export function lerSaude(d: SaudeDaMeta): SituacaoConexao {
  const pendencias: SituacaoConexao["pendencias"] = []
  for (const e of d.health_status?.entities ?? []) {
    for (const erro of e.errors ?? []) {
      const codigo = typeof erro.error_code === "number" ? erro.error_code : null
      if (pendencias.some((p) => p.codigo === codigo)) continue
      const conhecida = codigo === null ? undefined : CONHECIDAS[codigo]
      pendencias.push({ codigo, cartao: conhecida?.cartao === true, texto: conhecida?.texto ?? "A Meta pede um ajuste nesta conta. Abra a conta na Meta para ver o que falta." })
    }
  }
  const envio = d.health_status?.can_send_message
  return { estado: envio === "BLOCKED" ? "bloqueada" : envio === "LIMITED" || pendencias.length ? "atencao" : "pronta", pendencias }
}

/** `null` = a Meta não respondeu agora: a tela não afirma nada. */
export async function conferirConexao(creds: WhatsAppCloudCredentials): Promise<SituacaoConexao | null> {
  try {
    return lerSaude(await graphGet<SaudeDaMeta>(creds, `${encodeURIComponent(creds.phoneNumberId)}?fields=health_status`, AbortSignal.timeout(10_000)))
  } catch (e) {
    // 190 = chave vencida ou retirada pelo dono na Meta.
    if (e instanceof WhatsAppCloudApiError && (e.metaCode === 190 || e.status === 401)) return { estado: "vencida", pendencias: [] }
    return null
  }
}
