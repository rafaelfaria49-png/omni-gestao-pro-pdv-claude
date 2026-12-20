import { resolveDeploymentIdentity } from "@/lib/deploy/deployment-runtime.mjs"

/**
 * Ambiente de deploy visto pelos gates do SaaS (OMNI-SAAS-006A-AWS-RECONCILIATION-001).
 *
 * Os gates do SaaS nasceram lendo `VERCEL_ENV`/`VERCEL`. Na AWS (self-host) essas variáveis não
 * existem — e a presença delas com `OMNI_DEPLOY_PLATFORM=selfhost` é conflito. Sem esta camada,
 * a produção AWS era lida como "fora de qualquer ambiente hospedado": sandbox Asaas, modo demo e
 * vínculo de piloto deixavam de ser recusados em produção.
 *
 * Fonte única: `resolveDeploymentIdentity` (`lib/deploy/deployment-runtime.mjs`).
 * - Vercel/legado: mesma semântica de antes (VERCEL_ENV normalizado; hospedado = qualquer
 *   marcador VERCEL/VERCEL_ENV production|preview/VERCEL_URL).
 * - Self-host: sempre hospedado. É produção, salvo `OMNI_DEPLOY_ENV` exatamente `preview` ou
 *   `development` (ambiente ausente/desconhecido = produção, fail-closed).
 * - Conflito (selfhost + VERCEL*): hospedado e produção (fail-closed).
 */

type Env = Readonly<Record<string, string | undefined>>

export type AmbienteDeploySaas = {
  readonly plataforma: "vercel" | "selfhost" | "conflito"
  readonly hospedado: boolean
  readonly producao: boolean
}

export function ambienteDeploySaas(env: Env = process.env): AmbienteDeploySaas {
  const id = resolveDeploymentIdentity(env)
  if (id.platform === "conflict") return { plataforma: "conflito", hospedado: true, producao: true }
  if (id.platform === "selfhost") {
    const naoProducao = id.environment === "preview" || id.environment === "development"
    return { plataforma: "selfhost", hospedado: true, producao: !naoProducao }
  }
  const vercel = (env.VERCEL ?? "").trim()
  const vercelEnv = (env.VERCEL_ENV ?? "").trim().toLowerCase()
  const hospedado =
    (vercel !== "" && vercel !== "0") || vercelEnv === "production" || vercelEnv === "preview" || (env.VERCEL_URL ?? "").trim() !== ""
  return { plataforma: "vercel", hospedado, producao: vercelEnv === "production" }
}

/**
 * Proxy de borda confiável para ler o IP do cliente (F-07 / R-02).
 * - Vercel: a borda reescreve `x-real-ip`/`x-forwarded-for` (comportamento anterior, inalterado).
 * - Self-host: só com `SAAS_PROXY_CONFIAVEL=nginx` declarado. O Nginx do runbook SOBRESCREVE
 *   `X-Real-IP` com `$remote_addr`; `X-Forwarded-For` é ACRESCIDO (1º valor vem do cliente) e
 *   nunca é lido. Com Cloudflare em modo proxy (nuvem laranja) o `$remote_addr` vira o IP da
 *   Cloudflare: só declarar `nginx` com DNS only, ou com `real_ip_header CF-Connecting-IP` +
 *   `set_real_ip_from` das faixas da Cloudflare configurados no Nginx.
 * - Conflito / fora de ambiente hospedado: nenhum.
 */
export type ProxyConfiavel = "vercel" | "nginx" | null

export function proxyConfiavel(env: Env = process.env): ProxyConfiavel {
  const amb = ambienteDeploySaas(env)
  if (amb.plataforma === "vercel") return amb.hospedado ? "vercel" : null
  if (amb.plataforma === "selfhost") return (env.SAAS_PROXY_CONFIAVEL ?? "").trim().toLowerCase() === "nginx" ? "nginx" : null
  return null
}
