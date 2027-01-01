/**
 * Contas fixas, limite por categoria e previsão, em linguagem natural.
 *
 * Mesma regra do resto do motor: o que não foi dito vira pergunta, nada é gravado sem confirmação e todo
 * número da resposta vem da porta (`PortaPlanejamento`), nunca do texto.
 */
import { primeiroVencimentoDesde, somarDiasCivis, trocarDia, type FrequenciaRecorrencia } from "@/lib/gastos/recorrencias-regra"
import { categoriaPorTexto, mesmaCategoria } from "./categorias"
import { extrairData, fimMes, inicioMes, somarDias } from "./datas"
import { extensoParaDigitos, formatarCentavos, formatarDataCivil, maiuscula, normalizarTexto } from "./texto"
import type { CategoriaResumo, DadosRascunho, Extracao, IntencaoEscrita, LimiteDaCategoria, PlanoConsulta, PortaPlanejamento, PropostaPlanejamento } from "./tipos"

// ─── Lançamento: conta fixa e limite ───────────────────────────────────────

const DIAS = ["domingo", "segunda", "terca", "quarta", "quinta", "sexta", "sabado"]
const DIA_DA_SEMANA_FIXO = new RegExp(`\\btod[oa]s? (?:os |as )?(${DIAS.join("|")})s?\\b`)
const REPETE = new RegExp([
  "\\btodo (?:santo )?(?:mes|ano|dia \\d{1,2})\\b", "\\btodos os (?:meses|anos)\\b", "\\btod[oa]s? (?:a |as )?semanas?\\b", "\\bcada (?:mes|semana|ano)\\b",
  "\\b(?:por|ao) (?:mes|ano)\\b", "\\bpor semana\\b", "\\b(?:mensal|semanal|anual)(?:mente)?\\b", "\\brecorrentes?\\b", "\\bse repete\\b",
  "\\b(?:contas?|despesas?|gastos?|receitas?|entradas?) fix[ao]s?\\b",
].join("|"))
const CRIAR = /\b(?:cadastr|cri[ae]|adicion|coloc|coloque|lanc|registr|inclu|anot)\w*|\bnov[oa]\b/
/** "Paguei 120 de internet" já aconteceu: é um lançamento, mesmo que se repita. */
const JA_ACONTECEU = /\b(?:gastei|paguei|comprei|recebi|vendi|abasteci|almocei|transferi|quitei|torrei|ganhei|parcelei)\b/
const DESEJO = /\b(?:guardar|economizar|juntar|poupar|investir|gostaria|sonho|render|rendendo)\b/
const RECEBE = /\b(?:recebo|ganho|entram?|me pagam?|meu salario|receitas?|a receber)\b/
const VARIA = /\b(?:varia|variam|variavel|mais ou menos|cerca de|em torno de|por volta de|aproximad\w+|media de|uns|umas)\b/

const LIMITE = /\b(?:limites?|teto)\b/
const MAXIMO = /\b(?:no maximo|ate no maximo|mais (?:de|que|do que)|passar? de|ultrapassar)\b/
const GASTAR = /\bgast\w+\b|\bmeta\b/
const DO_CARTAO = /\bcart(?:ao|oes)\b|\bcredito\b|\bcheque especial\b/
const TIRAR = /\b(?:tir|remov|exclu|apag|deslig)\w*\b|\bsem limite\b/
const MUDAR = /^(?:mud|alter|troc|corrig|aument|diminu|atualiz|edit)\w*\b/

export const ehPlanejamento = (i: IntencaoEscrita): i is "CONTA_FIXA" | "LIMITE_CATEGORIA" => i === "CONTA_FIXA" || i === "LIMITE_CATEGORIA"

