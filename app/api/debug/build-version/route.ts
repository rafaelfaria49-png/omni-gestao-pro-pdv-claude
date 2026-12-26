import { NextResponse } from "next/server"

import { resolveBuildIdentity } from "@/lib/deploy/deployment-runtime.mjs"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const revalidate = 0

/**
 * Diagnóstico de deploy (sem secrets). Em Vercel, `VERCEL_GIT_COMMIT_SHA` reflecte o commit deployado;
 * no self-host, `OMNI_GIT_COMMIT_SHA`/`OMNI_RELEASE_ID` (ver lib/deploy/deployment-runtime.mjs).
 */
export async function GET() {
  const build = resolveBuildIdentity(process.env)
  const commit = build.commit
  const ref = build.ref
  const deploymentId = build.deploymentId

  return NextResponse.json({
    message: "pdv-layouts-v4",
    commit,
    ref,
    deploymentId,
    /** ISO no momento do pedido (serverless); não é o instante exato do build, mas prova código novo a correr. */
    timestamp: new Date().toISOString(),
    nodeEnv: process.env.NODE_ENV ?? null,
    vercelEnv: process.env.VERCEL_ENV ?? null,
    platform: build.platform,
    deployEnv: build.environment,
  })
}
