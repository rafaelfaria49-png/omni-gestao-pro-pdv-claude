import { MinhaAssinaturaOrganizacao } from "@/components/saas/assinatura/minha-assinatura-organizacao"

export const dynamic = "force-dynamic"
export const revalidate = 0

/** SAAS-003 — "Minha assinatura" da organização (dados e ações vêm de `/api/saas/assinatura`). */
export default function AssinaturaPage() {
  return <MinhaAssinaturaOrganizacao />
}
