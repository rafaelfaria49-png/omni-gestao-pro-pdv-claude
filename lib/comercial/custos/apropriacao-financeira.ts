import type { ComercialCustoLancamento, Prisma } from "@/generated/prisma"
import { normalizePagarStatus } from "@/lib/financeiro/contracts/status"
import { travarTituloContaPagar } from "@/lib/financeiro/services/contas-pagar-service"
import { leituraEmpresaWhere } from "@/lib/gastos/read-scope"
import type { AlertaApropriacao, OrigemFinanceiraTipo } from "./contracts"
import { chaveTravaOrigemContaPagar } from "./evidencia-titulo"
import { GestorMoneyOrigemError, lerGastoComoOrigemTx, travarGastoComoOrigemTx } from "./gestor-money-origem"
import { asCentavos, reaisLegadoParaCentavos } from "./money"

type Db = Prisma.TransactionClient
type FonteLancamento = Pick<ComercialCustoLancamento, "origemFinanceiraId" | "contaPagarTituloId">
type SaldoApropriacao = Omit<AlertaApropriacao, "lancamentoId" | "reducaoCentavos">

export function tituloEncerrado(titulo: { status: string; ativo?: boolean }): boolean {
  const status = normalizePagarStatus(titulo.status)
  return titulo.ativo === false || status === "cancelado" || status === "estornado"
}

/** O estorno de um pagamento pode reabrir a obrigação. Só o valor/status do título muda seu lastro. */
export function valorLiquidoTitulo(titulo: { valor: number; status: string; ativo?: boolean; valorCentavos: Prisma.Decimal | null } | null): number | null {
  if (!titulo || tituloEncerrado(titulo)) return 0
  const legado = reaisLegadoParaCentavos(titulo.valor)
  const canonico = titulo.valorCentavos === null ? legado : Number(titulo.valorCentavos)
  return asCentavos(Math.min(legado, canonico))
}

/** Escritas de custo, evidência e regularização usam a mesma trava por origem e a linha do título. */
export async function travarOrigemDeCustoTx(tx: Db, storeId: string, tipo: OrigemFinanceiraTipo, referenciaId: string) {
  const chave = tipo === "conta_pagar" ? chaveTravaOrigemContaPagar(storeId, referenciaId) : `comercial-origem:${storeId}:${tipo}:${referenciaId}`
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${chave}))`
  if (tipo === "conta_pagar") await travarTituloContaPagar(tx, storeId, { id: referenciaId })
  else await travarGastoComoOrigemTx(tx, storeId, referenciaId)
}

export function excedenteApropriado(valorLiquidoCentavos: number, valorApropriadoCentavos: number): number {
  return Math.max(0, valorApropriadoCentavos - valorLiquidoCentavos)
}

async function lerFonteDaApropriacao(db: Db, storeId: string, tipo: OrigemFinanceiraTipo, referenciaId: string) {
  if (tipo === "conta_pagar") {
    const titulo = await db.contaPagarTitulo.findFirst({
      where: leituraEmpresaWhere(storeId, { id: referenciaId }),
      select: { descricao: true, valor: true, valorCentavos: true, status: true, ativo: true },
    })
    return { descricao: titulo?.descricao, valorLiquidoCentavos: valorLiquidoTitulo(titulo) }
  }
  try {
    const gasto = await lerGastoComoOrigemTx(db, { storeId, gastoId: referenciaId, incluirSemSaldo: true })
    return { descricao: gasto.descricao, valorLiquidoCentavos: gasto.valorTotalCentavos }
  } catch (e) {
    if (!(e instanceof GestorMoneyOrigemError)) throw e
    return { descricao: undefined, valorLiquidoCentavos: e.code === "GASTO_NAO_ENCONTRADO" ? 0 : null }
  }
}

/** Saldo global da mesma origem entre aparelhos e OS, inclusive compras criadas pelo próprio custo. */
export async function saldoDaApropriacao(db: Db, storeId: string, ref: FonteLancamento, travar = false): Promise<SaldoApropriacao | null> {
  const origem = ref.origemFinanceiraId ? await db.comercialCustoOrigem.findUnique({
    where: { id_storeId: { id: ref.origemFinanceiraId, storeId } },
  }) : null
  const referenciaId = origem?.referenciaId ?? ref.contaPagarTituloId
  if (!referenciaId) return null
  const tipo = origem?.tipo ?? "conta_pagar"
  if (tipo !== "conta_pagar" && tipo !== "gestor_money_gasto") return null
  if (travar) await travarOrigemDeCustoTx(db, storeId, tipo, referenciaId)

  const [{ descricao, valorLiquidoCentavos }, soma] = await Promise.all([
    lerFonteDaApropriacao(db, storeId, tipo, referenciaId),
    db.comercialCustoLancamento.aggregate({
      where: { storeId, status: "ativo", ...(origem ? { origemFinanceiraId: origem.id } : { contaPagarTituloId: referenciaId }) },
      _sum: { valorCentavos: true },
    }),
  ])
  if (valorLiquidoCentavos === null) return null
  const valorApropriadoCentavos = soma._sum.valorCentavos ?? 0
  return {
    tipo,
    referenciaId,
    descricao: descricao || origem?.descricao || (tipo === "conta_pagar" ? "Compra em Contas a Pagar" : "Gasto do Gestor Money"),
    valorLiquidoCentavos,
    valorApropriadoCentavos,
    excedenteCentavos: excedenteApropriado(valorLiquidoCentavos, valorApropriadoCentavos),
  }
}

export async function listarAlertasApropriacao(db: Db, storeId: string, lancamentos: ComercialCustoLancamento[]): Promise<AlertaApropriacao[]> {
  const saldos = new Map<string, ReturnType<typeof saldoDaApropriacao>>()
  const alertas = await Promise.all(lancamentos.map(async (l) => {
    if (l.status !== "ativo" || !l.valorCentavos) return null
    const chave = l.origemFinanceiraId ? `origem:${l.origemFinanceiraId}` : l.contaPagarTituloId ? `titulo:${l.contaPagarTituloId}` : null
    if (!chave) return null
    let leitura = saldos.get(chave)
    if (!leitura) {
      leitura = saldoDaApropriacao(db, storeId, l)
      saldos.set(chave, leitura)
    }
    const saldo = await leitura
    if (!saldo?.excedenteCentavos) return null
    return { ...saldo, lancamentoId: l.id, reducaoCentavos: Math.min(l.valorCentavos, saldo.excedenteCentavos) }
  }))
  return alertas.filter((alerta) => alerta !== null)
}
