/**
 * Perguntas sobre a loja (vendas, produtos, OS, clientes) → plano de consulta. Puro e determinístico.
 *
 * Só reconhece perguntas; "vendi um celular por 800" continua sendo lançamento. O que não é reconhecido
 * volta como null e o motor diz que não sabe responder: nunca adivinha nem troca de assunto.
 */
import { DIA_COM_MES, DIA_DA_SEMANA, FAIXA_DA_SEMANA, inicioMes, inicioSemana, periodoDito, type PeriodoConsulta } from "./datas"
import { normalizarTexto } from "./texto"
import type { FiltroOrdens, FormaVenda, PlanoConsulta, SituacaoOrdem } from "./tipos"

const SAUDACAO = /^(?:(?:oi|ola|opa|bom dia|boa tarde|boa noite|por favor|me (?:fala|diz|diga|mostra)|e ai|ai|e|entao|assistente) )+/
const INTERROGATIVA = /^(?:(?:hoje |ontem )?(?:vendi|vendeu|vendemos|gastei|recebi|faturei) )?(?:quanto|quantos|quantas|quais|qual|quando|quem|como|onde|cade|o que|oque)\b|^(?:eu )?(?:quero|queria|gostaria|preciso|precisava|pode|poderia|consegue|tem como)(?: de| me)* (?:saber|ver|dizer|falar|mostrar|informar|consultar)\b/

/** Pergunta de verdade: começa com palavra interrogativa ou termina em "?". */
export function ehPergunta(texto: string, original: string): boolean {
  return INTERROGATIVA.test(texto.replace(SAUDACAO, "")) || /\?\s*$/.test(original.trim())
}

// ─── Nomes ditos na pergunta ───────────────────────────────────────────────

const TRATAMENTO = new Set(["o", "a", "os", "as", "um", "uma", "seu", "sr", "sra", "senhor", "senhora", "dona", "cliente", "do", "da", "de"])
/** Fim do nome: "Maria na loja", "João este mês". */
const FIM_DO_NOME = new Set(["na", "no", "nas", "nos", "em", "este", "esse", "esta", "essa", "neste", "nesse", "nesta", "nessa", "hoje", "ontem", "ate",
  "ja", "ainda", "me", "mais", "que", "quanto", "quantas", "quantos", "fez", "e", "com", "para", "pra", "pro", "por", "agora", "aqui", "la", "foi", "ficou", "fica", "mesmo", "ultimo", "ultimos", "ultima"])
/** Nunca é nome de cliente: "quanto a gente deve", "compras do mês". */
const NAO_E_CLIENTE = new Set(["estou", "to", "tou", "estamos", "vou", "vamos", "fiquei", "tenho", "temos", "tem", "devo", "eu", "nos", "gente", "voce", "voces", "ele", "ela", "eles", "elas", "alguem", "todos", "todo", "tudo", "total",
  "loja", "lojas", "empresa", "firma", "negocio", "clientes", "pessoal", "povo", "galera", "mes", "ano", "semana", "dia", "dias", "periodo",
  "fornecedor", "fornecedores", "banco", "cartao", "conta", "contas", "caixa", "pdv", "estoque", "mercado", "meu", "minha", "meus", "minhas", "nosso", "nossa",
  "venda", "vendas", "servico", "servicos", "compra", "compras", "vista", "prazo", "pix", "dinheiro", "credito", "debito",
  "janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"])
const LIGACAO = new Set(["da", "de", "do", "das", "dos"])

