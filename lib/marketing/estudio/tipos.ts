/** Contratos do Marketing (etapa 1), iguais no navegador e no servidor. Módulo PURO. */
import type { Marca } from "./marca"

export const MODELOS = ["cor", "luz", "noite", "vitrine", "foto", "aviso"] as const
export type Modelo = (typeof MODELOS)[number]
export const NOME_MODELO: Record<Modelo, string> = {
  cor: "Cor da marca", luz: "Luz do dia", noite: "Noite", vitrine: "Vitrine", foto: "Foto inteira", aviso: "Só texto",
}

export type Formato = "feed" | "story"
export const MEDIDAS: Record<Formato, { largura: number; altura: number }> = {
  feed: { largura: 1080, altura: 1350 },
  story: { largura: 1080, altura: 1920 },
}

/** "assunto" = anúncio livre, sem item do cadastro. */
export type TipoItem = "produto" | "servico" | "assunto"
export type Motivo = "parado" | "novo" | "campeao"

/** Foto que o navegador carrega por `/api/marketing/estudio/imagem`. */
export type FotoDisponivel = { origem: "cadastro" | "recorte" | "cenario"; id: string }

export type ItemAnuncio = {
  tipo: TipoItem
  /** Vazio só em "assunto". */
  id: string
  nome: string
  preco: number
  /** `null` em serviço e assunto. */
  estoque: number | null
  /** A primeira é a capa; as de IA vêm antes, porque já foram pagas. */
  fotos: FotoDisponivel[]
}

export type Ideia = { item: ItemAnuncio; motivo: Motivo; explicacao: string }

export type ArteSalva = {
  id: string
  titulo: string
  legenda: string
  imagemUrl: string
  formato: Formato
  criadaEm: string
  item: { tipo: TipoItem; id: string } | null
}

export type UsoFotosIa = { usadas: number; limite: number }

export type EstudioInicial = {
  marca: Marca
  /** false = a loja ainda não salvou a marca; as cores são sugestão. */
  marcaSalva: boolean
  fotosLigadas: boolean
  textoIaLigado: boolean
  fotoIa: { ligada: boolean; podeUsar: boolean } & UsoFotosIa
  ideias: Ideia[]
}

export type Resposta<T> = { ok: true; value: T } | { ok: false; message: string }

export type ModoFotoIa = "recorte" | "cenario"
export type SituacaoFotoIa =
  | { estado: "fazendo" }
  | { estado: "pronta"; foto: FotoDisponivel }
  | { estado: "falhou"; message: string }

export const ARTE_MAX_BYTES = 4 * 1024 * 1024
export const LOGO_MAX_BYTES = 1024 * 1024
