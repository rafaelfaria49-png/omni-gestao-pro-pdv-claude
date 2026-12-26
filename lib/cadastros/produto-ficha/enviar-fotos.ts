/**
 * Leva para o servidor as fotos montadas na ficha, DEPOIS que o produto foi salvo.
 * Para na primeira falha e devolve o que já ficou guardado: tentar de novo só envia o resto.
 */
import { definirCapaProduto, removerFotoProduto } from "@/app/actions/produto-ficha"
import { ASSISTEC_LOJA_HEADER } from "@/lib/assistec-headers"
import type { FotoSalva } from "./foto-regras"

export type FotoFicha = {
  /** Identidade na tela; não muda quando a foto é guardada. */
  chave: string
  url: string
  /** Presente = já guardada no produto. */
  id?: string
  /** Presente = ainda só neste aparelho. */
  blob?: Blob
}

export type FotosDaFicha = { fotos: FotoFicha[]; removidas: string[]; capaSalva: string | null }

export const FICHA_SEM_FOTOS: FotosDaFicha = { fotos: [], removidas: [], capaSalva: null }

export function fotosDaFicha(salvas: FotoSalva[]): FotosDaFicha {
  return { fotos: salvas.map((f) => ({ chave: f.id, id: f.id, url: f.url })), removidas: [], capaSalva: salvas[0]?.id ?? null }
}

export function fotosPendentes({ fotos, removidas, capaSalva }: FotosDaFicha): boolean {
  return removidas.length > 0 || fotos.some((f) => !f.id) || (fotos[0]?.id ?? null) !== capaSalva
}

async function enviar(storeId: string, produtoId: string, blob: Blob): Promise<{ fotos: FotoSalva[] } | { erro: string }> {
  try {
    const res = await fetch(`/api/produtos/${encodeURIComponent(produtoId)}/fotos`, {
      method: "POST",
      credentials: "include",
      headers: { [ASSISTEC_LOJA_HEADER]: storeId, "Content-Type": "image/jpeg" },
      body: blob,
    })
    const corpo = (await res.json().catch(() => null)) as { fotos?: FotoSalva[]; error?: string } | null
    if (res.ok && Array.isArray(corpo?.fotos)) return { fotos: corpo.fotos }
    return { erro: corpo?.error || "Não foi possível guardar a foto agora." }
  } catch { return { erro: "Sem conexão para enviar as fotos." } }
}

export async function sincronizarFotos(
  storeId: string,
  produtoId: string,
  inicial: FotosDaFicha,
): Promise<{ estado: FotosDaFicha; erro: string | null }> {
  const estado: FotosDaFicha = { fotos: [...inicial.fotos], removidas: [...inicial.removidas], capaSalva: inicial.capaSalva }
  const capaDe = (salvas: FotoSalva[]) => { estado.capaSalva = salvas.find((f) => f.capa)?.id ?? null }
  try {
    // Remover antes de enviar libera lugar no limite de fotos.
    while (estado.removidas.length > 0) {
      const r = await removerFotoProduto(storeId, produtoId, estado.removidas[0])
      if (!r.ok) return { estado, erro: r.message }
      estado.removidas.shift()
      capaDe(r.fotos)
    }
    for (const [i, foto] of estado.fotos.entries()) {
      if (foto.id || !foto.blob) continue
      const conhecidas = new Set(estado.fotos.map((f) => f.id))
      const r = await enviar(storeId, produtoId, foto.blob)
      if ("erro" in r) return { estado, erro: r.erro }
      const nova = r.fotos.filter((f) => !conhecidas.has(f.id)).at(-1)
      if (!nova) return { estado, erro: "Não foi possível confirmar a foto enviada." }
      // A prévia local continua na tela; o registro passa a ser o do servidor.
      estado.fotos[i] = { chave: foto.chave, url: foto.url, id: nova.id }
      capaDe(r.fotos)
    }
    const capa = estado.fotos[0]?.id
    if (capa && capa !== estado.capaSalva) {
      const r = await definirCapaProduto(storeId, produtoId, capa)
      if (!r.ok) return { estado, erro: r.message }
      capaDe(r.fotos)
    }
    return { estado, erro: null }
  } catch { return { estado, erro: "Sem conexão para guardar as fotos." } }
}
