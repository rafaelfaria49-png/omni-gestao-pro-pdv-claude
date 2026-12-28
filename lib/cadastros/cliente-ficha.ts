import "server-only"
import { prisma } from "@/lib/prisma"
import type { OrdemServico, OSStatus } from "@/types/os"
import { clienteCreditoVigente } from "@/lib/cadastros/cliente-ficha-modelo"
import type { AparelhoFicha, ClubeFicha, FichaDinheiro, FichaHistorico, FichaTitulo } from "@/lib/cadastros/cliente-ficha-modelo"
import { normalizeDocumento, normalizeNomeCliente } from "@/lib/contas-receber-cliente-match"
import { buildContaReceberAuditTrail } from "@/lib/financeiro/services/contas-receber-service"
import { leituraEmpresaWhere } from "@/lib/gastos/read-scope"
import { walletSummary } from "@/lib/loyalty/contracts"
import { isLoyaltyEnabledForStore } from "@/lib/loyalty/flags"
import { findMemberByCliente } from "@/lib/loyalty/server/members"
import { loadActiveContext } from "@/lib/loyalty/server/program"
import { loadLots } from "@/lib/loyalty/server/wallet"
import { chavesTituloDasOrdensV3, comPagamentoDoTituloV3 } from "@/lib/operacoes-v3/espelho-pagamento"
import { localKeyContaReceberOSV3, lerPagamentoV3, totalCobravelV3 } from "@/lib/operacoes-v3/payment-model"
import { statusMetaV3, statusV3FromOS } from "@/lib/operacoes-v3/status-machine"
import { hydrateOSRows, type PrismaOSRow } from "@/lib/operacoes/services/hydration-service"
import { historicoFormasPagamentoLabel } from "@/lib/vendas/historico-pagamento"

/** Mais que isto a ficha avisa que está mostrando só as mais novas. */
export const LIMITE_HISTORICO_FICHA = 200
const EPS = 0.009
const dinheiro = (n: number) => Math.round((Number(n) || 0) * 100) / 100

type OSLida = OrdemServico & { operacaoStatus?: OSStatus }
export type LeituraFicha = {
  dinheiro: FichaDinheiro
  titulos: FichaTitulo[]
  historico: FichaHistorico[]
  historicoCortado: boolean
  aparelhos: AparelhoFicha[]
}

const clienteIdDoPayload = (p: unknown): string => {
  const v = p && typeof p === "object" ? (p as { clienteId?: unknown }).clienteId : null
  return typeof v === "string" ? v.trim() : ""
}
const VENDA_SITUACAO: Record<string, string> = { cancelada: "Cancelada", devolvida: "Devolvida", parcialmente_devolvida: "Devolvida em parte" }

