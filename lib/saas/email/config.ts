import { flagLigada, lerSaasFlags } from "@/lib/saas/flags"
import { criarAdaptadorRegistro } from "@/lib/saas/email/registro"
import { criarAdaptadorResend } from "@/lib/saas/email/resend"
import type { AdaptadorEmail } from "@/lib/saas/email/tipos"
import { modeloAutorizadoParaEnvioReal } from "@/lib/saas/comunicacao/politica"
import { resolverAmbienteComunicacao } from "@/lib/saas/comunicacao/elegibilidade"
import { ambienteDeploySaas } from "@/lib/saas/ambiente-deploy"

/**
 * Escolha do adaptador de email (falha FECHADA para envio real).
 *
 * Envio real exige TODOS:
 *   1. `SAAS_EMAIL_ENVIO=on`;
 *   2. `RESEND_API_KEY` (só env da Vercel, nunca `NEXT_PUBLIC_*`, nunca no banco);
 *   3. `SAAS_EMAIL_REMETENTE` (endereço do domínio verificado no Resend com SPF/DKIM/DMARC);
 *   4. `SAAS_EMAIL_DESTINOS_TESTE` — lista de emails/domínios (`@dominio`) de TESTE.
 *
 * Trava do SAAS-001A: mesmo com 1–4, só destinos da lista de teste recebem email real; os
 * demais caem no modo registro. Nenhum cliente recebe email por esta etapa. Remover a trava
 * é decisão do SAAS-005 (réguas), com autorização própria.
 */

type Env = Record<string, string | undefined>

export type ModoEmail = "registro" | "real_restrito"

export type ConfiguracaoEmail = {
  modo: ModoEmail
  motivo:
    | "flag_desligada"
    | "config_incompleta"
    | "ambiente_contraditorio"
    | "laboratorio_bloqueia_envio_real"
    | "configurado"
  adaptador: AdaptadorEmail
}

const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/

export function remetenteValido(valor: string): boolean {
  const m = /^(?:[^<>]*<)?([^<>\s]+)>?$/.exec(valor.trim())
  return Boolean(m && EMAIL.test(m[1]))
}

export function lerDestinosTeste(valor: string | undefined): string[] {
  return (valor ?? "")
    .split(",")
    .map((d) => d.trim().toLowerCase())
    .filter((d) => (d.startsWith("@") ? /^@[^\s@]+\.[^\s@]+$/.test(d) : EMAIL.test(d)))
}

export function destinoPermitido(destino: string, lista: readonly string[]): boolean {
  const d = destino.trim().toLowerCase()
  if (!EMAIL.test(d)) return false
  const dominio = d.slice(d.lastIndexOf("@"))
  return lista.some((item) => item === d || (item.startsWith("@") && item === dominio))
}

export function resolverConfiguracaoEmail(env: Env = process.env, deps: { fetchImpl?: Parameters<typeof criarAdaptadorResend>[0]["fetchImpl"] } = {}): ConfiguracaoEmail {
  const registro = criarAdaptadorRegistro()
  if (!lerSaasFlags(env).emailEnvio) return { modo: "registro", motivo: "flag_desligada", adaptador: registro }

  // SAAS-006A (§4 Pontos A e B): configuração contraditória ou sinais de laboratório sintético
  // NUNCA disparam email real no Resend — falham fechado em modo `registro`.
  const ambienteCom = resolverAmbienteComunicacao(env)
  if (ambienteCom === "bloqueado_contradicao") {
    // Revisão independente 006A: em ambiente hospedado isto derruba também os transacionais (que
    // ficam `registrado`, terminal) — nunca em silêncio: evento estruturado, sem PII.
    const amb = ambienteDeploySaas(env)
    if (amb.hospedado) console.error(JSON.stringify({ event: "saas_email_ambiente_contraditorio", v: 1, plataforma: amb.plataforma, producao: amb.producao }))
    return { modo: "registro", motivo: "ambiente_contraditorio", adaptador: registro }
  }
  const temSinalLaboratorioExplicito =
    (env.SAAS_COBRANCA_AMBIENTE ?? "").trim().toLowerCase() === "laboratorio" ||
    Boolean((env.SAAS_LABORATORIO_ID ?? "").trim()) ||
    flagLigada(env.SAAS_CADASTRO_LABORATORIO)
  if (temSinalLaboratorioExplicito) {
    return { modo: "registro", motivo: "laboratorio_bloqueia_envio_real", adaptador: registro }
  }

  const apiKey = (env.RESEND_API_KEY ?? "").trim()
  const remetente = (env.SAAS_EMAIL_REMETENTE ?? "").trim()
  const destinos = lerDestinosTeste(env.SAAS_EMAIL_DESTINOS_TESTE)
  if (!apiKey || !remetenteValido(remetente) || destinos.length === 0) {
    return { modo: "registro", motivo: "config_incompleta", adaptador: registro }
  }

  const resend = criarAdaptadorResend({ apiKey, remetente, fetchImpl: deps.fetchImpl })
  return {
    modo: "real_restrito",
    motivo: "configurado",
    adaptador: {
      nome: "resend_restrito",
      enviar: (m) => {
        // SAAS-005/006A (§4 Ponto A): fail-closed — sem modelo autorizado (todos os 13 modelos
        // novos `saas.regua.*` bloqueados por `REGUA_ENVIO_REAL_AUTORIZADO=false`) ou fora da
        // allowlist estrita de `SAAS_EMAIL_DESTINOS_TESTE`, NUNCA dispara email real no provedor.
        if (!m.modelo || !modeloAutorizadoParaEnvioReal(m.modelo)) {
          return registro.enviar(m)
        }
        return destinoPermitido(m.para, destinos) ? resend.enviar(m) : registro.enviar(m)
      },
    },
  }
}
