/**
 * OMNI-PDV-DOCUMENTOS-WHATSAPP-001 — PDF dos documentos da venda.
 *
 * O PDF é montado a partir do MESMO HTML que a impressão A4 usa (`lib/aparelhos/documents.ts`):
 * uma única fonte de verdade para o conteúdo. Este módulo só entende o subconjunto que aqueles
 * renderizadores produzem (h1, h2, p, table/tr/th/td, div.cover, ol/li, div.sign, div.rascunho,
 * b, span, br) e diagrama em A4 com `pdf-lib`. Nada é gravado em disco: os bytes vivem só na
 * resposta/envio.
 */
import { PDFDocument, rgb, type PDFFont, type PDFPage } from "pdf-lib"
import fontkit from "@pdf-lib/fontkit"

export type Run = { text: string; bold: boolean }
export type Block =
  | { kind: "h1" | "h2" | "p" | "muted" | "banner" | "cover"; runs: Run[] }
  | { kind: "li"; n: number; runs: Run[] }
  | { kind: "row"; label: Run[]; runs: Run[] }
  | { kind: "sign"; cols: string[][] }

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " " }

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (ENTITIES[e.toLowerCase()]) return ENTITIES[e.toLowerCase()]!
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : m
    }
    return m
  })
}

function classOf(attrs: string): string[] {
  const m = /class\s*=\s*"([^"]*)"/i.exec(attrs)
  return m ? m[1]!.split(/\s+/).filter(Boolean) : []
}

/** Converte o HTML do documento (só o `<main class="doc">`) em blocos de texto com negrito. */
export function parseDocumento(html: string): { title: string; blocks: Block[] } {
  const title = decodeEntities(/<title>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "Documento").trim()
  const main = /<main[^>]*class="[^"]*\bdoc\b[^"]*"[^>]*>([\s\S]*)<\/main>/i.exec(html)?.[1]
    ?? /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html
  const src = main.replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
  const blocks: Block[] = []
  const stack: Array<{ tag: string; cls: string[] }> = []
  let cur: Block | null = null
  let target: "label" | "runs" = "runs"
  let bold = 0
  let liN = 0
  let sign: { kind: "sign"; cols: string[][] } | null = null
  let signCol: string[] | null = null

  const inside = (tag: string, cls?: string) => stack.some((s) => s.tag === tag && (!cls || s.cls.includes(cls)))
  const flush = () => {
    if (!cur) return
    const runs = "label" in cur ? [...cur.label, ...cur.runs] : "runs" in cur ? cur.runs : []
    if (cur.kind === "sign" || runs.some((r) => r.text.trim())) blocks.push(cur)
    cur = null
    target = "runs"
  }
  const start = (b: Block) => { flush(); cur = b }
  const push = (text: string) => {
    if (sign && signCol) {
      const t = text.replace(/\s+/g, " ")
      if (t.trim()) signCol[signCol.length - 1] = (signCol[signCol.length - 1] + t).replace(/^\s+/, "")
      return
    }
    if (!cur) {
      if (!text.trim()) return
      start({ kind: "p", runs: [] })
    }
    const b = cur as Block
    if (b.kind === "sign") return
    const list = b.kind === "row" && target === "label" ? b.label : b.runs
    const t = text === "\n" ? "\n" : text.replace(/\s+/g, " ")
    const isBold = bold > 0
    const last = list[list.length - 1]
    if (last && last.bold === isBold && !last.text.endsWith("\n")) last.text += t
    else list.push({ text: t, bold: isBold })
  }

  const re = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z0-9]+)((?:\s[^>]*?)?)\s*(\/?)>|([^<]+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(src))) {
    if (m[5] !== undefined) { push(decodeEntities(m[5])); continue }
    if (!m[2]) continue
    const closing = m[1] === "/"
    const tag = m[2].toLowerCase()
    const cls = classOf(m[3] ?? "")
    const selfClosing = m[4] === "/" || tag === "br"
    if (!closing) {
      if (tag === "br") {
        if (sign && signCol) signCol.push("")
        else if (cur) push("\n")
        continue
      }
      if (selfClosing) continue
      stack.push({ tag, cls })
      if (tag === "h1" || tag === "h2") { start({ kind: tag, runs: [] }); bold++ }
      else if (tag === "p") start({ kind: cls.includes("muted") ? "muted" : "p", runs: [] })
      else if (tag === "ol") liN = 0
      else if (tag === "li") start({ kind: "li", n: ++liN, runs: [] })
      else if (tag === "tr") start({ kind: "row", label: [], runs: [] })
      else if (tag === "th") { target = "label"; bold++ }
      else if (tag === "td") target = "runs"
      else if (tag === "b" || tag === "strong") bold++
      else if (tag === "div") {
        if (cls.includes("rascunho")) { start({ kind: "banner", runs: [] }); bold++ }
        else if (cls.includes("sign")) { flush(); sign = { kind: "sign", cols: [] } }
        else if (sign && stack.length >= 2 && stack[stack.length - 2]!.cls.includes("sign")) { signCol = [""]; sign.cols.push(signCol) }
        else if (stack.length >= 2 && stack[stack.length - 2]!.cls.includes("cover")) start({ kind: "cover", runs: [] })
      }
      continue
    }
    // fechamento
    let idx = -1
    for (let i = stack.length - 1; i >= 0; i--) if (stack[i]!.tag === tag) { idx = i; break }
    if (idx < 0) continue
    const open = stack[idx]!
    stack.length = idx
    if (tag === "h1" || tag === "h2") { bold = Math.max(0, bold - 1); flush() }
    else if (tag === "p" || tag === "li" || tag === "tr") flush()
    else if (tag === "th") { bold = Math.max(0, bold - 1); target = "runs" }
    else if (tag === "b" || tag === "strong") { bold = Math.max(0, bold - 1); if (inside("div", "cover")) push("\n") }
    else if (tag === "span" && open.cls.includes("rot") && inside("div", "cover")) push("\n")
    else if (tag === "div") {
      if (open.cls.includes("rascunho")) { bold = Math.max(0, bold - 1); flush() }
      else if (open.cls.includes("sign")) { if (sign) blocks.push(sign); sign = null; signCol = null }
      else if (sign && signCol) signCol = null
      else if (cur && (cur as Block).kind === "cover") flush()
    }
  }
  flush()
  if (sign) blocks.push(sign)
  // Normaliza espaços nas bordas das linhas (sem perder quebras explícitas).
  for (const b of blocks) {
    if (b.kind === "sign") { b.cols = b.cols.map((c) => c.map((l) => l.trim()).filter(Boolean)); continue }
    const lists = b.kind === "row" ? [b.label, b.runs] : [b.runs]
    for (const list of lists) {
      if (list[0]) list[0].text = list[0].text.replace(/^\s+/, "")
      const last = list[list.length - 1]
      if (last) last.text = last.text.replace(/\s+$/, "")
      for (const r of list) r.text = r.text.replace(/ *\n */g, "\n")
      for (let i = 1; i < list.length; i++) {
        if (list[i - 1]!.text.endsWith("\n")) list[i]!.text = list[i]!.text.replace(/^ +/, "")
        if (list[i]!.text.startsWith("\n")) list[i - 1]!.text = list[i - 1]!.text.replace(/ +$/, "")
      }
    }
  }
  return { title, blocks }
}

