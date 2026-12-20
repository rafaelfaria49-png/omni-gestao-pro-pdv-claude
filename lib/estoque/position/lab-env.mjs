import { isSelfhostRequested, vercelMarkers } from "../../deploy/deployment-runtime.mjs"

// O estoque atômico continua exclusivamente em laboratório local/CI descartável.
// Não basta apontar para localhost: servidores AWS e deployments Vercel são proibidos.
/** @param {Readonly<Record<string, string | undefined>>} [env] */
export function stockLaboratoryEnvironmentAllowed(env = process.env) {
  return !isSelfhostRequested(env) && vercelMarkers(env).length === 0
}