/** Lê um pedido de conta fixa ou de limite. `campos` já vem de `extrairCampos`; null = não é isso. */
export function lerPlanejamento(original: string, hoje: string, campos: Extracao, pergunta: boolean): { intencao: "CONTA_FIXA" | "LIMITE_CATEGORIA"; extracao: Extracao } | null {
  const texto = extensoParaDigitos(normalizarTexto(original))
  if (pergunta || JA_ACONTECEU.test(texto)) return null
  const comValor = Boolean(campos.valorCentavos || campos.valoresAmbiguos?.length)

  if (!DO_CARTAO.test(texto) && !/\bvend\w+\b/.test(texto)
    && (LIMITE.test(texto) && (comValor || TIRAR.test(texto) || CRIAR.test(texto)) || MAXIMO.test(texto) && GASTAR.test(texto) && comValor || /\bmeta\b/.test(texto) && GASTAR.test(texto) && comValor && (Boolean(campos.categoria) || /\bmeta (?:e |de )?gastar\b/.test(texto)))) {
    const { valorCentavos, valoresAmbiguos, categoria, perfil, perfilTexto, perfilAmbiguo } = campos
    return { intencao: "LIMITE_CATEGORIA", extracao: { valorCentavos, valoresAmbiguos, categoria, perfil, perfilTexto, perfilAmbiguo, categoriaDita: texto.slice(0, 200),
      ...(TIRAR.test(texto) && !comValor ? { soNaTela: "LIMITE" as const } : {}) } }
  }

  if (!REPETE.test(texto) && !DIA_DA_SEMANA_FIXO.test(texto) || DESEJO.test(texto) || (campos.parcelas ?? 1) > 1) return null
  const fixa = /\bfix[ao]s?\b|\brecorrentes?\b/.test(texto)
  // Criar outra no lugar de mudar a que existe deixaria a conta em dobro.
  if (fixa && (MUDAR.test(texto) || TIRAR.test(texto))) return { intencao: "CONTA_FIXA", extracao: { soNaTela: "CONTA_FIXA" } }
  // "despesa mensal" solta não diz o que criar; "conta fixa de luz" e "nova conta fixa" dizem.
  if (!comValor && !(fixa && (CRIAR.test(texto) || campos.categoria))) return null
  return { intencao: "CONTA_FIXA", extracao: contaFixaDita(original, hoje, campos) }
}

export function contaFixaDita(original: string, hoje: string, campos: Extracao): Extracao {
  const texto = extensoParaDigitos(normalizarTexto(original))
  const natureza = RECEBE.test(texto) ? "RECEBER" as const : "PAGAR" as const
  const frequencia: FrequenciaRecorrencia = /\bseman\w*\b/.test(texto) || DIA_DA_SEMANA_FIXO.test(texto) ? "SEMANAL" : /\banos?\b|\banual\w*\b/.test(texto) ? "ANUAL" : "MENSAL"
  const { valorCentavos, valoresAmbiguos, perfil, perfilTexto, perfilAmbiguo, categoria, contraparte } = campos
  const nome = nomeDaConta(original) ?? (natureza === "PAGAR" ? categoria : undefined)
  return {
    valorCentavos, valoresAmbiguos, perfil, perfilTexto, perfilAmbiguo, natureza, frequencia, ...vencimentoFixo(original, hoje, frequencia),
    ...(VARIA.test(texto) ? { valorVaria: true } : {}), ...(nome ? { descricao: nome } : {}),
    ...(natureza === "PAGAR" && categoria ? { categoria } : {}), ...(natureza === "RECEBER" && contraparte ? { contraparte } : {}),
  }
}

/** Primeiro vencimento e o dia que se repete. "Todo dia 31" cai no último dia dos meses mais curtos. */
export function vencimentoFixo(original: string, hoje: string, frequencia: FrequenciaRecorrencia = "MENSAL"): Pick<Extracao, "vencimento" | "dia"> {
  const texto = extensoParaDigitos(normalizarTexto(original))
  if (frequencia === "SEMANAL") {
    const nome = texto.match(DIA_DA_SEMANA_FIXO)?.[1] ?? texto.match(new RegExp(`\\b(${DIAS.join("|")})\\b`))?.[1]
    if (nome) {
      const falta = (DIAS.indexOf(nome) - new Date(`${hoje}T12:00:00Z`).getUTCDay() + 7) % 7
      return { vencimento: somarDiasCivis(hoje, falta) }
    }
  }
  const solto = texto.match(/\bdia (\d{1,2})\b(?! de|\/)/) ?? texto.match(/^(\d{1,2})$/)
  if (frequencia === "MENSAL" && solto) {
    const dia = Number(solto[1])
    return dia >= 1 && dia <= 31 ? { dia, vencimento: primeiroVencimentoDesde({ proximoEm: trocarDia(hoje, dia), frequencia, dia }, hoje) } : {}
  }
  const data = extrairData(texto, hoje, "FUTURO")
  return data ? { vencimento: data.dia } : {}
}

