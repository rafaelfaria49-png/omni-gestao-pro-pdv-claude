// ============================================================================
// Operações V3 — GOAL OMNI-OPERACOES-ORCAMENTO-RAPIDO-PREMIUM-001
// Gerador de PDF profissional (A4) do orçamento para o cliente.
// ----------------------------------------------------------------------------
// • Usa `pdf-lib` (já instalado) — zero escrita em disco, retorna Uint8Array.
// • Consome EXCLUSIVAMENTE `OrcamentoClienteViewV4` (client-safe): custo,
//   lucro, margem, observação interna, senha e PIN nunca existem aqui.
// • Sanitiza texto para WinAnsi antes de desenhar com StandardFonts.Helvetica,
//   evitando exceções em emojis ou símbolos fora de Latin-1.
// ============================================================================

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { OrcamentoClienteViewV4 } from "@/lib/operacoes-v4/orcamento-cliente-view";

const PAGE_W = 595.28; // A4 pt
const PAGE_H = 841.89;
const MARGIN = 42;
const CONTENT_W = PAGE_W - MARGIN * 2;

const C_INK = rgb(0.08, 0.1, 0.14);
const C_BODY = rgb(0.22, 0.25, 0.31);
const C_MUTED = rgb(0.42, 0.46, 0.53);
const C_LINE = rgb(0.86, 0.88, 0.91);
const C_SURFACE = rgb(0.965, 0.972, 0.985);
const C_ACCENT = rgb(0.11, 0.31, 0.85);
const C_ACCENT_BG = rgb(0.93, 0.955, 1);
const C_WARN_BG = rgb(1, 0.96, 0.88);
const C_WARN_FG = rgb(0.6, 0.33, 0.03);
const C_OK_BG = rgb(0.91, 0.98, 0.94);
const C_OK_FG = rgb(0.07, 0.45, 0.25);

/** Remove emojis/caracteres fora do repertório WinAnsi preservando acentuação pt-BR. */
export function sanitizarTextoPdfV3(raw: string | undefined | null): string {
  const s = typeof raw === "string" ? raw : "";
  return s
    .replace(/\u2014|\u2013/g, "-")
    .replace(/\u2022/g, "-")
    .replace(/\u00d7/g, "x")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u2026/g, "...")
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function formatBRL(v: number): string {
  const n = Number.isFinite(v) ? Math.max(0, v) : 0;
  return `R$ ${new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)}`;
}

function quebrarLinhas(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const limpo = sanitizarTextoPdfV3(text);
  if (!limpo) return [];
  const words = limpo.split(" ");
  const lines: string[] = [];
  let atual = "";
  for (const w of words) {
    const candidato = atual ? `${atual} ${w}` : w;
    if (font.widthOfTextAtSize(candidato, size) <= maxWidth) {
      atual = candidato;
    } else {
      if (atual) lines.push(atual);
      atual = w;
    }
  }
  if (atual) lines.push(atual);
  return lines;
}

