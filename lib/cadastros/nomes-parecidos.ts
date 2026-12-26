/**
 * Nomes repetidos de categoria, marca, fornecedor e serviço: reconhecer grafias do mesmo
 * nome ("WORDCELL PRIME" e "WORD CELL PRIME") e sugerir como ele deve ficar. Funções PURAS,
 * usadas na ficha de produto, na tela de arrumar nomes e no servidor.
 */
import { chaveNomeCadastro, compararNomesPtBR, limparTextoCadastro } from "@/lib/cadastros/nome-cadastro"

const LIGACAO = new Set(["a", "o", "e", "de", "da", "do", "das", "dos", "em", "para", "pra", "p"])

function singular(palavra: string): string {
  if (palavra.length < 4 || /\d/.test(palavra) || palavra.endsWith("ss")) return palavra
  if (palavra.endsWith("oes")) return `${palavra.slice(0, -3)}ao`
  if (/[aeo]is$/.test(palavra)) return `${palavra.slice(0, -2)}l`
  if (/[rz]es$/.test(palavra)) return palavra.slice(0, -2)
  return palavra.endsWith("s") ? palavra.slice(0, -1) : palavra
}

/** Sem caixa, acento, plural, sublinhado, espaço nem palavra de ligação. "com" e "sem" contam. */
export function assinaturaNome(nome: unknown): string {
  const partes = chaveNomeCadastro(nome).split(/[^\p{L}\d]+/u).filter(Boolean)
  const uteis = partes.filter((p) => !LIGACAO.has(p))
  return (uteis.length ? uteis : partes).map(singular).join("")
}

/** Uma letra a mais, a menos ou trocada ("Mateus" e "Matheus"). */
function umaLetraDeDiferenca(a: string, b: string): boolean {
  const [curto, longo] = a.length <= b.length ? [a, b] : [b, a]
  if (longo.length - curto.length > 1) return false
  let i = 0
  while (i < curto.length && curto[i] === longo[i]) i += 1
  return curto.slice(longo.length === curto.length ? i + 1 : i) === longo.slice(i + 1)
}

const numeros = (assinatura: string) => assinatura.replace(/\D+/g, " ").trim()

/** `igual`: mesmo nome escrito de outro jeito. `parecido`: pode ser o mesmo, só a pessoa sabe. */
export function compararNomes(a: unknown, b: unknown): "igual" | "parecido" | null {
  const x = assinaturaNome(a)
  const y = assinaturaNome(b)
  if (!x || !y) return null
  if (x === y) return "igual"
  // "iPhone 13" e "iPhone 14" diferem em um caractere e são coisas diferentes.
  if (numeros(x) !== numeros(y)) return null
  const [curto, longo] = x.length <= y.length ? [x, y] : [y, x]
  if (curto.length >= 4 && longo.startsWith(curto)) return "parecido"
  return curto.length >= 5 && umaLetraDeDiferenca(x, y) ? "parecido" : null
}

/** Opções que podem ser o nome digitado, as certas primeiro. */
export function nomesParecidos(digitado: string, opcoes: readonly string[], maximo = 3): string[] {
  const achados = opcoes.map((nome) => ({ nome, grau: compararNomes(digitado, nome) })).filter((o) => o.grau)
  return [...achados.filter((o) => o.grau === "igual"), ...achados.filter((o) => o.grau === "parecido")].slice(0, maximo).map((o) => o.nome)
}

/** Palavras de loja que têm escrita própria ou que costumam vir sem acento de planilhas. */
const ESCRITA: Record<string, string> = Object.fromEntries([
  "iPhone", "iPad", "HDMI", "USB", "LED", "PC", "TV", "SSD", "HD", "GPS", "PVC", "DVD", "CD", "RAM", "SIM", "MP3",
  "acessórios", "acessório", "eletrônicos", "eletrônico", "decoração", "domésticas", "domésticos", "térmicos", "térmico", "térmica",
  "películas", "película", "lâmpadas", "lâmpada", "máquina", "máquinas", "relógio", "relógios", "áudio", "vídeo", "memória", "memórias",
  "utilitários", "cosméticos", "informática", "elétrica", "elétricos", "peças", "peça", "serviços", "serviço", "manutenção", "alimentação",
].map((palavra) => [chaveNomeCadastro(palavra), palavra]))

