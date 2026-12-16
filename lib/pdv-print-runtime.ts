import {
  buildOsTicketEscPos,
  buildPdvReceiptEscPos,
  escposDrawerKick,
  type OsTicketInput,
  type PdvReceiptInput,
} from "@/lib/escpos"
import {
  BOBINA_CHARS,
  resolveCupomEndereco,
  resolveCupomRodape,
  type PdvImpressaoConfig,
} from "@/lib/pdv-impressao-config"
import {
  escapeHtml,
  openThermalHtmlPrint,
  sendEscPosViaProxy,
  type SendEscPosResult,
} from "@/lib/thermal-print"
import { buildPdvNonFiscalNoticeHtml } from "@/lib/pdv-non-fiscal-notice"
import { desktopPrintHtml, isDesktopDirectPrintReady } from "@/lib/desktop-print-bridge"

export type PrintJobResult = {
  ok: boolean
  via?: "proxy" | "html" | "download" | "desktop"
  error?: string
  /** Impressão direta: impressora do Windows que recebeu o cupom na fila. */
  deviceName?: string
}

export type ExecutePrintOptions = {
  config: PdvImpressaoConfig
  receiptFooter?: string | null
  /** URL pública da logo da unidade (Store.logoUrl). */
  logoUrl?: string | null
  filename?: string
  htmlTitle?: string
  /** Corpo HTML interno (sem wrapper de largura). */
  buildHtmlBody?: () => string
  /** Não abre o diálogo do navegador após uma falha no envio direto. */
  allowBrowserFallback?: boolean
  /** Abre o navegador somente quando o operador escolheu esse fallback. */
  forceBrowserFallback?: boolean
}

function printTarget(config: PdvImpressaoConfig): { host?: string; port?: number } {
  const host = config.impressoraHost.trim()
  if (!host) return {}
  return { host, port: config.impressoraPorta }
}

export async function executeEscPosPrint(
  bytes: Uint8Array,
  config: PdvImpressaoConfig,
  opts?: { openDrawer?: boolean },
): Promise<PrintJobResult> {
  const target = printTarget(config)
  const vias = Math.min(5, Math.max(1, config.viasCupom))
  let lastError = ""

  for (let via = 0; via < vias; via++) {
    const res: SendEscPosResult = await sendEscPosViaProxy(bytes, target)
    if (!res.ok) {
      lastError = res.error
      break
    }
    if (opts?.openDrawer && config.abrirGaveta && via === 0) {
      await sendEscPosViaProxy(escposDrawerKick(), target)
    }
  }

  if (!lastError) return { ok: true, via: "proxy" }
  return { ok: false, error: lastError }
}

export async function printWithFallback(
  bytes: Uint8Array,
  opts: ExecutePrintOptions,
): Promise<PrintJobResult> {
  if (opts.forceBrowserFallback) {
    return openBrowserFallback(opts)
  }

  // App Windows com impressora escolhida nesta estação: spooler direto, sem diálogo e sem 9100.
  if (opts.buildHtmlBody && (await isDesktopDirectPrintReady())) {
    return printViaDesktop(opts)
  }

  const proxy = await executeEscPosPrint(bytes, opts.config, { openDrawer: true })
  if (proxy.ok) return proxy

  if (opts.allowBrowserFallback === false) {
    return proxy
  }

  const hasRealBridge = opts.config.impressoraHost.trim().length > 0
  if (hasRealBridge) {
    // Host configurado mas inacessível — erro honesto, sem abrir nova aba nem baixar .bin
    return { ok: false, via: "proxy", error: proxy.error }
  }

  // Sem bridge térmica: fallback HTML (A4 / impressão do navegador)
  return openBrowserFallback(opts, proxy.error)
}

function thermalHtmlWithLogo(opts: ExecutePrintOptions): string {
  const inner = opts.buildHtmlBody ? opts.buildHtmlBody() : ""
  const logo =
    opts.config.logoNoCupom && opts.logoUrl?.trim()
      ? `<div style="text-align:center;margin-bottom:6px"><img src="${escapeHtml(opts.logoUrl.trim())}" alt="" style="max-width:90%;max-height:48px;object-fit:contain" /></div>`
      : ""
  return `${logo}${inner}`
}

