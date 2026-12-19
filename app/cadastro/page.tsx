import type { Metadata } from "next"
import { CadastroShell } from "@/components/saas/cadastro/CadastroShell"
import { CadastroForm } from "@/components/saas/cadastro/CadastroForm"
import { OfertaResumo } from "@/components/saas/cadastro/OfertaResumo"
import { CadastroIndisponivel, configuracaoPublicaCadastro } from "@/components/saas/cadastro/paginas"
import { AVISO_FISCAL_VERSAO, PRIVACIDADE_VERSAO, TERMOS_VERSAO } from "@/lib/saas/cadastro/contrato"

export const dynamic = "force-dynamic"
export const metadata: Metadata = {
  title: "Criar conta — OmniGestão Pro",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
}

/** Cadastro self-service (SAAS-001B). Desligado (padrão) = aviso + caminho assistido. */
export default function CadastroPage() {
  const cfg = configuracaoPublicaCadastro()
  return (
    <CadastroShell lateral={<OfertaResumo />}>
      {cfg.habilitado ? (
        <CadastroForm
          versoes={{ termos: TERMOS_VERSAO, privacidade: PRIVACIDADE_VERSAO, avisoFiscal: AVISO_FISCAL_VERSAO }}
          turnstileSiteKey={cfg.turnstileSiteKey}
          laboratorio={cfg.laboratorio}
        />
      ) : (
        <CadastroIndisponivel />
      )}
    </CadastroShell>
  )
}
