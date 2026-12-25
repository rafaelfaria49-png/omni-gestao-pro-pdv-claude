/**
 * Tabela de telas · texto pronto para o cliente (núcleo puro).
 * Recebe só o que é público: nunca custo, sobra ou regra da loja.
 */
import { dinheiroCurto, garantiaPorExtenso, NOME_BRINDE, precificar, QUALIDADES_TELA, type ConfigTelas, type OpcoesTela, type QualidadeTela } from "./regra"

export type OpcaoPublica = { qualidade: QualidadeTela; nome: string; precoCentavos: number; garantia: string; texto: string }
export type TelaPublica = { id: string; marca: string; modelo: string; opcoes: OpcaoPublica[]; brindes: string[] }

export function telaPublica(m: { id: string; marca: string; modelo: string; opcoes: OpcoesTela }, config: ConfigTelas): TelaPublica {
  const opcoes: OpcaoPublica[] = []
  for (const qualidade of QUALIDADES_TELA) {
    const preco = precificar(m.opcoes[qualidade], config)
    if (!preco) continue
    const info = config.qualidades[qualidade]
    opcoes.push({ qualidade, nome: info.nome, precoCentavos: preco.precoCentavos, garantia: garantiaPorExtenso(info.garantiaDias), texto: info.texto })
  }
  return { id: m.id, marca: m.marca, modelo: m.modelo, opcoes, brindes: config.brindes.filter((b) => b.ativo).map((b) => NOME_BRINDE[b.id]) }
}

const ponto = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`)

export function respostaTela(t: TelaPublica): string {
  if (!t.opcoes.length) return ""
  const uma = t.opcoes.length === 1
  const linhas = t.opcoes.map((o) => {
    const detalhe = [o.texto ? ponto(o.texto) : "", `Garantia de ${o.garantia}.`].filter(Boolean).join(" ")
    return `*${o.nome}: ${dinheiroCurto(o.precoCentavos)}*\n${detalhe}`
  })
  const brinde = t.brindes.length
    ? `, e a ${t.brindes.join(" e a ")} ${t.brindes.length > 1 ? "vão" : "vai"} de brinde`
    : ""
  return [
    uma ? `Oi! A troca da tela do ${t.modelo} fica assim:` : `Oi! Para trocar a tela do ${t.modelo}, temos ${t.opcoes.length} opções:`,
    ...linhas,
    `Já está incluída a troca${brinde}. ${uma ? "Quer agendar?" : "Qual você prefere?"}`,
  ].join("\n\n")
}

export function perguntaModelo(candidatos: readonly { modelo: string }[]): string {
  const nomes = candidatos.map((c) => c.modelo)
  if (nomes.length === 1) return `Oi! Só para eu te passar o valor certo: o seu aparelho é o ${nomes[0]}?`
  return `Oi! Só para eu te passar o valor certo: qual é o seu aparelho, ${nomes.slice(0, -1).join(", ")} ou ${nomes[nomes.length - 1]}?`
}
