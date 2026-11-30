import type { ComercialCustoLancamento, Prisma } from "@/generated/prisma"
import { normalizePagarStatus } from "@/lib/financeiro/contracts/status"
import { travarTituloContaPagar } from "@/lib/financeiro/services/contas-pagar-service"
import type { AlertaApropriacao, OrigemFinanceiraTipo } from "./contracts"
import { chaveTravaOrigemContaPagar } from "./evidencia-titulo"
import { asCentavos, reaisLegadoParaCentavos } from "./money"

type Db = Prisma.TransactionClient
type FonteLancamento = Pick<ComercialCustoLancamento, "origemFinanceiraId" | "contaPagarTituloId">
type SaldoApropriacao = Omit<AlertaApropriacao, "lancamentoId" | "reducaoCentavos">

export function tituloEncerrado(titulo: { status: string }): boolean {
  const status = normalizePagarStatus(titulo.status)
  return status === "cancelado" || status === "estornado"
}

/** O estorno de um pagamento pode reabrir a obrigação. Só o valor/status do título muda seu lastro. */
export function valorLiquidoTitulo(titulo: { valor: number; status: string } | null): number | null {
  if (!titulo || tituloEncerrado(titulo)) return 0
  return asCentavos(reaisLegadoParaCentavos(titulo.valor))
}

/** Escritas de custo, evidência e regularização usam a mesma trava por origem e a linha do título. */
export async function travarOrigemDeCustoTx(tx: Db, storeId: string, tipo: OrigemFinanceiraTipo, referenciaId: string) {
  const chave = tipo === "conta_pagar" ? chaveTravaOrigemContaPagar(storeId, referenciaId) : `comercial-origem:${storeId}:${tipo}:${referenciaId}`
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${chave}))`
  if (tipo === "conta_pagar") await travarTituloContaPagar(tx, storeId, { id: referenciaId })
}

export function excedenteApropriado(valorLiquidoCentavos: number, valorApropriadoCentavos: number): number {
  return Math.max(0, valorApropriadoCentavos - valorLiquidoCentavos)
}

/** Saldo global da mesma origem entre aparelhos e OS, inclusive compras criadas pelo próprio custo. */
export async function saldoDaApropriacao(db: Db, storeId: string, ref: FonteLancamento, travar = false): Promise<SaldoApropriacao | null> {
  const origem = ref.origemFinanceiraId ? await db.comercialCustoOrigem.findUnique({
    where: { id_storeId: { id: ref.origemFinanceiraId, storeId } },
  }) : null
  const referenciaId = origem?.referenciaId ?? ref.contaPagarTituloId
  if (!referenciaId) return null
  const tipo = origem?.tipo ?? "conta_pagar"
  if (tipo !== "conta_pagar") return null
  if (travar) await travarOrigemDeCustoTx(db, storeId, tipo, referenciaId)

  const [titulo, soma] = await Promise.all([
    db.contaPagarTitulo.findFirst({ where: { storeId, id: referenciaId }, select: { descricao: true, valor: true, status: true } }),
    db.comercialCustoLancamento.aggregate({
      where: { storeId, status: "ativo", ...(origem ? { origemFinanceiraId: origem.id } : { contaPagarTituloId: referenciaId }) },
      _sum: { valorCentavos: true },
    }),
  ])
  const valorLiquidoCentavos = valorLiquidoTitulo(titulo)
  if (valorLiquidoCentavos === null) return null
  const valorApropriadoCentavos = soma._sum.valorCentavos ?? 0
  return {
    tipo,
    referenciaId,
    descricao: titulo?.descricao || origem?.descricao || "Compra em Contas a Pagar",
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
