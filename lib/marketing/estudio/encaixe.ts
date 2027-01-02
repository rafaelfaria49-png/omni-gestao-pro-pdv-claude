/** Quebra e tamanho de texto nas artes. Módulo PURO: quem chama diz quanto mede cada linha. */

/** Largura da linha com letra de tamanho 1. */
export type Medir = (linha: string) => number

export type Encaixe = { linhas: string[]; tamanho: number; altura: number }

/** Todas as formas de dividir as palavras em `partes` linhas. */
function* divisoes(palavras: string[], partes: number): Generator<string[]> {
  if (partes === 1) { yield [palavras.join(" ")]; return }
  for (let i = 1; i <= palavras.length - partes + 1; i++) {
    for (const resto of divisoes(palavras.slice(i), partes - 1)) yield [palavras.slice(0, i).join(" "), ...resto]
  }
}

/** A quebra que deixa a letra MAIOR dentro da caixa; quase empatadas, menos linhas e linhas parecidas. */
export function encaixar(medir: Medir, texto: string, caixa: { largura: number; altura: number; maximo: number; entrelinha: number; linhas: number }): Encaixe {
  const palavras = texto.trim().split(/\s+/).filter(Boolean).slice(0, 14)
  if (!palavras.length) return { linhas: [], tamanho: 0, altura: 0 }
  const opcoes: Array<Encaixe & { maisLarga: number }> = []
  for (let n = 1; n <= Math.min(caixa.linhas, palavras.length); n++) {
    for (const linhas of divisoes(palavras, n)) {
      const maisLarga = Math.max(...linhas.map(medir))
      const tamanho = Math.min(caixa.maximo, caixa.largura / maisLarga, caixa.altura / (n * caixa.entrelinha))
      opcoes.push({ linhas, tamanho, altura: tamanho * caixa.entrelinha * n, maisLarga })
    }
  }
  const corte = Math.max(...opcoes.map((o) => o.tamanho)) * 0.97
  const { linhas, tamanho, altura } = opcoes.filter((o) => o.tamanho >= corte)
    .sort((a, b) => a.linhas.length - b.linhas.length || a.maisLarga - b.maisLarga)[0]
  return { linhas, tamanho, altura }
}

/** Maior retângulo na proporção da foto que cabe na área. */
export function caber(largura: number, altura: number, area: { largura: number; altura: number }): { largura: number; altura: number } {
  const k = Math.min(area.largura / largura, area.altura / altura)
  return { largura: largura * k, altura: altura * k }
}
