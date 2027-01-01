/** WhatsApp HUB · resposta automática: busca o dado gravado e monta o texto. `null` = fica para uma pessoa. */
import { acharModeloNoTexto, temVarianteDiferente } from "@/lib/cadastros/telas/modelo"
import { perguntaModelo, respostaTela } from "@/lib/cadastros/telas/resposta"
import { listarTelasPublicas } from "@/lib/cadastros/telas/servico"
import { normalizePdvSearchText } from "@/lib/pdv-product-search"
import { prisma } from "@/lib/prisma"
import { lerComercialV4 } from "@/lib/operacoes-v4/orcamento-pre-os"
import { telefoneDoContato } from "@/lib/whatsapp/contato-id"
import { fotoDoProduto } from "@/lib/whatsapp/foto-produto"
import { ordensDoCliente, resumirGarantia } from "@/lib/whatsapp/garantias-cliente"
import { buildSearchTokens, rankProducts } from "@/lib/whatsapp/whatsapp-product-resolver"
import type { WhatsAppIntentEntities } from "@/lib/whatsapp/whatsapp-intent-classifier"
import type { OrdemServico, OSStatus } from "@/types/os"
import { mesmoTelefone, type Assunto, type ConfigAutomatica } from "./regra"

export type ConversaDoCliente = { id: string; clienteId: string | null; phoneDigits: string }
export type Resposta = { texto: string; foto?: string }

async function precoTela(storeId: string, texto: string): Promise<Resposta | null> {
  const achado = acharModeloNoTexto(texto, await listarTelasPublicas(prisma, storeId))
  if (achado.tipo === "exato") return { texto: respostaTela(achado.modelo) }
  return achado.tipo === "duvida" && achado.candidatos.length <= 3 ? { texto: perguntaModelo(achado.candidatos) } : null
}

/** Um produto só, em estoque, com foto e preço, em que todas as palavras do cliente aparecem no nome. */
async function produto(storeId: string, texto: string, e: WhatsAppIntentEntities): Promise<Resposta | null> {
  // Sem a marca deduzida ("Apple" de "iPhone"): ela quase nunca está no nome do produto.
  const tokens = buildSearchTokens({ termoProduto: e.termoProduto, modeloAparelho: e.modeloAparelho, fallbackText: texto })
  if (tokens.length < 2) return null
  const linhas = await prisma.produto.findMany({
    where: { storeId, active: true, status: { not: "Inativo" }, stock: { gt: 0 }, price: { gt: 0 } },
    select: { id: true, name: true, sku: true, barcode: true, category: true, price: true, stock: true },
  })
  const palavras = (nome: string) => new Set(normalizePdvSearchText(nome).split(/[^a-z0-9]+/))
  const iguais = rankProducts(linhas.map((p) => ({ ...p, sku: p.sku ?? "", barcode: p.barcode ?? "", category: p.category ?? "" })), tokens).ranked
    .filter((r) => { const nome = palavras(r.product.name); return tokens.every((t) => nome.has(t)) })
  if (iguais.length !== 1 || temVarianteDiferente(texto, iguais[0]!.product.name)) return null
  const foto = await fotoDoProduto(storeId, iguais[0]!.product.id)
  return foto.ok ? { texto: `${foto.legenda}\nTemos em estoque.`, foto: foto.link } : null
}

/**
 * O cliente da loja que é dono deste número. Dois cadastros com o mesmo telefone, ou a conversa ligada a outra
 * pessoa, não dão certeza de quem está escrevendo. Sem telefone, vale só a ligação feita por um atendente.
 */
async function clienteDoNumero(storeId: string, c: ConversaDoCliente): Promise<string | null> {
  const telefone = telefoneDoContato(c.phoneDigits)
  if (!telefone) return c.clienteId
  const donos = (await prisma.cliente.findMany({
    where: { storeId, active: true, phone: { endsWith: telefone.slice(-4) } }, select: { id: true, phone: true },
  })).filter((d) => mesmoTelefone(d.phone ?? "", telefone))
  return donos.length === 1 && (!c.clienteId || c.clienteId === donos[0]!.id) ? donos[0]!.id : null
}

const aparelho = (os: OrdemServico) => [os.equipamento?.marca, os.equipamento?.modelo].map((t) => t?.trim()).filter(Boolean).join(" ") || "aparelho"
const ANDAMENTO: Partial<Record<OSStatus, string>> = {
  aberta: "já está na loja, na fila para análise",
  diagnostico: "está em análise",
  aprovado: "está na fila do conserto",
  em_execucao: "está em conserto",
  aguardando_peca: "está esperando a peça chegar",
  pronta: "está pronto. Você já pode retirar na loja",
}
const preOrcamento = (os: OrdemServico) => { const c = lerComercialV4(os); return c?.tipo === "orcamento_pre_os" && c.statusComercial !== "convertido" }

async function statusOs(storeId: string, conversa: ConversaDoCliente): Promise<Resposta | null> {
  const clienteId = await clienteDoNumero(storeId, conversa)
  if (!clienteId) return null
  const abertas = (await ordensDoCliente(storeId, clienteId)).filter((os) => !["entregue", "cancelada"].includes(os.status))
  // Orçamento esperando o cliente decidir é conversa de gente.
  if (!abertas.length || abertas.length > 3 || abertas.some((os) => !ANDAMENTO[os.status] || preOrcamento(os))) return null
  return { texto: ["Oi! Veja como está:", ...abertas.map((os) => `*${aparelho(os)}* (${os.codigo}) ${ANDAMENTO[os.status]}.`)].join("\n\n") }
}

async function garantia(storeId: string, conversa: ConversaDoCliente): Promise<Resposta | null> {
  const clienteId = await clienteDoNumero(storeId, conversa)
  if (!clienteId) return null
  const ativas = (await ordensDoCliente(storeId, clienteId)).flatMap((os) => {
    const g = resumirGarantia(os)
    return g.situacao === "ativa" && g.ate && !g.servicos.length ? [`*${aparelho(os)}* (${os.codigo}): garantia até ${g.ate.split("-").reverse().join("/")}.`] : []
  })
  if (!ativas.length || ativas.length > 3) return null
  return { texto: ["Oi! Você tem garantia com a gente:", ...ativas, "Se precisar usar, escreva atendente e conte o que aconteceu."].join("\n\n") }
}

export async function montarResposta(
  storeId: string, conversa: ConversaDoCliente, assunto: Assunto, texto: string, entidades: WhatsAppIntentEntities, config: ConfigAutomatica,
): Promise<Resposta | null> {
  switch (assunto) {
    case "precoTela": return precoTela(storeId, texto)
    case "produto": return produto(storeId, texto, entidades)
    case "statusOs": return statusOs(storeId, conversa)
    case "garantia": return garantia(storeId, conversa)
    case "horario": return config.textoHorario ? { texto: config.textoHorario } : null
  }
}
