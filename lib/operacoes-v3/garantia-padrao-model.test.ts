import { describe, expect, it } from "vitest";
import {
  escolherGarantiaGeralV3,
  normalizarGarantiaItemServicoV3,
  opcoesGarantiaGeralV3,
  padraoGarantiaServicoV3,
  termoGarantiaEditadoManualV3,
} from "./garantia-padrao-model";
import { garantiaTemplateV3 } from "./garantia-templates";
import { modeloGarantiaConhecidoV3, validarPrazoGarantiaServicoV3 } from "./garantia-servicos-model";
import { novaOSDraftVazioV3 } from "./nova-os-model";

const TEXTO_TELA = garantiaTemplateV3("tela")!.texto;

describe("Garantia geral — inicialização coerente (bug: 'Troca de Tela' exibido com 0 dias)", () => {
  it("rascunho novo é 'sem_garantia' e o seletor TEM essa opção (select nunca exibe outro modelo)", () => {
    const d = novaOSDraftVazioV3();
    const opcoes = opcoesGarantiaGeralV3(d.garantia);
    expect(d.garantia.modelo).toBe("sem_garantia");
    expect(opcoes.map((o) => o.id)).toContain(d.garantia.modelo);
    expect(opcoes[0]).toEqual({ id: "sem_garantia", nome: "Sem garantia" });
  });

  it("o valor atual SEMPRE tem opção, mesmo modelo legado fora do catálogo", () => {
    const opcoes = opcoesGarantiaGeralV3({ modelo: "padrao_legado", label: "Padrão antigo" });
    expect(opcoes.find((o) => o.id === "padrao_legado")?.nome).toBe("Padrão antigo");
  });

  it("não expõe modelos fora dos templates publicados (gate jurídico preservado)", () => {
    const opcoes = opcoesGarantiaGeralV3(novaOSDraftVazioV3().garantia);
    for (const o of opcoes) {
      if (o.id === "sem_garantia") continue;
      expect(garantiaTemplateV3(o.id)).not.toBeNull();
    }
  });
});

describe("Garantia geral — troca de modelo", () => {
  const vazio = novaOSDraftVazioV3().garantia;

  it("escolher Troca de Tela preenche 90 dias, rótulo e termo do modelo", () => {
    const g = escolherGarantiaGeralV3("tela", vazio, false);
    expect(g).toEqual({ modelo: "tela", label: "Troca de Tela", prazoDias: 90, termo: TEXTO_TELA });
  });

  it("voltar para 'sem_garantia' zera prazo e termo (estado idêntico ao rascunho novo)", () => {
    const tela = escolherGarantiaGeralV3("tela", vazio, false);
    const sem = escolherGarantiaGeralV3("sem_garantia", tela, false);
    expect(sem).toEqual({ modelo: "sem_garantia", label: "Sem garantia", prazoDias: 0, termo: "" });
  });

  it("termo editado manualmente é preservado em qualquer troca; prazo segue o modelo", () => {
    const meu = { modelo: "tela", label: "Troca de Tela", prazoDias: 90, termo: "Meu termo" };
    expect(escolherGarantiaGeralV3("bateria", meu, true).termo).toBe("Meu termo");
    expect(escolherGarantiaGeralV3("bateria", meu, true).prazoDias).toBe(garantiaTemplateV3("bateria")!.dias);
    expect(escolherGarantiaGeralV3("sem_garantia", meu, true)).toMatchObject({ prazoDias: 0, termo: "Meu termo" });
  });

  it("id desconhecido não altera o estado", () => {
    const tela = escolherGarantiaGeralV3("tela", vazio, false);
    expect(escolherGarantiaGeralV3("nao_existe", tela, false)).toBe(tela);
  });
});