const SOBRA = new Set(("cadastra cadastrar cadastre cria criar crie adiciona adicionar adicione coloca colocar coloque lanca lancar lance registra registrar registre inclui incluir anota anotar anote "
  + "nova novo conta contas fixa fixo despesa gasto receita entrada mensal mensalmente semanal semanalmente anual anualmente recorrente recorrencia se repete repetir "
  + "todo toda todos todas cada mes meses semana semanas ano anos dia dias santo por eu a gente pago pagar paga pagam pagamos recebo receber ganho entra me lembra lembrar lembre lembrete avisa avisar avise "
  + "tenho temos que preciso vou quero queria pode poderia favor reais real conto contos pila r$ valor custa fica sai e vence vencimento vencendo vencer mais ou menos cerca torno volta uns umas um uma varia variavel variam aproximadamente media "
  + "no na pix dinheiro debito credito cartao boleto transferencia empresa pessoal particular sempre meu minha hoje amanha comeca comecando partir la pra para domingo segunda terca quarta quinta sexta sabado feira janeiro fevereiro marco abril maio junho julho agosto setembro outubro novembro dezembro").split(" "))
const LIGACAO = new Set(["de", "do", "da", "dos", "das", "o", "a", "os", "as", "para", "pra", "pro", "com", "no", "na", "em", "e", "ao", "ate", "por"])

/** O nome da conta com as palavras da pessoa: "pago 99,90 de academia todo dia 5" → "Academia". */
export function nomeDaConta(original: string): string | undefined {
  const palavras = original.split(/\s+/).map(p => p.replace(/^[^\p{L}\d]+|[^\p{L}\d]+$/gu, "")).filter(Boolean)
  // O maior trecho seguido que não é valor, data nem palavra de comando. Ligações no meio continuam ("escola das crianças").
  const trechos: string[][] = [[]]
  for (const p of palavras) {
    const n = normalizarTexto(p)
    if (/\d/.test(n) || extensoParaDigitos(n) !== n || n === "mil" || (SOBRA.has(n) && !LIGACAO.has(n))) { if (trechos[trechos.length - 1].length) trechos.push([]) }
    else trechos[trechos.length - 1].push(p)
  }
  const aparar = (t: string[]) => {
    const liga = (p?: string) => p !== undefined && LIGACAO.has(normalizarTexto(p))
    while (liga(t[0])) t.shift()
    while (liga(t[t.length - 1])) t.pop()
    return t.join(" ")
  }
  const nome = trechos.map(aparar).sort((a, b) => b.length - a.length)[0]
  return nome && nome.length > 1 ? maiuscula(nome.slice(0, 80)) : undefined
}

/** A categoria do perfil citada na frase: pelo nome dela ou pela palavra conhecida ("gasolina" → Combustível). */
export function categoriaDita(categorias: readonly CategoriaResumo[], d: Pick<Extracao, "categoria" | "categoriaDita">): CategoriaResumo | undefined {
  const texto = ` ${normalizarTexto(d.categoriaDita ?? "").replace(/[^a-z0-9]+/g, " ")} `
  return categorias.filter(c => texto.includes(` ${normalizarTexto(c.nome).replace(/[^a-z0-9]+/g, " ").trim()} `)).sort((a, b) => b.nome.length - a.nome.length)[0]
    ?? (d.categoria ? categorias.find(c => mesmaCategoria(c.nome, d.categoria!)) : undefined)
}

const QUANDO_REPETE: Record<FrequenciaRecorrencia, string> = { SEMANAL: "toda semana", MENSAL: "todo mês", ANUAL: "todo ano" }
export function rotuloRepeticaoDita(d: Pick<DadosRascunho, "frequencia" | "vencimento" | "dia">): string {
  const frequencia = d.frequencia ?? "MENSAL"
  return frequencia === "MENSAL" && d.vencimento ? `todo mês, dia ${d.dia ?? Number(d.vencimento.slice(8, 10))}` : QUANDO_REPETE[frequencia]
}

export function propostaPlanejamento(intencao: "CONTA_FIXA" | "LIMITE_CATEGORIA", d: DadosRascunho): PropostaPlanejamento | null {
  if (!d.valorCentavos) return null
  if (intencao === "LIMITE_CATEGORIA") return d.categoriaId ? { tipo: "LIMITE_CATEGORIA", categoriaId: d.categoriaId, valorCentavos: d.valorCentavos } : null
  if (!d.vencimento || !d.descricao) return null
  const natureza = d.natureza ?? "PAGAR"
  return { tipo: "CONTA_FIXA", natureza, descricao: d.descricao.slice(0, 200), valorCentavos: d.valorCentavos, valorVaria: Boolean(d.valorVaria),
    frequencia: d.frequencia ?? "MENSAL", primeiroVencimento: d.vencimento, ...(d.dia ? { dia: d.dia } : {}),
    ...(d.categoriaId && natureza === "PAGAR" ? { categoriaId: d.categoriaId } : {}), ...(d.contraparte ? { contraparte: d.contraparte.slice(0, 200) } : {}) }
}

