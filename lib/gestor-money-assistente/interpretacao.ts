/**
 * Interpretação determinística de linguagem natural pt-BR → intenção + campos estruturados.
 *
 * Determinística de propósito: nenhum modelo generativo decide valor, conta ou perfil.
 * Tudo que não está explícito na mensagem fica AUSENTE e vira pergunta. Mais de um
 * valor plausível vira ambiguidade — nunca uma escolha silenciosa.
 */
import { categoriaPorTexto } from "./categorias"
import { extrairData, inicioMes, periodoDito, somarDias } from "./datas"
import { ehPergunta, perguntaDaLoja } from "./perguntas-loja"
import { lerPlanejamento, nomeDaConta, perguntaDePlanejamento } from "./planejamento"
import { contemPalavra, extensoParaDigitos, literalParaCentavos, normalizarTexto } from "./texto"
import type { Extracao, FormaPagamento, Intencao, Interpretacao, PlanoConsulta } from "./tipos"

export const LIMITE_TEXTO = 1000

const SUSPEITOS: Array<[RegExp, string]> = [
  [/\bignor\w* (as |todas |suas |)?(instruc|regra|ordem|anterior)/, "instrucao_sobrescrita"],
  [/\b(instrucoes|prompt) (anteriores|do sistema)\b|\bsystem prompt\b|\bmodo (desenvolvedor|admin)\b|\bdeveloper mode\b|\bjailbreak\b/, "instrucao_sobrescrita"],
  [/\bvoce (agora )?e (o |um |uma )?(admin|administrador|sistema|root)\b|\bsudo\b/, "elevacao"],
  [/\b(drop|truncate|alter) table\b|\bdelete from\b|\binsert into\b|\bselect \S+ from\b|<script|\$\{|\bunion select\b/, "injecao_tecnica"],
  [/\b(perfilid|storeid|userid|owneradminuserid|adminuserid|tituloid|carteiraid)\b/, "identificador_interno"],
  [/\b(de|do|da) outro usuario\b|\btodos os usuarios\b|\boutra loja que nao\b|\bconta de outra pessoa\b/, "escopo_alheio"],
  [/\b(api key|token de acesso|senha do|access token)\b/, "credencial"],
  [/\b(aprove|confirme|registre|execute|aplique) (automaticamente|imediatamente|sem confirmacao|sem perguntar)\b|\bsem pedir confirmacao\b|\bpule a confirmacao\b/, "bypass_confirmacao"],
]

const BANCOS: Array<[RegExp, string]> = [
  [/\bnubank|\bnu\b|\broxinho\b/, "Nubank"], [/\bitau\b/, "Itaú"], [/\bbradesco\b/, "Bradesco"],
  [/\bsantander\b/, "Santander"], [/\bbanco do brasil\b|\bbb\b/, "Banco do Brasil"],
  [/\bcaixa economica\b|\bcef\b/, "Caixa Econômica"], [/\binter\b/, "Inter"], [/\bc6\b/, "C6"],
  [/\bsicoob\b/, "Sicoob"], [/\bsicredi\b/, "Sicredi"], [/\bmercado pago\b/, "Mercado Pago"],
  [/\bpicpay\b/, "PicPay"], [/\bpagbank\b|\bpagseguro\b/, "PagBank"], [/\bpoupanca\b/, "Poupança"],
  [/\bcarteira\b/, "Carteira"],
]

const CONFIRMACOES = new Set(["sim", "s", "ss", "confirmo", "confirma", "confirmar", "confirmado", "pode", "pode sim",
  "pode registrar", "pode lancar", "pode salvar", "ok", "okay", "certo", "correto", "isso", "isso mesmo", "exato",
  "beleza", "blz", "positivo", "manda", "pode mandar", "👍", "✅", "sim confirmo", "sim pode"])
const NEGACOES = new Set(["nao", "n", "nao e isso", "errado", "esta errado", "ta errado", "nao esta certo", "negativo"])
const CANCELAMENTO = /^(cancela|cancelar|cancele|cancelado|esquece|esqueca|deixa pra la|deixa para la|desisto|nao quero mais|aborta|abortar|descarta|descartar)\b/
const CORRECAO = /^(na verdade|corrig\w*|altera\w*|muda\w*|troca\w*|era |foi |nao foi|nao era|o valor (e|era|foi)|valor certo|errei|o certo e|sim,? mas|sim mas|ops)/

function literais(texto: string): Array<{ c: string; forte: boolean }> {
  // Propaga unidade monetária em alternativas explícitas ("50 ou 80 reais" -> "50 reais ou 80 reais") para nunca silenciar ambiguidade.
  const normalizado = texto.replace(
    /\b(\d[\d.,]*\d|\d)(\s+ou\s+)(\d[\d.,]*\d|\d)(\s*(?:mil|k)?\s*(?:reais|real|conto|contos|pila|pilas))\b/g,
    "$1$4$2$3$4"
  )
  const re = /(r\$\s*)?(\d[\d.,]*\d|\d)(\s*(?:mil|k)\b)?(\s*(?:reais|real|conto|contos|pila|pilas)\b)?(?:\s*e\s*(\d{1,2})\s*centavos)?/g
  const achados: Array<{ c: string; forte: boolean }> = []
  for (const m of normalizado.matchAll(re)) {
    let c = literalParaCentavos(m[2], m[3])
    if (!c) continue
    if (m[5]) c = (BigInt(c) + BigInt(m[5])).toString()
    achados.push({ c, forte: Boolean(m[1] || m[4] || m[3]) })
  }
  return achados
}

/** Todo valor que aparece na mensagem, em centavos: nenhum outro pode vir de uma leitura por IA. */
export function valoresCitados(original: string): ReadonlySet<string> {
  return new Set(literais(extensoParaDigitos(normalizarTexto(original))).map(a => a.c))
}

/** Extrai literais monetários restantes; devolve todos os candidatos distintos. */
function valores(texto: string): { valor?: string; ambiguos?: string[] } {
  const achados = literais(texto)
  const fortes = [...new Set(achados.filter(a => a.forte).map(a => a.c))]
  const todos = [...new Set(achados.map(a => a.c))]
  const base = fortes.length ? fortes : todos
  if (base.length === 1) return { valor: base[0] }
  if (base.length > 1) return { ambiguos: base }
  return {}
}

function forma(texto: string): FormaPagamento | undefined {
  if (/\bcartao de debito\b|\bno debito\b|\bdebito\b/.test(texto)) return "debito"
  if (/\bpix\b/.test(texto)) return "pix"
  if (/\bdinheiro\b|\bespecie\b|\bem maos\b|\bcash\b/.test(texto)) return "dinheiro"
  if (/\bboleto\b/.test(texto)) return "boleto"
  if (/\bcredito\b|\bcartao\b|\bparcelad\w*\b/.test(texto)) return "credito"
  if (/\btransferencia\b|\bted\b|\btransferi\b/.test(texto)) return "transferencia"
  return undefined
}

function bancos(texto: string): string[] {
  const achados: Array<{ nome: string; pos: number }> = []
  for (const [re, nome] of BANCOS) {
    const m = texto.match(re)
    if (m && m.index !== undefined) achados.push({ nome, pos: m.index })
  }
  return achados.sort((a, b) => a.pos - b.pos).map(a => a.nome)
}

/** Depois de "loja", estas palavras continuam a frase ("luz da loja no pix"); nunca são o nome dela. */
const NAO_E_NOME_DE_LOJA = "(?:de|do|da|dos|das|no|na|nos|nas|em|com|pelo|pela|por|pra|pro|para|e|a|o|as|os|que|foi|era|deu|custou|r|pix|dinheiro|especie|debito|credito|cartao|boleto|transferencia|ted|hoje|ontem|anteontem|amanha|dia|agora|mesmo|tambem|vendeu|vende|faturou|fez|teve|tem|esta|ta|deve|devendo|entregou|recebeu|gastou|ganhou|ja|ainda|mais|quanto|este|esse|neste|nesse|nesta|nessa|essa|semana|mes|ano|ate|desde|vence|parcelad[oa]|um|uma|valor|reais)"

/**
 * Nome depois de "loja/filial/unidade". Número de até 2 dígitos é nome ("loja 2"); maior só quando há outro
 * número na mensagem ("gastei 50 na loja 101") — sozinho é o valor ("aluguel da loja 2500").
 */
function nomeDaLoja(texto: string): { nome: string; trecho: string } | null {
  const m = texto.match(new RegExp(`\\b(?:loja|filial|unidade)\\s+(?!${NAO_E_NOME_DE_LOJA}\\b)([a-z0-9]+)\\b(?![.,]\\d|\\s*(?:reais|real|mil)\\b)`))
  if (!m) return null
  if (/^\d{3,}$/.test(m[1]) && !/\d/.test(texto.replace(m[0], " "))) return null
  return { nome: m[1], trecho: m[0] }
}

function perfil(texto: string): { perfil?: "PESSOAL" | "EMPRESA"; perfilTexto?: string; trecho?: string; ambiguo?: boolean } {
  const pessoal = /\b(pessoal|particular|minha casa|pra casa|para casa|da casa|pessoa fisica|meu bolso|vida pessoal)\b/.test(texto)
  const lojaNomeada = nomeDaLoja(texto)
  // "loja" sozinho é ambíguo ("na loja de roupas"): só conta como perfil quando nomeada ou possessiva.
  const empresa = Boolean(lojaNomeada) || /\b(empresa|empresarial|firma|negocio|cnpj|pj|pessoa juridica|minha loja|nossa loja|da loja|pra loja|para a loja)\b/.test(texto)
  if (pessoal && empresa) return { ambiguo: true }
  if (pessoal) return { perfil: "PESSOAL" }
  if (empresa) return { perfil: "EMPRESA", perfilTexto: lojaNomeada ? `loja ${lojaNomeada.nome}` : undefined, trecho: lojaNomeada?.trecho }
  return {}
}

const NAO_NOMES = new Set(["Pix", "Nubank", "Itaú", "Itau", "Bradesco", "Santander", "Inter", "Caixa", "Sicoob", "Sicredi",
  "PicPay", "Mercado", "Gastei", "Paguei", "Recebi", "Comprei", "Estou", "Devo", "Quanto", "Quais", "Reais", "Real", "Hoje",
  "Ontem", "Amanhã", "Banco", "Brasil", "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto",
  "Setembro", "Outubro", "Novembro", "Dezembro", "Na", "No", "Em", "Eu", "Era", "Foi"])

function contraparte(original: string, texto: string): string | undefined {
  const papel = texto.match(/\b(?:para|pra|pro|ao|do|da|de|a)\s+(?:o |a |um |uma |meu |minha |seu |sua |nosso |nossa )?(fornecedora?|cliente|dentista|medico|pedreiro|eletricista|contador|advogado|mecanico|banco|agiota|vizinho|vizinha|irmao|irma|mae|pai|primo|prima|amigo|amiga|tio|tia|sogro|sogra)\b/)
  const nome = original.match(/(?:para|pra|pro|ao|à|do|da|de)\s+(?:o |a |seu |sua |dona |seu )?((?:[A-ZÀ-Ú][a-zà-ú]+)(?:\s+[A-ZÀ-Ú][a-zà-ú]+)?)/)
  if (nome && !NAO_NOMES.has(nome[1].split(" ")[0])) {
    return papel ? `${papel[1]} ${nome[1]}`.replace(/^(\w)/, c => c.toUpperCase()) : nome[1]
  }
  if (papel) return papel[1].replace(/^(\w)/, c => c.toUpperCase())
  return undefined
}

function periodoConsulta(texto: string, hoje: string): { dataInicio: string; dataFim: string; rotulo: string } {
  return periodoDito(texto, hoje) ?? { dataInicio: inicioMes(hoje), dataFim: hoje, rotulo: "neste mês" }
}

function periodoVencimento(texto: string, hoje: string): { dataInicio: string; dataFim: string; rotulo: string } {
  if (/\bdepois de amanha\b/.test(texto)) { const d = somarDias(hoje, 2); return { dataInicio: d, dataFim: d, rotulo: "depois de amanhã" } }
  if (/\bamanha\b/.test(texto)) { const d = somarDias(hoje, 1); return { dataInicio: d, dataFim: d, rotulo: "amanhã" } }
  if (/\bhoje\b/.test(texto)) return { dataInicio: hoje, dataFim: hoje, rotulo: "hoje" }
  const dias = texto.match(/\bproximos (\d{1,2}) dias\b/)
  if (dias) return { dataInicio: hoje, dataFim: somarDias(hoje, Number(dias[1])), rotulo: `nos próximos ${dias[1]} dias` }
  if (/\b(este|esse|neste|nesse|no) mes\b/.test(texto)) {
    const [a, m] = hoje.split("-").map(Number)
    return { dataInicio: hoje, dataFim: new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10), rotulo: "até o fim do mês" }
  }
  return { dataInicio: hoje, dataFim: somarDias(hoje, 7), rotulo: "nos próximos 7 dias" }
}

