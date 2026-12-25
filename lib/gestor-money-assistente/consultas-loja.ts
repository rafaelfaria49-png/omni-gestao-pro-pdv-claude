/**
 * Respostas sobre os registros da loja (vendas, produtos, OS, compras de clientes).
 *
 * Todo número vem pronto da PortaLoja; aqui só há texto e soma de centavos inteiros.
 * `null` da porta = o usuário não tem acesso ao assunto: a resposta diz isso, sem número nenhum.
 */
import { STATUS_V3_LIST, statusMetaV3 } from "@/lib/operacoes-v3/status-machine"
import { inicioSemana, mesAnterior, mesmoDiaMesAnterior, somarDias } from "./datas"
import { formatarCentavos, formatarDataCivil } from "./texto"
import { CONSULTAS_LOJA, type FormaVenda, type OrdemLoja, type PeriodoLoja, type PlanoConsulta, type PortaLoja, type TipoConsultaLoja, type VendasLoja } from "./tipos"

type PlanoLoja = PlanoConsulta & { tipo: TipoConsultaLoja }
export const ehConsultaLoja = (p: PlanoConsulta): p is PlanoLoja => (CONSULTAS_LOJA as readonly string[]).includes(p.tipo)

const zero = (c: string) => BigInt(c) === BigInt(0)
const plural = (n: number, um: string, varios: string) => `${n.toLocaleString("pt-BR")} ${n === 1 ? um : varios}`
const NOME_FORMA: Record<FormaVenda, string> = { pix: "no Pix", dinheiro: "em dinheiro", debito: "no débito", credito: "no crédito",
  cartao: "no cartão", "a prazo": "a prazo", "a vista": "à vista" }

export type ResultadoLoja = { mensagens: string[]; semAcesso?: true }

