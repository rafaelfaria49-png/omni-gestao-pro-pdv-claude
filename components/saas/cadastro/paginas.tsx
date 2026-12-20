import Link from "next/link"
import { resolverDisponibilidadeCadastro } from "@/lib/saas/cadastro/disponibilidade"

/** Leitura de servidor comum às páginas públicas do SAAS-001B. */
export function configuracaoPublicaCadastro() {
  const d = resolverDisponibilidadeCadastro()
  const siteKey = (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "").trim() || null
  return { habilitado: d.habilitado, laboratorio: d.habilitado && d.modo === "laboratorio", turnstileSiteKey: siteKey }
}

export function CadastroIndisponivel({ titulo = "Cadastro automático ainda não está aberto" }: { titulo?: string }) {
  return (
    <div className="rounded-2xl border border-border bg-card p-6 text-card-foreground shadow-sm" data-testid="cadastro-indisponivel">
      <h1 className="text-xl font-semibold tracking-tight">{titulo}</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Por enquanto, a liberação do teste de 7 dias é feita com acompanhamento da equipe. Peça o seu pela página do plano.
      </p>
      <div className="mt-5 flex flex-col gap-2 text-sm sm:flex-row sm:gap-4">
        <Link href="/gestao-lojas" className="text-primary underline-offset-4 hover:underline">Conhecer o plano Vendas e Estoque</Link>
        <Link href="/login" className="text-primary underline-offset-4 hover:underline">Já tenho conta</Link>
      </div>
    </div>
  )
}
