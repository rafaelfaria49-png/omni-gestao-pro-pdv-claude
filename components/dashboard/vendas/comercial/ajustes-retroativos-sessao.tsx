"use client"

/**
 * Conferência da sessão de caixa — ajustes retroativos auditados (ADR-0026 · revisão P2-4).
 * O fechamento ORIGINAL fica como foi gravado; vendas regularizadas depois (cenário B) e vínculos
 * a pagamento já registrado (cenário C) aparecem à parte, com o total histórico regularizado.
 * Some quando não há ajuste.
 */
export type AjustesRetroativosSessao = {
  instalado: boolean
  itens: Array<{
    id: string
    tipo: string
    pedidoId: string
    formaPagamento: string
    valorCentavos: number
    dataEfetiva: string
    registradoEm: string
    operador: string
    justificativa: string
  }>
  totalOriginalCentavos: number | null
  ajustesCentavos: number
  /** Só ajustes em dinheiro somam ao dinheiro contado na gaveta (revisão P2-8). */
  ajustesDinheiroCentavos?: number
  ajustesOutrasFormasCentavos?: number
  totalRegularizadoCentavos: number | null
}

const brlC = (c: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(c / 100)
const FORMA: Record<string, string> = {
  dinheiro: "dinheiro", pix: "PIX", cartaoDebito: "cartão débito", cartaoCredito: "cartão crédito", vinculado: "pagamento já registrado",
}
const diaBr = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : d)

export function AjustesRetroativosSessaoView({ ajustes }: { ajustes: AjustesRetroativosSessao | null | undefined }) {
  if (!ajustes || ajustes.itens.length === 0) return null
  return (
    <div className="min-w-0 space-y-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2.5 text-xs" data-testid="caixa-ajustes-retroativos">
      <p className="font-semibold text-foreground">Ajustes retroativos</p>
      <p className="text-muted-foreground">
        Vendas registradas depois do fechamento com data efetiva nesta sessão. O fechamento original foi preservado: contagem,
        operador, data e total encerrado não mudam.
      </p>
      <div className="grid min-w-0 gap-1 sm:grid-cols-3">
        <p className="min-w-0 text-muted-foreground">
          Dinheiro encerrado (original):{" "}
          <span className="font-semibold text-foreground">{ajustes.totalOriginalCentavos != null ? brlC(ajustes.totalOriginalCentavos) : "indisponível"}</span>
        </p>
        <p className="min-w-0 text-muted-foreground">
          Ajustes posteriores: <span className="font-semibold text-foreground">{brlC(ajustes.ajustesCentavos)}</span>
          {ajustes.ajustesOutrasFormasCentavos ? (
            <span className="block">em dinheiro {brlC(ajustes.ajustesDinheiroCentavos ?? 0)} · PIX/cartão {brlC(ajustes.ajustesOutrasFormasCentavos)} (fora da gaveta)</span>
          ) : null}
        </p>
        <p className="min-w-0 text-muted-foreground" data-testid="ajustes-total-regularizado">
          Dinheiro histórico regularizado:{" "}
          <span className="font-semibold text-foreground">{ajustes.totalRegularizadoCentavos != null ? brlC(ajustes.totalRegularizadoCentavos) : "indisponível"}</span>
        </p>
      </div>
      <ul className="divide-y divide-border/60">
        {ajustes.itens.map((a) => (
          <li key={a.id} className="min-w-0 break-words py-1.5 text-muted-foreground">
            <span className="font-mono text-foreground">{a.pedidoId}</span> · {FORMA[a.formaPagamento] ?? a.formaPagamento}{" "}
            <span className="font-medium text-foreground">{brlC(a.valorCentavos)}</span> · data efetiva {diaBr(a.dataEfetiva)} · registrado em{" "}
            {new Date(a.registradoEm).toLocaleString("pt-BR")} por {a.operador || "—"} · {a.justificativa}
          </li>
        ))}
      </ul>
    </div>
  )
}