/** Leitura de UM cliente já autorizado. Nada é gravado; toda consulta leva a loja. */
export async function lerFichaDoCliente(storeId: string, cliente: { id: string; name: string; document: string | null }, agora = new Date()): Promise<LeituraFicha> {
  const [rows, vendas] = await Promise.all([
    prisma.ordemServico.findMany({
      where: { storeId, clienteId: cliente.id },
      orderBy: { createdAt: "desc" }, take: LIMITE_HISTORICO_FICHA + 1,
      include: { garantiasOperacionais: { orderBy: { createdAt: "desc" } } },
    }),
    prisma.venda.findMany({
      where: { storeId, clienteId: cliente.id },
      orderBy: { at: "desc" }, take: LIMITE_HISTORICO_FICHA + 1,
      select: { id: true, pedidoId: true, total: true, at: true, status: true, payload: true, contaReceberTituloId: true, itens: { select: { nome: true, quantidade: true } } },
    }),
  ])
  const hidratadas = hydrateOSRows<OSLida>(rows.map((r) => ({ ...r, valorTotal: Number(r.valorTotal) || 0, valorBase: Number(r.valorBase) || 0, cliente: { id: cliente.id, nome: cliente.name } })) as unknown as PrismaOSRow[])

  // Título do cliente = o que diz o id dele, o da O.S. dele ou o da venda dele. Nome sozinho não prova nada.
  const chavesOS = chavesTituloDasOrdensV3(storeId, hidratadas)
  const aPrazo = vendas.filter((v) => v.contaReceberTituloId)
  const [titulosDoCliente, mesmoNome, creditos, clube] = await Promise.all([
    prisma.contaReceberTitulo.findMany({
      where: leituraEmpresaWhere(storeId, { OR: [{ payload: { path: ["clienteId"], equals: cliente.id } }, { localKey: { in: chavesOS } }, { id: { in: aPrazo.map((v) => v.contaReceberTituloId as string) } }, { localKey: { in: aPrazo.map((v) => chaveDaVenda(v.pedidoId).slice(0, -1)) } }, ...aPrazo.map((v) => ({ localKey: { startsWith: chaveDaVenda(v.pedidoId) } }))] }),
    }),
    prisma.contaReceberTitulo.findMany({ where: leituraEmpresaWhere(storeId, { cliente: { equals: cliente.name.trim(), mode: "insensitive" as const } }) }),
    lerCreditos(storeId, cliente, agora),
    lerClube(storeId, cliente.id, agora),
  ])
  const ligados = titulosDoCliente.map((t) => ({ ...t, localKey: t.localKey ?? "" }))
  const ids = new Set(ligados.map((t) => t.id))
  const candidatos = mesmoNome.filter((t) => !ids.has(t.id) && normalizeNomeCliente(t.cliente) === normalizeNomeCliente(cliente.name))
  // Conta ligada a OUTRO cadastro é dele; a de um cadastro que já saiu (juntado com este, por exemplo) precisa aparecer.
  const outros = [...new Set(candidatos.map((t) => clienteIdDoPayload(t.payload)).filter(Boolean))]
  const vivos = new Set(outros.length ? (await prisma.cliente.findMany({ where: { storeId, id: { in: outros } }, select: { id: true } })).map((c) => c.id) : [])
  const semLigacao = candidatos.filter((t) => !vivos.has(clienteIdDoPayload(t.payload)))

  const ordens = comPagamentoDoTituloV3(storeId, hidratadas, ligados)
  const osDaChave = new Map(ordens.map((o) => [localKeyContaReceberOSV3(storeId, o.id), o]))
  const vendaDoTitulo = (t: { id: string; localKey: string }) => vendas.find((v) => v.contaReceberTituloId === t.id || t.localKey === chaveDaVenda(v.pedidoId).slice(0, -1) || t.localKey.startsWith(chaveDaVenda(v.pedidoId)))
  const saldos = new Map(buildContaReceberAuditTrail(ligados).map((a) => [a.id, a]))
  // Uma linha por O.S. ou compra: as parcelas somam, com a data da mais próxima.
  const porOrigem = new Map<string, FichaTitulo>()
  for (const t of ligados) {
    const a = saldos.get(t.id)
    if (!a || a.saldoAberto <= EPS) continue
    const os = osDaChave.get(t.localKey)
    const venda = os ? undefined : vendaDoTitulo(t)
    const origem = os ? `os:${os.id}` : venda ? `venda:${venda.id}` : `titulo:${t.id}`
    const linha = porOrigem.get(origem) ?? {
      id: origem, chave: t.localKey || t.id, descricao: os ? codigoOS(os) : venda ? venda.pedidoId : t.descricao.trim().replace(/ — /g, ", ") || "Conta a receber",
      parcelas: 0, vencimento: "", vencido: false, saldo: 0, osId: os?.id ?? null,
    }
    const primeira = !linha.vencimento || (!!a.vencimento && ordemData(a.vencimento) < ordemData(linha.vencimento))
    porOrigem.set(origem, { ...linha, parcelas: linha.parcelas + 1, saldo: dinheiro(linha.saldo + a.saldoAberto), vencido: linha.vencido || a.vencido, vencimento: primeira ? a.vencimento : linha.vencimento })
  }
  const titulos = [...porOrigem.values()].sort((a, b) => (ordemData(a.vencimento) || "9").localeCompare(ordemData(b.vencimento) || "9"))
  const faltaDe = (origem: string) => porOrigem.get(origem)?.saldo ?? 0
  const comTitulo = new Set(ligados.map((t) => t.localKey))
  const naEntrega = new Map(ordens.filter((o) => !comTitulo.has(localKeyContaReceberOSV3(storeId, o.id))).map((o) => [o.id, aReceberNaEntrega(o)]))

  const historico: FichaHistorico[] = [
    ...ordens.map((o) => linhaDaOS(o, faltaDe(`os:${o.id}`), naEntrega.get(o.id) ?? 0, agora)),
    ...vendas.map((v): FichaHistorico => {
      const falta = faltaDe(`venda:${v.id}`)
      const forma = historicoFormasPagamentoLabel(v.payload)
      const nomes = v.itens.map((i) => i.nome.trim()).filter(Boolean)
      return {
        tipo: "compra", id: v.id, codigo: v.pedidoId, data: v.at.toISOString(),
        titulo: nomes.length === 0 ? "Venda" : nomes.length <= 2 ? nomes.join(" e ") : `${nomes[0]} e mais ${nomes.length - 1}`,
        situacao: VENDA_SITUACAO[v.status] ?? (falta > EPS ? "" : forma === "—" ? "Concluída" : forma),
        falta, naEntrega: 0, valor: dinheiro(v.total), anulada: v.status === "cancelada" || v.status === "devolvida",
      }
    }),
  ].sort((a, b) => b.data.localeCompare(a.data))

  const validas = historico.filter((h) => !h.anulada)
  const emAbertoSemLigacao = buildContaReceberAuditTrail(semLigacao).filter((a) => a.saldoAberto > EPS)
  return {
    dinheiro: {
      deve: dinheiro(titulos.reduce((s, t) => s + t.saldo, 0)),
      vencido: titulos.some((t) => t.vencido),
      proximoVencimento: titulos.find((t) => t.vencimento)?.vencimento ?? "",
      semLigacao: { quantas: emAbertoSemLigacao.length, total: dinheiro(emAbertoSemLigacao.reduce((s, a) => s + a.saldoAberto, 0)) },
      naEntrega: dinheiro([...naEntrega.values()].reduce((s, v) => s + v, 0)),
      ordens: validas.filter((h) => h.tipo === "os").length, compras: validas.filter((h) => h.tipo === "compra").length,
      credito: creditos, clube,
    },
    titulos, historico: historico.slice(0, LIMITE_HISTORICO_FICHA),
    historicoCortado: historico.length > LIMITE_HISTORICO_FICHA,
    aparelhos: aparelhosDasOrdens(ordens),
  }
}