// ─── Perguntas ─────────────────────────────────────────────────────────────

export const CONSULTAS_PLANEJAMENTO = ["PREVISAO", "CONTAS_FIXAS", "LIMITES_CATEGORIA"] as const
export type TipoConsultaPlanejamento = typeof CONSULTAS_PLANEJAMENTO[number]
export const ehConsultaPlanejamento = (p: PlanoConsulta): p is PlanoConsulta & { tipo: TipoConsultaPlanejamento } =>
  (CONSULTAS_PLANEJAMENTO as readonly string[]).includes(p.tipo)

const PREVISAO = new RegExp([
  "\\bprevis(?:ao|oes)\\b", "\\b(?:vai|vou|vamos|deve|devo) (?:me |ainda |mesmo )?(?:sobrar|faltar|fechar|terminar|ficar (?:no |na )?(?:vermelho|negativo|azul|positivo|zerad[oa]|sem dinheiro))\\b",
  "\\bcomo (?:vai ficar|fica|vai ser|vai fechar) (?:o |meu )?(?:proximo )?mes\\b", "\\bvai dar (?:para|pra) (?:pagar|fechar|cobrir)\\b", "\\b(?:da|dara) (?:para|pra) pagar (?:tudo|as contas|todas)\\b",
].join("|"))
const MES_SEGUINTE = /\bmes que vem\b|\bproximo mes\b|\bmes seguinte\b/
const FIXAS = /\b(?:contas?|despesas?|gastos?|receitas?|entradas?) (?:fix[ao]s?|recorrentes?|mensais)\b|\bo que (?:eu )?(?:pago|recebo) tod[oa]s? (?:os |o )?m(?:es|eses)\b/
const PODE_GASTAR = /\b(?:posso|podemos|da (?:para|pra)|dá (?:para|pra)) (?:ainda )?gastar\b|\bfalta (?:para|pra) (?:chegar n?o|bater o|estourar o|passar do) limite\b/

/** Perguntas de planejamento. `pergunta` = a frase pede um número ou uma lista. */
export function perguntaDePlanejamento(texto: string, hoje: string, pergunta: boolean): PlanoConsulta | null {
  const neste = { dataInicio: inicioMes(hoje), dataFim: fimMes(hoje), rotulo: "neste mês" }
  const solta = /^(?:(?:a |as |o |os |minhas? |meus? |nossas? |nossos? )?)(?:previs(?:ao|oes)|contas fixas|(?:despesas|gastos|receitas) fix[ao]s|limites)\b/.test(texto)
  if (!pergunta && !solta || /\bvend\w*\b|\bestoque\b/.test(texto)) return null
  if (PREVISAO.test(texto)) {
    if (!MES_SEGUINTE.test(texto)) return { tipo: "PREVISAO", ...neste }
    const inicio = somarDias(fimMes(hoje), 1)
    return { tipo: "PREVISAO", dataInicio: inicio, dataFim: fimMes(inicio), rotulo: "no mês que vem" }
  }
  if (FIXAS.test(texto) && !/\bvenc\w*\b/.test(texto) && !JA_ACONTECEU.test(texto)) return { tipo: "CONTAS_FIXAS", ...neste }
  if ((LIMITE.test(texto) || PODE_GASTAR.test(texto)) && !DO_CARTAO.test(texto)) {
    const categoria = categoriaPorTexto(texto)?.categoria
    return { tipo: "LIMITES_CATEGORIA", ...neste, termo: texto.slice(0, 200), ...(categoria ? { categoria } : {}) }
  }
  return null
}

const linhaDoLimite = (l: LimiteDaCategoria) => `${l.categoria}: ${formatarCentavos(l.gastoCentavos)} de ${formatarCentavos(l.limiteCentavos)} (${sobraDoLimite(l)})`
const sobraDoLimite = (l: LimiteDaCategoria) => BigInt(l.restaCentavos) < BigInt(0)
  ? `passou ${formatarCentavos(-BigInt(l.restaCentavos))}` : `ainda cabe ${formatarCentavos(l.restaCentavos)}`

/** Linha curta depois de um gasto, só quando a categoria tem limite. */
export function avisoDoLimite(l: LimiteDaCategoria): string {
  const passou = BigInt(l.restaCentavos) < BigInt(0)
  return `${passou ? "⚠️ Limite estourado. " : l.tom === "aviso" ? "⚠️ Perto do limite. " : ""}${linhaDoLimite(l)}.`
}