async function printViaDesktop(opts: ExecutePrintOptions): Promise<PrintJobResult> {
  const html = thermalHtmlWithLogo(opts)
  const bobina = opts.config.bobinaTamanho === "58mm" ? "58mm" : "80mm"
  const vias = Math.min(5, Math.max(1, opts.config.viasCupom))
  let deviceName: string | undefined
  for (let via = 1; via <= vias; via++) {
    // Marcador por via: a proteção contra duplicidade do app não engole a 2ª via pedida na config.
    const res = await desktopPrintHtml(`${html}<!-- via ${via}/${vias} -->`, { bobina, title: opts.htmlTitle })
    if (!res.ok) return { ok: false, via: "desktop", error: res.error }
    deviceName = res.deviceName
  }
  return { ok: true, via: "desktop", deviceName }
}

function openBrowserFallback(opts: ExecutePrintOptions, error?: string): PrintJobResult {
  if (!opts.buildHtmlBody) {
    return { ok: false, via: "download", error: error || "Fallback do navegador indisponível." }
  }

  const width = opts.config.bobinaTamanho === "58mm" ? "58mm" : "80mm"
  const opened = openThermalHtmlPrint(thermalHtmlWithLogo(opts), opts.htmlTitle ?? "Cupom", {
    bobina: width,
    browserOnly: true,
  })
  return opened
    ? { ok: true, via: "html" }
    : { ok: false, via: "html", error: "O navegador bloqueou a janela de impressão. Permita pop-ups para esta tela." }
}

export async function printPdvSaleReceipt(params: {
  config: PdvImpressaoConfig
  receiptFooter?: string | null
  logoUrl?: string | null
  input: PdvReceiptInput
  allowBrowserFallback?: boolean
  forceBrowserFallback?: boolean
}): Promise<PrintJobResult> {
  const footer = resolveCupomRodape(params.config, params.receiptFooter)
  const maxChars = BOBINA_CHARS[params.config.bobinaTamanho]
  const bytes = buildPdvReceiptEscPos(
    { ...params.input, receiptFooter: footer },
    { modo: params.config.comprovanteModo, maxChars },
  )

  const br = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" })
  const i = params.input
  const enderecoCupom = resolveCupomEndereco(i.enderecoLinha)
  const itensHtml =
    params.config.comprovanteModo === "simplificado"
      ? `<p style="text-align:center;font-size:11px">${i.itens.length} item(ns)</p>`
      : i.itens
          .map(
            (it) =>
              `<p>${escapeHtml(String(it.quantity))}x ${escapeHtml(it.name)} — ${br.format(it.lineTotal)}</p>`,
          )
          .join("")

  const infoRow = (k: string, v: string) =>
    `<div style="display:flex;justify-content:space-between;gap:8px"><span>${escapeHtml(k)}</span><span style="text-align:right">${escapeHtml(v)}</span></div>`
  const infoHtml = [
    i.numeroVenda?.trim() ? infoRow("Venda:", i.numeroVenda.trim()) : "",
    infoRow("Data:", i.dataHora),
    i.operador?.trim() ? infoRow("Operador:", i.operador.trim()) : "",
    i.clienteNome?.trim() ? infoRow("Cliente:", i.clienteNome.trim()) : "",
    i.clienteCpf?.trim() ? infoRow("CPF:", i.clienteCpf.trim()) : "",
  ].join("")

  const pagamentos = (i.pagamentos ?? []).filter((p) => Number.isFinite(p.valor) && p.valor > 0.005)
  const pagamentosHtml =
    pagamentos.length > 0
      ? `<div style="border-top:1px dashed #000;margin:6px 0"></div>
      <p style="font-size:10px;font-weight:600;margin:0 0 2px">PAGAMENTO</p>
      ${pagamentos
        .map(
          (p) =>
            `<div style="display:flex;justify-content:space-between"><span>${escapeHtml(p.label)}</span><span>${br.format(p.valor)}</span></div>`,
        )
        .join("")}`
      : ""

  const loyaltyHtml = i.loyalty
    ? `<div style="border-top:1px dashed #000;margin:6px 0"></div>
      <div style="font-size:10px">
        <div style="font-weight:700;text-align:center;margin-bottom:2px">${escapeHtml(i.loyalty.clubName.toUpperCase())}${i.loyalty.tierLabel ? ` · ${escapeHtml(i.loyalty.tierLabel)}` : ""}</div>
        ${i.loyalty.benefitUsedCentavos > 0 ? `<div style="display:flex;justify-content:space-between"><span>Benefício usado:</span><span>-${br.format(i.loyalty.benefitUsedCentavos / 100)}</span></div>` : ""}
        ${i.loyalty.expectedCashbackCentavos > 0 ? `<div style="display:flex;justify-content:space-between"><span>Cashback previsto:</span><span>${br.format(i.loyalty.expectedCashbackCentavos / 100)}</span></div><div style="font-size:9px">Liberação em ${i.loyalty.releaseDays} dia(s)</div>` : ""}
        ${i.loyalty.expectedPoints > 0 ? `<div style="display:flex;justify-content:space-between"><span>Pontos da compra:</span><span>+${i.loyalty.expectedPoints} pts</span></div>` : ""}
        ${i.loyalty.showBalanceOnReceipt && i.loyalty.availableAfterCentavos != null ? `<div style="display:flex;justify-content:space-between"><span>Saldo disponível:</span><span>${br.format(i.loyalty.availableAfterCentavos / 100)}</span></div>` : ""}
        <div style="text-align:center;font-size:9px;margin-top:3px">Consulte sua carteira: ${escapeHtml(i.loyalty.portalPublicUrl || "/clube")}</div>
      </div>`
    : ""

  return printWithFallback(bytes, {
    config: params.config,
    receiptFooter: footer,
    logoUrl: params.logoUrl,
    filename: "recibo-pdv.bin",
    htmlTitle: "Recibo PDV",
    allowBrowserFallback: params.allowBrowserFallback,
    forceBrowserFallback: params.forceBrowserFallback,
    buildHtmlBody: () => `
      <div style="text-align:center;font-weight:700;margin-bottom:6px">${escapeHtml(i.nomeFantasia)}</div>
      <div style="text-align:center;font-size:11px;margin-bottom:4px">CNPJ ${escapeHtml(i.cnpj)}</div>
      ${enderecoCupom ? `<div style="font-size:10px;margin-bottom:8px">${escapeHtml(enderecoCupom)}</div>` : ""}
      <div style="border-top:1px dashed #000;margin:6px 0"></div>
      ${i.cancelada ? `<div style="text-align:center;font-size:11px;font-weight:700">VENDA CANCELADA</div>` : ""}
      ${buildPdvNonFiscalNoticeHtml()}
      <div style="border-top:1px dashed #000;margin:6px 0"></div>
      <div style="font-size:11px">${infoHtml}</div>
      <div style="border-top:1px dashed #000;margin:6px 0"></div>
      ${itensHtml}
      <div style="border-top:1px dashed #000;margin:6px 0"></div>
      <p>Subtotal: ${br.format(i.subtotal)}</p>
      ${i.taxes > 0 ? `<p>Imposto estimado: ${br.format(i.taxes)}</p>` : ""}
      ${i.discount > 0 ? `<p>Desconto: ${br.format(i.discount)}</p>` : ""}
      <p style="font-weight:700">Total: ${br.format(i.total)}</p>
      ${pagamentosHtml}
      ${i.cashTendered != null && i.cashTendered > 0.005 ? `<p>Dinheiro recebido: ${br.format(i.cashTendered)}</p>` : ""}
      ${i.troco != null && i.troco > 0.005 ? `<p style="font-weight:700">Troco: ${br.format(i.troco)}</p>` : ""}
      ${loyaltyHtml}
      ${footer ? `<div style="font-size:10px;margin-top:8px;white-space:pre-wrap">${escapeHtml(footer)}</div>` : ""}
    `,
  })
}

