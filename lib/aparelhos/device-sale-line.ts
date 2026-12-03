/**
 * Contrato da linha de venda de aparelho individualizado (cliente ↔ servidor).
 * Só tipo/constantes — seguro para o bundle do navegador.
 */
import type { AparelhoDTO } from "./service"

export type DeviceSaleLineV1 = {
  version: 1
  aparelhoId: string
  /** Prazo contratual ADICIONAL escolhido (dias). A legal (90) é sempre aplicada pelo servidor. */
  contratualDias: number
  /** YYYY-MM-DD da entrega efetiva (default: data da venda). */
  dataEntrega?: string
  /** Token da reserva feita por este atendimento (aceita unidade `reservado` com o mesmo token). */
  reservaToken?: string
  /** Linha de cadastro rápido em andamento. A reserva privada precisa continuar vigente na finalização. */
  cadastroRapido?: true
  acessoriosEntregues?: Record<string, boolean>
  observacoes?: string
}

export type CadastroRapidoNoAtendimento = {
  aparelhoId: string
  operationId: string
  reservaToken: string
  nome: string
}

export type LinhaAparelho = {
  produtoId: string
  name: string
  price: number
  deviceSale: DeviceSaleLineV1
  cadastroRapido?: CadastroRapidoNoAtendimento
  aparelho: Pick<AparelhoDTO, "id" | "codigoInterno" | "marca" | "modelo" | "variante" | "armazenamento" | "cor" | "condicao" | "imei1" | "serial">
}
