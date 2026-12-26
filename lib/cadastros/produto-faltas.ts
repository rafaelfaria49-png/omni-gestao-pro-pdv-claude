/** O que ainda falta no cadastro do produto, na ordem em que mais atrapalha a venda. */
export type ProdutoParaConferir = { preco: number; categoria: string; fornecedor: string; foto?: string | null }

const vazio = (v: string) => !v.trim() || v.trim() === "—"

/** `foto` ausente = a loja não usa fotos: não é cobrada. `null` = a loja usa e o produto está sem. */
export function faltasDoProduto(p: ProdutoParaConferir): string[] {
  return [
    p.preco > 0 ? "" : "preço",
    vazio(p.categoria) ? "categoria" : "",
    vazio(p.fornecedor) ? "fornecedor" : "",
    p.foto === null ? "foto" : "",
  ].filter(Boolean)
}

/** "Falta preço e foto" · "Falta preço, categoria e foto". */
export function textoFaltas(faltas: readonly string[]): string {
  if (faltas.length === 0) return "Completo"
  const ultima = faltas[faltas.length - 1]
  return `Falta ${faltas.length === 1 ? ultima : `${faltas.slice(0, -1).join(", ")} e ${ultima}`}`
}
