/**
 * Datas civis no fuso financeiro canônico (America/Sao_Paulo — mesmo do G005).
 * Puras: recebem o instante "agora" por parâmetro; nunca leem Date.now().
 */
export const FUSO_ASSISTENTE = "America/Sao_Paulo"

export function diaCivil(instante: Date, fuso = FUSO_ASSISTENTE): string {
  const partes = new Intl.DateTimeFormat("en-CA", { timeZone: fuso, year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(instante)
  const campo = (t: Intl.DateTimeFormatPartTypes) => partes.find(p => p.type === t)?.value
  return `${campo("year")}-${campo("month")}-${campo("day")}`
}

export function somarDias(dia: string, dias: number): string {
  const d = new Date(dia + "T12:00:00Z")
  d.setUTCDate(d.getUTCDate() + dias)
  return d.toISOString().slice(0, 10)
}

export function diaValido(dia: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) return false
  const d = new Date(dia + "T00:00:00Z")
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === dia
}

/** 0 = domingo … 6 = sábado, para o dia civil. */
export function diaDaSemana(dia: string): number {
  return new Date(dia + "T12:00:00Z").getUTCDay()
}

export function inicioSemana(dia: string): string {
  const dow = diaDaSemana(dia)
  return somarDias(dia, dow === 0 ? -6 : 1 - dow) // semana começa na segunda
}

export function inicioMes(dia: string): string { return dia.slice(0, 7) + "-01" }

export function fimMes(dia: string): string {
  const [a, m] = dia.split("-").map(Number)
  return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10)
}

export function mesAnterior(dia: string): { inicio: string; fim: string } {
  const [a, m] = dia.split("-").map(Number)
  const inicio = new Date(Date.UTC(a, m - 2, 1)).toISOString().slice(0, 10)
  return { inicio, fim: fimMes(inicio) }
}

/** Mesmo dia do mês anterior, limitado ao último dia daquele mês. */
export function mesmoDiaMesAnterior(dia: string): string {
  const { inicio, fim } = mesAnterior(dia)
  const alvo = inicio.slice(0, 8) + dia.slice(8, 10)
  return diaValido(alvo) && alvo <= fim ? alvo : fim
}

/** Instante ISO (com offset -03:00) representando meio-dia do dia civil — para datas retroativas. */
export function meioDiaSaoPaulo(dia: string): string {
  return `${dia}T12:00:00-03:00`
}

export type PeriodoConsulta = { dataInicio: string; dataFim: string; rotulo: string }
const MESES = ["janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"]
const MES_DITO = new RegExp(`\\b(?:em|de|do|no) (?:mes de )?(${MESES.join("|")})(?: (?:de |do )?(20\\d{2}))?\\b`)

/** "24 de dezembro", "primeiro de maio de 2027" (o "º" sobrevive à normalização). */
export const DIA_COM_MES = `(?<![\\d.,/])(\\d{1,2}|primeiro)[oº°]? de (${MESES.join("|")})(?: (?:de |do )?(20\\d{2}))?\\b`
const DIA_DE_OUTRO_MES = /\bdia (\d{1,2}) d[eo] (?:(mes passado|mes anterior|ultimo mes)|mes que vem|proximo mes)\b/
/** "no sábado", "segunda-feira", "sexta passada". "Segunda" sozinha não vale: também é ordem ("segunda venda"). */
export const DIA_DA_SEMANA = "(?:\\b(?:n[oa]|n?es[st][ae]|ultim[oa]) (?=[dstq])|\\b(?=domingo|sabado|\\w+(?:[ -]feira| passada)))(domingo|segunda|terca|quarta|quinta|sexta|sabado)(?:[ -]feira)?( passad[oa])?\\b(?! (?:semana|quinzena|vez|parcela|via))"
const SEMANA = ["domingo", "segunda", "terca", "quarta", "quinta", "sexta", "sabado"]
/** "de segunda a sexta", "fim de semana passado". */
export const FAIXA_DA_SEMANA = `\\bd[eao] (${SEMANA.join("|")})(?:[ -]feira)? (?:a|ate|ao) (?:o |a )?(${SEMANA.join("|")})(?:[ -]feira)?\\b|\\b(?:fim|final) de semana( passado)?\\b`
/** A ocorrência mais recente do dia da semana, contando o próprio `ate`. */
const ultimo = (nome: string, ate: string) => somarDias(ate, -((diaDaSemana(ate) - SEMANA.indexOf(nome) + 7) % 7))

const numeroDoDia = (dito: string) => (dito === "primeiro" ? 1 : Number(dito))
const noMesVizinho = (hoje: string, passado: boolean, dia: string) =>
  (passado ? mesAnterior(hoje).inicio : somarDias(fimMes(hoje), 1)).slice(0, 8) + dia.padStart(2, "0")