export async function printOsThermalTicket(params: {
  config: PdvImpressaoConfig
  input: OsTicketInput
  logoUrl?: string | null
}): Promise<PrintJobResult> {
  if (!params.config.imprimirOs) {
    return { ok: false, error: "Impressão de OS desativada nas configurações." }
  }

  const maxChars = BOBINA_CHARS[params.config.bobinaTamanho]
  const bytes = buildOsTicketEscPos(params.input, { maxChars })
  const { os } = params.input
  const br = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" })

  return printWithFallback(bytes, {
    config: params.config,
    filename: `os-${os.numero.replace(/[^\w-]+/g, "_")}.bin`,
    htmlTitle: `OS ${os.numero}`,
    logoUrl: params.logoUrl,
    buildHtmlBody: () => `
      <div style="text-align:center;font-weight:700">ORDEM DE SERVIÇO</div>
      <div style="text-align:center;font-size:11px;margin:4px 0">${escapeHtml(params.input.nomeFantasia)}</div>
      <div style="border-top:1px dashed #000;margin:6px 0"></div>
      <p style="font-weight:700">${escapeHtml(os.numero)}</p>
      <p>${escapeHtml(os.cliente.nome)}</p>
      <p>${escapeHtml(os.aparelho.marca)} ${escapeHtml(os.aparelho.modelo)}</p>
      <p>Total: ${br.format(os.valorServico + os.valorPecas)}</p>
    `,
  })
}

export function crediarioPrintAllowed(config: PdvImpressaoConfig): boolean {
  return config.imprimirCrediario
}
