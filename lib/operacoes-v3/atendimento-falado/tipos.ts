import type { FraseLida } from "./frase";

export interface ClienteAchado {
  id: string;
  nome: string;
  telefone: string;
}

export interface PrecoDaLoja {
  rotulo: string;
  centavos: number;
  garantiaDias: number | null;
}

/** O que a loja já sabe sobre o que foi dito: cliente cadastrado e preço de tabela. */
export interface ApoioAtendimento {
  clientes: ClienteAchado[];
  /** Só quando não resta dúvida (mesmo telefone e mesmo nome). */
  clienteCerto: string | null;
  /** De onde veio o preço: a tabela de telas ou o cadastro de serviços. */
  precos: { origem: "telas" | "servicos"; opcoes: PrecoDaLoja[] } | null;
}

export interface LeituraAtendimento extends ApoioAtendimento {
  frase: FraseLida;
}

export interface PedidoApoio {
  nome: string;
  telefone: string;
  marca: string;
  modelo: string;
  servico: string;
}

/** O cadastro não aceita dois clientes com o mesmo telefone: a pessoa usa o que existe ou muda o número. */
export const TELEFONE_JA_USADO = "Este telefone já é de outro cadastro. Toque no cliente, ou mude o número.";

/** Tamanho máximo da gravação: 90 segundos no celular cabem com folga. */
export const VOZ_MAX_BYTES = 4 * 1024 * 1024;
