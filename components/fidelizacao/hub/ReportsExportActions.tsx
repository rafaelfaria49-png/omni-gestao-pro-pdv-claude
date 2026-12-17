"use client"

import { Download, Printer } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { ReportsDTO } from "@/lib/loyalty/contracts"
import { DemoActionButton } from "../shared/DemoActionButton"

export function ReportsExportActions({ data, realMode }: { data: ReportsDTO; realMode: boolean }) {
  if (!realMode) {
    return (
      <>
        <DemoActionButton notice="Demonstração: nenhum arquivo foi gerado.">CSV</DemoActionButton>
        <DemoActionButton notice="Demonstração: nenhum arquivo foi gerado.">PDF</DemoActionButton>
      </>
    )
  }

  const csvCell = (raw: string): string => {
    const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw
    return `"${safe.replace(/"/g, '""')}"`
  }

  const downloadCsv = () => {
    const rows = [
      "secao,chave,emitido_ou_adesoes,usado_centavos,vencido_ou_cupons,estornado_ou_trocas",
      ...data.movement.map((m) =>
        `movimento,${csvCell(m.month)},${m.issuedCentavos},${m.usedCentavos},${m.expiredCentavos},${m.reversedCentavos}`,
      ),
      ...data.costByCategory.map((c) => {
        const total = Object.values(c.byTier).reduce<number>((s, v) => s + (v ?? 0), 0)
        return `categoria,${csvCell(c.categoryLabel)},${total},${c.revenueShareBp ?? 0},0,0`
      }),
      ...data.operators.map((o) =>
        `operador,${csvCell(o.name)},${o.enrollments},${o.usedCentavos},${o.coupons},${o.tradeIns}`,
      ),
    ]
    const blob = new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = "relatorio-fidelizacao.csv"
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <>
      <Button type="button" variant="outline" size="lg" onClick={downloadCsv}>
        <Download className="size-4" aria-hidden="true" />CSV
      </Button>
      <Button type="button" variant="outline" size="lg" onClick={() => window.print()}>
        <Printer className="size-4" aria-hidden="true" />Imprimir / PDF
      </Button>
    </>
  )
}
