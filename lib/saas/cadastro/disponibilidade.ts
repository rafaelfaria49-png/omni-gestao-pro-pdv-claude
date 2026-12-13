import { flagLigada, lerSaasFlags } from "@/lib/saas/flags"

/**
 * Quando o cadastro self-service (e a recuperação de senha do SaaS) aceita pedidos — SAAS-001B.
 *
 * Público (`SAAS_CADASTRO_PUBLICO=on`) SÓ vale com enforcement de entitlement EFETIVO (R-P0-02):
 * sem os gates do SAAS-002, cada cadastro viraria uma loja com acesso pleno para sempre. No
 * SAAS-001B `entitlementEnforceEfetivo` é sempre `false` — logo o cadastro público fica
 * DESLIGADO mesmo com a variável `on`. Não basta configurar uma env.
 *
 * Laboratório (`SAAS_CADASTRO_LABORATORIO=on`): homologação sintética. Só liga quando o banco é
 * comprovadamente descartável (host loopback em DATABASE_URL) e o ambiente não é Production da
 * Vercel. Um Preview da Vercel aponta para banco remoto, então também fica desligado.
 */

type Env = Record<string, string | undefined>

export type DisponibilidadeCadastro =
  | { habilitado: true; modo: "publico" | "laboratorio" }
  | { habilitado: false; modo: "desligado"; motivo: "flag_desligada" | "enforcement_inativo" | "laboratorio_fora_de_ambiente_isolado" }

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"])

export function bancoEhLoopback(url: string | undefined): boolean {
  try {
    return LOOPBACK.has(new URL((url ?? "").trim()).hostname.toLowerCase())
  } catch {
    return false
  }
}

export function resolverDisponibilidadeCadastro(env: Env = process.env): DisponibilidadeCadastro {
  const flags = lerSaasFlags(env)
  if (flagLigada(env.SAAS_CADASTRO_PUBLICO)) {
    // `entitlementEnforceEfetivo` é o literal `false` até o SAAS-002 — o ramo público nunca abre aqui.
    if (flags.entitlementEnforceEfetivo) return { habilitado: true, modo: "publico" }
    if (!flagLigada(env.SAAS_CADASTRO_LABORATORIO)) return { habilitado: false, modo: "desligado", motivo: "enforcement_inativo" }
  }
  if (flagLigada(env.SAAS_CADASTRO_LABORATORIO)) {
    const producao = (env.VERCEL_ENV ?? "").trim().toLowerCase() === "production"
    if (!producao && bancoEhLoopback(env.DATABASE_URL)) return { habilitado: true, modo: "laboratorio" }
    return { habilitado: false, modo: "desligado", motivo: "laboratorio_fora_de_ambiente_isolado" }
  }
  return { habilitado: false, modo: "desligado", motivo: "flag_desligada" }
}