export async function gerarPdfOrcamentoV3(view: OrcamentoClienteViewV4): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(sanitizarTextoPdfV3(`Orcamento ${view.osNumero} - ${view.loja.nome}`));
  doc.setAuthor(sanitizarTextoPdfV3(view.loja.nome));

  const font = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

  let page: PDFPage = doc.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - MARGIN;

  const ensureSpace = (needed: number) => {
    if (y - needed < MARGIN + 34) {
      page = doc.addPage([PAGE_W, PAGE_H]);
      y = PAGE_H - MARGIN;
    }
  };

  const drawText = (text: string, x: number, yPos: number, size: number, f: PDFFont, color = C_INK) => {
    const safe = sanitizarTextoPdfV3(text);
    if (!safe) return;
    page.drawText(safe, { x, y: yPos, size, font: f, color });
  };

  const drawRight = (text: string, rightX: number, yPos: number, size: number, f: PDFFont, color = C_INK) => {
    const safe = sanitizarTextoPdfV3(text);
    if (!safe) return;
    const w = f.widthOfTextAtSize(safe, size);
    page.drawText(safe, { x: rightX - w, y: yPos, size, font: f, color });
  };

  const sectionHeader = (title: string) => {
    ensureSpace(28);
    drawText(title.toUpperCase(), MARGIN, y, 8.5, fontBold, C_MUTED);
    y -= 5;
    page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_W - MARGIN, y }, thickness: 0.8, color: C_LINE });
    y -= 13;
  };

  // ── Cabeçalho ──────────────────────────────────────────────────────────────
  page.drawRectangle({ x: MARGIN, y: y - 4, width: CONTENT_W, height: 3, color: C_ACCENT });
  y -= 20;

  drawText(view.loja.nome || "Assistencia Tecnica", MARGIN, y, 16, fontBold, C_INK);
  drawRight("ORCAMENTO", PAGE_W - MARGIN, y + 3, 9, fontBold, C_ACCENT);
  y -= 14;

  const metaLoja: string[] = [];
  if (view.loja.documento) metaLoja.push(`CNPJ: ${view.loja.documento}`);
  if (view.loja.contato) metaLoja.push(view.loja.contato);
  drawText(metaLoja.join("  |  ") || "Proposta comercial", MARGIN, y, 9, font, C_MUTED);
  drawRight(view.osNumero || "-", PAGE_W - MARGIN, y, 13, fontBold, C_INK);
  y -= 12;

  const datasInfo: string[] = [];
  if (view.dataPropostaTexto) datasInfo.push(`Data: ${view.dataPropostaTexto}`);
  if (view.validade.validoAteTexto) datasInfo.push(`Valido ate: ${view.validade.validoAteTexto}`);
  if (datasInfo.length > 0) {
    drawRight(datasInfo.join("  |  "), PAGE_W - MARGIN, y, 8.5, font, view.validade.vencida ? C_WARN_FG : C_MUTED);
  }
  y -= 16;

  // ── Cards Cliente e Aparelho ───────────────────────────────────────────────
  const cardGap = 12;
  const cardW = (CONTENT_W - cardGap) / 2;
  const defeitoLinhas = view.defeitoRelatado ? quebrarLinhas(`Relato: ${view.defeitoRelatado}`, font, 9, cardW - 20) : [];
  const cardH = Math.max(52, 34 + defeitoLinhas.length * 11 + 8);
  ensureSpace(cardH + 14);

  // Cliente
  page.drawRectangle({ x: MARGIN, y: y - cardH, width: cardW, height: cardH, color: C_SURFACE, borderColor: C_LINE, borderWidth: 0.7 });
  drawText("CLIENTE", MARGIN + 10, y - 14, 7.5, fontBold, C_MUTED);
  drawText(view.cliente.nome || "Cliente", MARGIN + 10, y - 28, 10.5, fontBold, C_INK);

  // Aparelho
  const apX = MARGIN + cardW + cardGap;
  page.drawRectangle({ x: apX, y: y - cardH, width: cardW, height: cardH, color: C_SURFACE, borderColor: C_LINE, borderWidth: 0.7 });
  drawText("APARELHO", apX + 10, y - 14, 7.5, fontBold, C_MUTED);
  const aparelho = [view.aparelho.marca, view.aparelho.modelo].filter(Boolean).join(" ") || "Nao informado";
  drawText(aparelho, apX + 10, y - 28, 10.5, fontBold, C_INK);
  defeitoLinhas.slice(0, 3).forEach((ln, idx) => {
    drawText(ln, apX + 10, y - 41 - idx * 11, 8.5, font, C_BODY);
  });

  y -= cardH + 20;

  // ── Itens complementares ───────────────────────────────────────────────────
  const itensCobrados = view.itensFixosVisiveis.filter((i) => !i.cortesia);
  const itensCortesia = view.itensFixosVisiveis.filter((i) => i.cortesia);

  if (itensCobrados.length > 0) {
    sectionHeader(view.grupos.length > 0 ? "Itens incluidos em qualquer opcao" : "Servicos e pecas");

    // Cabeçalho da tabela
    drawText("DESCRICAO", MARGIN, y, 7.5, fontBold, C_MUTED);
    drawRight("QTD", PAGE_W - MARGIN - 96, y, 7.5, fontBold, C_MUTED);
    drawRight("VALOR", PAGE_W - MARGIN, y, 7.5, fontBold, C_MUTED);
    y -= 6;
    page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_W - MARGIN, y }, thickness: 0.5, color: C_LINE });
    y -= 13;

    for (const it of itensCobrados) {
      const subParts: string[] = [];
      if (it.garantiaRotulo) subParts.push(`Garantia: ${it.garantiaRotulo}`);
      else if (typeof it.garantiaDias === "number") subParts.push(`Garantia: ${it.garantiaDias} dias`);
      if (it.prazoTexto) subParts.push(`Prazo: ${it.prazoTexto}`);

      const descLinhas = quebrarLinhas(it.descricao, fontBold, 10, CONTENT_W - 140);
      const rowH = descLinhas.length * 12 + (subParts.length ? 12 : 4) + 6;
      ensureSpace(rowH);

      descLinhas.forEach((ln, idx) => {
        drawText(ln, MARGIN, y - idx * 12, 10, fontBold, C_INK);
      });
      drawRight(`${it.quantidade}x`, PAGE_W - MARGIN - 96, y, 9.5, font, C_BODY);
      drawRight(formatBRL(it.valorCliente), PAGE_W - MARGIN, y, 10, fontBold, C_INK);
      y -= descLinhas.length * 12;

      if (subParts.length > 0) {
        drawText(subParts.join("  |  "), MARGIN, y, 8.2, font, C_MUTED);
        y -= 11;
      } else {
        y -= 3;
      }
      page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_W - MARGIN, y }, thickness: 0.4, color: C_LINE });
      y -= 11;
    }
    y -= 6;
  }

  // ── Cortesia / Brinde ──────────────────────────────────────────────────────
  if (itensCortesia.length > 0) {
    const h = 24 + itensCortesia.length * 13;
    ensureSpace(h + 10);
    page.drawRectangle({ x: MARGIN, y: y - h, width: CONTENT_W, height: h, color: C_OK_BG, borderColor: rgb(0.75, 0.9, 0.8), borderWidth: 0.6 });
    drawText("CORTESIA - SEM CUSTO ADICIONAL", MARGIN + 10, y - 13, 8, fontBold, C_OK_FG);
    itensCortesia.forEach((it, idx) => {
      drawText(`- ${it.descricao}`, MARGIN + 10, y - 26 - idx * 13, 9.5, font, C_INK);
    });
    y -= h + 14;
  }

  // ── Grupos de escolha (alternativas não somadas entre si) ──────────────────
  const gruposValidos = view.grupos
    .map((g) => ({
      rotulo: g.rotulo.trim(),
      variantes: g.variantes.filter((v) => v.rotulo.trim() && v.rotulo.trim() !== "Opção"),
    }))
    .filter((g) => g.rotulo && g.variantes.length > 0);
  const multiGrupos = gruposValidos.length > 1;
  const temItensFixosCobrados = itensCobrados.length > 0;

  for (const grupo of gruposValidos) {
    sectionHeader(`${grupo.rotulo} (escolha 1 opcao)`);

    for (let i = 0; i < grupo.variantes.length; i += 1) {
      const v = grupo.variantes[i]!;
      const desc = v.descricaoCurta ? quebrarLinhas(v.descricaoCurta, font, 8.6, CONTENT_W - 165) : [];
      const meta: string[] = [];
      if (v.garantiaRotulo) meta.push(`Garantia: ${v.garantiaRotulo}`);
      else if (typeof v.garantiaDias === "number") meta.push(`Garantia: ${v.garantiaDias} dias`);
      if (v.prazoTexto) meta.push(`Prazo: ${v.prazoTexto}`);

      const boxH = 26 + desc.length * 10.5 + (meta.length ? 12 : 0) + 8;
      ensureSpace(boxH + 8);

      page.drawRectangle({
        x: MARGIN,
        y: y - boxH,
        width: CONTENT_W,
        height: boxH,
        color: v.selecionada ? C_ACCENT_BG : C_SURFACE,
        borderColor: v.selecionada ? C_ACCENT : C_LINE,
        borderWidth: v.selecionada ? 1.2 : 0.7,
      });

      const badgeLabel = v.selecionada ? "[ESCOLHIDA]" : v.badge ? `[${v.badge.toUpperCase()}]` : "";
      drawText(`${i + 1}) ${v.rotulo}${badgeLabel ? `  ${badgeLabel}` : ""}`, MARGIN + 10, y - 16, 10, fontBold, C_INK);
      drawRight(formatBRL(v.valorVariante), PAGE_W - MARGIN - 10, y - 16, 11, fontBold, v.selecionada ? C_ACCENT : C_INK);
      const subValor = !multiGrupos && temItensFixosCobrados
        ? `Total combinado: ${formatBRL(v.totalComOpcao)}`
        : multiGrupos
          ? "Valor desta opcao"
          : "Valor final";
      drawRight(subValor, PAGE_W - MARGIN - 10, y - 27, 7.2, font, C_MUTED);

      let innerY = y - 28;
      for (const ln of desc) {
        drawText(ln, MARGIN + 10, innerY, 8.6, font, C_BODY);
        innerY -= 10.5;
      }
      if (meta.length > 0) {
        drawText(meta.join("  |  "), MARGIN + 10, innerY, 8.2, font, C_MUTED);
      }

      y -= boxH + 7;
    }

    y -= 6;
  }

  // ── Totais ─────────────────────────────────────────────────────────────────
  const temDesconto = typeof view.totais.desconto === "number" && view.totais.desconto > 0;
  const totalBoxH = temDesconto ? 58 : view.totais.faixa ? 52 : 40;
  ensureSpace(totalBoxH + 18);

  page.drawRectangle({ x: MARGIN, y: y - totalBoxH, width: CONTENT_W, height: totalBoxH, color: C_ACCENT_BG, borderColor: C_ACCENT, borderWidth: 0.9 });
  let ty = y - 16;
  if (temDesconto) {
    drawText("Desconto aplicado", MARGIN + 12, ty, 9, font, C_BODY);
    drawRight(`- ${formatBRL(view.totais.desconto!)}`, PAGE_W - MARGIN - 12, ty, 9.5, fontBold, C_BODY);
    ty -= 18;
  }
  if (typeof view.totais.exato === "number") {
    drawText("TOTAL DO ORCAMENTO", MARGIN + 12, ty, 10.5, fontBold, C_ACCENT);
    drawRight(formatBRL(view.totais.exato), PAGE_W - MARGIN - 12, ty, 15, fontBold, C_INK);
  } else if (view.totais.faixa) {
    drawText("INVESTIMENTO ESTIMADO", MARGIN + 12, ty, 10, fontBold, C_ACCENT);
    drawRight(`De ${formatBRL(view.totais.faixa.min)} a ${formatBRL(view.totais.faixa.max)}`, PAGE_W - MARGIN - 12, ty, 13.5, fontBold, C_INK);
    drawText("O valor final depende da opcao escolhida em cada grupo acima (alternativas nao somam entre si).", MARGIN + 12, ty - 14, 7.8, font, C_MUTED);
  }
  y -= totalBoxH + 16;

  // ── Validade e observações ─────────────────────────────────────────────────
  const validadeTexto = view.validade.validoAte
    ? `Valido ate ${view.validade.validoAteTexto || view.validade.validoAte}${view.validade.vencida ? " (vencido)" : ""}.`
    : view.validade.politicaTexto || "";
  if (validadeTexto) {
    ensureSpace(26);
    page.drawRectangle({
      x: MARGIN,
      y: y - 22,
      width: CONTENT_W,
      height: 22,
      color: view.validade.vencida ? C_WARN_BG : C_SURFACE,
      borderColor: C_LINE,
      borderWidth: 0.6,
    });
    drawText(validadeTexto, MARGIN + 10, y - 14, 9, fontBold, view.validade.vencida ? C_WARN_FG : C_BODY);
    y -= 32;
  }

  if (view.observacoesAoCliente) {
    const obsLinhas = quebrarLinhas(view.observacoesAoCliente, font, 9, CONTENT_W - 10);
    if (obsLinhas.length > 0) {
      sectionHeader("Observacoes ao cliente");
      for (const ln of obsLinhas) {
        ensureSpace(13);
        drawText(ln, MARGIN, y, 9, font, C_BODY);
        y -= 12;
      }
      y -= 8;
    }
  }

  // ── Rodapé em todas as páginas ─────────────────────────────────────────────
  const pages = doc.getPages();
  pages.forEach((p, idx) => {
    const footerY = 24;
    p.drawLine({ start: { x: MARGIN, y: footerY + 10 }, end: { x: PAGE_W - MARGIN, y: footerY + 10 }, thickness: 0.4, color: C_LINE });
    const leftText = sanitizarTextoPdfV3(`${view.loja.nome} - Proposta comercial ${view.osNumero}`);
    const rightText = `Pagina ${idx + 1} de ${pages.length}`;
    p.drawText(leftText, { x: MARGIN, y: footerY, size: 7.5, font, color: C_MUTED });
    const rw = font.widthOfTextAtSize(rightText, 7.5);
    p.drawText(rightText, { x: PAGE_W - MARGIN - rw, y: footerY, size: 7.5, font, color: C_MUTED });
  });

  return doc.save();
}