/** Parcelas da venda a prazo: `pdv-aprazo-<pedido>-<n>`. */
const chaveDaVenda = (pedidoId: string) => `pdv-aprazo-${pedidoId}-`
const codigoOS = (o: OSLida) => String(o.codigo ?? "").trim() || `O.S. ${o.id.slice(-5)}`
const nomeAparelho = (o: OSLida) => {
  const e = o.equipamento
  const limpo = [e?.marca, e?.modelo].map((x) => String(x ?? "").trim()).filter(Boolean).join(" ")
  return limpo || String(e?.tipo ?? "").replace(/^—$/, "").trim()
}
/** dd/mm/aaaa e aaaa-mm-dd na mesma ordem. */
const ordemData = (v: string) => { const m = v.match(/^(\d{2})\/(\d{2})\/(\d{4})/); return m ? `${m[3]}-${m[2]}-${m[1]}` : v }

/**
 * O.S. aprovada e ainda sem conta no Financeiro: o cliente vai pagar, mas ainda não deve.
 * Só vale para O.S. do sistema atual; a importada nunca teve o pagamento registrado aqui.
 */
function aReceberNaEntrega(o: OSLida): number {
  if (!(o as { operacaoStatusV3?: unknown }).operacaoStatusV3) return 0
  return ["aprovado", "em_execucao", "aguardando_peca", "pronta", "recebida", "entregue"].includes(statusV3FromOS(o)) ? dinheiro(lerPagamentoV3(o).saldo) : 0
}