/**
 * Como o nome deve ficar: sem sublinhado, só a primeira letra maiúscula e siglas preservadas.
 * Quem escreveu com maiúsculas e minúsculas escolheu a grafia, e ela é mantida.
 */
export function nomePadrao(nome: unknown): string {
  const original = limparTextoCadastro(nome)
  const limpo = limparTextoCadastro(original.replace(/_+/g, " "))
  const letras = limpo.replace(/[^\p{L}]/gu, "")
  const maiuscula = letras === letras.toLocaleUpperCase("pt-BR")
  if (!letras || (!maiuscula && letras !== letras.toLocaleLowerCase("pt-BR"))) return limpo
  const escrito = limpo.replace(/[\p{L}\d]+/gu, (palavra) => {
    const propria = ESCRITA[chaveNomeCadastro(palavra)]
    if (propria) return propria
    const sigla = maiuscula && (/\d/.test(palavra) || /^[^AEIOUYÀ-Ü]{2,4}$/i.test(palavra))
    return sigla ? palavra : palavra.toLocaleLowerCase("pt-BR")
  })
  return /^iP/.test(escrito) ? escrito : escrito.charAt(0).toLocaleUpperCase("pt-BR") + escrito.slice(1)
}

export type NomeEmUso = { nome: string; total: number; cadastrado: boolean }

export type GrupoNomes = {
  id: string
  /** `igual` e `escrita` são seguros; `parecido` só vale para o que a pessoa marcar. */
  tipo: "igual" | "parecido" | "escrita"
  /** Grafias do mesmo nome ficam na mesma linha; em `parecido`, a primeira linha é a mais usada. */
  linhas: NomeEmUso[][]
  para: string
}

const soma = (nomes: readonly NomeEmUso[]) => nomes.reduce((n, x) => n + x.total, 0)

/** `rotulo` = categoria e serviço, que têm escrita padrão. `preservar` = marca e fornecedor, nome próprio. */
export type EstiloNomes = "rotulo" | "preservar"

function melhorNome(nomes: readonly NomeEmUso[], estilo: EstiloNomes): string {
  if (estilo === "preservar") return limparTextoCadastro((nomes.find((n) => n.cadastrado) ?? nomes[0]).nome)
  const pronto = nomes.find((n) => nomePadrao(n.nome) === n.nome)
  return pronto ? pronto.nome : nomePadrao(nomes[0].nome)
}

export function sugerirGrupos(nomes: readonly NomeEmUso[], estilo: EstiloNomes): GrupoNomes[] {
  const porAssinatura = new Map<string, NomeEmUso[]>()
  for (const n of [...nomes].sort((a, b) => b.total - a.total || compararNomesPtBR(a.nome, b.nome))) {
    const chave = assinaturaNome(n.nome)
    if (chave) porAssinatura.set(chave, [...(porAssinatura.get(chave) ?? []), n])
  }
  const linhas = [...porAssinatura.values()]
  const grupos: GrupoNomes[] = []
  for (const linha of linhas) {
    const para = melhorNome(linha, estilo)
    if (linha.length > 1) grupos.push({ id: `igual:${linha[0].nome}`, tipo: "igual", linhas: [linha], para })
    else if (estilo === "rotulo" && para !== linha[0].nome) grupos.push({ id: `escrita:${linha[0].nome}`, tipo: "escrita", linhas: [linha], para })
  }
  // Parecidos se ligam em cadeia: "Cabos", "Cabos de celular" e "Cabo HDMI" aparecem juntos.
  const restantes = new Set(linhas)
  for (const inicio of linhas) {
    if (!restantes.delete(inicio)) continue
    const juntos = [inicio]
    for (const atual of juntos) for (const outra of restantes) {
      if (compararNomes(atual[0].nome, outra[0].nome) === "parecido") { restantes.delete(outra); juntos.push(outra) }
    }
    if (juntos.length < 2) continue
    // Fornecedor cadastrado é o destino natural; no resto, vence o mais usado.
    juntos.sort((a, b) => (estilo === "preservar" ? Number(b.some((n) => n.cadastrado)) - Number(a.some((n) => n.cadastrado)) : 0) || soma(b) - soma(a))
    grupos.push({ id: `parecido:${juntos[0][0].nome}`, tipo: "parecido", linhas: juntos, para: melhorNome(juntos[0], estilo) })
  }
  return grupos
}
