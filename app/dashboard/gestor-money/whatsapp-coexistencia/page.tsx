import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { auth } from "@/auth"
import { isPlatformSession } from "@/lib/auth/access-policy"
import { configuracaoCoex } from "@/lib/gestor-money-assistente/whatsapp/coexistencia/onboarding"
import {
  concluirOnboardingCoexistencia,
  iniciarOnboardingCoexistencia,
  registrarDesfechoSignupCoexistencia,
} from "@/app/actions/gestor-money-coexistencia"
import { CoexistenciaSignupPanel } from "@/components/gestor-money/coexistencia/CoexistenciaSignupPanel"

export const dynamic = "force-dynamic"
export const metadata: Metadata = { title: "Gestor Money · Coexistence · OmniGestão Pro", robots: { index: false, follow: false } }

/**
 * Rota administrativa do Embedded Signup v5 (Coexistence). Inexistente (404) sem a flag
 * `GESTOR_MONEY_COEX_SIGNUP=ligado` ou para quem não é SUPER_ADMIN da plataforma. As actions revalidam tudo.
 */
export default async function GestorMoneyCoexistenciaPage() {
  if (!configuracaoCoex(process.env)) notFound()
  const session = await auth()
  if (String(session?.user?.role ?? "").toUpperCase() !== "SUPER_ADMIN" || !isPlatformSession(session) ||
    session?.user?.mustChangePassword) notFound()
  return (
    <div className="mx-auto w-full min-w-0 max-w-2xl space-y-4 py-6">
      <CoexistenciaSignupPanel
        iniciar={iniciarOnboardingCoexistencia}
        concluir={concluirOnboardingCoexistencia}
        desfecho={registrarDesfechoSignupCoexistencia}
      />
    </div>
  )
}