/** Troca as datas faladas por números ("24 de dezembro" → "24/12"), para o mês não ser lido sozinho. */
function comDatasEmNumeros(texto: string, hoje: string): string {
  const br = (dia: string) => dia.split("-").reverse().join("/")
  return texto
    .replace(new RegExp(DIA_COM_MES, "g"), (dito, d: string, mes: string, ano?: string) => {
      const n = numeroDoDia(d)
      return n < 1 || n > 31 ? dito : `${n}/${MESES.indexOf(mes) + 1}${ano ? `/${ano}` : ""}`
    })
    .replace(DIA_DE_OUTRO_MES, (_, d: string, passado?: string) => `dia ${br(noMesVizinho(hoje, Boolean(passado), d))}`)
    .replace(/\bdia (\d{1,2}) d?es[st]e mes\b/, "dia $1")
    .replace(new RegExp(FAIXA_DA_SEMANA), (_, de?: string, a?: string, passado?: string) => {
      if (de && a) { const fim = ultimo(a, hoje); return `de ${br(ultimo(de, fim))} a ${br(fim)}` }
      const sabado = ultimo("sabado", passado ? somarDias(hoje, -diaDaSemana(hoje) - 1) : hoje)
      const domingo = somarDias(sabado, 1)
      return `de ${br(sabado)} a ${br(domingo > hoje ? hoje : domingo)}`
    })
    .replace(new RegExp(DIA_DA_SEMANA), (dito, nome: string, passado?: string) =>
      `dia ${br(ultimo(nome, passado || dito.startsWith("ultim") ? somarDias(hoje, -1) : hoje))}`)
}

/** Período dito na pergunta (texto normalizado), ou null quando nenhum foi dito. Nunca passa de hoje. */
export function periodoDito(normalizado: string, hoje: string): PeriodoConsulta | null {
  const texto = comDatasEmNumeros(normalizado, hoje)
  if (/\bhoje\b|\b(?:do|no) dia\b(?! \d)/.test(texto)) return { dataInicio: hoje, dataFim: hoje, rotulo: "hoje" }
  if (/\bontem\b/.test(texto)) { const d = somarDias(hoje, -1); return { dataInicio: d, dataFim: d, rotulo: "ontem" } }
  if (/\bsemana passada\b/.test(texto)) {
    const ini = somarDias(inicioSemana(hoje), -7)
    return { dataInicio: ini, dataFim: somarDias(ini, 6), rotulo: "na semana passada" }
  }
  if (/\b(esta|essa|nesta|nessa|da|na) semana\b|\bsemanal\b/.test(texto)) return { dataInicio: inicioSemana(hoje), dataFim: hoje, rotulo: "nesta semana" }
  if (/\bmes passado\b|\bmes anterior\b|\bultimo mes\b/.test(texto)) {
    const m = mesAnterior(hoje); return { dataInicio: m.inicio, dataFim: m.fim, rotulo: "no mês passado" }
  }
  const dias = Number(texto.match(/\bultimos (\d{1,3}) dias\b/)?.[1] ?? 0)
  if (dias >= 1 && dias <= 365) return { dataInicio: somarDias(hoje, 1 - dias), dataFim: hoje, rotulo: `nos últimos ${dias} dias` }
  const ano = Number(hoje.slice(0, 4))
  if (/\bano passado\b/.test(texto)) return { dataInicio: `${ano - 1}-01-01`, dataFim: `${ano - 1}-12-31`, rotulo: "no ano passado" }
  if (/\b(este|esse|neste|nesse|no) ano\b/.test(texto)) return { dataInicio: `${ano}-01-01`, dataFim: hoje, rotulo: "neste ano" }
  const mes = texto.match(MES_DITO)
  if (mes) {
    const n = MESES.indexOf(mes[1]) + 1
    const doAno = mes[2] ? Number(mes[2]) : n > Number(hoje.slice(5, 7)) ? ano - 1 : ano
    const inicio = `${doAno}-${String(n).padStart(2, "0")}-01`, fim = fimMes(inicio)
    if (inicio > hoje) return null
    return { dataInicio: inicio, dataFim: fim > hoje ? hoje : fim,
      rotulo: `em ${mes[1] === "marco" ? "março" : mes[1]}${doAno === ano ? "" : ` de ${doAno}`}` }
  }
  if (/\bmes\b/.test(texto)) return { dataInicio: inicioMes(hoje), dataFim: hoje, rotulo: "neste mês" }
  const br = (dia: string) => dia.split("-").reverse().join("/")
  // "de 01/11 a 15/11", "do dia 1 ao dia 15": sem isso a resposta sairia só do primeiro dia.
  const faixa = texto.match(/\b(\d{1,2}(?:\/\d{1,2}(?:\/\d{2,4})?)?) (?:a|ao|ate|ate o|e) (?:o )?(?:dia )?(\d{1,2}(?:\/\d{1,2}(?:\/\d{2,4})?)?)\b/)
  if (faixa) {
    const fim = extrairData(`dia ${faixa[2]}`, hoje, "PASSADO")?.dia
    const inicio = faixa[1].includes("/") ? extrairData(`dia ${faixa[1]}`, hoje, "PASSADO")?.dia
      : fim && `${fim.slice(0, 8)}${faixa[1].padStart(2, "0")}`
    if (!inicio || !fim || !diaValido(inicio) || inicio > fim || fim > hoje) return null
    return { dataInicio: inicio, dataFim: fim, rotulo: `de ${br(inicio)} a ${br(fim)}` }
  }
  const dia = extrairData(texto, hoje, "PASSADO")?.dia
  if (!dia || dia > hoje) return null
  if (/\b(?:desde|a partir d[eo])\b/.test(texto)) return { dataInicio: dia, dataFim: hoje, rotulo: `desde ${br(dia)}` }
  if (/\bate (?:o )?(?:dia )?\d/.test(texto)) return { dataInicio: inicioMes(dia), dataFim: dia, rotulo: `de ${br(inicioMes(dia))} a ${br(dia)}` }
  return { dataInicio: dia, dataFim: dia, rotulo: `em ${br(dia)}` }
}

