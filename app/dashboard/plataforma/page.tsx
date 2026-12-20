import { redirect } from "next/navigation"
import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { resolverOperadorPlataforma } from "@/lib/saas/plataforma/rbac"
import { PlataformaComercial, type AbaPlataforma } from "@/components/platform/SolicitacoesTeste"
import { resolverDemoPlataformaPermitido } from "@/components/platform/comercial/contratos"
import { ambienteDeploySaas } from "@/lib/saas/ambiente-deploy"

export const dynamic = "force-dynamic"

export default async function PlatformPage({
  searchParams,
}: {
  searchParams?: Promise<{ aba?: string }>
}) {
  const session = await auth()
  const authRes = await resolverOperadorPlataforma(prisma, session, { falharSeTabelaAusente: false })
  if (!authRes.ok) redirect("/dashboard?access=denied")

  const params = searchParams ? await searchParams : undefined
  const abaInicial: AbaPlataforma = params?.aba === "comercial" ? "comercial" : "pilotos"
  // AWS self-host não tem VERCEL_ENV: a recusa em produção vem da identidade canônica.
  const demoPermitido = !ambienteDeploySaas().producao && resolverDemoPlataformaPermitido()

  return (
    <PlataformaComercial
      demoPermitido={demoPermitido}
      abaInicial={abaInicial}
      operadorPapel={authRes.operador.papel}
      operadorNome={authRes.operador.nome}
    />
  )
}
