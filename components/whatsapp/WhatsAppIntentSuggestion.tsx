"use client"

/**
 * WhatsApp HUB · resposta pronta, no lugar da conversa em que ela vai sair.
 *
 * Lê a última mensagem do cliente (classificador puro) e busca só o que é da loja: a tabela de telas, o
 * catálogo ou um orçamento. Somente leitura: não mexe em estoque nem em preço.
 *
 * Nada sai sozinho. "Enviar" existe apenas para a resposta da tabela de telas, cujo preço a loja cadastrou;
 * as outras vão para o campo de mensagem ("Usar resposta") e a foto do produto sai do toque em "Enviar foto".
 * Na dúvida entre aparelhos, a pessoa escolhe e só então aparece o preço.
 */

import { useEffect, useMemo, useState } from "react"
import { ImageOff } from "lucide-react"
import { cn } from "@/lib/utils"
import { falaDeTela } from "@/lib/cadastros/telas/modelo"
import { dinheiroCurto } from "@/lib/cadastros/telas/regra"
import { classifyWhatsAppIntent } from "@/lib/whatsapp/whatsapp-intent-classifier"
import type { WhatsAppResolvedProduct, WhatsAppStockStatus } from "@/lib/whatsapp/whatsapp-product-resolver"
import type { WhatsAppAssistanceQuote } from "@/lib/whatsapp/whatsapp-assistance-quote"
import { botao, campo, corDoTom, corPrincipal, link, TextoWhatsApp } from "./hub/comum"
import { useWhatsAppProductSuggestion } from "./use-whatsapp-product-suggestion"
import { useWhatsAppAssistanceQuote } from "./use-whatsapp-assistance-quote"

const ESTOQUE: Record<WhatsAppStockStatus, { nome: string; cor: string }> = {
  EM_ESTOQUE: { nome: "Tem no estoque", cor: corDoTom.bom },
  BAIXO_ESTOQUE: { nome: "Últimas unidades", cor: corDoTom.atencao },
  SEM_ESTOQUE: { nome: "Sem estoque", cor: corDoTom.problema },
}

const reais = (v: number | null | undefined) => (v != null && Number.isFinite(v) && v > 0 ? dinheiroCurto(Math.round(v * 100)) : "")

function valorDoOrcamento(q: WhatsAppAssistanceQuote): string {
  const { min, max } = q.faixaPreco
  if (reais(q.valorSugerido)) return reais(q.valorSugerido)
  if (reais(min) && reais(max) && min !== max) return `${reais(min)} a ${reais(max)}`
  return reais(min) ? `A partir de ${reais(min)}` : reais(max) ? `Até ${reais(max)}` : "Falta confirmar o valor"
}

function Orcamento({ quote: q }: { quote: WhatsAppAssistanceQuote }) {
  return (
    <div className="mb-3 min-w-0 rounded-xl border border-border p-3">
      <p className="text-[13px] text-muted-foreground">Só para a equipe</p>
      <p className="break-words text-sm text-foreground">{[q.service.label || "Serviço a confirmar", q.device.modelo || q.device.marca || "aparelho a confirmar"].join(", ")}</p>
      <p className="font-display text-[17px] font-semibold tabular-nums text-foreground">{valorDoOrcamento(q)}</p>
      {q.badge !== "Real" && <p className={cn("text-[13px]", corDoTom.atencao)}>Valor estimado. Confira antes de passar ao cliente.</p>}
    </div>
  )
}

function Produto({ p, onSendPhoto }: { p: WhatsAppResolvedProduct; onSendPhoto?: (productId: string) => Promise<boolean> }) {
  const [foto, setFoto] = useState<"parada" | "enviando" | "enviada">("parada")
  async function enviarFoto() {
    if (!onSendPhoto || foto !== "parada") return
    setFoto("enviando")
    setFoto((await onSendPhoto(p.id)) ? "enviada" : "parada")
  }
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-3 py-2">
      {p.imagemPrincipalUrl
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={p.imagemPrincipalUrl} alt="" className="size-12 shrink-0 rounded-lg object-cover" />
        : <span className="flex size-12 shrink-0 items-center justify-center rounded-lg bg-foreground/[0.06]"><ImageOff aria-hidden className="size-4 text-muted-foreground" /></span>}
      <span className="min-w-0 flex-1 basis-40">
        <span className="block truncate text-sm text-foreground">{p.nome}</span>
        <span className="text-sm font-semibold tabular-nums text-foreground">{reais(p.preco) || "Sem preço"}</span>
        <span className={cn("ml-2 text-[13px]", ESTOQUE[p.estoqueStatus].cor)}>{ESTOQUE[p.estoqueStatus].nome}</span>
      </span>
      {onSendPhoto && p.imagemPrincipalUrl && (
        <button type="button" className={cn(botao.contorno, "shrink-0")} disabled={foto !== "parada"} onClick={() => void enviarFoto()}>
          {foto === "enviada" ? "Foto enviada" : foto === "enviando" ? "Enviando…" : "Enviar foto"}
        </button>
      )}
    </li>
  )
}

