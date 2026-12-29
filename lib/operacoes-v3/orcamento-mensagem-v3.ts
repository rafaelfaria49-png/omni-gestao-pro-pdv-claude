// ============================================================================
// Operações V3 — GOAL OMNI-ORCAMENTO-RAPIDO-UX-CORRECAO-002
// Mensagem WhatsApp client-safe do Orçamento Rápido (SERVIÇO → OPÇÕES).
// ----------------------------------------------------------------------------
// • Módulo PURO: consome EXCLUSIVAMENTE `OrcamentoClienteViewV4` (client-safe).
//   Zero acesso a dados internos, de compra ou de credenciais.
// • Nunca exibe opções sem nome/vazias (`*Opção*` nunca aparece).
// • 1 grupo + serviços fixos: mostra cada opção com seu preço e as combinações
//   finais claras (ex.: `Incell + Troca de bateria: R$ 550,00`).
// • 2+ grupos com alternativas: identifica cada grupo pelo nome do serviço com
//   o preço da própria opção (NUNCA apresenta subtotal condicional enganoso
//   como total definitivo) e mostra a faixa combinada ao final.
// ============================================================================

import type { OrcamentoClienteViewV4 } from "@/lib/operacoes-v4/orcamento-cliente-view";

function formatBRL(v: number): string {
  return new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
    Number.isFinite(v) ? Math.max(0, v) : 0,
  );
}

function formatDataBR(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("pt-BR");
}

function limparTexto(raw: string | undefined): string {
  return (raw ?? "").trim();
}

