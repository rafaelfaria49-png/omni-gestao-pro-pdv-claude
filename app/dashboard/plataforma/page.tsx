import { redirect } from "next/navigation"
import { auth } from "@/auth"
import { isPlatformSession } from "@/lib/auth/access-policy"
import { PlataformaComercial, type AbaPlataforma } from "@/components/platform/SolicitacoesTeste"
import { resolverDemoPlataformaPermitido } from "@/components/platform/comercial/contratos"

export default async function PlatformPage({
  searchParams,
}: {
  searchParams?: Promise<{ aba?: string }>
}) {
  if (!isPlatformSession(await auth())) redirect("/dashboard?access=denied")
  const params = searchParams ? await searchParams : undefined
  const abaInicial: AbaPlataforma = params?.aba === "comercial" ? "comercial" : "pilotos"
  const demoPermitido = resolverDemoPlataformaPermitido()
  return <PlataformaComercial demoPermitido={demoPermitido} abaInicial={abaInicial} />
}