/** Texto plano de um documento (para testes e auditoria). */
export function textoDoDocumento(html: string): string {
  return parseDocumento(html).blocks.map((b) => b.kind === "sign"
    ? b.cols.map((c) => c.join(" ")).join(" | ")
    : b.kind === "row" ? `${b.label.map((r) => r.text).join("")}: ${b.runs.map((r) => r.text).join("")}`
      : b.runs.map((r) => r.text).join("")).join("\n")
}

// ─── Diagramação A4 ──────────────────────────────────────────────────────────────────────────

const A4: [number, number] = [595.28, 841.89]
const MARGEM = 46
const LARG = A4[0] - MARGEM * 2
const ROTULO = 120
const PRETO = rgb(0, 0, 0)
const CINZA = rgb(0.25, 0.25, 0.25)

type Ctx = { pdf: PDFDocument; font: PDFFont; page: PDFPage; y: number; paginas: PDFPage[] }

function novaPagina(c: Ctx) {
  c.page = c.pdf.addPage(A4)
  c.paginas.push(c.page)
  c.y = A4[1] - MARGEM
}

function garantir(c: Ctx, altura: number) {
  if (c.y - altura < MARGEM + 14) novaPagina(c)
}

type Palavra = { text: string; bold: boolean; quebra?: boolean }

function palavras(runs: Run[]): Palavra[] {
  const out: Palavra[] = []
  for (const r of runs) {
    const partes = r.text.split("\n")
    partes.forEach((p, i) => {
      if (i > 0) out.push({ text: "", bold: r.bold, quebra: true })
      for (const w of p.split(/(\s+)/)) if (w) out.push({ text: w, bold: r.bold })
    })
  }
  return out
}

