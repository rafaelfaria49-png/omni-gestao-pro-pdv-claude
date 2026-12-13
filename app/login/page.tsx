import { headers } from "next/headers"
import { redirect } from "next/navigation"
import { desktopVersionFromUserAgent } from "@/lib/desktop-distribution/platform"
import { auth } from "@/auth"
import { destinoAposLogin, GESTOR_MONEY_DASHBOARD_PATH } from "@/lib/gestor-money/entrada-web"
import { LoginForm } from "./login-form"

/**
 * Rota canônica de entrada operacional do sistema — é o `start_url` do PWA
 * instalado e o destino de todo logout / sessão expirada. A landing comercial
 * ("/") nunca é usada para isso.
 *
 * Quem já tem sessão válida não vê o formulário de novo: abrir o app instalado
 * cai direto no painel ou no Gestor Money se abriu o link desse produto.
 */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string | string[] }>
}) {
  const destino = destinoAposLogin((await searchParams).callbackUrl)
  const session = await auth()
  if (session?.user) {
    redirect(destino)
  }

  // Dentro do próprio programa Windows o link de download não faz sentido.
  const ua = (await headers()).get("user-agent")
  return (
    <LoginForm
      showDesktopDownload={!desktopVersionFromUserAgent(ua)}
      continuarGestorMoney={destino === GESTOR_MONEY_DASHBOARD_PATH}
    />
  )
}
