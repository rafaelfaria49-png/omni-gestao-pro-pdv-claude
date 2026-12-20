import type { Entitlement } from "@/lib/saas/entitlement"
import { mensagemRestricao } from "@/lib/saas/enforcement"

/**
 * Situação comercial da loja para a FAIXA da tela (SAAS-002) — função pura.
 *
 * Fonte: entitlement lido do banco (relógio do banco) + contagem de usuários. Nada aqui decide
 * acesso: é só a explicação honesta do que os gates já aplicam. Sem preço inventado, sem
 * pagamento falso: contratar = falar com a equipe até o SAAS-003.
 */

export const AVISO_ANTECEDENCIA_MS = 48 * 60 * 60 * 1000
export const CONTATO_CONTRATACAO = { rotulo: "Falar com a equipe para contratar", href: "/gestao-lojas" } as const

export type AvisoAssinatura = "teste" | "teste_48h" | "limitado" | "bloqueado" | null

export type StatusAssinaturaLoja =
  | { comercial: false }
  | {
      comercial: true
      modo: Entitlement["modo"]
      motivo: Entitlement["motivo"]
      aviso: AvisoAssinatura
      /** ISO do fim do teste (quando há teste). */
      trialEndsAt: string | null
      /** Dias restantes arredondados para cima (0 quando vencido). */
      diasRestantes: number | null
      horasRestantes: number | null
      titulo: string
      mensagem: string
      usuarios: { usados: number; limite: number | null }
      contato: typeof CONTATO_CONTRATACAO
    }

export function montarStatusAssinatura(e: Entitlement, agora: Date, usuariosUsados: number): StatusAssinaturaLoja {
  if (e.origem === "legado") return { comercial: false }
  const fim = e.trialEndsAt ? new Date(e.trialEndsAt) : null
  const restanteMs = fim ? fim.getTime() - agora.getTime() : null
  const diasRestantes = restanteMs === null ? null : Math.max(0, Math.ceil(restanteMs / (24 * 60 * 60 * 1000)))
  const horasRestantes = restanteMs === null ? null : Math.max(0, Math.ceil(restanteMs / (60 * 60 * 1000)))
  const usuarios = { usados: usuariosUsados, limite: e.limiteUsuariosPorLoja }
  const base = { comercial: true as const, modo: e.modo, motivo: e.motivo, trialEndsAt: e.trialEndsAt, diasRestantes, horasRestantes, usuarios, contato: CONTATO_CONTRATACAO }

  if (e.modo === "pleno") {
    if (e.motivo === "teste" && restanteMs !== null) {
      const urgente = restanteMs <= AVISO_ANTECEDENCIA_MS
      return {
        ...base,
        aviso: urgente ? "teste_48h" : "teste",
        titulo: urgente
          ? `Seu teste gratuito termina em ${horasRestantes} ${horasRestantes === 1 ? "hora" : "horas"}`
          : `Teste gratuito: ${diasRestantes} ${diasRestantes === 1 ? "dia restante" : "dias restantes"}`,
        mensagem: urgente
          ? "Depois disso a loja passa para o modo limitado: consultas, relatórios e fechamento continuam; vendas e caixas novos param. Nenhum dado é apagado."
          : "Use à vontade. Nenhum cartão foi pedido e nada será cobrado automaticamente.",
      }
    }
    // Ativa, carência, cortesia ou cancelada ainda no período: sem faixa.
    return { ...base, aviso: null, titulo: "", mensagem: "" }
  }
  return {
    ...base,
    aviso: e.modo === "bloqueado" ? "bloqueado" : "limitado",
    titulo: e.modo === "bloqueado" ? "Acesso bloqueado" : "Modo limitado",
    mensagem: mensagemRestricao(e.modo, e.motivo),
  }
}
