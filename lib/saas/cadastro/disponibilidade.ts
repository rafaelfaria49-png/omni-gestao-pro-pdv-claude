import { flagLigada, lerSaasFlags } from "@/lib/saas/flags"
import { ambienteDeploySaas } from "@/lib/saas/ambiente-deploy"

/**
 * Quando o cadastro self-service (e a recuperação de senha do SaaS) aceita pedidos — SAAS-001B.
 *
 * Público (`SAAS_CADASTRO_PUBLICO=on`) SÓ vale com enforcement de entitlement EFETIVO (R-P0-02)
 * E com o gate de ativação comercial do SAAS-006 (`ATIVACAO_COMERCIAL_LIBERADA`, literal `false`
 * no código). Assim o cadastro público fica DESLIGADO mesmo com `SAAS_CADASTRO_PUBLICO=on` e
 * `SAAS_ENTITLEMENT_ENFORCE=on` configuradas por engano. Não basta configurar envs.
 *
 * Laboratório (`SAAS_CADASTRO_LABORATORIO=on`): homologação sintética. "Loopback + não-Production"
 * NÃO basta (um túnel SSH para um banco real também é loopback). Exige TODOS:
 *  1. identidade explícita do laboratório em `SAAS_LABORATORIO_ID`;
 *  2. processo fora de qualquer ambiente hospedado — Vercel (`VERCEL`, `VERCEL_ENV` de
 *     production/preview ou `VERCEL_URL` presentes) OU self-host AWS (`OMNI_DEPLOY_PLATFORM`
 *     = selfhost, inclusive staging) = recusa;
 *  3. `DATABASE_URL` E `DIRECT_URL` válidas, loopback, porta explícita, banco `saas_*`, sem
 *     parâmetros que redirecionem a conexão (`host=`, `options=`…) e apontando para o MESMO
 *     host/porta/banco/usuário;
 *  4. (assíncrono, nas rotas que gravam — `laboratorio.ts`) a marca `omni-saas-laboratorio:<ID>`
 *     gravada no próprio banco pelo preparador, lida DENTRO da conexão, junto com o nome do banco
 *     e o usuário conectado.
 * Esta função cobre 1–3 (puro, sem rede). Faltou qualquer item → desligado.
 */

type Env = Record<string, string | undefined>

export type DisponibilidadeCadastro =
  | { habilitado: true; modo: "publico" | "laboratorio" }
  | { habilitado: false; modo: "desligado"; motivo: "flag_desligada" | "enforcement_inativo" | "ativacao_comercial_pendente" | "laboratorio_fora_de_ambiente_isolado" }

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"])
export const LABORATORIO_ID = /^[a-z0-9][a-z0-9-]{15,63}$/
const BANCO_LABORATORIO = /^saas_[a-z0-9_]{1,50}$/
const PARAMETROS_SEGUROS: Record<string, (v: string) => boolean> = {
  schema: (v) => v === "public",
  sslmode: (v) => v === "disable" || v === "prefer",
  connection_limit: (v) => /^\d{1,3}$/.test(v),
  connect_timeout: (v) => /^\d{1,4}$/.test(v),
  pool_timeout: (v) => /^\d{1,4}$/.test(v),
}

export function bancoEhLoopback(url: string | undefined): boolean {
  try {
    return LOOPBACK.has(new URL((url ?? "").trim()).hostname.toLowerCase())
  } catch {
    return false
  }
}

export type BancoLaboratorio = { host: string; porta: string; banco: string; usuario: string }

/** Analisa uma URL candidata a banco de laboratório; qualquer desvio = null. */
export function analisarUrlLaboratorio(bruto: string | undefined): BancoLaboratorio | null {
  const texto = (bruto ?? "").trim()
  if (!texto || /[\s\x00-\x1f\x7f#]/.test(texto)) return null
  try {
    const u = new URL(texto)
    if (u.protocol !== "postgresql:" && u.protocol !== "postgres:") return null
    const host = u.hostname.toLowerCase()
    if (!LOOPBACK.has(host) || !/^\d{2,5}$/.test(u.port)) return null
    const banco = decodeURIComponent(u.pathname.slice(1))
    const usuario = decodeURIComponent(u.username)
    if (!BANCO_LABORATORIO.test(banco) || !/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(usuario)) return null
    const vistos = new Set<string>()
    for (const [k, v] of u.searchParams) {
      const ok = PARAMETROS_SEGUROS[k]
      if (!ok || vistos.has(k) || !ok(v)) return null
      vistos.add(k)
    }
    return { host: host === "localhost" ? "127.0.0.1" : host, porta: u.port, banco, usuario }
  } catch {
    return null
  }
}

/** Banco de laboratório coerente em DATABASE_URL e DIRECT_URL (mesmo alvo); senão null. */
export function bancoLaboratorio(env: Env): BancoLaboratorio | null {
  const a = analisarUrlLaboratorio(env.DATABASE_URL)
  const b = analisarUrlLaboratorio(env.DIRECT_URL)
  if (!a || !b) return null
  return a.host === b.host && a.porta === b.porta && a.banco === b.banco && a.usuario === b.usuario ? a : null
}

/** Vercel (marcadores VERCEL*) ou self-host AWS — ver `lib/saas/ambiente-deploy.ts`. */
export function ambienteHospedado(env: Env): boolean {
  return ambienteDeploySaas(env).hospedado
}

/** Itens 1–3 do laboratório (sem rede). */
export function laboratorioPermitidoPorAmbiente(env: Env): boolean {
  return LABORATORIO_ID.test((env.SAAS_LABORATORIO_ID ?? "").trim()) && !ambienteHospedado(env) && bancoLaboratorio(env) !== null
}

export function resolverDisponibilidadeCadastro(env: Env = process.env): DisponibilidadeCadastro {
  const flags = lerSaasFlags(env)
  if (flagLigada(env.SAAS_CADASTRO_PUBLICO)) {
    // `cadastroPublico` exige enforcement efetivo E a ativação comercial do SAAS-006 (literal false).
    if (flags.cadastroPublico) return { habilitado: true, modo: "publico" }
    if (!flagLigada(env.SAAS_CADASTRO_LABORATORIO)) {
      return { habilitado: false, modo: "desligado", motivo: flags.entitlementEnforceEfetivo ? "ativacao_comercial_pendente" : "enforcement_inativo" }
    }
  }
  if (flagLigada(env.SAAS_CADASTRO_LABORATORIO)) {
    if (laboratorioPermitidoPorAmbiente(env)) return { habilitado: true, modo: "laboratorio" }
    return { habilitado: false, modo: "desligado", motivo: "laboratorio_fora_de_ambiente_isolado" }
  }
  return { habilitado: false, modo: "desligado", motivo: "flag_desligada" }
}
