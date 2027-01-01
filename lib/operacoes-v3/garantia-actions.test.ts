import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ findFirst: vi.fn(), update: vi.fn() }));
vi.mock("@/lib/prisma", () => {
  const prismaTx: Record<string, unknown> = { ordemServico: db };
  prismaTx.$transaction = async (fn: (tx: unknown) => unknown) => fn(prismaTx);
  prismaTx.$queryRaw = async () => [{ id: "os-travada" }];
  return { prisma: prismaTx };
});
vi.mock("@/auth", () => ({ auth: vi.fn(async () => ({ user: { id: "qa-002", name: "Operador QA" } })) }));
vi.mock("@/lib/auth/guard-enterprise", () => ({ requireEnterpriseWith: vi.fn(async () => ({ ok: true })) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("./event-publisher", () => ({ emitirEventoOperacaoV3: vi.fn() }));

import { salvarGarantiaOSV3 } from "./garantia-actions";
import { assinaturaGarantiasServicosV3 } from "./garantia-servicos-model";

beforeEach(() => {
  db.findFirst.mockReset();
  db.update.mockReset();
  db.findFirst.mockResolvedValue({
    id: "os-002",
    payload: { id: "os-002", codigo: "OS-002", aberturaV3: { origem: "balcao" }, timeline: [] },
  });
  db.update.mockResolvedValue({});
});

describe("salvarGarantiaOSV3 — persistência normalizada no servidor", () => {
  it.each([
    ["tela", undefined, 90],
    ["tela", 120, 120],
    ["personalizado", 365, 365],
  ])("%s + %s persiste prazo %i na OS da loja selecionada", async (modeloId, entrada, esperado) => {
    const salvo = await salvarGarantiaOSV3("loja-qa", "os-002", { modeloId, prazoDias: entrada, motivo: "Extensão sintética autorizada" });
    // Releitura do payload MAIS RECENTE sob a trava, sempre escopada pela loja.
    expect(db.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "os-002", storeId: "loja-qa" } }));
    const update = db.update.mock.calls[0]?.[0];
    expect(update?.where).toEqual({ id: "os-002" });
    expect(update?.data.payload.aberturaV3.garantiaPrevista).toMatchObject({ modelo: modeloId, prazoDias: esperado });
    expect(update?.data.payload.aberturaV3.origem).toBe("balcao");
    expect(update?.data.payload.timeline).toHaveLength(1);
    expect((salvo as unknown as { aberturaV3: { garantiaPrevista: { prazoDias: number } } }).aberturaV3.garantiaPrevista.prazoDias).toBe(esperado);
  });

  // POLISH-001 FINAL-CI: garantia legal irredutível — nem permissão nem motivo a eliminam ou reduzem.
  it.each([
    ["sem_garantia", 90],
    ["oxidacao", 90],
    ["tela", 45],
    ["software", 30],
  ])("recusa %s + %s abaixo do prazo legal mesmo com permissão e motivo, sem gravar", async (modeloId, entrada) => {
    await expect(salvarGarantiaOSV3("loja-qa", "os-002", { modeloId, prazoDias: entrada, motivo: "Redução sintética" })).rejects.toThrow(/prazo legal|natureza do serviço/);
    expect(db.update).not.toHaveBeenCalled();
  });

  it("software com natureza 'não durável' DECLARADA aceita o legal de 30 dias", async () => {
    await salvarGarantiaOSV3("loja-qa", "os-002", { modeloId: "software", prazoDias: 30, natureza: "nao_duravel", motivo: "Confirmação" });
    expect(db.update.mock.calls[0]?.[0]?.data.payload.aberturaV3.garantiasServicosV3[0]).toMatchObject({ modeloId: "software", prazoDias: 30, natureza: "nao_duravel" });
  });

  it("natureza DURÁVEL já gravada não é rebaixada por nova declaração; 'a definir' não abre brecha", async () => {
    const cobertura = (c: Record<string, unknown>) => ({ id: "os-002", payload: { id: "os-002", codigo: "OS-002", aberturaV3: { origem: "balcao", garantiasServicosV3: [{ linhaId: "l1", descricao: "Serviço completo", origem: "servico", ...c }] }, timeline: [] } });
    db.findFirst.mockResolvedValue(cobertura({ modeloId: "personalizado", prazoDias: 90, natureza: "duravel" }));
    await expect(salvarGarantiaOSV3("loja-qa", "os-002", { modeloId: "software", prazoDias: 30, natureza: "nao_duravel", motivo: "x" })).rejects.toThrow(/90 dias/);
    db.findFirst.mockResolvedValue(cobertura({ modeloId: "nao_definida", prazoDias: 0, descricao: "Troca de tela" }));
    await expect(salvarGarantiaOSV3("loja-qa", "os-002", { modeloId: "tela", prazoDias: 10, motivo: "x" })).rejects.toThrow(/90 dias/);
    expect(db.update).not.toHaveBeenCalled();
  });

  it("termo entregue em branco: salvar a garantia emite o aditivo já com o serviço", async () => {
    const payload = {
        id: "os-002", codigo: "OS-002", status: "entregue", operacaoStatusV3: "entregue", timeline: [], cliente: { nome: "Cliente QA" }, equipamento: {},
        entregueEm: "2026-12-20T12:00:00.000Z", entregaV3: { entregueEm: "2026-12-20T12:00:00.000Z" }, aberturaV3: { origem: "balcao" },
        servicosCatalogo: [{ servicoId: "srv-tela", descricao: "Troca de tela", valorVenda: 600, garantiaModeloId: "tela", prazoGarantiaDias: 90 }],
        termosGarantiaV3: [{ id: "t1", versao: 1, tipo: "original", emitidoEm: "2026-12-20T12:00:00.000Z", documento: { coberturas: [] } }],
    };
    db.findFirst.mockResolvedValue({ id: "os-002", payload });
    await salvarGarantiaOSV3("loja-qa", "os-002", { linhaId: "srv-tela", modeloId: "tela", prazoDias: 90, motivo: "Termo saiu em branco", esperado: assinaturaGarantiasServicosV3(payload) });
    const versoes = db.update.mock.calls[0]?.[0]?.data.payload.termosGarantiaV3;
    expect(versoes).toHaveLength(2);
    expect(versoes[1].documento.coberturas).toHaveLength(1);
  });

  it.each([0, -1, 1.5, Number.NaN])("recusa prazo inválido %s antes de gravar", async (prazoDias) => {
    await expect(salvarGarantiaOSV3("loja-qa", "os-002", { modeloId: "tela", prazoDias })).rejects.toThrow("inteiro positivo");
    expect(db.update).not.toHaveBeenCalled();
  });

  it("não grava quando a OS não pertence à loja ativa", async () => {
    db.findFirst.mockResolvedValue(null);
    await expect(salvarGarantiaOSV3("outra-loja", "os-002", { modeloId: "tela", prazoDias: 90 })).rejects.toThrow("OS não encontrada");
    expect(db.update).not.toHaveBeenCalled();
  });
});
