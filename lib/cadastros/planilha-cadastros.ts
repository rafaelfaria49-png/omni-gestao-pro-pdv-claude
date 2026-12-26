/**
 * Planilha (.xlsx) das listas do Cadastros HUB, gerada no navegador com os dados que a
 * própria tela já recebeu. Só produtos, serviços e modelos: clientes, fornecedores e
 * técnicos têm dado pessoal e a exportação deles depende de autorização
 * (docs/ai-execution/_evidence/CAD-R2-020-PRIVACY-20261015/GOVERNANCE.md).
 */

import type { EquipamentoModeloDTO, ProdutoDTO, ServicoDTO } from "@/app/actions/cadastros"
import { hasInvalidProductCommercial, productCommercialFromMetadata } from "@/lib/cadastros/product-commercial-contract"

type Xlsx = typeof import("xlsx")

export type ColunaPlanilha<T> = {
  titulo: string
  valor: (linha: T) => string | number | null
  /** Formato numérico do Excel; texto fica texto (código de barras não vira 7,89E+12). */
  formato?: string
  largura?: number
}

const DINHEIRO = "#,##0.00"
const PORCENTO = "0.0%"
const texto = (v: string | null | undefined) => (v && v !== "—" ? v : "")

export const COLUNAS_PRODUTOS: ColunaPlanilha<ProdutoDTO>[] = [
  { titulo: "Produto", valor: (p) => p.nome, largura: 42 },
  { titulo: "Código interno (SKU)", valor: (p) => texto(p.sku), largura: 22 },
  { titulo: "Código de barras", valor: (p) => texto(p.barras), largura: 18 },
  { titulo: "Categoria", valor: (p) => texto(p.categoria), largura: 20 },
  { titulo: "Marca", valor: (p) => texto(p.marca), largura: 16 },
  { titulo: "Fornecedor", valor: (p) => texto(p.fornecedor), largura: 24 },
  { titulo: "Estoque", valor: (p) => p.estoque, largura: 10 },
  {
    titulo: "Unidade",
    valor: (p) => (hasInvalidProductCommercial(p.metadata) ? "a revisar" : productCommercialFromMetadata(p.metadata).unidade),
    largura: 10,
  },
  { titulo: "Custo (R$)", valor: (p) => (p.custo > 0 ? p.custo : null), formato: DINHEIRO, largura: 12 },
  { titulo: "Preço (R$)", valor: (p) => (p.preco > 0 ? p.preco : null), formato: DINHEIRO, largura: 12 },
  { titulo: "Margem", valor: (p) => (p.custo > 0 && p.preco > 0 ? p.margem / 100 : null), formato: PORCENTO, largura: 10 },
  { titulo: "Garantia (dias)", valor: (p) => p.garantia, largura: 14 },
  { titulo: "Situação", valor: (p) => p.status, largura: 12 },
]

export const COLUNAS_SERVICOS: ColunaPlanilha<ServicoDTO>[] = [
  { titulo: "Serviço", valor: (s) => s.nome, largura: 40 },
  { titulo: "Categoria", valor: (s) => texto(s.categoria), largura: 20 },
  { titulo: "Tempo médio", valor: (s) => texto(s.tempo), largura: 14 },
  { titulo: "Custo (R$)", valor: (s) => s.custo, formato: DINHEIRO, largura: 12 },
  { titulo: "Preço (R$)", valor: (s) => (s.preco > 0 ? s.preco : null), formato: DINHEIRO, largura: 12 },
  { titulo: "Margem", valor: (s) => (s.margem ? s.margem / 100 : null), formato: PORCENTO, largura: 10 },
  { titulo: "Garantia (dias)", valor: (s) => s.garantia, largura: 14 },
  { titulo: "Situação", valor: (s) => s.status, largura: 12 },
]

export const COLUNAS_EQUIPAMENTOS: ColunaPlanilha<EquipamentoModeloDTO>[] = [
  { titulo: "Modelo", valor: (e) => e.name, largura: 32 },
  { titulo: "Marca", valor: (e) => e.brand, largura: 16 },
  { titulo: "Tipo", valor: (e) => e.type, largura: 16 },
  { titulo: "Ano", valor: (e) => e.year || null, largura: 8 },
  { titulo: "Tempo médio de reparo", valor: (e) => texto(e.averageRepairTime), largura: 20 },
  { titulo: "Peças compatíveis", valor: (e) => e.compatibleParts.join(", "), largura: 36 },
  { titulo: "Defeitos comuns", valor: (e) => e.commonDefects.join(", "), largura: 36 },
  { titulo: "Checklist recomendado", valor: (e) => e.recommendedChecklist.join(", "), largura: 36 },
  { titulo: "Situação", valor: (e) => (e.active ? "Ativo" : "Inativo"), largura: 12 },
]

/** Puro (recebe a biblioteca) para ser conferido em teste sem navegador. */
export function montarPlanilha<T>(XLSX: Xlsx, aba: string, colunas: ColunaPlanilha<T>[], linhas: readonly T[]) {
  const folha = XLSX.utils.aoa_to_sheet([
    colunas.map((c) => c.titulo),
    ...linhas.map((l) => colunas.map((c) => c.valor(l))),
  ])
  colunas.forEach((c, coluna) => {
    if (!c.formato) return
    for (let linha = 1; linha <= linhas.length; linha++) {
      const celula = folha[XLSX.utils.encode_cell({ r: linha, c: coluna })]
      if (celula?.t === "n") celula.z = c.formato
    }
  })
  folha["!cols"] = colunas.map((c) => ({ wch: c.largura ?? 16 }))
  const livro = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(livro, folha, aba)
  return livro
}

/** "produtos-2026-12-25.xlsx", com o dia do computador de quem baixou. */
export function nomeArquivoPlanilha(lista: string, agora = new Date()): string {
  const dois = (n: number) => String(n).padStart(2, "0")
  return `${lista}-${agora.getFullYear()}-${dois(agora.getMonth() + 1)}-${dois(agora.getDate())}.xlsx`
}

export async function baixarPlanilha<T>(lista: string, aba: string, colunas: ColunaPlanilha<T>[], linhas: readonly T[]) {
  const XLSX = await import("xlsx")
  XLSX.writeFile(montarPlanilha(XLSX, aba, colunas, linhas), nomeArquivoPlanilha(lista))
}

/** Lê todas as páginas da lista. Página que falha interrompe: nunca sai planilha pela metade. */
export async function juntarPaginas<T extends { id: string }>(
  lerPagina: (pagina: number) => Promise<{ linhas: T[]; total: number }>,
): Promise<T[]> {
  const porId = new Map<string, T>()
  for (let pagina = 1; ; pagina++) {
    const { linhas, total } = await lerPagina(pagina)
    const antes = porId.size
    for (const l of linhas) porId.set(l.id, l)
    if (porId.size >= total || linhas.length === 0 || porId.size === antes) return [...porId.values()]
  }
}
