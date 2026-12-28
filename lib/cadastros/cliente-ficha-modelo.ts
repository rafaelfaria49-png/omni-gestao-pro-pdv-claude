/** Formato da ficha do cliente. Sem banco: a tela e o servidor usam o mesmo. */
export type FichaHistorico = {
  tipo: "os" | "compra"
  id: string
  codigo: string
  data: string
  titulo: string
  situacao: string
  /** Conta em aberto deste item. */
  falta: number
  /** O.S. em andamento: valor que ainda não virou conta. */
  naEntrega: number
  valor: number
  /** Cancelada ou devolvida: aparece, mas não conta nos totais. */
  anulada: boolean
}
/** Conta em aberto, com as parcelas da mesma compra somadas. `chave` é como o Financeiro identifica a primeira. */
export type FichaTitulo = { id: string; chave: string; descricao: string; parcelas: number; vencimento: string; vencido: boolean; saldo: number; osId: string | null }
export type AparelhoFicha = { nome: string; ordens: number; ultima: string }
export type ClubeFicha = { nome: string; participa: boolean; disponivel: number; aLiberar: number }
export type FichaDinheiro = {
  deve: number
  vencido: boolean
  proximoVencimento: string
  /** O.S. em andamento, para pagar na entrega. Não entra em `deve`. */
  naEntrega: number
  /** Contas em aberto com o mesmo nome e sem ligação com este cadastro: podem ser de outra pessoa. */
  semLigacao: { quantas: number; total: number }
  ordens: number
  compras: number
  credito: number
  clube: ClubeFicha | null
}

export type FiltroHistorico = "tudo" | "os" | "compra" | "falta"
export function filtrarHistorico(linhas: readonly FichaHistorico[], filtro: FiltroHistorico): FichaHistorico[] {
  if (filtro === "tudo") return [...linhas]
  return linhas.filter((l) => (filtro === "falta" ? l.falta > 0 : l.tipo === filtro))
}

export function clienteCreditoVigente(c: { saldoAtual: number; validoAte: Date | null }, agora: Date): boolean {
  return Number(c.saldoAtual) > 0 && (!c.validoAte || c.validoAte > agora)
}

/** aaaa-mm-dd (com ou sem hora) ou dd/mm/aaaa → dd/mm/aaaa no fuso da loja. */
export function dataCurta(v: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return v.split("-").reverse().join("/")
  if (/^\d{2}\/\d{2}\/\d{4}/.test(v)) return v.slice(0, 10)
  const d = new Date(v)
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })
}
