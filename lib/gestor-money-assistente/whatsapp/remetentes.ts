/**
 * Quem pode falar com o canal de GESTÃO fora do modo piloto.
 *
 * `GESTOR_MONEY_WHATSAPP_REMETENTES` = telefones E.164 separados por vírgula. Mensagem de qualquer outro número é
 * descartada ANTES de ser gravada: sem linha no banco, sem resposta, sem custo na Meta ou na OpenAI.
 * Em produção a lista é obrigatória (ausente ou inválida = ninguém entra). Fora dela, ausente = sem restrição (testes).
 */
import { e164 } from "@/lib/gastos/messaging-types"
import { deploymentEnvironment } from "@/lib/deploy/deployment-runtime.mjs"

type Env = Record<string, string | undefined>

/**
 * A Meta identifica parte dos celulares brasileiros sem o nono dígito (`55` + DDD + 8 dígitos), e a pessoa digita com
 * ele. Sem esta forma única o vínculo pelo código nunca encontraria o telefone. Fixo (2 a 5) e outros países: intactos.
 */
export function telefoneCanonico(telefone: string): string {
  const m = /^\+55([1-9]\d)([6-9]\d{7})$/.exec(telefone)
  return m ? `+55${m[1]}9${m[2]}` : telefone
}

export function remetentePermitido(env: Env, telefone: string): boolean {
  const bruto = env.GESTOR_MONEY_WHATSAPP_REMETENTES?.trim()
  if (!bruto) return deploymentEnvironment(env) !== "production" && env.GASTOS_WORKER_ENV !== "producao"
  const lista = bruto.split(",").map(t => t.trim())
  return lista.every(t => e164.test(t)) && lista.some(t => telefoneCanonico(t) === telefoneCanonico(telefone))
}