type WhatsAppIntentSuggestionProps = {
  lastInboundText: string
  storeId?: string
  phone?: string
  conversationId?: string | null
  apiHeaders?: Record<string, string> | null
  isSupplierConversation?: boolean
  onUseReply?: (text: string) => void
  /** Envia o texto revisado agora. Devolve `true` quando a mensagem saiu. */
  onSendReply?: (text: string) => Promise<boolean>
  /** Envia a foto de capa e o preço do produto. O servidor lê os dois do cadastro. */
  onSendPhoto?: (productId: string) => Promise<boolean>
}

/** Um cartão por conversa e mensagem: preço, escolha e "Enviada" de um cliente nunca passam para outro. */
export function WhatsAppIntentSuggestion(props: WhatsAppIntentSuggestionProps) {
  return <CartaoSugestao key={`${props.conversationId ?? ""}|${props.lastInboundText?.trim() ?? ""}`} {...props} />
}

function CartaoSugestao({
  lastInboundText, storeId, phone, conversationId, apiHeaders, isSupplierConversation, onUseReply, onSendReply, onSendPhoto,
}: WhatsAppIntentSuggestionProps) {
  const text = lastInboundText?.trim() ?? ""

  const classification = useMemo(
    () => (text ? classifyWhatsAppIntent({ text, storeId, phone, context: { isSupplierConversation } }) : null),
    [text, storeId, phone, isSupplierConversation]
  )

  const isProduct = classification?.intent === "CONSULTA_PRODUTO_ESTOQUE"
  const productState = useWhatsAppProductSuggestion({
    conversationId: conversationId ?? null,
    apiHeaders: apiHeaders ?? null,
    enabled: !!isProduct,
    text,
    entities: classification?.entities ?? {},
  })

  const isQuote = classification?.intent === "ORCAMENTO_ASSISTENCIA"
  // "vocês têm tela pro A54?" chega como produto ou como outro assunto; a tabela de telas responde igual.
  const perguntaTela =
    !!classification && ["CONSULTA_PRODUTO_ESTOQUE", "OUTRO"].includes(classification.intent) && falaDeTela(text)
  const quoteState = useWhatsAppAssistanceQuote({
    conversationId: conversationId ?? null,
    apiHeaders: apiHeaders ?? null,
    enabled: !!isQuote || perguntaTela,
    text,
  })
  const telas = quoteState.quote?.telas

  // Guardam a resposta a que se referem: se chega outra (preço, outro aparelho), o cartão reabre fora da edição.
  const [descartada, setDescartada] = useState<string | null>(null)
  const [emEdicao, setEmEdicao] = useState<string | null>(null)
  const [edicao, setEdicao] = useState<{ base: string; texto: string } | null>(null)
  const [telaEscolhida, setTelaEscolhida] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [enviado, setEnviado] = useState<string | null>(null)
  // As buscas começam depois do primeiro desenho; sem isto a resposta genérica piscaria antes do preço.
  const [comecou, setComecou] = useState(false)
  useEffect(() => setComecou(true), [])

  // Prefere a resposta orientada pelos dados (telas / produto / orçamento) quando disponível.
  const effectiveReply =
    (telas && (telas.modelos.find((m) => m.id === telaEscolhida)?.resposta ?? quoteState.quote?.suggestedReply)) ||
    productState.resolution?.suggestedReply?.trim() ||
    quoteState.quote?.suggestedReply?.trim() ||
    classification?.suggestedReply ||
    ""

  // O texto é derivado, não copiado por efeito: o que o botão envia é sempre o que está na tela.
  const replyText = edicao?.base === effectiveReply ? edicao.texto : effectiveReply
  const envio = enviando ? "enviando" : enviado !== null && enviado === replyText.trim() ? "enviado" : "parado"

  const dismissed = descartada === effectiveReply
  const editing = emEdicao === effectiveReply

  if (!classification) return null
  const consulta = isProduct || isQuote || perguntaTela
  // "Oi, boa tarde" não precisa de sugestão: as respostas prontas estão ao lado do campo.
  if (classification.intent === "OUTRO" && !consulta) return null

  if (consulta && (!comecou || quoteState.loading || productState.loading)) {
    return (
      <div role="status" className="ml-auto w-full min-w-0 max-w-[446px] animate-pulse rounded-[18px] rounded-br-[4px] border border-dashed border-border p-4">
        <p className="text-[13px] text-muted-foreground">Procurando a resposta nos dados da loja…</p>
        <span className="mt-3 block h-4 w-3/4 rounded bg-foreground/10" />
        <span className="mt-2 block h-4 w-1/2 rounded bg-foreground/10" />
      </div>
    )
  }

  if (dismissed) {
    return (
      <p className="text-right text-[13px] text-muted-foreground">
        Resposta descartada. <button type="button" onClick={() => setDescartada(null)} className={cn(link, "min-h-11")}>Mostrar de novo</button>
      </p>
    )
  }

  const enviarResposta = async () => {
    const enviar = replyText.trim()
    if (!onSendReply || envio !== "parado" || !enviar) return
    setEnviando(true)
    const ok = await onSendReply(enviar)
    setEnviando(false)
    if (ok) setEnviado(enviar)
  }
  const produtos = productState.resolution?.produtos ?? []
  const semBusca = !telas && ((isProduct && productState.error) || (isQuote && quoteState.error))

  return (
    <section
      aria-label="Resposta pronta"
      className="ml-auto w-full min-w-0 max-w-[446px] rounded-[18px] rounded-br-[4px] border border-dashed border-primary bg-card p-4 @min-[720px]/hub:px-[18px]"
    >
      <p className={cn("mb-2 text-[13px] font-semibold", corPrincipal)}>
        {telas ? "Resposta pronta. Só sai quando você enviar." : "Sugestão. Confira antes de usar."}
      </p>

      {telas?.tipo === "duvida" && (
        <div role="group" aria-label="Qual é o aparelho?" className="mb-3 min-w-0">
          <p className="text-sm text-muted-foreground">Pergunte ao cliente ou escolha o aparelho:</p>
          <div className="mt-2 flex min-w-0 flex-wrap gap-2">
            {telas.modelos.map((m) => (
              <button
                key={m.id}
                type="button"
                aria-pressed={m.id === telaEscolhida}
                onClick={() => setTelaEscolhida(m.id)}
                className={cn(botao.contorno, m.id === telaEscolhida && "border-foreground bg-foreground text-background hover:bg-foreground/90")}
              >
                {m.modelo}
              </button>
            ))}
          </div>
        </div>
      )}
      {semBusca && <p className={cn("mb-2 text-[13px]", corDoTom.atencao)}>Não consegui consultar os dados da loja agora.</p>}
      {isProduct && !telas && produtos.length > 0 && (
        <ul className="mb-3 min-w-0 divide-y divide-border border-y border-border">{produtos.map((p) => <Produto key={p.id} p={p} onSendPhoto={onSendPhoto} />)}</ul>
      )}
      {isProduct && !telas && !semBusca && produtos.length === 0 && <p className={cn("mb-2 text-[13px]", corDoTom.atencao)}>Não achei esse produto no cadastro da loja.</p>}
      {isQuote && !telas && quoteState.quote && <Orcamento quote={quoteState.quote} />}

      {editing ? (
        <textarea
          value={replyText}
          onChange={(e) => setEdicao({ base: effectiveReply, texto: e.target.value })}
          aria-label="Texto da resposta"
          rows={telas ? 10 : 3}
          className={cn(campo, "field-sizing-content max-h-[50vh] w-full px-3 py-2.5 leading-normal")}
        />
      ) : (
        <div className="min-w-0 text-[15px] leading-normal text-foreground"><TextoWhatsApp texto={replyText} /></div>
      )}

      <div className="mt-3.5 flex min-w-0 flex-wrap gap-2">
        {telas && onSendReply ? (
          <>
            <button type="button" className={cn(botao.principal, "min-w-28 flex-1")} disabled={envio !== "parado" || !replyText.trim()} onClick={() => void enviarResposta()}>
              {envio === "enviado" ? "Enviada" : envio === "enviando" ? "Enviando…" : "Enviar"}
            </button>
            <button type="button" className={botao.contorno} disabled={envio === "enviando"} aria-label={editing ? "Concluir edição" : "Editar resposta"} onClick={() => setEmEdicao(editing ? null : effectiveReply)}>
              {editing ? "Concluir" : "Editar"}
            </button>
          </>
        ) : (
          <button type="button" className={cn(botao.contorno, "flex-1")} disabled={!onUseReply || !replyText.trim()} onClick={() => onUseReply?.(replyText.trim())}>Usar resposta</button>
        )}
        <button type="button" className={botao.texto} disabled={envio === "enviando"} onClick={() => setDescartada(effectiveReply)}>Descartar</button>
      </div>
    </section>
  )
}
