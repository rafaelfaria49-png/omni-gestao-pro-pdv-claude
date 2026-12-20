import type { Metadata } from "next"
import { CadastroShell } from "@/components/saas/cadastro/CadastroShell"
import { RedefinirSenhaForm } from "@/components/saas/cadastro/SenhaForms"
import { CadastroIndisponivel, configuracaoPublicaCadastro } from "@/components/saas/cadastro/paginas"

export const dynamic = "force-dynamic"
export const metadata: Metadata = { title: "Criar nova senha — OmniGestão Pro", robots: { index: false, follow: false }, referrer: "no-referrer" }

export default function RedefinirSenhaPage() {
  const cfg = configuracaoPublicaCadastro()
  return (
    <CadastroShell>
      {cfg.habilitado ? <RedefinirSenhaForm /> : <CadastroIndisponivel titulo="Recuperação de senha pelo email ainda não está aberta" />}
    </CadastroShell>
  )
}