export async function executarConsultaLoja(plano: PlanoLoja, ctx: unknown, loja: PortaLoja, hoje: string, rotuloPerfil: string): Promise<ResultadoLoja> {
  const periodo: PeriodoLoja = { dataInicio: plano.dataInicio, dataFim: plano.dataFim }
  const ret = (mensagens: string[]): ResultadoLoja => ({ mensagens: [...mensagens, `(${rotuloPerfil} · registros da loja)`] })
  const negado = (assunto: string): ResultadoLoja => ({ semAcesso: true, mensagens: [`Seu usuário não tem acesso a ${assunto} dessa loja.`] })

  switch (plano.tipo) {
    case "VENDAS": {
      const v = await loja.vendas(ctx, periodo)
      if (!v) return negado("vendas")
      if (plano.soOrdens) return ret(textoOrdensCobradas(v, plano.rotulo))
      if (plano.comparar) {
        const antes = await loja.vendas(ctx, periodoAnterior(plano, hoje))
        return antes ? ret(textoComparacao(v, antes, plano)) : negado("vendas")
      }
      return ret(plano.formaVenda ? textoForma(v, plano.formaVenda, plano.rotulo) : textoVendas(v, plano.rotulo))
    }
    case "PRODUTOS": {
      const p = await loja.produtos(ctx, periodo, plano.produto)
      if (!p) return negado("vendas")
      const linhas = p.itens.map((i, n) => `${n + 1}. ${i.nome}: ${plural(i.quantidade, "unidade", "unidades")} · ${formatarCentavos(i.valorCentavos)}`)
      const dito = plano.produtoDito ?? plano.produto
      if (!p.quantidade) return ret([plano.produto ? `Não encontrei venda de “${dito}” ${plano.rotulo}.` : `Não encontrei produtos vendidos ${plano.rotulo}.`])
      if (!plano.produto) return ret([`Mais vendidos ${plano.rotulo}:`, ...linhas, `No total, ${plural(p.quantidade, "produto vendido", "produtos vendidos")}.`])
      return ret([`“${dito}”: ${plural(p.quantidade, "unidade vendida", "unidades vendidas")} ${plano.rotulo}, somando ${formatarCentavos(p.valorCentavos)}.`,
        ...(p.itens.length > 1 ? linhas : [])])
    }
    case "ORDENS": {
      const filtro = plano.ordens ?? { recorte: "ABERTAS" as const }
      const o = await loja.ordens(ctx, periodo, filtro)
      if (!o) return negado("ordens de serviço")
      const orcamentos = o.orcamentos ? [`Além disso, ${plural(o.orcamentos, "orçamento ainda sem OS", "orçamentos ainda sem OS")}.`] : []
      const de = filtro.cliente ? ` de ${filtro.cliente}` : ""
      if (filtro.numero) return ret(o.total ? o.lista.map(linhaOrdem) : [`Não encontrei a OS ${filtro.numero}.`])
      const situacao = filtro.situacao ? ` “${statusMetaV3(filtro.situacao).label}”` : ""
      const quais = { ABERTAS: situacao ? `${situacao} agora` : " em aberto agora", PRONTAS: " prontas para entregar", ATRASADAS: " com o prazo vencido",
        ENTREGUES: ` entregues ${plano.rotulo}`, ENTRARAM: `${situacao} abertas ${plano.rotulo}`, TODAS: situacao }[filtro.recorte]
      if (!o.total) return ret([`Não encontrei ordem de serviço${de}${quais.replace("prontas", "pronta").replace("entregues", "entregue").replace("abertas", "aberta")}.`, ...orcamentos])
      const resumo = STATUS_V3_LIST.filter(s => o.porSituacao[s]).map(s => `• ${statusMetaV3(s).label}: ${o.porSituacao[s]}`)
      const sobra = o.total - o.lista.length
      return ret([`${plural(o.total, "ordem de serviço", "ordens de serviço")}${de}${o.total === 1 ? quais.replace("prontas", "pronta").replace("entregues", "entregue").replace("abertas", "aberta") : quais}`
        + `${o.atrasadas && filtro.recorte !== "ATRASADAS" ? `, ${plural(o.atrasadas, "atrasada", "atrasadas")}` : ""}.`,
      ...(resumo.length > 1 ? resumo : []), ...(resumo.length > 1 ? [filtro.recorte === "ABERTAS" ? "Para olhar primeiro:" : "Mais recentes:"] : []),
      ...o.lista.map(linhaOrdem), ...(sobra > 0 ? [`… e mais ${sobra}.`] : []), ...orcamentos])
    }
    case "COMPRAS_CLIENTE": {
      const nome = plano.cliente ?? ""
      const c = await loja.compras(ctx, nome, plano.semPeriodo ? null : periodo)
      if (!c) return negado("clientes")
      const quando = plano.semPeriodo ? "" : ` ${plano.rotulo}`
      const aviso = "Conto só as vendas em que o cliente foi escolhido no PDV."
      if (!c.length) return ret([`Não encontrei cliente com o nome “${nome}” no cadastro da loja.`])
      if (c.length === 1) {
        const [u] = c
        if (!u.compras) return ret([`${u.nome} está no cadastro, mas não encontrei compras${quando}.`, aviso])
        return ret([`${u.nome} fez ${plural(u.compras, "compra", "compras")}${quando}, somando ${formatarCentavos(u.totalCentavos)}.`,
          `Última em ${formatarDataCivil(u.ultimaEm)}${u.ultimosItens.length ? `: ${u.ultimosItens.map(i => `${i.quantidade}× ${i.nome}`).join(", ")}` : ""}.`, aviso])
      }
      return ret([`Encontrei mais de um cliente com o nome “${nome}”:`,
        ...c.slice(0, 5).map(x => `• ${x.nome}: ${x.compras ? `${plural(x.compras, "compra", "compras")}, ${formatarCentavos(x.totalCentavos)}` : `nenhuma compra${quando}`}`),
        ...(c.length > 5 ? ["… e outros. Diga o nome completo."] : ["Diga o nome completo para ver os detalhes."])])
    }
  }
}

// O número gravado costuma trazer o prefixo ("OS-2026-00001"); só o numérico precisa dele.
const linhaOrdem = (o: OrdemLoja) => `• ${/^\d/.test(o.numero) ? "OS " : ""}${o.numero}${o.cliente ? ` · ${o.cliente}` : ""}${o.aparelho ? ` · ${o.aparelho}` : ""} · ${statusMetaV3(o.situacao).label}${o.atrasada ? " (atrasada)" : ""}`

