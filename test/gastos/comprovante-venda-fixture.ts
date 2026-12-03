import type { DocumentoExtraido } from "@/lib/gestor-money-assistente/multimodal/contratos"

/** Comprovante comercial fictício sem dados de loja ou compradores reais. */
export const COMPROVANTE_VENDA_SINTETICO = {
  legibilidade: "LEGIVEL",
  tipoDocumento: "COMPROVANTE_VENDA_NAO_FISCAL",
  efeitoFinanceiro: "PERSPECTIVA_COMERCIAL_A_CONFIRMAR",
  emitente: "Loja Aurora Laboratório",
  numeroVenda: "VDA-QA11-2026-007531",
  data: "2026-10-24",
  hora: "14:26:51",
  valorTotalCentavos: "5999",
  formaPagamento: "credito",
  itens: [{ descricao: "Capa protetora de silicone", quantidade: 1, valorCentavos: "5999" }],
  textoResumo: "Comprovante não fiscal de venda pago no cartão de crédito.",
} satisfies DocumentoExtraido
