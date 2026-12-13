"use client"

/**
 * Editor de garantias detalhadas por item (OMNI-COMMERCIAL-ENTERPRISE-EVOLUTION-001 · VC-07).
 *
 * Componente CONTROLADO: só monta `comercial.garantias` (pedido). As datas exibidas são PRÉVIA
 * calculada com a mesma calculadora pura do servidor; as datas gravadas são sempre as do servidor
 * (entrega efetiva da retroativa ou hoje na loja). Aparelho por IMEI não aparece aqui (termo próprio).
 * A garantia legal não é opcional: o operador só escolhe durável (90 dias) ou não durável (30 dias).
 */
import * as React from "react"
import { Input } from "@/components/ui/input"
import {
  GARANTIA_CONTRATUAL_MAX_DIAS, GARANTIA_FABRICANTE_MAX_MESES, GARANTIA_FORNECEDOR_MAX_DIAS, TEXTO_VICIO_OCULTO,
  calcularGarantiaItem, type GarantiaItemPedido, type TipoItemGarantia,
} from "@/lib/comercial/garantias/contrato"
import { formatDateKeyBr, isDateKey, localDateKey } from "@/lib/aparelhos/warranty"

export type LinhaGarantiaResumo = {
  lineIndex: number
  descricao: string
  tipo?: TipoItemGarantia
  /** Linha de aparelho por IMEI: fica fora (termo de garantia próprio). */
  aparelho?: boolean
}

export type GarantiasItensEditorProps = {
  linhas: readonly LinhaGarantiaResumo[]
  value: readonly GarantiaItemPedido[]
  onChange: (next: GarantiaItemPedido[]) => void
  /** Entrega efetiva para a prévia (YYYY-MM-DD). Ausente: hoje (no fuso da loja). */
  dataEntrega?: string
  disabled?: boolean
}

function inteiro(raw: string, max: number): number {
  const n = Math.trunc(Number(raw.replace(/\D/g, "")) || 0)
  return Math.min(Math.max(n, 0), max)
}

