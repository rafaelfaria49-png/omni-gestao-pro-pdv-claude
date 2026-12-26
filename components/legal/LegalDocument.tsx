import type { ReactNode } from "react"
import Link from "next/link"
import { LEGAL } from "@/lib/legal/entidade"

const PAGINAS = [
  { href: "/privacy", pt: "Privacidade", en: "Privacy" },
  { href: "/terms", pt: "Termos de Serviço", en: "Terms of Service" },
  { href: "/data-deletion", pt: "Exclusão de dados", en: "Data deletion" },
] as const

/** Moldura comum das páginas públicas: cabeçalho, navegação entre documentos, PT + EN, rodapé. */
export function LegalDocument(props: {
  atual: (typeof PAGINAS)[number]["href"]
  tituloPt: string
  tituloEn: string
  pt: ReactNode
  en: ReactNode
}) {
  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto w-full max-w-3xl min-w-0 px-5 py-12 sm:px-6 sm:py-16">
        <header className="mb-8 border-b border-border pb-6">
          <p className="mb-2 text-sm font-medium uppercase tracking-widest text-muted-foreground">{LEGAL.produto}</p>
          <h1 className="text-3xl font-bold tracking-tight sm:text-4xl">{props.tituloPt}</h1>
          <p className="mt-1 text-base text-muted-foreground" lang="en">{props.tituloEn}</p>
          <p className="mt-3 text-sm text-muted-foreground">
            Vigência / Effective date: <time dateTime={LEGAL.vigencia.iso}>{LEGAL.vigencia.pt}</time>
          </p>
          <nav aria-label="Documentos legais" className="mt-5 flex flex-wrap gap-x-4 gap-y-2 text-sm">
            {PAGINAS.map((p) => (
              <Link
                key={p.href}
                href={p.href}
                aria-current={p.href === props.atual ? "page" : undefined}
                className={p.href === props.atual
                  ? "font-semibold text-foreground underline underline-offset-4"
                  : "text-primary underline-offset-4 hover:underline"}
              >
                {p.pt} <span className="text-muted-foreground">/ {p.en}</span>
              </Link>
            ))}
            <a href="#english" className="text-primary underline-offset-4 hover:underline">English version ↓</a>
          </nav>
        </header>

        <article lang="pt-BR" className="min-w-0 space-y-8 break-words text-base leading-relaxed">
          {props.pt}
        </article>

        <section id="english" lang="en" className="mt-16 border-t border-border pt-10">
          <h2 className="mb-6 text-2xl font-bold tracking-tight">{props.tituloEn} (English version)</h2>
          <p className="mb-8 text-sm text-muted-foreground">
            This English version is provided for convenience and for Meta platform review. If there is any
            conflict, the Portuguese version prevails.
          </p>
          <div className="min-w-0 space-y-8 break-words text-base leading-relaxed">{props.en}</div>
        </section>

        <footer className="mt-16 border-t border-border pt-8 text-center text-sm text-muted-foreground">
          <p>
            {LEGAL.produto} · {LEGAL.entidade} ({LEGAL.nomeComercial}) · {LEGAL.pais} ·{" "}
            <a href={`mailto:${LEGAL.email}`} className="text-primary underline-offset-4 hover:underline">{LEGAL.email}</a>
          </p>
        </footer>
      </div>
    </main>
  )
}

/** Seção com título; `id` permite link direto (ex.: /privacy#whatsapp). */
export function Secao(props: { id?: string; titulo: string; nivel?: 2 | 3; children: ReactNode }) {
  const Titulo = props.nivel === 3 ? "h3" : "h2"
  return (
    <section id={props.id} className="min-w-0 scroll-mt-6">
      <Titulo className="mb-3 text-xl font-semibold">{props.titulo}</Titulo>
      <div className="space-y-3 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-6 [&_a]:font-medium [&_a]:text-primary [&_a]:underline [&_a]:underline-offset-4">
        {props.children}
      </div>
    </section>
  )
}

export function Email() {
  return <a href={`mailto:${LEGAL.email}`}>{LEGAL.email}</a>
}
