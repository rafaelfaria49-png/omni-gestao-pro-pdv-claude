import { prisma } from "@/lib/prisma";
import { requireEnterpriseWith } from "@/lib/auth/guard-enterprise";
import type { NovaOSDraftV3 } from "./nova-os-model";
import { validarPrazoGarantiaServicoV3 } from "./garantia-servicos-model";
import { GARANTIA_NAO_DEFINIDA_ID, exigeJustificativaGarantiaV3, padraoGarantiaServicoV3 } from "./garantia-padrao-model";

/**
 * Regra canônica da garantia na abertura (mesma do cliente — `padraoGarantiaServicoV3`):
 * piso legal 90/30 dias, prazo contratual maior preservado, 0 dias no cadastro NÃO é
 * renúncia, sem classificação ⇒ "a definir" (nada presumido). O cadastro da loja é só lido.
 * Reduções abaixo do piso legal e divergências do cadastro exigem motivo + permissão (auditado).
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
    if (!cat && !it.garantiaModeloId && typeof it.garantiaDias === "number" && it.garantiaDias > 0) return it;
    const padrao = padraoGarantiaServicoV3(cat ? { descricao: cat.name, prazoCatalogoDias: cat.warrantyDays } : { descricao: it.descricao });
    // Sem modelo informado ⇒ padrão canônico (nunca "0 dias" implícito como sem garantia).
    const modeloId = it.garantiaModeloId || padrao.modeloId;
    const prazoDias = modeloId === GARANTIA_NAO_DEFINIDA_ID ? 0 : validarPrazoGarantiaServicoV3(modeloId, it.garantiaModeloId ? it.garantiaDias : padrao.prazoDias);
    if (exigeJustificativaGarantiaV3(padrao, { modeloId, prazoDias }, { doCatalogo: !!cat })) {
      exigePermissao = true;
      if (!it.garantiaMotivo?.trim()) throw new Error(`Informe o motivo obrigatório da alteração da garantia de "${it.descricao}".`);
      auditoria.push({ linhaAberturaId: it.id, antes: { modeloId: padrao.modeloId, prazoDias: padrao.prazoDias }, depois: { modeloId, prazoDias }, operadorId: ator.id, operador: ator.nome, instante: new Date().toISOString(), origem: "abertura", motivo: it.garantiaMotivo.trim() });
    }
    return { ...it, garantiaModeloId: modeloId, garantiaDias: prazoDias, ...(cat?.terms ? { garantiaTermo: cat.terms } : {}) };
  });
  if (exigePermissao) {
    const guard = await requireEnterpriseWith(storeId, (p) => p.operacoes.garantia, "Sem permissão para alterar o padrão da garantia na abertura.");
    if (!guard.ok) throw new Error(guard.error);
  }
  return { draft: { ...draft, itens }, auditoria };
}
