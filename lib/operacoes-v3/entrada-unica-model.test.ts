import { describe, expect, it } from "vitest";
import type { OrdemServico } from "@/types/os";
import { aplicarEntradaUnicaV3, contarEntradaV3, entradaConferidaV3, ITENS_ENTRADA_V3, lerEntradaUnicaV3 } from "./entrada-unica-model";
import { CHECKLIST_ENTRADA_PADRAO_V3 } from "./workspace-model";
import { COMPONENTES_FISICOS_V3 } from "./prova-entrada-model";

const os = (extra: Record<string, unknown> = {}) => ({ id: "os-1", equipamento: {}, timeline: [], ...extra }) as unknown as OrdemServico;
const estado = (o: OrdemServico, id: string) => lerEntradaUnicaV3(o).find((i) => i.id === id)?.estado;
const fisico = (mudar: Record<string, string>) => COMPONENTES_FISICOS_V3.map((c) => ({ componente: c.id, status: mudar[c.id] ?? "ok" }));
const conferiuFisico = { timeline: [{ id: "e", tipo: "observacao", autor: "Ana", conteudo: "", criadoEm: "2026-12-01T10:00:00Z", metadata: { evento: "prova_entrada_criada", fatias: ["estadoFisico"] } }] };

describe("lista única da entrada", () => {
  it("cobre todos os itens das duas listas antigas", () => {
    const ids = new Set(ITENS_ENTRADA_V3.map((i) => i.id));
    expect(ITENS_ENTRADA_V3).toHaveLength(17);
    expect(CHECKLIST_ENTRADA_PADRAO_V3.filter((c) => !ids.has(c.id))).toEqual([]);
    const fisicos = new Set(ITENS_ENTRADA_V3.map((i) => i.fisico));
    expect(COMPONENTES_FISICOS_V3.filter((c) => !fisicos.has(c.id)).map((c) => c.id)).toEqual(["camera"]);
  });

  it("O.S. que ninguém conferiu não aparece como boa, mesmo com o estado físico de fábrica", () => {
    const nova = os({ provaEntradaV3: { versao: 1, criadoEm: "2026-12-01", estadoFisico: fisico({}) } });
    expect(contarEntradaV3(lerEntradaUnicaV3(nova))).toEqual({ conferidos: 0, defeitos: 0, total: 17 });
    expect(entradaConferidaV3(nova)).toBe(false);
  });

  it("estado físico conferido vira Bom, e defeito de qualquer uma das listas prevalece", () => {
    const o = os({
      ...conferiuFisico,
      checklist: [{ id: "botoes", label: "Botões", estado: "ok" }, { id: "microfone", label: "Microfone", estado: "nao_testado" }, { id: "liga", label: "Liga", estado: "ruim" }],
      provaEntradaV3: { versao: 1, criadoEm: "2026-12-01", estadoFisico: fisico({ botoes: "avariado", tampa: "ausente" }) },
    });
    expect(estado(o, "tela")).toBe("ok");
    expect(estado(o, "botoes")).toBe("ruim");
    expect(estado(o, "microfone")).toBe("nao_testado");
    expect(estado(o, "liga")).toBe("ruim");
    expect(lerEntradaUnicaV3(o).find((i) => i.id === "tampa")).toMatchObject({ estado: "ruim", ausente: true });
  });

  it("não perde item de O.S. antiga nem a câmera marcada no estado físico", () => {
    const o = os({ checklist: [{ id: "caneta", label: "Caneta S Pen", estado: "ruim" }], provaEntradaV3: { versao: 1, criadoEm: "x", estadoFisico: fisico({ camera: "avariado" }) } });
    expect(lerEntradaUnicaV3(o).slice(17)).toEqual([{ id: "caneta", label: "Caneta S Pen", estado: "ruim" }, { id: "camera", label: "Câmera", estado: "ruim" }]);
    const g = aplicarEntradaUnicaV3(o, { liga: "ok" });
    expect(g.checklist.find((i) => i.id === "caneta")?.estado).toBe("ruim");
    expect(g.estadoFisico).toBeUndefined();
  });

  it("grava nas duas listas e lê de volta igual", () => {
    const antes = os({ provaEntradaV3: { versao: 1, criadoEm: "x", estadoFisico: fisico({ tampa: "ausente" }) } });
    const g = aplicarEntradaUnicaV3(antes, { liga: "ok", tela: "ruim", tampa: "ruim", conector: "ok" });
    expect(g.estadoFisico?.find((e) => e.componente === "tela")?.status).toBe("avariado");
    expect(g.estadoFisico?.find((e) => e.componente === "tampa")?.status).toBe("ausente");
    const depois = os({ checklist: g.checklist, provaEntradaV3: { versao: 1, criadoEm: "x", estadoFisico: g.estadoFisico } });
    expect(["liga", "tela", "tampa", "conector", "wifi"].map((id) => estado(depois, id))).toEqual(["ok", "ruim", "ruim", "ok", "nao_testado"]);
  });

  it("dá para voltar um defeito para Bom ou Não testei", () => {
    const o = os({ checklist: [{ id: "tela", label: "Tela", estado: "ruim" }], provaEntradaV3: { versao: 1, criadoEm: "x", estadoFisico: fisico({ tela: "avariado", camera: "avariado" }) } });
    for (const novo of ["ok", "nao_testado"] as const) {
      const g = aplicarEntradaUnicaV3(o, { tela: novo, camera: novo });
      const depois = os({ checklist: g.checklist, provaEntradaV3: { versao: 1, criadoEm: "x", estadoFisico: g.estadoFisico } });
      expect(estado(depois, "tela")).toBe(novo);
      expect(estado(depois, "camera")).toBe(novo);
    }
  });

  it("registrar só uma avaria não transforma o que ninguém testou em Bom", () => {
    const o = os({ provaEntradaV3: { versao: 1, criadoEm: "x", estadoFisico: fisico({}), avarias: [{ id: "a", tipo: "trinca", local: "tela" }] },
      timeline: [{ ...conferiuFisico.timeline[0], metadata: { evento: "prova_entrada_criada", fatias: ["avarias"] } }] });
    expect(estado(o, "tela")).toBe("nao_testado");
    expect(entradaConferidaV3(o)).toBe(false);
  });

  it("mantém a observação antiga do estado físico", () => {
    const o = os({ provaEntradaV3: { versao: 1, criadoEm: "x", estadoFisico: fisico({}).map((e) => (e.componente === "tampa" ? { ...e, status: "avariado", obs: "cola solta" } : e)) } });
    expect(lerEntradaUnicaV3(o).find((i) => i.id === "tampa")).toMatchObject({ estado: "ruim", obs: "cola solta" });
  });

  it("mudança em item que não existe é ignorada", () => {
    expect(aplicarEntradaUnicaV3(os(), { inventado: "ruim" }).checklist).toHaveLength(17);
  });
});