/** null = nenhum limite de categoria responde a pergunta; quem chamou decide o que dizer. */
export async function responderPlanejamento(plano: PlanoConsulta & { tipo: TipoConsultaPlanejamento }, ctx: unknown, porta: PortaPlanejamento, hoje: string): Promise<string[] | null> {
  switch (plano.tipo) {
    case "PREVISAO": {
      const { meses, atrasadoReceberCentavos } = await porta.previsao(ctx)
      const m = meses.find(x => x.mes === plano.dataInicio.slice(0, 7))
      if (!m) return ["A previsão desse mês não está disponível agora."]
      const atual = m.mes === hoje.slice(0, 7), negativo = BigInt(m.sobraCentavos) < BigInt(0)
      const maiores = [...m.saidas].sort((a, b) => (BigInt(b.valorCentavos) > BigInt(a.valorCentavos) ? 1 : -1)).slice(0, 4)
      return [
        negativo ? `Pelo que já está marcado, ${plano.rotulo} faltam ${formatarCentavos(-BigInt(m.sobraCentavos))}.` : `Pelo que já está marcado, ${plano.rotulo} sobram ${formatarCentavos(m.sobraCentavos)}.`,
        `• ${atual ? "Você tem hoje" : "Começa com"}: ${formatarCentavos(m.comecaCentavos)}`,
        `• ${atual ? "Ainda entra" : "Entra"}: ${formatarCentavos(m.entraCentavos)}`, `• ${atual ? "Ainda sai" : "Sai"}: ${formatarCentavos(m.saiCentavos)}`,
        ...(m.falta ? [`O dinheiro não dá a partir de ${formatarDataCivil(m.falta.dia)}: faltam ${formatarCentavos(m.falta.centavos)} nesse dia.`] : []),
        ...(maiores.length ? ["Maiores contas:", ...maiores.map(s => `• ${formatarDataCivil(s.dia).slice(0, 5)} ${s.titulo}: ${s.previsto ? "cerca de " : ""}${formatarCentavos(s.valorCentavos)}`)] : []),
        ...(m.costume ? [`Se as vendas e os gastos do dia a dia forem como nos últimos meses, ${BigInt(m.costume.sobraCentavos) < BigInt(0) ? "faltam" : "sobram"} ${formatarCentavos(BigInt(m.costume.sobraCentavos) < BigInt(0) ? -BigInt(m.costume.sobraCentavos) : m.costume.sobraCentavos)}.`] : []),
        ...(atual && BigInt(atrasadoReceberCentavos) > BigInt(0) ? [`Não contei ${formatarCentavos(atrasadoReceberCentavos)} que já deveriam ter entrado e estão atrasados.`] : []),
      ]
    }
    case "CONTAS_FIXAS": {
      const fixas = (await porta.contasFixas(ctx)).filter(f => f.ativo)
      if (!fixas.length) return ["Você ainda não tem contas fixas. Para criar, diga por exemplo: “internet 120 todo dia 10”."]
      const grupo = (natureza: "PAGAR" | "RECEBER", titulo: string) => {
        const linhas = fixas.filter(f => f.natureza === natureza)
        return linhas.length ? [titulo, ...linhas.map(f => `• ${f.descricao}: ${f.valorVaria ? "cerca de " : ""}${formatarCentavos(f.valorCentavos)}, ${rotuloRepeticaoDita({ frequencia: f.frequencia, vencimento: f.proximoEm, dia: f.dia })}`)] : []
      }
      return [...grupo("PAGAR", "Contas que se repetem:"), ...grupo("RECEBER", "Entradas que se repetem:")]
    }
    case "LIMITES_CATEGORIA": {
      const limites = await porta.limites(ctx)
      const alvo = categoriaDita(limites.map(l => ({ id: l.categoriaId, nome: l.categoria })), { categoria: plano.categoria, categoriaDita: plano.termo })
      if (alvo) return [`${linhaDoLimite(limites.find(l => l.categoriaId === alvo.id)!)}.`]
      if (plano.categoria) return [`${plano.categoria} não tem limite neste mês. Para criar, diga por exemplo: “limite de 400 para ${plano.categoria.toLowerCase()}”.`]
      return limites.length ? ["Limites deste mês:", ...limites.map(l => `• ${linhaDoLimite(l)}`)] : null
    }
  }
}
