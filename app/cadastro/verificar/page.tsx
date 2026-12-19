import type { Metadata } from "next"
import { CadastroShell } from "@/components/saas/cadastro/CadastroShell"
import { VerificarCadastro } from "@/components/saas/cadastro/VerificarCadastro"
import { CadastroIndisponivel, configuracaoPublicaCadastro } from "@/components/saas/cadastro/paginas"

export const dynamic = "force-dynamic"
export const metadata: Metadata = {
  title: "Confirmar cadastro — OmniGestão Pro",
  robots: { index: false, follow: false },
  // O token vive no fragmento (#t=) e nunca vai em Referer; no-referrer é defesa extra.
  referrer: "no-referrer",
}

export default async function VerificarPage({ searchParams }: { searchParams: Promise<{ reenviar?: string }> }) {
  const cfg = configuracaoPublicaCadastro()
  const { reenviar } = await searchParams
  return (
    <CadastroShell>
      {cfg.habilitado ? (
        <VerificarCadastro turnstileSiteKey={cfg.turnstileSiteKey} laboratorio={cfg.laboratorio} abrirReenvio={reenviar === "1"} />
      ) : (
        <CadastroIndisponivel />
      )}
    </CadastroShell>
  )
}