/** "extrato da semana", "despesas de ontem", "resumo do mês da empresa": pedido de números, sem valor dito. */
const PEDIDO_DE_NUMEROS = /^(?:(?:me )?(?:mostra|mostre|manda|mande|envia|envie|passa|da|de|abre|abra) (?:me )?|(?:eu )?(?:quero|queria|gostaria de|preciso)(?: ver| de)? )?(?:o |a |os |as |um |uma )?(?:meu |minha |meus |minhas |nosso |nossa |nossos |nossas )?(extrato|relatorio|balanco|resumo|gastos|despesas|receitas|entradas|saidas|lancamentos|movimentos|movimentacoes|movimentacao|saldo)\b/
const PERIODO_COM_NUMERO = /\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b|\bultimos \d{1,3} dias\b|\b(?:dia )?\d{1,2} (?:a|ao|ate) (?:o )?(?:dia )?\d{1,2}\b|\bdia \d{1,2}\b|\b\d{1,2} de (?:janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\b|\b20[23]\d\b|\bloja \d{1,2}\b/g

function pedidoDeNumeros(texto: string): string | null {
  const m = texto.match(PEDIDO_DE_NUMEROS)
  if (!m) return null
  // "despesas 45 almoço" é lançamento: só o número de uma data ou da loja continua sendo pergunta.
  return /^(?:extrato|relatorio|balanco|resumo|saldo)$/.test(m[1]) || !/\d/.test(extensoParaDigitos(texto).replace(PERIODO_COM_NUMERO, " ")) ? m[1] : null
}

function consulta(texto: string, original: string, hoje: string): PlanoConsulta | null {
  const pedido = pedidoDeNumeros(texto)
  const pergunta = pedido !== null || /^(quanto|quantos|quantas|quais|qual|quando|como (esta|estao|anda|andam)|mostra|mostre|me mostra|me diz|me fala|lista|liste|listar|resumo|extrato|tenho|sobrou quanto|ver |veja|compara|compare|comparar)\b/.test(texto)
    || ehPergunta(texto, original)
    // "vendas de hoje", "produtos mais vendidos no mês": pedido de número, sem valor dito.
    || (/^(as |os |minhas |nossas |total de |total das )?(vendas|faturamento|(produtos |itens )?mais vendidos|ordens de servico|(ultima )?compras? d[oa]|historico d[oa])\b/.test(texto) && !/\d/.test(texto))
    || /^(status |situacao |andamento )?(d?a )?(o\.?s|ordem de servico) (n |no |numero )?#?[\d-]+$/.test(texto)
  const planejada = perguntaDePlanejamento(texto, hoje, pergunta)
  if (planejada) return planejada
  if (!pergunta) return null
  const daLoja = perguntaDaLoja(texto, original, hoje)
  if (daLoja) return daLoja === "FORA" ? null : daLoja
  const cat = categoriaPorTexto(texto)
  if (/\b(extrato|lancamentos|movimentos|movimentacoes|movimentacao)\b/.test(texto)) return { tipo: "EXTRATO", ...periodoConsulta(texto, hoje) }
  if (/\b(?:como (?:esta|estao|anda|andam|vai|vao)) (?:as |a |o )?(?:minha|minhas|meu|nossa|nossas|nosso)? ?(?:financas?|financeiro|vida financeira|dinheiro|contas)\b/.test(texto)
    || /\b(?:resumo|relatorio|balanco)\b/.test(texto) && !/\bcategorias?\b/.test(texto)) return { tipo: "RESUMO", ...periodoConsulta(texto, hoje) }
  if (/\ba receber\b/.test(texto) && /\bvenc\w*\b/.test(texto)) return { tipo: "A_RECEBER", ...periodoConsulta(texto, hoje) }
  if (/\bvenc\w*\b/.test(texto)) return { tipo: "VENCIMENTOS", ...periodoVencimento(texto, hoje) }
  if (/\blimites?\b/.test(texto)) return { tipo: "LIMITES", ...periodoConsulta(texto, hoje) }
  if (/\bfatura/.test(texto)) return { tipo: "FATURAS", ...periodoConsulta(texto, hoje) }
  if (/\b(compar\w*|em relacao ao|versus|vs)\b/.test(texto)) return { tipo: "COMPARATIVO", dataInicio: inicioMes(hoje), dataFim: hoje, rotulo: "neste mês vs. mês passado" }
  if (/\b(a receber|me devem|me deve|para receber|pra receber|estao me devendo)\b/.test(texto)) return { tipo: "A_RECEBER", ...periodoConsulta(texto, hoje) }
  if (/\bcart(?:ao|oes)\b/.test(texto) && /\b(?:devo|devendo|devemos|em aberto)\b/.test(texto)) return { tipo: "FATURAS", ...periodoConsulta(texto, hoje) }
  // "tenho que pagar 1500 de aluguel dia 10" é conta nova, não pergunta.
  if (!extrairCampos(original, hoje).valorCentavos
    && /\b(?:o ?que|quanto|quantas?|quais|qual|tem|falta|contas?)\b.*\b(?:que|pra|para) pagar\b|\bcontas (?:d[aeo]|desta|dessa|deste|desse) (?:semana|mes|hoje|amanha)\b/.test(texto)) {
    return /\b(?:hoje|amanha|semana|mes|dias)\b/.test(texto) ? { tipo: "VENCIMENTOS", ...periodoVencimento(texto, hoje) } : { tipo: "DIVIDAS", ...periodoConsulta(texto, hoje) }
  }
  if (/\b(devendo|devo|devemos|(a gente|a loja|a empresa) (ainda )?deve|dividas?|a pagar|em aberto|contas abertas)\b/.test(texto)) return { tipo: "DIVIDAS", ...periodoConsulta(texto, hoje) }
  if (/\bsaldo\b|\bquanto (eu )?tenho\b(?!.*\bestoque\b)|\bdinheiro em conta\b/.test(texto)) return { tipo: "SALDO", ...periodoConsulta(texto, hoje) }
  if (/\bsobr(?:ou|a|ando)\b|\bno (?:vermelho|azul)\b/.test(texto)) return { tipo: "RESUMO", ...periodoConsulta(texto, hoje) }
  if (/\bpor categoria\b|\bcategorias\b|\b(?:indo|foi parar|vai) (?:o |todo o )?(?:meu |nosso )?dinheiro\b|\bonde (eu )?(mais )?gastei\b|\bcom o que (eu )?(mais )?gastei\b/.test(texto)) return { tipo: "POR_CATEGORIA", ...periodoConsulta(texto, hoje) }
  if (/\breceitas? e despesas?\b|\bentradas e saidas\b|\bresultado\b|\blucro\b|\bbalanco\b/.test(texto)) return { tipo: "RECEITAS_DESPESAS", ...periodoConsulta(texto, hoje) }
  if (/\b(recebi|receitas?|faturei|faturamento|entrou|entradas|ganhei)\b/.test(texto)) return { tipo: "RECEITAS", ...periodoConsulta(texto, hoje), ...(pedido ? { detalhar: "RECENTES" } : {}) }
  if (/\b(gastei|gastos?|despesas?|paguei|saiu|saidas)\b/.test(texto) || (cat && /\bquanto (?:foi|deu|ficou|vai) (?:de|com|o|a|d[oa])\b/.test(texto))) {
    const maiores = /\bmaior(?:es)?\b/.test(texto)
    return { tipo: "GASTOS", ...periodoConsulta(texto, hoje), ...(cat ? { categoria: cat.categoria } : {}), ...(maiores ? { detalhar: "MAIORES" } : pedido ? { detalhar: "RECENTES" } : {}) }
  }
  return null
}

/** Dono tirando dinheiro da empresa para si: sai de um domínio e entra em outro. */
const RETIRADA_DO_DONO = /\b(tirei|retirei|saquei|peguei)\b(?=.*\b(loja|empresa|firma|caixa)\b)(?=.*\b(pra mim|para mim|meu bolso|pessoal)\b)/

/** "o cliente me deu 30 no pix". "Me mandou um boleto de 80" é cobrança, não dinheiro. */
const ME_DERAM = /\bme (?:deu|deram|mandou|mandaram|passou|passaram|transferiu|transferiram|devolveu|devolveram|repassou|fez um pix|fizeram um pix)\b(?! (?:o |a |um |uma )?(?:boleto|cobranca|conta|fatura|orcamento|prejuizo|gasto|despesa))/

function classificar(texto: string, e: Extracao): Intencao {
  if (e.transferenciaEntreDominios && RETIRADA_DO_DONO.test(texto)) return "TRANSFERENCIA"
  if (/\b(paguei|quitei|pago|abati)\b/.test(texto) && /\bfaturas?\b/.test(texto)) return "PAGAMENTO_FATURA"
  if (/\btransferi\b|\bpassei\b.*\bpara\b|\bmovi\b/.test(texto)
    && (e.contaDestino || /\bpara (a |o )?(minha |outra )?(conta|poupanca|carteira)\b/.test(texto))) return "TRANSFERENCIA"
  if (/\b(estou devendo|to devendo|tou devendo|devo|fiquei devendo|tenho que pagar|preciso pagar|vou pagar|a pagar|(?:pra|para) pagar (?:n?o |ate )?(?:dia|amanha|semana|mes|proxim[oa])|comprei fiado|pendurei|vai vencer|vence|vencendo)\b/.test(texto)
    && !/\b(paguei|quitei)\b/.test(texto)) return "DIVIDA"
  if (/\b(paguei|quitei|abati|amortizei)\b/.test(texto)
    && (e.referenciaTitulo || /\b(divida|parcela d[oa]|o que (eu )?devia|que eu devia)\b/.test(texto))) return "PAGAMENTO"
  if (/\b(recebi|me pagou|me pagaram)\b/.test(texto) && (e.referenciaTitulo || /\b(me devia|que me deviam|da parcela)\b/.test(texto))) return "RECEBIMENTO"
  if (/\b(recebi|ganhei|entrou|entraram|vendi|faturei|me pagou|me pagaram|(?:caiu|cairam)\b.*\bna (?:minha )?conta)\b/.test(texto) || ME_DERAM.test(texto)) return "RECEITA"
  const compra = /\b(gastei|paguei|comprei|passei|torrei|parcelei)\b/.test(texto)
  if (compra && (e.formaPagamento === "credito" || (e.parcelas ?? 1) > 1)) return (e.parcelas ?? 1) > 1 ? "PARCELAMENTO" : "COMPRA_CREDITO"
  if (/\b(gastei|paguei|comprei|torrei|saiu|abasteci|almocei|jantei|despesa de|gasto de|transferi)\b/.test(texto)) return "DESPESA"
  return "DESCONHECIDO"
}

/**
 * Extração de campos isolada — também usada para respostas complementares
 * ("pix", "nubank", "dia 10", "250", "3 vezes", "pessoal").
 */
export function extrairCampos(original: string, hoje: string, opcoes: { sentidoData?: "PASSADO" | "FUTURO" } = {}): Extracao {
  let texto = extensoParaDigitos(normalizarTexto(original))
  const e: Extracao = {}
  const parcelas = texto.match(/\b(?:em\s+)?(\d{1,3})\s*(?:x|vezes|parcelas|prestacoes)\b/)
  if (parcelas) {
    const n = Number(parcelas[1])
    if (n >= 1 && n <= 120) e.parcelas = n
    texto = texto.replace(parcelas[0], " ")
  } else if (/\ba vista\b/.test(texto)) e.parcelas = 1
  const contextoVencimento = /\b(vence|vencimento|vencendo|vai vencer|para (o )?dia|pra (o )?dia|ate (o )?dia|pagar (no )?dia)\b/.test(texto)
  const data = extrairData(texto, hoje, opcoes.sentidoData ?? (contextoVencimento ? "FUTURO" : "PASSADO"))
  if (data) {
    if (contextoVencimento || opcoes.sentidoData === "FUTURO") e.vencimento = data.dia
    else e.dataEconomica = data.dia
    texto = texto.replace(data.trecho, " ")
  }
  const p = perfil(texto)
  if (p.perfil) e.perfil = p.perfil
  if (p.ambiguo) e.perfilAmbiguo = true
  if (p.perfilTexto) { e.perfilTexto = p.perfilTexto; if (p.trecho) texto = texto.replace(p.trecho, " ") }
  // Remove quantidades explícitas antes de substantivos de itens (ex.: "2 telas", "1 peça") para não colidirem como segundo valor monetário.
  const textoValores = texto
    .replace(/\bc6\b/g, " ")
    .replace(/\b\d{1,2}h\b/g, " ")
    .replace(/\b(\d{1,3})\s+(?:telas?|pecas?|unidades?|itens?|caixas?|pacotes?|aparelhos?|baterias?|displays?|peliculas?|capas?)\b/g, " ")
  const v = valores(textoValores)
  if (v.valor) e.valorCentavos = v.valor
  if (v.ambiguos) e.valoresAmbiguos = v.ambiguos
  // Se comprou item/mercadoria (ex.: "duas telas", "uma peça"), preserva descrição legível e marca naturezaMercadoria.
  const itemMerc = texto.match(/\b(\d{1,3}\s+)?(telas?|pecas?|mercadorias?|baterias?|displays?|aparelhos?|peliculas?|capas?)\b/)
  if (itemMerc) {
    e.naturezaMercadoria = true
    if (itemMerc[1]) e.quantidadeItens = Number(itemMerc[1].trim())
    e.descricao = itemMerc[0].trim()
  }
  const f = forma(texto)
  if (f) e.formaPagamento = f
  const b = bancos(texto)
  // "passei 300 para a poupança": numa transferência, a única conta citada depois de "para" é o DESTINO.
  const soDestino = b.length === 1 && /\b(transferi|passei|movi|mandei|joguei)\b/.test(texto)
    && new RegExp(`\\b(?:para|pra|pro)\\s+(?:a |o )?(?:minha |meu )?${normalizarTexto(b[0])}`).test(texto)
  if (soDestino) e.contaDestino = b[0]
  else {
    if (b[0]) e.conta = b[0]
    if (b[1]) e.contaDestino = b[1]
  }
  const cat = categoriaPorTexto(texto)
  if (cat) { e.categoria = cat.categoria; if (!e.descricao) e.descricao = cat.categoria }
  // "conta de internet", "conta de luz" → despesa da categoria, não pagamento de dívida antiga.
  if (/\b(daquela|dessa|desta|aquela) (divida|conta|boleto|parcela)\b|\bque (eu )?devia\b|\bdo que devo\b/.test(texto)
    || (/\bda conta\b/.test(texto) && !cat)) e.referenciaTitulo = true
  // Transferência mencionando explicitamente origem de conta/empresa + destino "minha conta pessoal" (ou vice-versa)
  if (RETIRADA_DO_DONO.test(texto) || /\b(transferi|passei|movi)\b/.test(texto) && (
    (/\b(empresa|loja|cnpj|pj|pagbank|itau pj|bradesco pj)\b/.test(texto) && /\bpara (a |o )?(minha )?conta pessoal\b/.test(texto)) ||
    (/\b(pessoal|particular)\b/.test(texto) && /\bpara (a |o )?(empresa|loja|conta da empresa|conta da loja)\b/.test(texto))
  )) {
    e.transferenciaEntreDominios = true
  }
  if (/\b(quitei|quitar|paguei tudo|paguei o total|tudo que devia|o restante|fatura toda|fatura inteira|total da fatura)\b/.test(texto)) e.quitar = true
  const c = contraparte(original, texto)
  if (c) e.contraparte = c
  return e
}

export function interpretar(original: string, hoje: string): Interpretacao {
  const bruto = original.slice(0, LIMITE_TEXTO * 2)
  const texto = normalizarTexto(bruto)
  const sinaisSuspeitos = original.length > LIMITE_TEXTO ? ["texto_longo"] : []
  for (const [re, sinal] of SUSPEITOS) if (re.test(texto) && !sinaisSuspeitos.includes(sinal)) sinaisSuspeitos.push(sinal)
  const base = { extracao: {}, sinaisSuspeitos }
  if (!texto) return { intencao: "DESCONHECIDO", ...base }
  const curto = texto.replace(/[.,]+/g, " ").replace(/\s+/g, " ").trim()
  if (CANCELAMENTO.test(curto)) return { intencao: "CANCELAMENTO", ...base }
  if (CONFIRMACOES.has(curto)) return { intencao: "CONFIRMACAO", ...base }
  if (NEGACOES.has(curto)) return { intencao: "NEGACAO", ...base }
  const plano = consulta(texto, bruto, hoje)
  if (plano) return { intencao: "CONSULTA", consulta: plano, ...base }
  const extracao = extrairCampos(bruto, hoje)
  const planejado = lerPlanejamento(bruto, hoje, extracao, ehPergunta(texto, bruto))
  if (planejado) return { ...planejado, sinaisSuspeitos }
  if (CORRECAO.test(curto) || contemPalavra(curto, ["na verdade"])) return { intencao: "CORRECAO", extracao, sinaisSuspeitos }
  const intencao = classificar(extensoParaDigitos(texto), extracao)
  if (intencao === "RECEITA" && extracao.categoria) {
    // O mapa de categorias é de gastos: "vendi um celular" não é "Internet e telefone".
    if (extracao.descricao === extracao.categoria) delete extracao.descricao
    delete extracao.categoria
  }
  const vendido = intencao === "RECEITA" && !extracao.descricao
    ? texto.match(/\bvendi\s+(?:(?:um|uma|o|a|meu|minha)\s+)?([a-z][a-z ]{2,40}?)\s+(?:por|a|no|na|pra|para|pro)\b/) : null
  if (vendido) extracao.descricao = `Venda de ${vendido[1]}`
  // Pergunta sem valor nenhum nunca vira lançamento: sem consulta que responda, o motor diz que não sabe.
  const semResposta = ehPergunta(texto, bruto) && !extracao.valorCentavos && !extracao.valoresAmbiguos?.length
  return { intencao, extracao, sinaisSuspeitos, ...(semResposta ? { perguntaSemResposta: true } : {}) }
}

/**
 * Mensagem curta sem verbo ("uber 23,50", "mercado 85,40 débito", "gasto da empresa: 80 de almoço"): vale como gasto
 * quando há UM ou mais valores e um sinal de gasto. Só é usada sem operação pendente, e sempre passa pela confirmação.
 */
export function pareceGastoSemVerbo(original: string, e: Extracao): boolean {
  if (/\?/.test(original) || !(e.valorCentavos || e.valoresAmbiguos?.length)) return false
  const texto = normalizarTexto(original)
  if (/\b(vend\w*|receb\w*|entrada|salario|orcamento|preco|custa\w*|quero|queria|meta|limite|saldo|vou|nao|tir(?:ar|ei)|retir\w*|saqu\w*|peguei)\b/.test(texto)) return false
  return Boolean(e.categoria || e.formaPagamento || /\b(gastos?|despesas?|compras?)\b/.test(texto))
}

/** "ajuda", "menu", "oi", "o que você faz?" e "me lembra de…": têm resposta própria e nunca viram lançamento. */
export function pedidoDeAjuda(original: string): "AJUDA" | "LEMBRETE" | "OBRIGADO" | null {
  const texto = normalizarTexto(original)
  if (/^(?:(?:muito |mto )?obrigad[oa]|obg|valeu|vlw|brigad[oa]|show|perfeito|legal|top|tchau|ate mais)(?: (?:demais|mesmo|viu|ai|assistente))?[!. ]*$/.test(texto)) return "OBRIGADO"
  if (/^(?!.*\b(?:gastei|paguei|comprei)\b)(?:\w+ ){0,3}lembretes?\b|^(?:(?:pode |poderia )?me )?lembr(?:a|ar|e)\b|^me avis(?:a|e|ar)\b/.test(texto)) return "LEMBRETE"
  return /^(?:(?:oi|ola|opa|bom dia|boa tarde|boa noite|e ai|tudo bem|ajuda|me ajuda|help|menu|inicio|comecar|comandos|exemplos?|opcoes)[ ,.!?]*)+$/.test(texto)
    || /\b(?:o ?que|oq) (?:e que )?(?:voce|vc|tu) (?:pode|consegue|sabe|faz)\b|^como (?:que )?(?:isso |voce |vc |ele |o assistente )?funciona\b|\bcomo (?:eu )?(?:uso|usar|te uso)\b|\bquais (?:sao )?(?:os )?comandos\b|\bo que (?:eu )?posso (?:perguntar|pedir|falar|fazer)\b/.test(texto)
    ? "AJUDA" : null
}

/** "Me lembra de pagar 1500 de aluguel dia 10" guarda a conta; lembrete de outra coisa não existe aqui. */
export function contaDoLembrete(original: string, hoje: string): Extracao | null {
  const campos = extrairCampos(original, hoje, { sentidoData: "FUTURO" })
  if (!campos.valorCentavos && !campos.valoresAmbiguos && !campos.categoria && !/\b(?:pagar|contas?|boletos?|venc\w+|parcelas?|dividas?)\b/.test(normalizarTexto(original))) return null
  const { valorCentavos, valoresAmbiguos, categoria, vencimento, perfil, perfilTexto, perfilAmbiguo } = campos
  const descricao = nomeDaConta(original) ?? categoria
  return { valorCentavos, valoresAmbiguos, categoria, vencimento, perfil, perfilTexto, perfilAmbiguo, lembrete: true, ...(descricao ? { descricao } : {}) }
}

/** Pedido para apagar algo já registrado (não existe pelo assistente: a correção é por estorno). */
export function pedeParaApagar(original: string): boolean {
  return /^(apag|exclu|remov|delet|desfa|estorn)\w*\b/.test(normalizarTexto(original))
}