export type SentidoData = "PASSADO" | "FUTURO"

/**
 * Interpreta referências de data em texto normalizado.
 * PASSADO: "dia 10" no futuro deste mês vira o mês anterior (gasto já ocorrido).
 * FUTURO: "dia 10" já passado vira o próximo mês (vencimento).
 */
export function extrairData(texto: string, hoje: string, sentido: SentidoData): { dia: string; trecho: string } | null {
  const relativos: Array<[RegExp, number]> = [
    [/\bdepois de amanha\b/, 2], [/\banteontem\b/, -2], [/\bontem\b/, -1], [/\bamanha\b/, 1], [/\bhoje\b/, 0],
  ]
  for (const [re, delta] of relativos) {
    const m = texto.match(re)
    if (m) return { dia: somarDias(hoje, delta), trecho: m[0] }
  }
  const comAno = (d: string, mes: string, dito: string | undefined): string => {
    let ano = dito ? (dito.length === 2 ? "20" + dito : dito) : hoje.slice(0, 4)
    const resto = `-${mes.padStart(2, "0")}-${d.padStart(2, "0")}`
    if (!dito && sentido === "FUTURO" && ano + resto < hoje) ano = String(Number(ano) + 1)
    if (!dito && sentido === "PASSADO" && ano + resto > hoje) ano = String(Number(ano) - 1)
    return ano + resto
  }
  const completa = texto.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/)
  if (completa) {
    const dia = comAno(completa[1], completa[2], completa[3])
    return diaValido(dia) ? { dia, trecho: completa[0] } : null
  }
  const extenso = texto.match(new RegExp(`(?:\\bdia )?${DIA_COM_MES}`))
  if (extenso) {
    const dia = comAno(String(numeroDoDia(extenso[1])), String(MESES.indexOf(extenso[2]) + 1), extenso[3])
    // "paguei 50 de maio": 50 é o valor, não um dia.
    if (diaValido(dia)) return { dia, trecho: extenso[0] }
  }
  const outroMes = texto.match(DIA_DE_OUTRO_MES)
  if (outroMes) {
    const dia = noMesVizinho(hoje, Boolean(outroMes[2]), outroMes[1])
    return diaValido(dia) ? { dia, trecho: outroMes[0] } : null
  }
  const doDia = texto.match(/\bdia (\d{1,2})\b/)
  if (doDia) {
    const d = doDia[1].padStart(2, "0")
    let dia = `${hoje.slice(0, 7)}-${d}`
    if (sentido === "FUTURO" && dia < hoje) {
      const [a, m] = hoje.split("-").map(Number)
      dia = new Date(Date.UTC(a, m, Number(d))).toISOString().slice(0, 10)
      if (dia.slice(8, 10) !== d) return null
    }
    if (sentido === "PASSADO" && dia > hoje) {
      dia = mesAnterior(hoje).inicio.slice(0, 8) + d
    }
    return diaValido(dia) ? { dia, trecho: doDia[0] } : null
  }
  return null
}
