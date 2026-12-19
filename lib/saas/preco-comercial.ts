/**
 * Cálculo canônico de preço comercial e descontos (OMNI-SAAS-004B §7).
 *
 * Invariantes:
 *  - Valores sempre em centavos inteiros (mínimo R$ 1,00 = 100 centavos, exigido pelo CHECK de
 *    `billing_charges` e pelos provedores de pagamento).
 *  - Preço personalizado por loja substitui o preço-base do catálogo sem alterar o catálogo nem
 *    sobrescrever contratos de outras organizações.
 *  - Desconto possui tipo (`percentual` | `valor_fixo_centavos`), valor, escopo (`por_loja` |
 *    `total_assinatura`), validade opcional e motivo auditado.
 *  - Alterar a quantidade de lojas nunca duplica descontos: `por_loja` aplica uma vez por loja;
 *    `total_assinatura` aplica uma única vez sobre o subtotal.
 *  - Se `descontoValidoAte` já passou em relação ao relógio do banco (`agora`), o desconto não é
 *    aplicado.
 */

export type TipoDescontoComercial = "percentual" | "valor_fixo_centavos"
export type EscopoDescontoComercial = "por_loja" | "total_assinatura"

export type DescontoComercial = {
  tipo: TipoDescontoComercial
  valor: number
  escopo: EscopoDescontoComercial
  validoAte: Date | null
  motivo?: string | null
}

export type EntradaCalculoPreco = {
  precoPlanoPorLojaCentavos: number
  lojas: number
  precoPersonalizadoPorLojaCentavos?: number | null
  desconto: DescontoComercial | null
  agora: Date
}

export type ResultadoCalculoPreco = {
  precoBasePorLojaCentavos: number
  subtotalCentavos: number
  descontoBrutoCentavos: number
  descontoAplicadoCentavos: number
  valorFinalCentavos: number
  descontoAtivo: boolean
  excedeuMinimo: boolean
}

export const PRECO_MINIMO_CENTAVOS = 100
export const PRECO_MAXIMO_POR_LOJA_CENTAVOS = 10_000_000

export function descontoEstaAtivo(desconto: DescontoComercial | null, agora: Date): boolean {
  if (!desconto) return false
  if (desconto.validoAte === null) return true
  return desconto.validoAte.getTime() > agora.getTime()
}

export function montarDescontoDeColunas(s: {
  descontoTipo: string | null
  descontoValor: number | null
  descontoEscopo: string | null
  descontoValidoAte: Date | null
  descontoMotivo?: string | null
}): DescontoComercial | null {
  if (
    (s.descontoTipo !== "percentual" && s.descontoTipo !== "valor_fixo_centavos") ||
    typeof s.descontoValor !== "number" ||
    !Number.isInteger(s.descontoValor) ||
    s.descontoValor <= 0 ||
    (s.descontoEscopo !== "por_loja" && s.descontoEscopo !== "total_assinatura")
  ) {
    return null
  }
  return {
    tipo: s.descontoTipo,
    valor: s.descontoValor,
    escopo: s.descontoEscopo,
    validoAte: s.descontoValidoAte,
    motivo: s.descontoMotivo ?? null,
  }
}

export function calcularPrecoEfetivoAssinatura(entrada: EntradaCalculoPreco): ResultadoCalculoPreco {
  const lojas = Math.max(1, Math.floor(entrada.lojas))
  const precoBasePorLojaCentavos =
    typeof entrada.precoPersonalizadoPorLojaCentavos === "number" &&
    Number.isInteger(entrada.precoPersonalizadoPorLojaCentavos) &&
    entrada.precoPersonalizadoPorLojaCentavos >= PRECO_MINIMO_CENTAVOS
      ? entrada.precoPersonalizadoPorLojaCentavos
      : entrada.precoPlanoPorLojaCentavos
  const subtotalCentavos = precoBasePorLojaCentavos * lojas

  const ativo = descontoEstaAtivo(entrada.desconto, entrada.agora)
  if (!ativo || !entrada.desconto) {
    return {
      precoBasePorLojaCentavos,
      subtotalCentavos,
      descontoBrutoCentavos: 0,
      descontoAplicadoCentavos: 0,
      valorFinalCentavos: subtotalCentavos,
      descontoAtivo: false,
      excedeuMinimo: false,
    }
  }

  let descontoAplicadoCentavos = 0
  if (entrada.desconto.tipo === "percentual") {
    const pct = Math.min(99, Math.max(1, Math.floor(entrada.desconto.valor)))
    if (entrada.desconto.escopo === "por_loja") {
      const descPorLoja = Math.round((precoBasePorLojaCentavos * pct) / 100)
      descontoAplicadoCentavos = descPorLoja * lojas
    } else {
      descontoAplicadoCentavos = Math.round((subtotalCentavos * pct) / 100)
    }
  } else {
    const fixo = Math.max(1, Math.floor(entrada.desconto.valor))
    descontoAplicadoCentavos = entrada.desconto.escopo === "por_loja" ? fixo * lojas : fixo
  }

  const maximoDesconto = Math.max(0, subtotalCentavos - PRECO_MINIMO_CENTAVOS)
  const excedeuMinimo = descontoAplicadoCentavos > maximoDesconto
  const descontoLimitado = Math.min(descontoAplicadoCentavos, maximoDesconto)
  const valorFinalCentavos = subtotalCentavos - descontoLimitado

  return {
    precoBasePorLojaCentavos,
    subtotalCentavos,
    descontoBrutoCentavos: descontoAplicadoCentavos,
    descontoAplicadoCentavos: descontoLimitado,
    valorFinalCentavos,
    descontoAtivo: descontoLimitado > 0,
    excedeuMinimo,
  }
}