function textoVendas(v: VendasLoja, rotulo: string): string[] {
  const linhas = v.quantidade
    ? [`A loja vendeu ${formatarCentavos(v.totalCentavos)} ${rotulo}, em ${plural(v.quantidade, "venda", "vendas")}.`]
    : [`Não encontrei vendas ${rotulo}.`]
  if (!zero(v.aPrazoCentavos)) linhas.push(`• A prazo: ${formatarCentavos(v.aPrazoCentavos)}`)
  if (!zero(v.devolvidoCentavos)) linhas.push(`• Devoluções no período, ainda não descontadas: ${formatarCentavos(v.devolvidoCentavos)}`)
  if (v.ordensQuantidade) {
    linhas.push(`• Ordens de serviço cobradas, fora desse valor: ${formatarCentavos(v.ordensCentavos)} em ${plural(v.ordensQuantidade, "OS", "OS")}`,
      `Vendas e OS juntas: ${formatarCentavos(BigInt(v.totalCentavos) + BigInt(v.ordensCentavos))}.`)
  }
  return linhas
}

function textoOrdensCobradas(v: VendasLoja, rotulo: string): string[] {
  return [v.ordensQuantidade
    ? `Ordens de serviço cobradas ${rotulo}: ${formatarCentavos(v.ordensCentavos)} em ${plural(v.ordensQuantidade, "OS", "OS")}.`
    : `Não encontrei ordens de serviço cobradas ${rotulo}.`, "OS cobrada dentro de uma venda do PDV conta nas vendas."]
}

function textoForma(v: VendasLoja, forma: FormaVenda, rotulo: string): string[] {
  const f = v.formasCentavos
  const vista = BigInt(v.totalCentavos) - BigInt(v.aPrazoCentavos)
  const total = forma === "a prazo" ? v.aPrazoCentavos : forma === "a vista" ? (vista > BigInt(0) ? vista : BigInt(0)).toString() : forma === "cartao" ? (BigInt(f.debito) + BigInt(f.credito)).toString() : f[forma]
  if (zero(total)) return [`Não encontrei vendas ${NOME_FORMA[forma]} ${rotulo}.`]
  return [`A loja vendeu ${formatarCentavos(total)} ${NOME_FORMA[forma]} ${rotulo}.`,
    ...(forma === "cartao" ? [`• Débito: ${formatarCentavos(f.debito)}`, `• Crédito: ${formatarCentavos(f.credito)}`] : []),
    `Total de vendas ${rotulo}: ${formatarCentavos(v.totalCentavos)}.`]
}

/** Mesmo trecho do período anterior: até hoje no mês × até o mesmo dia do mês passado. */
function periodoAnterior(plano: PlanoConsulta, hoje: string): PeriodoLoja {
  if (plano.dataInicio === plano.dataFim && plano.dataInicio === hoje && plano.rotulo === "hoje") { const d = somarDias(hoje, -1); return { dataInicio: d, dataFim: d } }
  if (plano.dataInicio === inicioSemana(hoje) && plano.rotulo === "nesta semana") return { dataInicio: somarDias(plano.dataInicio, -7), dataFim: somarDias(hoje, -7) }
  return { dataInicio: mesAnterior(hoje).inicio, dataFim: mesmoDiaMesAnterior(hoje) }
}

function textoComparacao(atual: VendasLoja, antes: VendasLoja, plano: PlanoConsulta): string[] {
  const dif = BigInt(atual.totalCentavos) - BigInt(antes.totalCentavos)
  const anterior = plano.rotulo === "hoje" ? "Ontem, o dia todo" : plano.rotulo === "nesta semana" ? "Na semana passada, até o mesmo dia" : "No mês passado, até o mesmo dia"
  return [`Vendas ${plano.rotulo}${plano.rotulo === "hoje" ? "" : ", até agora"}: ${formatarCentavos(atual.totalCentavos)} em ${plural(atual.quantidade, "venda", "vendas")}.`,
    `${anterior}: ${formatarCentavos(antes.totalCentavos)} em ${plural(antes.quantidade, "venda", "vendas")}.`,
    `Diferença: ${dif > BigInt(0) ? `${formatarCentavos(dif)} a mais` : dif < BigInt(0) ? `${formatarCentavos(-dif)} a menos` : "o mesmo valor"}.`]
}
