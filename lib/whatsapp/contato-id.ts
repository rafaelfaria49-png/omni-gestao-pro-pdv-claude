/**
 * WhatsApp HUB · cliente que esconde o telefone.
 *
 * Com nome de usuário, a Meta pode mandar a mensagem sem o telefone, só com um código da pessoa para esta empresa
 * (BSUID, ex.: "BR.13491208655302741918"). A resposta vai por esse código. No cadastro do contato ele ocupa o lugar
 * do telefone como "id:BR.…", para nunca ser confundido com um número.
 *
 * Contrato: developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids
 */
const BSUID = /^[A-Z]{2}\.(?:ENT\.)?[A-Za-z0-9]{1,128}$/
const SEM_TELEFONE = "id:"

/** O código da pessoa, ou "" quando o valor não é um. */
export function lerBsuid(valor: unknown): string {
  const v = typeof valor === "string" ? valor.trim() : ""
  return BSUID.test(v) ? v : ""
}

export const chaveSemTelefone = (bsuid: string) => `${SEM_TELEFONE}${bsuid}`
export const contatoSemTelefone = (phoneDigits: string) => phoneDigits.startsWith(SEM_TELEFONE)

/** Telefone que pode ser mostrado, procurado ou ligado a um cliente. "" quando o contato não tem. */
export const telefoneDoContato = (phoneDigits: string) => (contatoSemTelefone(phoneDigits) ? "" : phoneDigits)

/** Para onde a Meta entrega: o telefone ou o código da pessoa. */
export const destinoDoContato = (phoneDigits: string) =>
  contatoSemTelefone(phoneDigits) ? phoneDigits.slice(SEM_TELEFONE.length) : phoneDigits

/** O contato como a tela recebe: sem o código interno no lugar do telefone. */
export const contatoParaTela = <T extends { phoneDigits: string }>(contato: T): T =>
  ({ ...contato, phoneDigits: telefoneDoContato(contato.phoneDigits) })