export function GarantiasItensEditor({ linhas, value, onChange, dataEntrega, disabled }: GarantiasItensEditorProps) {
  const inicio = dataEntrega && isDateKey(dataEntrega) ? dataEntrega : localDateKey(new Date())
  const porLinha = new Map(value.map((g) => [g.lineIndex, g]))
  const elegiveis = linhas.filter((l) => !l.aparelho)

  const emitir = (lineIndex: number, item: GarantiaItemPedido | null) => {
    const resto = value.filter((g) => g.lineIndex !== lineIndex)
    onChange((item ? [...resto, item] : resto).sort((a, b) => a.lineIndex - b.lineIndex))
  }
  const alterar = (lineIndex: number, patch: Partial<GarantiaItemPedido>) => {
    const atual = porLinha.get(lineIndex)
    if (!atual) return
    const next: GarantiaItemPedido = { ...atual, ...patch }
    for (const k of ["fabricante", "fornecedor", "tipo"] as const) if (next[k] === undefined) delete next[k]
    emitir(lineIndex, next)
  }

  if (elegiveis.length === 0) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="garantias-itens-vazio">
        Nenhum item elegível. Aparelhos por IMEI usam o termo de garantia próprio.
      </p>
    )
  }

  return (
    <div className="flex min-w-0 flex-col gap-3" data-testid="garantias-itens-editor">
      {elegiveis.map((linha) => {
        const g = porLinha.get(linha.lineIndex)
        const id = `garantia-item-${linha.lineIndex}`
        const previa = g
          ? calcularGarantiaItem({
            inicio, duravel: g.duravel, contratualDias: Math.min(g.contratualDias, GARANTIA_CONTRATUAL_MAX_DIAS),
            tipo: linha.tipo === "servico" ? "servico" : g.tipo === "peca" ? "peca" : linha.tipo,
          })
          : null
        return (
          <fieldset key={linha.lineIndex} className="min-w-0 rounded-md border border-border bg-card p-3" data-testid={id} disabled={disabled}>
            <legend className="sr-only">Garantia de {linha.descricao}</legend>
            <label className="flex min-w-0 items-center gap-2 text-sm font-medium text-foreground">
              <input
                type="checkbox"
                className="accent-primary"
                checked={!!g}
                onChange={(e) => emitir(linha.lineIndex, e.target.checked ? { lineIndex: linha.lineIndex, duravel: true, contratualDias: 0 } : null)}
                aria-label={`Garantia detalhada para ${linha.descricao}`}
              />
              <span className="min-w-0 truncate">{linha.descricao}</span>
            </label>

            {g && previa ? (
              <div className="mt-3 grid min-w-0 gap-3 sm:grid-cols-2">
                <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
                  Garantia legal (obrigatória)
                  <select
                    className="h-8 min-w-0 rounded-md border border-input bg-background px-2 text-sm text-foreground"
                    value={g.duravel ? "duravel" : "nao_duravel"}
                    onChange={(e) => alterar(linha.lineIndex, { duravel: e.target.value === "duravel" })}
                    aria-label={`Natureza de ${linha.descricao}`}
                  >
                    <option value="duravel">Durável — 90 dias (CDC art. 26, II)</option>
                    <option value="nao_duravel">Não durável — 30 dias (CDC art. 26, I)</option>
                  </select>
                </label>
                <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
                  Garantia contratual adicional (dias)
                  <Input
                    inputMode="numeric"
                    value={String(g.contratualDias)}
                    onChange={(e) => alterar(linha.lineIndex, { contratualDias: inteiro(e.target.value, GARANTIA_CONTRATUAL_MAX_DIAS) })}
                    aria-label={`Contratual de ${linha.descricao}`}
                  />
                </label>

                {linha.tipo !== "servico" ? (
                  <label className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground sm:col-span-2">
                    <input
                      type="checkbox"
                      className="accent-primary"
                      checked={g.tipo === "peca"}
                      onChange={(e) => alterar(linha.lineIndex, e.target.checked ? { tipo: "peca" } : { tipo: undefined })}
                    />
                    É peça (aplicada ou vendida para reparo)
                  </label>
                ) : null}

                <div className="flex min-w-0 flex-col gap-1 sm:col-span-2">
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    <input
                      type="checkbox"
                      className="accent-primary"
                      checked={!!g.fabricante}
                      onChange={(e) => alterar(linha.lineIndex, { fabricante: e.target.checked ? { texto: "", meses: 12 } : undefined })}
                      aria-label={`Fabricante de ${linha.descricao}`}
                    />
                    Garantia do fabricante (informativa, conforme o fabricante)
                  </label>
                  {g.fabricante ? (
                    <div className="grid min-w-0 grid-cols-[1fr_6rem] gap-2">
                      <Input
                        placeholder="Ex.: Garantia do fabricante pela rede autorizada"
                        value={g.fabricante.texto}
                        onChange={(e) => alterar(linha.lineIndex, { fabricante: { texto: e.target.value.slice(0, 200), meses: g.fabricante!.meses } })}
                        aria-label={`Texto do fabricante de ${linha.descricao}`}
                      />
                      <Input
                        inputMode="numeric"
                        value={String(g.fabricante.meses)}
                        onChange={(e) => alterar(linha.lineIndex, { fabricante: { texto: g.fabricante!.texto, meses: inteiro(e.target.value, GARANTIA_FABRICANTE_MAX_MESES) } })}
                        aria-label={`Meses do fabricante de ${linha.descricao}`}
                      />
                    </div>
                  ) : null}
                </div>

                <div className="flex min-w-0 flex-col gap-1 sm:col-span-2">
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    <input
                      type="checkbox"
                      className="accent-primary"
                      checked={!!g.fornecedor}
                      onChange={(e) => alterar(linha.lineIndex, { fornecedor: e.target.checked ? { texto: "", dias: 90 } : undefined })}
                      aria-label={`Fornecedor de ${linha.descricao}`}
                    />
                    Cobertura do fornecedor à loja (informativa)
                  </label>
                  {g.fornecedor ? (
                    <div className="grid min-w-0 grid-cols-[1fr_6rem] gap-2">
                      <Input
                        placeholder="Ex.: Troca pelo distribuidor"
                        value={g.fornecedor.texto}
                        onChange={(e) => alterar(linha.lineIndex, { fornecedor: { texto: e.target.value.slice(0, 200), dias: g.fornecedor!.dias } })}
                        aria-label={`Texto do fornecedor de ${linha.descricao}`}
                      />
                      <Input
                        inputMode="numeric"
                        value={String(g.fornecedor.dias)}
                        onChange={(e) => alterar(linha.lineIndex, { fornecedor: { texto: g.fornecedor!.texto, dias: inteiro(e.target.value, GARANTIA_FORNECEDOR_MAX_DIAS) } })}
                        aria-label={`Dias do fornecedor de ${linha.descricao}`}
                      />
                    </div>
                  ) : null}
                </div>

                <p className="text-xs text-foreground sm:col-span-2" data-testid={`${id}-previa`}>
                  Prévia: legal de {previa.legal.dias} dias
                  {previa.contratualFim ? ` + contratual até ${formatDateKeyBr(previa.contratualFim)}` : ""} — cobertura estimada até{" "}
                  <strong>{formatDateKeyBr(previa.coberturaFim)}</strong> (a partir da entrega em {formatDateKeyBr(inicio)}).
                </p>
              </div>
            ) : null}
          </fieldset>
        )
      })}
      <p className="text-xs text-muted-foreground">
        {TEXTO_VICIO_OCULTO} As datas finais são calculadas pelo servidor na finalização da venda.
      </p>
    </div>
  )
}

export default GarantiasItensEditor
