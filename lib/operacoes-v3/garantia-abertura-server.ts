import { prisma } from "@/lib/prisma";
import { requireEnterpriseWith } from "@/lib/operacoes-v3/guard-os-comercial";
import type { NovaOSDraftV3 } from "./nova-os-model";
import { validarPrazoGarantiaServicoV3 } from "./garantia-servicos-model";
import {
  GARANTIA_NAO_DEFINIDA_ID,
  erroGarantiaLegalServicoV3,
  exigeJustificativaGarantiaV3,
  naturezaEfetivaGarantiaV3,
  naturezaReparoValidaV3,
  padraoGarantiaServicoV3,
} from "./garantia-padrao-model";

/**
 * Regra canônica da garantia na abertura (mesma do cliente — `padraoGarantiaServicoV3`):
 * piso legal 90/30 dias, prazo contratual maior preservado, 0 dias no cadastro NÃO é
 * renúncia, natureza desconhecida ⇒ "a definir" (nada presumido). O cadastro da loja é só lido.
 * A garantia LEGAL é irredutível: abaixo do piso é recusado ANTES de qualquer motivo/permissão.
 * Divergências do cadastro acima do legal exigem motivo + permissão (auditado).
 */
export async function prepararGarantiasAberturaV3(storeId: string, draft: NovaOSDraftV3, ator: { id: string; nome: string }) {
  const ids = [...new Set(draft.itens.flatMap((i) => i.categoria === "servico" && i.catalogoServicoId ? [i.catalogoServicoId] : []))];
  const catalogo = ids.length ? await prisma.servico.findMany({ where: { storeId, id: { in: ids } }, select: { id: true, name: true, warrantyDays: true, terms: true } }) : [];
  const auditoria: Record<string, unknown>[] = [];
  let exigePermissao = false;
  const itens = draft.itens.map((it) => {
    if (it.categoria !== "servico") return it;
    const cat = catalogo.find((c) => c.id === it.catalogoServicoId);
    if (it.catalogoServicoId && !cat) throw new Error("Serviço do catálogo não encontrado nesta loja. Selecione novamente.");
    // Caller legado sem modelo, com prazo estruturado explícito: preservado como antes.
    if (!cat && !it.garantiaModeloId && typeof it.garantiaDias === "number" && it.garantiaDias > 0) {
      // ...mas um reparo físico (natureza derivada) nunca fica abaixo do piso legal.
      if (naturezaEfetivaGarantiaV3({ descricoes: [it.descricao] }) === "duravel" && it.garantiaDias < 90) {
        throw new Error(`"${(it.descricao ?? "").trim() || "serviço"}": garantia abaixo do prazo legal de 90 dias (reparo durável). Permissão, PIN ou justificativa não reduzem a garantia legal.`);
      }
      return it;
    }
    const declarada = naturezaReparoValidaV3(it.garantiaNatureza);
    const descricoes = cat ? [cat.name, it.descricao] : [it.descricao];
    const padrao = padraoGarantiaServicoV3(cat
      ? { descricao: cat.name, prazoCatalogoDias: cat.warrantyDays, natureza: declarada, descricoesExtras: [it.descricao] }
      : { descricao: it.descricao, natureza: declarada });
    // Sem modelo informado ⇒ padrão canônico (nunca "0 dias" implícito como sem garantia).
    const modeloId = it.garantiaModeloId || padrao.modeloId;
    const prazoDias = modeloId === GARANTIA_NAO_DEFINIDA_ID ? 0 : validarPrazoGarantiaServicoV3(modeloId, it.garantiaModeloId ? it.garantiaDias : padrao.prazoDias);
    // Irredutível: nenhum motivo, permissão ou PIN autoriza ficar abaixo do piso legal.
    const erroLegal = erroGarantiaLegalServicoV3({ descricoes, modeloId, prazoDias, natureza: declarada });
    if (erroLegal) throw new Error(erroLegal);
    const natureza = naturezaEfetivaGarantiaV3({ descricoes, modeloId, declarada });
    if (exigeJustificativaGarantiaV3(padrao, { modeloId, prazoDias }, { doCatalogo: !!cat })) {
      exigePermissao = true;
      if (!it.garantiaMotivo?.trim()) throw new Error(`Informe o motivo obrigatório da alteração da garantia de "${it.descricao}".`);
      auditoria.push({ linhaAberturaId: it.id, antes: { modeloId: padrao.modeloId, prazoDias: padrao.prazoDias }, depois: { modeloId, prazoDias }, operadorId: ator.id, operador: ator.nome, instante: new Date().toISOString(), origem: "abertura", motivo: it.garantiaMotivo.trim() });
    }
    const { garantiaNatureza: _declarada, ...resto } = it;
    return { ...resto, garantiaModeloId: modeloId, garantiaDias: prazoDias, ...(natureza ? { garantiaNatureza: natureza } : {}), ...(cat?.terms ? { garantiaTermo: cat.terms } : {}) };
  });
  if (exigePermissao) {
    const guard = await requireEnterpriseWith(storeId, (p) => p.operacoes.garantia, "Sem permissão para alterar o padrão da garantia na abertura.");
    if (!guard.ok) throw new Error(guard.error);
  }
  return { draft: { ...draft, itens }, auditoria };
}
