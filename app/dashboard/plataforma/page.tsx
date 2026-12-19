import { redirect } from "next/navigation"
import { auth } from "@/auth"
import { prisma } from "@/lib/prisma"
import { resolverOperadorPlataforma } from "@/lib/saas/plataforma/rbac"
import { PlataformaComercial, type AbaPlataforma } from "@/components/platform/SolicitacoesTeste"
import { resolverDemoPlataformaPermitido } from "@/components/platform/comercial/contratos"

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
  const demoPermitido = resolverDemoPlataformaPermitido()

  return (
    <PlataformaComercial
      demoPermitido={demoPermitido}
      abaInicial={abaInicial}
      operadorPapel={authRes.operador.papel}
      operadorNome={authRes.operador.nome}
    />
  )
}
