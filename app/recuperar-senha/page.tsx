import type { Metadata } from "next"
import { CadastroShell } from "@/components/saas/cadastro/CadastroShell"
import { RecuperarSenhaForm } from "@/components/saas/cadastro/SenhaForms"
import { CadastroIndisponivel, configuracaoPublicaCadastro } from "@/components/saas/cadastro/paginas"

export const dynamic = "force-dynamic"
export const metadata: Metadata = { title: "Esqueci minha senha — OmniGestão Pro", robots: { index: false, follow: false }, referrer: "no-referrer" }

export default function RecuperarSenhaPage() {
  const cfg = configuracaoPublicaCadastro()
  return (
    <CadastroShell>
      {cfg.habilitado ? (
        <RecuperarSenhaForm turnstileSiteKey={cfg.turnstileSiteKey} laboratorio={cfg.laboratorio} />
      ) : (
        <CadastroIndisponivel titulo="Recuperação de senha pelo email ainda não está aberta" />
      )}
    </CadastroShell>
  )
}