function nomeDoTrecho(trecho: string | undefined): string | null {
  const palavras = (trecho ?? "").split(" ").filter(Boolean)
  while (palavras.length && TRATAMENTO.has(palavras[0])) palavras.shift()
  const nome: string[] = []
  for (const [i, p] of palavras.entries()) {
    if (FIM_DO_NOME.has(p) || nome.length === 6) break
    if (LIGACAO.has(p) && (!palavras[i + 1] || FIM_DO_NOME.has(palavras[i + 1]) || NAO_E_CLIENTE.has(palavras[i + 1]))) break
    if (!/^[a-z][a-z'-]*$/.test(p) || NAO_E_CLIENTE.has(p)) return nome.length ? nome.join(" ") : null
    nome.push(p)
  }
  return nome.join("").length >= 2 ? nome.join(" ") : null
}

/** Devolve o trecho como foi escrito (com acento), com iniciais maiúsculas quando é nome de pessoa. */
function comoEscrito(original: string, normalizado: string, pessoa: boolean): string {
  const alvo = normalizado.split(" "), palavras = original.split(/[^\p{L}\p{N}'-]+/u).filter(Boolean)
  const i = palavras.findIndex((_, k) => alvo.every((a, j) => normalizarTexto(palavras[k + j] ?? "") === a))
  const escrito = i < 0 ? alvo : palavras.slice(i, i + alvo.length)
  return escrito.map(p => (pessoa && !LIGACAO.has(p.toLowerCase()) ? p[0].toUpperCase() + p.slice(1) : p.toLowerCase())).join(" ")
}

// ─── Produto ───────────────────────────────────────────────────────────────

const PERIODO_NO_TEXTO = /\b(?:(?:hoje|ontem)|(?:n?est[ea]|n?ess[ea]|n[oa]|d[oa]) (?:mes|semana|ano|dia)(?: (?:passad[oa]|anterior|inteir[oa]))?|(?:n?os )?ultimos \d+ dias|(?:em|de|do|no) (?:mes de )?(?:janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)(?: (?:de )?20\d\d)?|(?:no |do )?dia \d+(?: de \w+)?|\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\b/g
const DATA_NO_TEXTO = new RegExp(`(?:\\b(?:em|no|do|de) )?(?:\\bdia )?(?:\\b\\d{1,2} (?:a|ao|ate|e) (?:o )?(?:dia )?)?${DIA_COM_MES}|(?:\\bn[oa] )?(?:${FAIXA_DA_SEMANA})|${DIA_DA_SEMANA}`, "g")
const LOJA_NO_TEXTO = /\b(?:n?a|da|pela|para a|pra) (?:minha |nossa )?(?:loja|empresa|firma)(?: \d{1,2})?\b/g

function singular(p: string): string {
  if (p.length < 4) return p
  if (/oes$/.test(p)) return p.replace(/oes$/, "ao")
  if (/(?:r|z)es$/.test(p)) return p.slice(0, -2)
  if (/ns$/.test(p)) return p.replace(/ns$/, "m")
  if (/[aeou]is$/.test(p)) return p.replace(/is$/, "l")
  return /[^s]s$/.test(p) ? p.slice(0, -1) : p
}

function produtoDoTrecho(trecho: string | undefined, original: string): { produto: string; produtoDito: string } | null {
  const limpo = (trecho ?? "").replace(DATA_NO_TEXTO, " ").replace(PERIODO_NO_TEXTO, " ").replace(LOJA_NO_TEXTO, " ").replace(/\s+/g, " ").trim()
    .replace(/^(?:(?:unidades?|pecas?|itens?)\b ?)?(?:(?:de|da|do|em|com)\b ?)?/, "")
  if (!/^[a-z0-9][a-z0-9 ./-]{1,59}$/.test(limpo)) return null
  const termos = limpo.split(" ").filter(p => !/^(?:d?[aeo]s?|para|pra|pro|ao|ate|em|com|n[oa]s?)$/.test(p))
  return termos.length ? { produto: termos.map(singular).join(" "), produtoDito: termos.map(p => comoEscrito(original, p, false)).join(" ") } : null
}

// ─── Ordens de serviço ─────────────────────────────────────────────────────

const SITUACAO_NA_FRASE = "abertas?|em aberto|prontas?|atrasadas?|aguardando|esperando|entregues?|canceladas?|paradas?|aprovadas?|em andamento|em execucao|em diagnostico|pendentes?"
const OS_MINUSCULA = new RegExp(`\\b(?:quantas|minhas|nossas|alguma|da|na|uma|nova|novas|as) os\\b|\\bos (?:que )?(?:(?:estao|esta|tao|ta|foram|tem) )?(?:${SITUACAO_NA_FRASE}|entraram|chegaram)\\b|\\bos (?:n|no|numero|-)? ?\\d+`)
const APARELHO_DO_CLIENTE = /\b(?:celular|aparelho|telefone|iphone|notebook|tablet|conserto|reparo|servico|ordem de servico) d[oa] (.+?) (?:(?:ja|ainda|nao) )*(?:esta|ta|ficou|fica|foi)\b/

function falaDeOrdem(texto: string, original: string): boolean {
  if (/\borde(?:m|ns) de servicos?\b/.test(texto)) return true
  // "OS" em maiúsculas dentro de uma frase normal; tudo em maiúsculas não distingue do artigo.
  if (/(?:^|[^\p{L}])O\.?S\.?(?![\p{L}])/u.test(original) && /\p{Ll}/u.test(original)) return true
  return /\bo\.s\b/.test(texto) || OS_MINUSCULA.test(texto) || /\b(?:consertos?|reparos?)\b/.test(texto)
    || /\b(?:para|pra) (?:consertar|arrumar)\b/.test(texto) || /\baparelhos? (?:que )?(?:(?:estao|esta|tao|ta) )?(?:prontos?|parados?|atrasados?|aguardando|esperando|em conserto|para entregar|pra entregar)\b/.test(texto)
}

const SITUACOES: Array<[RegExp, SituacaoOrdem]> = [
  [/\b(?:aguardando|esperando|falta|faltando) (?:a |as |de )?pecas?\b/, "aguardando_peca"],
  [/\b(?:aguardando|esperando) (?:a |o )?(?:aprovacao|cliente|autorizacao|resposta)\b/, "aguardando_aprovacao"],
  [/\bdiagnostico\b|\bem analise\b/, "diagnostico"], [/\bem execucao\b|\bna bancada\b/, "em_execucao"],
  [/\baprovadas?\b/, "aprovado"], [/\bcancelad[ao]s?\b/, "cancelada"],
]

function planoDeOrdens(texto: string, original: string, periodo: PeriodoConsulta, ditoPeriodo: boolean): PlanoConsulta {
  const base = { tipo: "ORDENS" as const, ...periodo }
  const numero = texto.match(/\b(?:o\.?s|ordem(?: de servico)?) ?(?:n|no|nº|n°|numero|#|-)? ?((?:20\d\d-)?\d+)\b/)?.[1]
  if (numero) return { ...base, ordens: { recorte: "TODAS", numero } }
  const nome = nomeDoTrecho(texto.match(APARELHO_DO_CLIENTE)?.[1]
    ?? texto.match(new RegExp(`\\b(?:o\\.?s|orde(?:m|ns) de servicos?|consertos?)(?: (?:${SITUACAO_NA_FRASE}))? d[oa] (.+)$`))?.[1])
  const cliente = nome ? { cliente: comoEscrito(original, nome, true) } : {}
  const situacao = SITUACOES.find(([re]) => re.test(texto))?.[1]
  const plano = (recorte: FiltroOrdens["recorte"], extra: Partial<FiltroOrdens> = {}): PlanoConsulta => ({ ...base, ordens: { recorte, ...extra, ...cliente } })
  if (texto.match(APARELHO_DO_CLIENTE) && nome) return plano("TODAS")
  if (/\batrasad[ao]s?\b|\bfora do prazo\b|\bvencid[ao]s?\b/.test(texto)) return plano("ATRASADAS")
  if (situacao === "cancelada") return plano(ditoPeriodo ? "ENTRARAM" : "TODAS", { situacao })
  if (situacao) return plano("ABERTAS", { situacao })
  if (/\bpront[ao]s?\b|\b(?:para|pra) (?:entregar|retirar|retirada)\b/.test(texto)) return plano("PRONTAS")
  if (/\bentreg(?:ue|ues|uei|uemos|amos|ou)\b|\b(?:conclui|concluidas?|terminei|finalizei|finalizadas?)\b/.test(texto)) return plano("ENTREGUES")
  if (/\b(?:entraram|entrou|chegaram|chegou|abri|abrimos|foram abertas|novas?)\b/.test(texto)) return plano("ENTRARAM")
  if (/\babertas?\b|\bem aberto\b|\bem andamento\b|\bpendentes?\b|\bparad[ao]s?\b|\bagora\b/.test(texto)) return plano("ABERTAS")
  if (nome) return plano("TODAS")
  return plano(ditoPeriodo ? "ENTRARAM" : "ABERTAS")
}

// ─── Entrada ───────────────────────────────────────────────────────────────

const DEVE = "(?:deve|devem|devendo|(?:esta|ta|estao|tao) (?:me |nos )?devendo|tem (?:em aberto|(?:para|pra|a|que) (?:me )?pagar)|falta (?:me )?pagar)"
const VENDER = "(?:vendi|vendeu|vendemos|foi vendid[oa]|foram vendid[oa]s|saiu|sairam)"
const QUEM_VENDEU = "(?:(?:eu|nos|a gente|a loja|a empresa|minha loja|nossa loja|ja) )*"
/** Recortes que o sistema não responde por aqui: melhor dizer que não sabe do que responder outra coisa. */
const FORA_DO_ALCANCE = /\b(?:vendedor(?:a|es)?|comiss(?:ao|oes)|funcionari[oa]s?|acima de|abaixo de|maior que|menor que|de manha|da manha|a tarde|da tarde|a noite|da noite|por hora|que horas?|margem|lucro)\b|\b(?:qual|que) (?:foi )?(?:o )?(?:dia|mes|hora|horario|semana)\b|\bmelhor (?:dia|mes|cliente)\b|\bcliente (?:que )?mais\b|\bultimas? vendas?\b|\bpor (?:dia|semana|mes)\b/

export const foraDoAlcance = (texto: string) => FORA_DO_ALCANCE.test(texto)

/** null = não é pergunta sobre a loja que eu saiba responder. "FORA" = é, mas não há consulta para ela. */
export function perguntaDaLoja(texto: string, original: string, hoje: string): PlanoConsulta | "FORA" | null {
  // O que saiu do bolso ou entrou no caixa continua nas consultas financeiras existentes.
  if (/\b(?:comprei|compramos|devo|devemos|gastei|gastamos|gastos?|despesas?|paguei|pagamos|recebi|recebemos|entrou|entradas|receitas?|saldo|faturas?|limites?)\b/.test(texto)) return null
  const dito = periodoDito(texto, hoje)
  const periodo = dito ?? { dataInicio: inicioMes(hoje), dataFim: hoje, rotulo: "neste mês" }
  const pessoa = (nome: string) => comoEscrito(original, nome, true)

  // Quanto o cliente deve / quem deve.
  if (/\b(?:ele|ela|eles|elas) (?:ainda )?(?:me |nos )?(?:deve|devem|(?:esta|ta|estao|tao) (?:me )?devendo)\b/.test(texto)) return "FORA"
  const atrasados = /\batrasad[ao]s?\b|\bem atraso\b|\bvencid[ao]s?\b|\binadimplen\w*/.test(texto)
  if (/\bquem\b.*\b(?:deve|devem|devendo|atrasad\w+|em atraso)\b|\bclientes?\b.*\b(?:devem|devendo|devedores|em atraso|atrasad[oa]s?|vencid[oa]s?)\b|\b(?:devedores|inadimplen\w*)\b/.test(texto)) {
    return { tipo: "DEVEDORES", ...periodo, ...(atrasados ? { somenteAtrasados: true } : {}) }
  }
  const devedor = nomeDoTrecho(texto.match(new RegExp(`\\bquanto (?:e )?(?:que )?(.+?) (?:ainda |ja )?(?:me |nos )?${DEVE}\\b`))?.[1]
    ?? texto.match(/\b(?:a|para|pra|que|falta) receber d[oae] (.+)$/)?.[1] ?? texto.match(/\bfalta (?:para |pra )?(.+?) (?:me )?pagar\b/)?.[1]
    ?? texto.replace(SAUDACAO, "").match(/^((?:o|a|seu|dona) .+?) (?:ja |ainda nao |nao )?(?:me )?pagou\b/)?.[1]
    ?? texto.match(/\b(?:divida|debitos?|fiado|pendencias?|carne) d[oa] (.+)$/)?.[1]
    ?? texto.replace(SAUDACAO, "").match(new RegExp(`^((?:o |a |seu |dona )?(?!quanto|quantos|quantas|quais|qual|quem|estou|to |tou )[a-z][a-z ]*?) (?:ainda |ja )?(?:me |nos )?${DEVE}\\b`))?.[1])
  if (devedor) return { tipo: "CLIENTE_DEVE", ...periodo, cliente: pessoa(devedor) }

  // O que o cliente comprou.
  const comprador = nomeDoTrecho(texto.match(/\b(?:o que|oque|quanto|quantas vezes|quando) (?:foi )?(?:que )?(.+?) (?:ja )?(?:mais )?(?:comprou|gastou|levou)\b/)?.[1]
    ?? texto.match(/\b(?:ultima compra|ultimas compras|compras|historico) d[oa] (.+)$/)?.[1] ?? texto.match(/\bcompras (?:que )?(.+?) fez\b/)?.[1]
    ?? texto.match(/\b(?:vendi|vendemos|vendeu|vendas) (?:para|pra|pro|ao) (.+)$/)?.[1])
  if (comprador) return { tipo: "COMPRAS_CLIENTE", ...periodo, cliente: pessoa(comprador), ...(dito ? {} : { semPeriodo: true }) }
  if (/\ba receber\b|\b(?:para|pra) receber\b|\bme devem\b|\bestao me devendo\b/.test(texto)) return null

  const vendas = /\b(?:a prazo|fiado|vendi|vendeu|vendemos|vendid[oa]s?|vendas?|vende|sai mais|mais sai|mais saiu|faturei|faturou|faturamos|faturamento)\b/.test(texto)
  const ordens = falaDeOrdem(texto, original) || APARELHO_DO_CLIENTE.test(texto)
  if (!vendas && !ordens) return null
  if (FORA_DO_ALCANCE.test(texto)) return "FORA"
  // "quanto a Maria vendeu?" é resultado de vendedor, não da loja.
  if (nomeDoTrecho(texto.match(/\bquant[oa]s? (?:vendas )?((?:o|a) .+?) (?:vendeu|faturou|fez)\b/)?.[1])) return "FORA"

  if (ordens) {
    const valor = /\bquanto\b/.test(texto) && !/\b(?:o\.?s|ordem(?: de servico)?) ?(?:n|no|numero|#|-)? ?\d/.test(texto) && !APARELHO_DO_CLIENTE.test(texto)
    return valor ? { tipo: "VENDAS", ...periodo, soOrdens: true } : planoDeOrdens(texto, original, periodo, dito !== null)
  }

  if (/\bcompar\w*|\bem relacao a[os]?\b|\bversus\b|\bvs\b|\b(?:mais|menos|melhor|pior) (?:do )?que\b/.test(texto)) {
    const base = /\bsemana\b/.test(texto) ? { dataInicio: inicioSemana(hoje), dataFim: hoje, rotulo: "nesta semana" }
      : /\b(?:hoje|ontem)\b/.test(texto) ? { dataInicio: hoje, dataFim: hoje, rotulo: "hoje" }
        : { dataInicio: inicioMes(hoje), dataFim: hoje, rotulo: "neste mês" }
    return { tipo: "VENDAS", ...base, comparar: true }
  }
  if (/\bmais (?:foi |foram )?(?:vend\w+|sai|saiu|sairam)\b|\b(?:vend\w+|sai|saiu) mais\b/.test(texto)) {
    // "qual acessório mais vendido?" é um recorte; "qual produto" e "o que" são o ranking inteiro.
    const tipo = produtoDoTrecho(texto.match(/\b(?:qual|quais|que) (?:(?:e|foi|foram|sao) )?(?:(?:o|a|os|as) )?(.+?) (?:(?:que|e|foi|foram) )*mais (?:vend|sai)/)?.[1], original)
    return { tipo: "PRODUTOS", ...periodo, ...(tipo && !/^(?:produto|item|peca|mercadoria|coisa|que)\b/.test(tipo.produto) ? tipo : {}) }
  }
  if (new RegExp(`\\b(?:quais|que) (?:os |as )?(?:produtos|itens|pecas|mercadorias)\\b|\\bo ?que ${QUEM_VENDEU}${VENDER}\\b`).test(texto)) return { tipo: "PRODUTOS", ...periodo }

  const forma = formaDaVenda(texto)
  const quantos = texto.match(new RegExp(`\\bquant[oa]s (.+?) (?:que )?${QUEM_VENDEU}${VENDER}\\b`))?.[1]
  if (quantos && /^(?:produtos?|itens?|pecas?|coisas|mercadorias?)$/.test(quantos)) return { tipo: "PRODUTOS", ...periodo }
  const deQue = forma ? undefined : texto.match(/\b(?:vendi|vendeu|vendemos|vendas?|faturei|faturou|faturamos|faturamento) ((?:de|em|com) .+)$/)?.[1]
  if (deQue && /^(?:de|em|com) servicos?\b/.test(deQue)) return { tipo: "VENDAS", ...periodo, soOrdens: true }
  const produto = produtoDoTrecho(quantos && !/^(?:vendas?|vezes|reais|dinheiro)\b/.test(quantos) ? quantos : deQue, original)
  if (produto) return { tipo: "PRODUTOS", ...periodo, ...produto }
  if (/\bfatur(?:ei|ou|amos|amento)\b/.test(texto) && !forma) return { tipo: "FATURAMENTO", ...periodo }
  return { tipo: "VENDAS", ...periodo, ...(forma ? { formaVenda: forma } : {}) }
}

function formaDaVenda(texto: string): FormaVenda | undefined {
  if (/\ba vista\b/.test(texto)) return "a vista"
  if (/\ba prazo\b|\bfiado\b|\bcrediario\b|\bno carne\b|\bparcelad[oa]s?\b/.test(texto)) return "a prazo"
  if (/\bpix\b/.test(texto)) return "pix"
  if (/\bdinheiro\b|\bespecie\b/.test(texto)) return "dinheiro"
  if (/\bdebito\b/.test(texto)) return "debito"
  if (/\bcredito\b/.test(texto)) return "credito"
  return /\bcartao\b|\bcartoes\b/.test(texto) ? "cartao" : undefined
}