function linhaDaOS(o: OSLida, falta: number, naEntrega: number, agora: Date): FichaHistorico {
  const status = statusV3FromOS(o)
  const pag = lerPagamentoV3(o)
  const cancelada = status === "cancelada"
  const garantia = (o as { garantiasOperacionais?: { dataFim?: string | Date | null }[] }).garantiasOperacionais?.[0]?.dataFim
  const fim = garantia ? new Date(garantia) : null
  const servicos = (o.orcamento?.servicos ?? []).map((s) => String((s as { descricao?: unknown; nome?: unknown }).descricao ?? (s as { nome?: unknown }).nome ?? "").trim()).filter(Boolean)
  const aparelho = nomeAparelho(o)
  const oQue = servicos[0] ?? String(o.equipamento?.defeitoRelatado ?? "").trim()
  return {
    tipo: "os", id: o.id, codigo: codigoOS(o), data: String(o.criadoEm ?? ""),
    titulo: [oQue, aparelho].filter(Boolean).join(", ") || "Ordem de serviço",
    situacao: statusMetaV3(status).label + (status === "entregue" && fim && fim > agora ? `, garantia até ${fim.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}` : ""),
    falta: cancelada ? 0 : dinheiro(falta), naEntrega: cancelada ? 0 : naEntrega,
    valor: dinheiro(pag.total || totalCobravelV3(o)), anulada: cancelada,
  }
}

function aparelhosDasOrdens(ordens: readonly OSLida[]): AparelhoFicha[] {
  const por = new Map<string, AparelhoFicha>()
  for (const o of ordens) {
    const nome = nomeAparelho(o)
    if (!nome) continue
    const chave = nome.toLowerCase()
    const a = por.get(chave)
    if (a) a.ordens += 1
    else por.set(chave, { nome, ordens: 1, ultima: String(o.criadoEm ?? "") })
  }
  return [...por.values()]
}

async function lerCreditos(storeId: string, cliente: { id: string; document: string | null }, agora: Date): Promise<number> {
  const doc = normalizeDocumento(cliente.document)
  const rows = await prisma.clienteCredito.findMany({
    where: { storeId, status: "ativo", OR: [{ clienteId: cliente.id }, ...(doc ? [{ clienteId: null, clienteDoc: doc }] : [])] },
    select: { saldoAtual: true, validoAte: true },
  })
  return dinheiro(rows.filter((r) => clienteCreditoVigente(r, agora)).reduce((s, r) => s + Number(r.saldoAtual), 0))
}

/** `null` = a loja não usa o Clube. Falha de leitura também some com o cartão: nunca vira "R$ 0,00". */
async function lerClube(storeId: string, clienteId: string, agora: Date): Promise<ClubeFicha | null> {
  if (!isLoyaltyEnabledForStore(storeId)) return null
  try {
    const ctx = await loadActiveContext(prisma, storeId, agora)
    const nome = ctx.rules.identity?.clubName?.trim() || ctx.program.name
    const membro = await findMemberByCliente(prisma, storeId, clienteId)
    if (!membro) return { nome, participa: false, disponivel: 0, aLiberar: 0 }
    const w = walletSummary(await loadLots(prisma, membro), agora, ctx.rules.timezone)
    return { nome, participa: true, disponivel: w.availableCentavos / 100, aLiberar: w.pendingCentavos / 100 }
  } catch {
    return null
  }
}