/** Quebra as palavras em linhas que cabem em `largura` (palavra maior que a linha é partida). */
export function quebrarLinhas(runs: Run[], font: PDFFont, size: number, largura: number): Palavra[][] {
  const linhas: Palavra[][] = [[]]
  let w = 0
  const larguraDe = (t: string) => font.widthOfTextAtSize(t, size)
  for (const p of palavras(runs)) {
    if (p.quebra) { linhas.push([]); w = 0; continue }
    const linha = linhas[linhas.length - 1]!
    const espaco = /^\s+$/.test(p.text)
    if (espaco) { if (linha.length) { linha.push({ text: " ", bold: p.bold }); w += larguraDe(" ") } continue }
    let texto = p.text
    let pw = larguraDe(texto)
    if (w + pw > largura && linha.length) {
      while (linha.length && /^\s+$/.test(linha[linha.length - 1]!.text)) linha.pop()
      linhas.push([]); w = 0
    }
    while (pw > largura) {
      let corte = texto.length - 1
      while (corte > 1 && larguraDe(texto.slice(0, corte)) > largura) corte--
      linhas[linhas.length - 1]!.push({ text: texto.slice(0, corte), bold: p.bold })
      linhas.push([]); texto = texto.slice(corte); pw = larguraDe(texto); w = 0
    }
    linhas[linhas.length - 1]!.push({ text: texto, bold: p.bold })
    w += pw
  }
  return linhas.filter((l, i) => l.length || i < linhas.length - 1)
}

function desenharLinha(c: Ctx, linha: Palavra[], x: number, size: number, cor = PRETO) {
  let cx = x
  for (const p of linha) {
    c.page.drawText(p.text, { x: cx, y: c.y, size, font: c.font, color: cor })
    // Fonte única (Noto Sans regular): negrito por sobreposição deslocada.
    if (p.bold && p.text.trim()) c.page.drawText(p.text, { x: cx + Math.max(0.3, size * 0.03), y: c.y, size, font: c.font, color: cor })
    cx += c.font.widthOfTextAtSize(p.text, size)
  }
}

function paragrafo(c: Ctx, runs: Run[], opts: { size: number; x?: number; largura?: number; cor?: ReturnType<typeof rgb>; antes?: number; depois?: number }) {
  const x = opts.x ?? MARGEM
  const largura = opts.largura ?? LARG
  const lh = opts.size * 1.4
  c.y -= opts.antes ?? 0
  for (const linha of quebrarLinhas(runs, c.font, opts.size, largura)) {
    garantir(c, lh)
    c.y -= lh
    desenharLinha(c, linha, x, opts.size, opts.cor)
  }
  c.y -= opts.depois ?? 0
}

