import type { Metadata, Viewport } from 'next'
import localFont from 'next/font/local'
import { Analytics } from '@vercel/analytics/next'
import { ThemeProvider } from '@/components/theme-provider'
import { LegibilityProvider } from '@/components/theme/LegibilityProvider'
import { Toaster } from '@/components/ui/toaster'
import './globals.css'
import { APP_DISPLAY_NAME } from '@/lib/app-brand'
import { SessionProvider } from '@/components/auth/SessionProvider'
import { auth } from '@/auth'
import { isSelfhostRequested, resolvePublicUrl } from '@/lib/deploy/deployment-runtime.mjs'
import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { canAccessPage } from '@/lib/auth/page-access'
import { getPermissionsFromSession } from '@/lib/auth/enterprise-permissions'
import { isIsolatedGestorMoneyPreview, isLoyaltyPortalPath } from '@/lib/auth/proxy-session-gate'
import { ASSISTEC_ACTIVE_STORE_COOKIE } from '@/lib/store-defaults'

const inter = localFont({
  src: './fonts/inter/InterVariable.woff2',
  weight: '100 900',
  style: 'normal',
  variable: '--font-sans',
  display: 'swap',
  fallback: ['system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif'],
})

const spaceGrotesk = localFont({
  src: './fonts/space-grotesk/SpaceGrotesk-Variable.woff2',
  weight: '300 700',
  style: 'normal',
  variable: '--font-display',
  display: 'swap',
  fallback: ['system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
})

const appUrl = resolvePublicUrl(process.env)

export const metadata: Metadata = {
  metadataBase: appUrl ? new URL(appUrl) : undefined,
  applicationName: APP_DISPLAY_NAME,
  title: `${APP_DISPLAY_NAME} — Sistema de Gestão`,
  description:
    'Acesso operacional às lojas participantes do piloto OmniGestão Pro.',
  generator: 'v0.app',
  icons: {
    icon: [
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { url: '/omni-gestao-pro-icon.svg', type: 'image/svg+xml' },
    ],
    apple: '/apple-touch-icon.png',
  },
  appleWebApp: {
    capable: true,
    title: APP_DISPLAY_NAME,
    statusBarStyle: 'default',
  },
  formatDetection: {
    telephone: false,
  },
}

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f8fafc' },
    /* Preto ardósia profundo (alinhado ao dark do app) */
    { media: '(prefers-color-scheme: dark)', color: '#030712' },
  ],
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  const path = (await headers()).get('x-omni-pathname') || '/'
  const isIsolatedGestorPreview = isIsolatedGestorMoneyPreview(path)
  const session = isIsolatedGestorPreview ? null : await auth()
  const isPublic = path === '/' || path === '/privacy' || path === '/terms' || path === '/data-deletion' ||
    path === '/baixar' || path === '/suporte' ||
    path === '/gestao-lojas' || path === '/gestao-lojas/' ||
    isIsolatedGestorPreview ||
    isLoyaltyPortalPath(path) ||
    path.startsWith('/login') || path === '/portal' || path.startsWith('/portal/') ||
    path === '/contador' || path.startsWith('/contador/') || path.startsWith('/contador-externo')
  if (!isPublic && !path.startsWith('/dashboard') && path !== '/conta/seguranca') {
    if (!session?.user) redirect('/login')
    const storeId = (await cookies()).get(ASSISTEC_ACTIVE_STORE_COOKIE)?.value
    if (!canAccessPage(getPermissionsFromSession(session, storeId), path)) redirect('/dashboard?access=denied')
  }
  return (
    <html
      lang="pt-BR"
      data-density="operational"
      data-legibility="normal"
      suppressHydrationWarning
      className={`${inter.variable} ${spaceGrotesk.variable}`}
    >
      <body
        className={`${inter.className} min-h-screen bg-background font-sans text-foreground antialiased tracking-tight`}
        suppressHydrationWarning
      >
        <ThemeProvider
          attribute="class"
          themes={["light", "soft-ice", "midnight", "black-edition"]}
          defaultTheme="midnight"
          enableSystem={false}
          storageKey="omni-gestao-theme"
          disableTransitionOnChange={false}
        >
          <LegibilityProvider>
            {isIsolatedGestorPreview ? children : (
              <SessionProvider session={session}>{children}</SessionProvider>
            )}
          </LegibilityProvider>
          <Toaster />
        </ThemeProvider>
        {process.env.NODE_ENV === 'production' && !isSelfhostRequested(process.env) && <Analytics />}
      </body>
    </html>
  )
}