export function montarMensagemOrcamentoDiretoV3(view: OrcamentoClienteViewV4): string {
  const linhas: string[] = [];
  linhas.push(`Olá! Aqui é da *${view.loja.nome}* 👋`);
  linhas.push(`Segue o orçamento para *${view.cliente.nome || "você"}*:`);
  linhas.push("");

  const aparelho = [view.aparelho.marca, view.aparelho.modelo].filter(Boolean).join(" ");
  if (aparelho) linhas.push(`📱 Aparelho: *${aparelho}*`);
  if (view.defeitoRelatado) linhas.push(`🔧 Defeito relatado: ${view.defeitoRelatado}`);
  linhas.push("");

  const itensCobrados = view.itensFixosVisiveis.filter((i) => !i.cortesia && limparTexto(i.descricao));
  const itensCortesia = view.itensFixosVisiveis.filter((i) => i.cortesia && limparTexto(i.descricao));

  // Filtra grupos/opções incompletos defensivamente (nunca imprime "*Opção*" vazia).
  const gruposValidos = view.grupos
    .map((g) => ({
      rotulo: limparTexto(g.rotulo),
      variantes: g.variantes.filter((v) => {
        const nome = limparTexto(v.rotulo);
        return Boolean(nome) && nome !== "Opção";
      }),
    }))
    .filter((g) => g.rotulo && g.variantes.length > 0);

  if (gruposValidos.length === 0) {
    if (itensCobrados.length > 0) {
      linhas.push("*Serviços:*");
      for (const it of itensCobrados) {
        const qtd = it.quantidade > 1 ? ` (${it.quantidade}×)` : "";
        linhas.push(`• ${it.descricao}${qtd} — R$ ${formatBRL(it.valorCliente)}`);
        const meta: string[] = [];
        if (it.garantiaRotulo) meta.push(`Garantia: ${it.garantiaRotulo}`);
        else if (typeof it.garantiaDias === "number") meta.push(`Garantia: ${it.garantiaDias} dias`);
        if (it.prazoTexto) meta.push(`Prazo: ${it.prazoTexto}`);
        if (meta.length > 0) linhas.push(`  ${meta.join(" · ")}`);
      }
      linhas.push("");
    }
    if (itensCortesia.length > 0) {
      linhas.push("🎁 *Cortesia — Grátis:*");
      for (const it of itensCortesia) linhas.push(`• ${it.descricao}`);
      linhas.push("");
    }
    if (typeof view.totais.desconto === "number" && view.totais.desconto > 0) {
      linhas.push(`Desconto: - R$ ${formatBRL(view.totais.desconto)}`);
    }
    if (typeof view.totais.exato === "number") {
      linhas.push(`*Total: R$ ${formatBRL(view.totais.exato)}*`);
    } else if (view.totais.faixa) {
      linhas.push(`*Total: de R$ ${formatBRL(view.totais.faixa.min)} a R$ ${formatBRL(view.totais.faixa.max)}*`);
    }
  } else {
    const multiGrupos = gruposValidos.length > 1;
    const temDesconto = typeof view.totais.desconto === "number" && view.totais.desconto > 0;

    for (const grupo of gruposValidos) {
      linhas.push(`*${grupo.rotulo}* (escolha 1 opção):`);
      grupo.variantes.forEach((v, i) => {
        const badge = v.badge ? ` ⭐ ${v.badge}` : "";
        const marcaSelecionada = v.selecionada ? " ✅" : "";
        linhas.push(`${i + 1}) *${v.rotulo}*${badge}${marcaSelecionada} — R$ ${formatBRL(v.valorVariante)}`);
        if (v.descricaoCurta) linhas.push(`   ${v.descricaoCurta}`);
        const meta: string[] = [];
        if (v.garantiaRotulo) meta.push(`Garantia: ${v.garantiaRotulo}`);
        else if (typeof v.garantiaDias === "number") meta.push(`Garantia: ${v.garantiaDias} dias`);
        if (v.prazoTexto) meta.push(`Prazo: ${v.prazoTexto}`);
        if (meta.length > 0) linhas.push(`   ${meta.join(" · ")}`);
      });
      linhas.push("");
    }

    if (itensCobrados.length > 0) {
      linhas.push("*Serviços incluídos:*");
      for (const it of itensCobrados) {
        const qtd = it.quantidade > 1 ? ` (${it.quantidade}×)` : "";
        linhas.push(`• ${it.descricao}${qtd} — R$ ${formatBRL(it.valorCliente)}`);
        const meta: string[] = [];
        if (it.garantiaRotulo) meta.push(`Garantia: ${it.garantiaRotulo}`);
        else if (typeof it.garantiaDias === "number") meta.push(`Garantia: ${it.garantiaDias} dias`);
        if (it.prazoTexto) meta.push(`Prazo: ${it.prazoTexto}`);
        if (meta.length > 0) linhas.push(`  ${meta.join(" · ")}`);
      }
      linhas.push("");
    }

    if (itensCortesia.length > 0) {
      linhas.push("🎁 *Cortesia — Grátis:*");
      for (const it of itensCortesia) linhas.push(`• ${it.descricao}`);
      linhas.push("");
    }

    if (temDesconto) {
      linhas.push(`Desconto: - R$ ${formatBRL(view.totais.desconto!)}`);
      linhas.push("");
    }

    // 1 grupo + itens fixos (ou desconto): mostra claramente as combinações com totais definitivos.
    if (!multiGrupos && (itensCobrados.length > 0 || temDesconto)) {
      const unicoGrupo = gruposValidos[0]!;
      const nomesFixos = itensCobrados.map((i) => i.descricao);
      linhas.push("*Totais combinados:*");
      for (const v of unicoGrupo.variantes) {
        const combo = nomesFixos.length > 0 ? `${v.rotulo} + ${nomesFixos.join(" + ")}` : v.rotulo;
        const marca = v.selecionada ? " ✅" : "";
        linhas.push(`• ${combo}${marca}: *R$ ${formatBRL(v.totalComOpcao)}*`);
      }
      linhas.push("");
    }

    if (typeof view.totais.exato === "number") {
      linhas.push(`*Total escolhido: R$ ${formatBRL(view.totais.exato)}*`);
    } else if (view.totais.faixa) {
      const rotuloFaixa = multiGrupos ? "Investimento estimado" : "Investimento";
      linhas.push(`*${rotuloFaixa}: de R$ ${formatBRL(view.totais.faixa.min)} a R$ ${formatBRL(view.totais.faixa.max)}*`);
    }

    linhas.push(multiGrupos ? "Responda informando a opção escolhida em cada serviço." : "Responda com o *número* da opção escolhida.");
    linhas.push("");
  }

  if (view.validade.validoAte) {
    linhas.push(`⏳ Válido até ${view.validade.validoAteTexto || formatDataBR(view.validade.validoAte)}`);
  } else if (view.validade.politicaTexto) {
    linhas.push(`⏳ ${view.validade.politicaTexto}`);
  }

  if (view.observacoesAoCliente) {
    linhas.push("");
    linhas.push(view.observacoesAoCliente);
  }

  return linhas
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