describe("Garantia geral — restauração de rascunho", () => {
  it("termo idêntico ao texto do modelo NÃO conta como edição manual", () => {
    expect(termoGarantiaEditadoManualV3("tela", TEXTO_TELA)).toBe(false);
    expect(termoGarantiaEditadoManualV3("tela", `  ${TEXTO_TELA}\n`)).toBe(false);
  });

  it("termo diferente do modelo (ou modelo sem template) conta como edição manual", () => {
    expect(termoGarantiaEditadoManualV3("tela", `${TEXTO_TELA}\nCláusula da loja`)).toBe(true);
    expect(termoGarantiaEditadoManualV3("sem_garantia", "Combinado sem garantia")).toBe(true);
  });

  it("termo vazio nunca é edição manual", () => {
    expect(termoGarantiaEditadoManualV3("tela", "")).toBe(false);
    expect(termoGarantiaEditadoManualV3(undefined, undefined)).toBe(false);
  });

  it("restaurar → trocar modelo: termo acompanha o novo modelo quando não houve edição", () => {
    const restaurado = escolherGarantiaGeralV3("tela", novaOSDraftVazioV3().garantia, false);
    const editado = termoGarantiaEditadoManualV3(restaurado.modelo, restaurado.termo);
    const trocado = escolherGarantiaGeralV3("bateria", restaurado, editado);
    expect(trocado.termo).toBe(garantiaTemplateV3("bateria")!.texto);
  });
});

describe("Garantia por serviço — padrão alinhado ao servidor", () => {
  it("padrão é sempre um modelo conhecido do catálogo (nunca 'padrao_90')", () => {
    for (const descricao of ["Troca de tela", "Serviço avulso", "", "Formatação"]) {
      const p = padraoGarantiaServicoV3({ descricao });
      expect(modeloGarantiaConhecidoV3(p.modeloId)).toBe(true);
      expect(() => validarPrazoGarantiaServicoV3(p.modeloId, p.modeloId === "sem_garantia" ? 0 : p.prazoDias)).not.toThrow();
    }
  });

  it("item manual sem palavra-chave ⇒ personalizado com 90 dias (antes: 'padrao_90' recusado no servidor)", () => {
    expect(padraoGarantiaServicoV3({ descricao: "Serviço avulso" })).toEqual({ modeloId: "personalizado", prazoDias: 90 });
  });

  it("catálogo da loja: prazo cadastrado prevalece; 0 dias ⇒ sem garantia", () => {
    expect(padraoGarantiaServicoV3({ descricao: "Troca de tela", prazoCatalogoDias: 180 })).toEqual({ modeloId: "tela", prazoDias: 180 });
    expect(padraoGarantiaServicoV3({ descricao: "Troca de tela", prazoCatalogoDias: 0 })).toEqual({ modeloId: "sem_garantia", prazoDias: 0 });
  });

  it("normaliza rascunho antigo com 'padrao_90'; preserva itens válidos e não-serviço", () => {
    const antigo = { id: "a", categoria: "servico", descricao: "Serviço avulso", garantiaModeloId: "padrao_90", garantiaDias: 90 };
    expect(normalizarGarantiaItemServicoV3(antigo)).toMatchObject({ garantiaModeloId: "personalizado", garantiaDias: 90 });
    const valido = { id: "b", categoria: "servico", descricao: "Tela", garantiaModeloId: "bateria", garantiaDias: 30 };
    expect(normalizarGarantiaItemServicoV3(valido)).toBe(valido);
    const peca = { id: "c", categoria: "peca", descricao: "Tela", garantiaModeloId: "padrao_90" };
    expect(normalizarGarantiaItemServicoV3(peca)).toBe(peca);
  });

  it("serviço do catálogo em rascunho antigo reaproveita os dias do catálogo (mesmo padrão do servidor)", () => {
    const cat = { id: "d", categoria: "servico", descricao: "Serviço especial", garantiaModeloId: "padrao_90", garantiaDias: 180, catalogoServicoId: "srv-1" };
    expect(normalizarGarantiaItemServicoV3(cat)).toMatchObject({ garantiaModeloId: "personalizado", garantiaDias: 180 });
  });
});