function desenharBloco(c: Ctx, b: Block) {
  switch (b.kind) {
    case "h1": return paragrafo(c, b.runs, { size: 15, depois: 4 })
    case "h2": {
      paragrafo(c, b.runs, { size: 11.5, antes: 10 })
      c.y -= 3
      c.page.drawLine({ start: { x: MARGEM, y: c.y }, end: { x: MARGEM + LARG, y: c.y }, thickness: 0.7, color: PRETO })
      c.y -= 3
      return
    }
    case "p": return paragrafo(c, b.runs, { size: 10, antes: 2, depois: 2 })
    case "muted": return paragrafo(c, b.runs, { size: 8.5, cor: CINZA, antes: 2, depois: 2 })
    case "li": {
      const prefixo = `${b.n}.`
      const size = 10
      const linhas = quebrarLinhas(b.runs, c.font, size, LARG - 16)
      linhas.forEach((linha, i) => {
        garantir(c, size * 1.4)
        c.y -= size * 1.4
        if (i === 0) c.page.drawText(prefixo, { x: MARGEM, y: c.y, size, font: c.font, color: PRETO })
        desenharLinha(c, linha, MARGEM + 16, size)
      })
      c.y -= 2
      return
    }
    case "row": {
      const size = 10
      const larguraRotulo = c.font.widthOfTextAtSize(b.label.map((r) => r.text).join(""), size)
      if (larguraRotulo <= ROTULO - 6) {
        const linhasV = quebrarLinhas(b.runs, c.font, size, LARG - ROTULO)
        const linhasR = quebrarLinhas(b.label, c.font, size, ROTULO - 6)
        const n = Math.max(linhasV.length, linhasR.length, 1)
        for (let i = 0; i < n; i++) {
          garantir(c, size * 1.4)
          c.y -= size * 1.4
          if (linhasR[i]) desenharLinha(c, linhasR[i]!, MARGEM, size)
          if (linhasV[i]) desenharLinha(c, linhasV[i]!, MARGEM + ROTULO, size)
        }
      } else {
        paragrafo(c, [...b.label, { text: ": ", bold: true }, ...b.runs], { size })
      }
      c.y -= 2
      return
    }
    case "banner": {
      const size = 10
      const linhas = quebrarLinhas(b.runs, c.font, size, LARG - 16)
      const altura = linhas.length * size * 1.4 + 12
      garantir(c, altura + 6)
      c.page.drawRectangle({ x: MARGEM, y: c.y - altura, width: LARG, height: altura, borderWidth: 1.4, borderColor: PRETO })
      c.y -= 6
      for (const linha of linhas) {
        c.y -= size * 1.4
        const largura = linha.reduce((s, p) => s + c.font.widthOfTextAtSize(p.text, size), 0)
        desenharLinha(c, linha, MARGEM + (LARG - largura) / 2, size)
      }
      c.y -= 12
      return
    }
    case "cover": {
      const size = 10
      const linhas = quebrarLinhas(b.runs, c.font, size, LARG - 16)
      const altura = linhas.length * size * 1.4 + 10
      garantir(c, altura + 6)
      c.page.drawRectangle({ x: MARGEM, y: c.y - altura, width: LARG, height: altura, borderWidth: 0.7, borderColor: PRETO })
      c.y -= 5
      for (const linha of linhas) { c.y -= size * 1.4; desenharLinha(c, linha, MARGEM + 8, size) }
      c.y -= 11
      return
    }
    case "sign": {
      const size = 8.5
      const n = Math.max(1, b.cols.length)
      const gap = 30
      const w = (LARG - gap * (n - 1)) / n
      const altura = 32 + Math.max(...b.cols.map((col) => col.length), 1) * size * 1.4
      garantir(c, altura)
      c.y -= 28
      const topo = c.y
      b.cols.forEach((col, i) => {
        const x = MARGEM + i * (w + gap)
        c.page.drawLine({ start: { x, y: topo }, end: { x: x + w, y: topo }, thickness: 0.7, color: PRETO })
        col.forEach((t, j) => {
          const tw = c.font.widthOfTextAtSize(t, size)
          const texto = tw > w ? t.slice(0, Math.max(1, Math.floor(t.length * w / tw) - 1)) + "…" : t
          c.page.drawText(texto, { x: x + (w - c.font.widthOfTextAtSize(texto, size)) / 2, y: topo - (j + 1) * size * 1.4, size, font: c.font, color: PRETO })
        })
      })
      c.y = topo - Math.max(...b.cols.map((col) => col.length), 1) * size * 1.4 - 4
      return
    }
  }
}

export type DocumentoPdf = { html: string }

/**
 * Gera UM PDF com todos os documentos (cada um começa em página nova). Numeração "Página x de y"
 * por arquivo. `titulo` vai para os metadados — nunca CPF/IMEI (só número da venda).
 */
export async function documentosParaPdf(docs: DocumentoPdf[], opts: { titulo: string; fonte: Uint8Array; criadoEm?: Date }): Promise<Uint8Array> {
  if (!docs.length) throw new Error("Nenhum documento selecionado.")
  const pdf = await PDFDocument.create()
  pdf.registerFontkit(fontkit)
  const font = await pdf.embedFont(opts.fonte, { subset: true })
  pdf.setTitle(opts.titulo)
  pdf.setCreator("OmniGestão Pro")
  pdf.setProducer("OmniGestão / pdf-lib")
  const quando = opts.criadoEm ?? new Date()
  pdf.setCreationDate(quando)
  pdf.setModificationDate(quando)
  const c: Ctx = { pdf, font, page: null as unknown as PDFPage, y: 0, paginas: [] }
  for (const d of docs) {
    novaPagina(c)
    for (const b of parseDocumento(d.html).blocks) desenharBloco(c, b)
  }
  const total = c.paginas.length
  c.paginas.forEach((p, i) => {
    const t = `Página ${i + 1} de ${total}`
    p.drawText(t, { x: A4[0] - MARGEM - font.widthOfTextAtSize(t, 7.5), y: MARGEM - 18, size: 7.5, font, color: CINZA })
  })
  return pdf.save({ useObjectStreams: false })
}
