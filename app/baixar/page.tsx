import type { Metadata } from "next"
import Link from "next/link"
import { headers } from "next/headers"
import { APP_DISPLAY_NAME } from "@/lib/app-brand"
import { WindowsDownloadOptions } from "@/components/desktop-download/WindowsDownloadOptions"
import { CAPTURE_SCRIPT, PwaInstallCard } from "@/components/pwa-install/PwaInstallCard"
import { DESKTOP_COMPATIBILIDADE, DESKTOP_REQUISITOS, statusParaVersao, type CompatStatus } from "@/lib/desktop-distribution/compatibility"
import { resolveWindowsOptions } from "@/lib/desktop-distribution/download-options"
import { getDesktopDownloadState } from "@/lib/desktop-distribution/download-state"
import { desktopVersionFromUserAgent } from "@/lib/desktop-distribution/platform"
import { compareSemver } from "@/lib/desktop-distribution/semver"
import { getStoreListing } from "@/lib/desktop-distribution/store-listing"

export const metadata: Metadata = {
  title: `Instalar no computador — ${APP_DISPLAY_NAME}`,
  description:
    "Programa para Windows 10 e 11 (recomendado para o caixa, com impressão direta), aplicativo pelo navegador (PWA) ou acesso web — escolha como usar o OmniGestão Pro.",
}

const STATUS_LABEL: Record<CompatStatus, string> = {
  verificado: "Homologado",
  "em-validacao": "Em validação",
  "nao-suportado": "Não suportado",
}

const BTN_PRIMARY =
  "inline-flex min-h-11 items-center justify-center rounded-md bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"
const BTN_SECONDARY =
  "inline-flex min-h-11 items-center justify-center rounded-md border border-border px-5 py-3 text-sm font-semibold text-foreground hover:bg-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"

function formatMb(bytes: number) {
  return `${(bytes / 1048576).toFixed(0)} MB`
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })
}

