/** Listas prontas da ficha: fornecedores (cadastro + nomes já usados em produtos) e tags. */
import { chaveNomeCadastro, compararNomesPtBR, limparTextoCadastro, unirNomesCadastro } from "@/lib/cadastros/nome-cadastro"
import { assinaturaNome } from "@/lib/cadastros/nomes-parecidos"

export type FornecedorOpcao = { nome: string; cnpj: string; total: number; cadastrado: boolean; ativo: boolean }

/**
 * O cadastro manda: "WORDCELL PRIME" usado em produtos soma em "WORD CELL PRIME" e não vira
 * uma segunda opção. Cadastrados primeiro, os mais usados no topo.
 */
export function montarFornecedores(
  cadastro: ReadonlyArray<{ name: string; document: string; active: boolean }>,
  uso: ReadonlyArray<{ nome: string; total: number }>,
): FornecedorOpcao[] {
  const opcoes: FornecedorOpcao[] = cadastro.map((f) => ({ nome: limparTextoCadastro(f.name), cnpj: f.document, total: 0, cadastrado: true, ativo: f.active }))
  for (const { nome: bruto, total } of uso) {
    const nome = limparTextoCadastro(bruto)
    if (!nome) continue
    const igual = opcoes.find((o) => chaveNomeCadastro(o.nome) === chaveNomeCadastro(nome))
      ?? opcoes.find((o) => o.cadastrado && o.ativo && assinaturaNome(o.nome) === assinaturaNome(nome))
    if (igual) igual.total += total
    else opcoes.push({ nome, cnpj: "", total, cadastrado: false, ativo: true })
  }
  return opcoes.sort((a, b) => Number(b.cadastrado) - Number(a.cadastrado) || b.total - a.total || compararNomesPtBR(a.nome, b.nome))
}

export const lerTags = (texto: string): string[] => texto.split(/[,;]/).map(limparTextoCadastro).filter(Boolean)

/** Liga ou desliga uma etiqueta no texto separado por vírgula, sem mexer nas outras. */
export function alternarTag(texto: string, tag: string): string {
  const atuais = lerTags(texto)
  const chave = chaveNomeCadastro(tag)
  const sem = atuais.filter((t) => chaveNomeCadastro(t) !== chave)
  return (sem.length === atuais.length ? [...atuais, tag] : sem).join(", ")
}

export const unirTags = (...listas: ReadonlyArray<readonly string[]>): string[] => unirNomesCadastro(...listas)
