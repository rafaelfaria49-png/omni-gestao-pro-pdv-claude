"use server"

/**
 * Marketing (etapa 1) — Server Actions. Autoridade: sessão + loja + módulo Marketing.
 * Falhas são DEVOLVIDAS: em produção, erro lançado por Server Action chega mascarado na tela.
 */
import { requireModuleAction } from "@/lib/auth/module-access"
import { isRequireAdminRole } from "@/lib/require-admin"
import { lerFotosConfig } from "@/lib/cadastros/produto-ficha/fotos-storage"
import { fotoIaLigada, usoDoMes } from "@/lib/marketing/estudio/foto-ia"
import { lerMarca, type Marca } from "@/lib/marketing/estudio/marca"
import * as svc from "@/lib/marketing/estudio/servidor"
import type { Textos } from "@/lib/marketing/estudio/textos"
import type { ArteSalva, EstudioInicial, ItemAnuncio, Motivo, Resposta, TipoItem } from "@/lib/marketing/estudio/tipos"
import { resolveLlmEnv } from "@/lib/resolve-llm-env"

type Sessao = Awaited<ReturnType<typeof requireModuleAction>>
const texto = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "")

async function executar<T>(storeId: unknown, fn: (loja: string, sessao: Sessao) => Promise<Resposta<T>>): Promise<Resposta<T>> {
  const loja = texto(storeId, 120)
  let sessao: Sessao
  try { sessao = await requireModuleAction(loja, "marketing") } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Sem permissão para esta unidade." }
  }
  try { return await fn(loja, sessao) } catch (e) {
    console.error("[marketing-estudio]", e instanceof Error ? e.message.slice(0, 300) : "erro")
    return { ok: false, message: "Não foi possível concluir agora. Tente de novo." }
  }
}

export async function carregarEstudio(storeId: string): Promise<Resposta<EstudioInicial>> {
  return executar(storeId, async (loja, sessao) => {
    const [{ marca, salva }, ideias, uso] = await Promise.all([svc.carregarMarca(loja), svc.sugerirIdeias(loja), usoDoMes(loja)])
    return {
      ok: true,
      value: {
        marca, marcaSalva: salva, ideias,
        fotosLigadas: lerFotosConfig() !== null,
        textoIaLigado: resolveLlmEnv().ok,
        fotoIa: { ligada: fotoIaLigada(), podeUsar: isRequireAdminRole(sessao.user.role), ...uso },
      },
    }
  })
}

export async function salvarMarcaDaLoja(storeId: string, marca: Marca): Promise<Resposta<Marca>> {
  return executar(storeId, async (loja) => {
    const limpa = lerMarca(marca)
    if (!limpa.nome) return { ok: false, message: "Escreva o nome da loja." }
    return { ok: true, value: await svc.salvarMarca(loja, limpa) }
  })
}

export async function buscarParaAnunciar(storeId: string, termo: string): Promise<Resposta<ItemAnuncio[]>> {
  return executar(storeId, async (loja) => ({ ok: true, value: await svc.buscarItens(loja, texto(termo, 80)) }))
}

export async function abrirParaAnunciar(storeId: string, tipo: TipoItem, id: string): Promise<Resposta<ItemAnuncio>> {
  return executar(storeId, async (loja) => {
    const item = await svc.abrirItem(loja, tipo, texto(id, 120))
    return item ? { ok: true, value: item } : { ok: false, message: "Este item não está mais no cadastro." }
  })
}

const MOTIVOS: readonly Motivo[] = ["parado", "novo", "campeao"]

/** Produto e serviço são relidos do cadastro: o nome que a IA recebe não vem da tela. */
export async function escreverComIa(
  storeId: string,
  input: { tipo: TipoItem; id: string; assunto?: string; motivo?: Motivo | null; pedido?: string; tituloAtual?: string },
): Promise<Resposta<Textos>> {
  return executar(storeId, async (loja) => {
    if (!resolveLlmEnv().ok) return { ok: false, message: "A IA de textos ainda não está ligada neste servidor." }
    const assunto = texto(input?.assunto, 300)
    const item = input?.tipo === "assunto"
      ? assunto ? { tipo: "assunto" as const, nome: assunto, estoque: null } : null
      : await svc.abrirItem(loja, input?.tipo, texto(input?.id, 120))
    if (!item) return { ok: false, message: "Escolha o que você quer anunciar." }
    const { marca } = await svc.carregarMarca(loja)
    try {
      return {
        ok: true,
        value: await svc.escreverTextos(item, marca, {
          motivo: MOTIVOS.find((m) => m === input.motivo) ?? null,
          pedido: texto(input.pedido, 300), tituloAtual: texto(input.tituloAtual, 80),
        }),
      }
    } catch (e) {
      console.error("[marketing-estudio:textos]", e instanceof Error ? e.message.slice(0, 200) : "erro")
      return { ok: false, message: "A IA não respondeu agora. Você pode escrever do seu jeito ou tentar de novo." }
    }
  })
}

export async function listarMinhasArtes(storeId: string): Promise<Resposta<ArteSalva[]>> {
  return executar(storeId, async (loja) => ({ ok: true, value: await svc.listarArtes(loja) }))
}

export async function apagarMinhaArte(storeId: string, id: string): Promise<Resposta<null>> {
  return executar(storeId, async (loja) =>
    (await svc.apagarArte(loja, texto(id, 120))) ? { ok: true, value: null } : { ok: false, message: "Esta arte não existe mais." })
}