export default async function BaixarPage() {
  const [state, h] = await Promise.all([getDesktopDownloadState(), headers()])
  const release = state.status === "available" ? state.release : null
  const store = getStoreListing()
  const desktopVersion = desktopVersionFromUserAgent(h.get("user-agent"))
  const desktopOutdated = Boolean(release && desktopVersion && compareSemver(release.version, desktopVersion) > 0)
  const options = resolveWindowsOptions(release)
  const windowsLiberado = Boolean(store) || options.some((o) => o.installerUrl)

  return (
    <main className="min-h-screen bg-background text-foreground">
      {/* Guarda o pedido de instalação (beforeinstallprompt) e appinstalled antes da hidratação. */}
      <script dangerouslySetInnerHTML={{ __html: CAPTURE_SCRIPT }} />
      <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-10 px-4 py-10 sm:px-6 sm:py-16">
        <header className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <Link href="/" className="text-sm font-semibold">
            {APP_DISPLAY_NAME}
          </Link>
          <nav aria-label="Atalhos" className="flex min-w-0 flex-wrap items-center gap-4">
            <Link href="/gestao-lojas" className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
              Sobre o sistema
            </Link>
            <a href="/login" className="text-sm font-medium text-primary underline-offset-4 hover:underline">
              Entrar pelo navegador
            </a>
          </nav>
        </header>

        <section className="flex min-w-0 flex-col gap-4" aria-labelledby="titulo">
          <p className="text-xs font-medium uppercase tracking-widest text-muted-foreground">Computador e celular</p>
          <h1 id="titulo" className="text-3xl font-semibold leading-tight tracking-tight sm:text-4xl">
            Instale o {APP_DISPLAY_NAME} no seu computador
          </h1>
          <p className="max-w-2xl text-base leading-relaxed text-muted-foreground">
            Três jeitos de usar a mesma conta, com os mesmos dados. Entre com o email e a senha que você já usa.
          </p>

          {desktopVersion ? (
            <p role="status" className="rounded-md border border-border bg-muted px-3 py-2 text-sm">
              Você está no programa, versão {desktopVersion}.
              {desktopOutdated && release
                ? ` A versão ${release.version} foi publicada — veja abaixo e instale com o caixa fechado.`
                : ""}
            </p>
          ) : null}

          <ul className="grid min-w-0 gap-3 sm:grid-cols-3" aria-label="Formas de usar">
            <li className="flex min-w-0 flex-col gap-2 rounded-xl border border-primary bg-card p-4 text-card-foreground ring-1 ring-primary">
              <span className="text-xs font-medium text-primary">Recomendado para o caixa</span>
              <strong className="text-base">Programa para Windows</strong>
              <span className="text-sm text-muted-foreground">Impressão térmica direta, sem janela de impressão.</span>
              <a href="#windows" className="mt-auto text-sm font-medium text-primary underline underline-offset-4">
                {windowsLiberado ? "Instalar no Windows" : "Ver situação"}
              </a>
            </li>
            <li className="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-card p-4 text-card-foreground">
              <span className="text-xs font-medium text-muted-foreground">Grátis, sem baixar arquivo</span>
              <strong className="text-base">Aplicativo pelo navegador</strong>
              <span className="text-sm text-muted-foreground">Atalho e janela própria no Chrome ou Edge (PWA).</span>
              <a href="#navegador" className="mt-auto text-sm font-medium text-primary underline underline-offset-4">
                Instalar pelo navegador
              </a>
            </li>
            <li className="flex min-w-0 flex-col gap-2 rounded-xl border border-border bg-card p-4 text-card-foreground">
              <span className="text-xs font-medium text-muted-foreground">Sem instalar nada</span>
              <strong className="text-base">Acesso web</strong>
              <span className="text-sm text-muted-foreground">Abra no navegador de qualquer computador.</span>
              <a href="/login" className="mt-auto text-sm font-medium text-primary underline underline-offset-4">
                Entrar agora
              </a>
            </li>
          </ul>
        </section>

        {/* 1) Programa Windows */}
        <section id="windows" className="flex min-w-0 scroll-mt-6 flex-col gap-4" aria-labelledby="programa">
          <h2 id="programa" className="text-xl font-semibold">
            Programa para Windows 10 e 11
          </h2>
          <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">
            Para o caixa com impressora térmica: o cupom sai direto, sem diálogo, e o sistema avisa se a impressora não
            responder. O programa abre o mesmo sistema da nuvem numa janela própria.
          </p>

          {store ? (
            <div className="flex min-w-0 flex-col gap-3 rounded-xl border border-primary bg-card p-5 text-card-foreground">
              <p className="font-semibold">Instale pela Microsoft Store</p>
              <p className="text-sm leading-relaxed text-muted-foreground">
                A Microsoft confere e assina o programa, e as atualizações chegam pela própria Store. Funciona no Windows 10
                e no Windows 11 (64 bits).
              </p>
              <div>
                <a href={store.url} rel="noopener" className={BTN_PRIMARY}>
                  Obter na Microsoft Store
                </a>
              </div>
            </div>
          ) : null}

          {store && !release ? null : (
            <>
              {store ? <p className="text-sm font-medium">Ou baixe o instalador assinado:</p> : null}
              <WindowsDownloadOptions
                options={options}
                release={
                  release
                    ? { version: release.version, sizeLabel: formatMb(release.bytes), publishedLabel: formatDate(release.publishedAt) }
                    : null
                }
              />
            </>
          )}

          {release ? (
            <dl className="grid min-w-0 gap-2 rounded-xl border border-border bg-card p-5 text-sm text-card-foreground">
              <div className="min-w-0">
                <dt className="font-medium">O mesmo instalador oficial serve para Windows 10 e 11</dt>
                <dd className="text-muted-foreground">
                  {release.fileName} · versão {release.version} · 64 bits (x64)
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="font-medium">Assinado digitalmente por</dt>
                <dd className="break-words text-muted-foreground">{release.signer}</dd>
              </div>
              <div className="min-w-0">
                <dt className="font-medium">SHA-256 do instalador</dt>
                <dd className="break-all font-mono text-xs text-muted-foreground">{release.sha256}</dd>
              </div>
            </dl>
          ) : store ? null : (
            <div className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-card p-5 text-card-foreground">
              <p className="font-semibold">O download público do instalador ainda não está liberado.</p>
              <p className="text-sm leading-relaxed text-muted-foreground">
                O programa está sendo preparado para a Microsoft Store, que assina e atualiza o instalador. Até lá, instale
                o aplicativo pelo navegador logo abaixo ou acesse pelo navegador — é a mesma conta, com os mesmos dados.
                Lojas do piloto recebem o programa diretamente da equipe da plataforma.
              </p>
              <div className="flex min-w-0 flex-wrap gap-3">
                <a href="#navegador" className={BTN_PRIMARY}>
                  Instalar pelo navegador
                </a>
                <a href="/login" className={BTN_SECONDARY}>
                  Acessar pelo navegador
                </a>
              </div>
            </div>
          )}
        </section>

        {/* 2) Aplicativo pelo navegador (PWA) */}
        <section id="navegador" className="flex min-w-0 scroll-mt-6 flex-col gap-4" aria-labelledby="pwa">
          <h2 id="pwa" className="text-xl font-semibold">
            Aplicativo pelo navegador (Chrome ou Edge)
          </h2>
          {/* Dentro do programa Windows (Electron) o quadro de instalação pelo navegador não se aplica. */}
          {desktopVersion ? (
            <p className="text-sm text-muted-foreground">Você já está no programa para Windows; não é preciso instalar pelo navegador.</p>
          ) : (
            <PwaInstallCard />
          )}
          <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-muted-foreground">
            <li>
              <span className="font-medium text-foreground">Impressão:</span> o cupom abre a janela de impressão do
              navegador. Escolha a impressora térmica e confirme — não há impressão automática nem aviso de impressora
              desligada. Relatórios, OS e documentos em A4 imprimem normalmente.
            </li>
            <li>
              <span className="font-medium text-foreground">Internet:</span> sem conexão, o PDV guarda as vendas neste
              dispositivo e envia quando a conexão volta; as demais telas mostram o aviso de sem conexão.
            </li>
            <li>
              <span className="font-medium text-foreground">Lojas e usuários:</span> cada pessoa entra com o próprio login
              e só vê as lojas liberadas para ela. Ao trocar de usuário, use <em>Encerrar sessão</em>: o sistema limpa os
              caches autenticados sem apagar vendas pendentes do PDV.
            </li>
            <li>
              <span className="font-medium text-foreground">Atualizações:</span> automáticas, como no site.
            </li>
            <li>
              <span className="font-medium text-foreground">Desinstalar:</span> no aplicativo, menu ··· (Edge) ou ⋮ (Chrome)
              → <em>Desinstalar</em>, ou em <em>Configurações do Windows → Aplicativos instalados</em>.
            </li>
          </ul>
        </section>

        {/* 3) Acesso web */}
        <section id="web" className="flex min-w-0 scroll-mt-6 flex-col gap-3" aria-labelledby="acesso-web">
          <h2 id="acesso-web" className="text-xl font-semibold">
            Acesso web
          </h2>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Abra o sistema em qualquer navegador atualizado, sem instalar nada. Bom para consultas fora do caixa.
          </p>
          <div>
            <a href="/login" className={BTN_SECONDARY}>
              Acessar pelo navegador
            </a>
          </div>
        </section>

        <section className="flex min-w-0 flex-col gap-3" aria-labelledby="requisitos">
          <h2 id="requisitos" className="text-xl font-semibold">
            Requisitos do programa para Windows
          </h2>
          <ul className="list-disc space-y-1 pl-5 text-sm leading-relaxed text-muted-foreground">
            {DESKTOP_REQUISITOS.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
          <div className="min-w-0 overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-left text-sm">
              <caption className="sr-only">Compatibilidade testada</caption>
              <thead className="bg-muted">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Sistema
                  </th>
                  <th scope="col" className="px-3 py-2 font-medium">
                    Situação
                  </th>
                </tr>
              </thead>
              <tbody>
                {DESKTOP_COMPATIBILIDADE.map((c) => (
                  <tr key={c.sistema} className="border-t border-border align-top">
                    <td className="px-3 py-2">{c.sistema}</td>
                    <td className="px-3 py-2">
                      <span className="font-medium">{STATUS_LABEL[statusParaVersao(c, release?.version ?? null)]}</span>
                      <span className="block text-muted-foreground">{c.detalhe}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-sm text-muted-foreground">
            Não sabe qual é o seu Windows? Aperte <em>Windows + R</em>, digite <span className="font-mono">winver</span> e
            confirme. Em <em>Configurações → Sistema → Sobre</em>, o &quot;Tipo de sistema&quot; precisa ser 64 bits (x64).
          </p>
        </section>

        <section className="flex min-w-0 flex-col gap-3" aria-labelledby="instalar">
          <h2 id="instalar" className="text-xl font-semibold">
            Como instalar o programa para Windows
          </h2>
          <ol className="list-decimal space-y-2 pl-5 text-sm leading-relaxed text-muted-foreground">
            <li>
              <span className="font-medium text-foreground">Obter o programa</span> somente por esta página — pela Microsoft
              Store ou, quando liberado, pelo instalador <span className="font-mono">OmniGestaoPro-Setup.exe</span>.
            </li>
            <li>
              <span className="font-medium text-foreground">Instalador baixado:</span> antes de abrir, confira a assinatura
              (botão direito → <em>Propriedades</em> → <em>Assinaturas Digitais</em>). Sem assinatura ou com outro nome, não
              execute.
            </li>
            <li>
              <span className="font-medium text-foreground">Entrar com e-mail e senha</span> que você já usa e selecionar a
              loja autorizada para a sua conta.
            </li>
            <li>
              <span className="font-medium text-foreground">Impressora térmica:</span> em{" "}
              <em>Configurações → PDV e impressão → Impressão direta neste computador</em>. A escolha fica salva neste
              computador.
            </li>
          </ol>
          <p className="text-sm text-muted-foreground">
            Conferência avançada do instalador (PowerShell):{" "}
            <span className="break-all font-mono text-xs">Get-FileHash .\OmniGestaoPro-Setup.exe</span> deve mostrar o
            SHA-256 publicado acima, e{" "}
            <span className="break-all font-mono text-xs">Get-AuthenticodeSignature .\OmniGestaoPro-Setup.exe</span> deve
            dizer <em>Valid</em>.
          </p>
        </section>

        <section className="flex min-w-0 flex-col gap-3" aria-labelledby="assinatura">
          <h2 id="assinatura" className="text-xl font-semibold">
            Assinatura digital
          </h2>
          <p className="text-sm leading-relaxed text-muted-foreground">
            O programa oficial é sempre assinado: pela Microsoft, na Store, ou com certificado Authenticode, no instalador. A
            assinatura garante que o arquivo não foi alterado. Nunca instale uma cópia recebida por mensagem, pendrive ou
            outro site. Se o Windows avisar &quot;editor desconhecido&quot;, cancele e obtenha novamente por aqui.
          </p>
        </section>

        <section className="flex min-w-0 flex-col gap-3" aria-labelledby="atualizacoes">
          <h2 id="atualizacoes" className="text-xl font-semibold">
            Atualizações
          </h2>
          <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-muted-foreground">
            <li>As telas e funções do sistema atualizam sozinhas, como no navegador — não é preciso reinstalar.</li>
            <li>
              A versão do programa avisa em <em>Sobre</em> (Ctrl+Shift+Alt+V) quando há versão nova; pela Store, a própria
              Store atualiza. Atualize com o caixa fechado e sem venda em andamento.
            </li>
            <li>Ao atualizar, ficam guardados o login, as vendas que ainda aguardam envio e a impressora escolhida.</li>
          </ul>
        </section>

        <section className="flex min-w-0 flex-col gap-3" aria-labelledby="ajuda">
          <h2 id="ajuda" className="text-xl font-semibold">
            Ajuda e problemas comuns
          </h2>
          <dl className="space-y-3 text-sm leading-relaxed">
            <div>
              <dt className="font-medium">Aparece &quot;Sem conexão&quot;</dt>
              <dd className="text-muted-foreground">
                O sistema precisa de internet. O programa tenta de novo sozinho e reabre quando a conexão volta.
              </dd>
            </div>
            <div>
              <dt className="font-medium">O cupom não imprime</dt>
              <dd className="text-muted-foreground">
                Confira se a impressora está ligada e com o cabo USB conectado. O sistema avisa quando a impressora não
                responde; use &quot;Tentar novamente&quot; depois de religar.
              </dd>
            </div>
            <div>
              <dt className="font-medium">Desinstalar ou reinstalar</dt>
              <dd className="text-muted-foreground">
                Antes de desinstalar, confira que não há vendas aguardando envio. Depois, em{" "}
                <em>Configurações do Windows → Aplicativos instalados → {APP_DISPLAY_NAME}</em>.
              </dd>
            </div>
            <div>
              <dt className="font-medium">Não aparece o botão de instalar no navegador</dt>
              <dd className="text-muted-foreground">
                Use Chrome ou Edge atualizados. Se o aplicativo já estiver instalado, abra-o pelo atalho. Para instalar à mão:
                menu ⋮ (Chrome) → <em>Transmitir, salvar e compartilhar → Instalar página como app</em>, ou menu ··· (Edge) →{" "}
                <em>Aplicativos → Instalar este site como aplicativo</em>.
              </dd>
            </div>
            <div>
              <dt className="font-medium">Computador sem Windows 64 bits</dt>
              <dd className="text-muted-foreground">Use o sistema pelo navegador, com a mesma conta.</dd>
            </div>
          </dl>
          <p className="text-sm text-muted-foreground">
            Outras dúvidas: fale com o responsável pela sua loja ou com a equipe que liberou o seu acesso.
          </p>
        </section>

        <footer className="flex flex-wrap gap-4 border-t border-border pt-6 text-xs text-muted-foreground">
          <Link href="/gestao-lojas" className="underline">
            Apresentação comercial
          </Link>
          <Link href="/privacy" className="underline">
            Privacidade
          </Link>
          <a href="/login" className="underline">
            Entrar pelo navegador
          </a>
        </footer>
      </div>
    </main>
  )
}
