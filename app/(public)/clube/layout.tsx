import type { Metadata } from "next"

export const metadata: Metadata = { title: "Clube · carteira de vantagens", robots: { index: false, follow: false } }

/**
 * Portal do Clube (Omni Loyalty · C9) — SOMENTE TELAS.
 * A sessão do portal (ativação no balcão, chave de acesso/PIN, revogação) é do Claude Code. Esta rota
 * não está na lista pública do layout raiz: hoje ela exige login do ERP e `canAccessPage` (só
 * autoridade de plataforma). Abrir o portal ao público é passo de auth, com autorização própria.
 */
export default function ClubeLayout({ children }: { children: React.ReactNode }) {
  return children
}
