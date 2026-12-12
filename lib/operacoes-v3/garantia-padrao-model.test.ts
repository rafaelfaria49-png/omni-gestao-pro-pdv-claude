import { describe, expect, it } from "vitest";
import {
  classificarCoberturaGarantiaV3,
  escolherGarantiaGeralV3,
  exigeJustificativaGarantiaV3,
  normalizarGarantiaGeralRascunhoV3,
  normalizarGarantiaItemServicoV3,
  opcoesGarantiaGeralV3,
  padraoGarantiaServicoV3,
  prazoModeloGarantiaV3,
  termoGarantiaEditadoManualV3,
} from "./garantia-padrao-model";
import { garantiaTemplateV3 } from "./garantia-templates";
import { lerCoberturasGarantiaV3, modeloGarantiaConhecidoV3, termoCoberturaServicoV3, validarPrazoGarantiaServicoV3 } from "./garantia-servicos-model";
import { novaOSDraftVazioV3 } from "./nova-os-model";
import { lerGarantiaV3 } from "./pos-venda-model";
import { termoGarantiaDaOSV3 } from "./print-model";
import { GARANTIA_PROPOSTAS_CDC_19_V3 } from "./garantia-propostas-cdc";
import type { OrdemServico } from "@/types/os";

const TEXTO_TELA = garantiaTemplateV3("tela")!.texto;

describe("Garantia geral — inicialização coerente (bug: 'Troca de Tela' exibido com 0 dias)", () => {
  it("rascunho novo é 'a definir' (sem reparo executado) e o seletor TEM essa opção", () => {
    const d = novaOSDraftVazioV3();
    const opcoes = opcoesGarantiaGeralV3(d.garantia);
    expect(d.garantia).toEqual({ modelo: "nao_definida", label: "Garantia a definir", prazoDias: 0 });
    expect(opcoes[0]).toEqual({ id: "nao_definida", nome: "A definir pelos serviços" });
    expect(opcoes.map((o) => o.id)).not.toContain("sem_garantia");
  });

  it("o valor atual SEMPRE tem opção, mesmo modelo legado fora do catálogo", () => {
    const opcoes = opcoesGarantiaGeralV3({ modelo: "padrao_legado", label: "Padrão antigo" });
    expect(opcoes.find((o) => o.id === "padrao_legado")?.nome).toBe("Padrão antigo");
  });

  it("gate jurídico: só templates publicados; nenhum dos 19 termos propostos aparece", () => {
    const opcoes = opcoesGarantiaGeralV3(novaOSDraftVazioV3().garantia);
    const propostas = new Set(GARANTIA_PROPOSTAS_CDC_19_V3.map((p) => p.id));
    for (const o of opcoes) {
      expect(propostas.has(o.id)).toBe(false);
      if (o.id === "nao_definida") continue;
      expect(garantiaTemplateV3(o.id)).not.toBeNull();
    }
  });

  it("rascunho antigo com o estado inicial silencioso 'sem_garantia' vira 'a definir'; escolha real é preservada", () => {
    expect(normalizarGarantiaGeralRascunhoV3({ modelo: "sem_garantia", label: "Sem garantia", prazoDias: 0 }).modelo).toBe("nao_definida");
    const comTermo = { modelo: "sem_garantia", label: "Sem garantia", prazoDias: 0, termo: "Combinado" };
    expect(normalizarGarantiaGeralRascunhoV3(comTermo)).toBe(comTermo);
    const tela = { modelo: "tela", label: "Troca de Tela", prazoDias: 90, termo: TEXTO_TELA };
    expect(normalizarGarantiaGeralRascunhoV3(tela)).toBe(tela);
  });
});

describe("Garantia geral — troca de modelo", () => {
  const vazio = novaOSDraftVazioV3().garantia;

  it("escolher Troca de Tela preenche 90 dias, rótulo e termo do modelo", () => {
    expect(escolherGarantiaGeralV3("tela", vazio, false)).toEqual({ modelo: "tela", label: "Troca de Tela", prazoDias: 90, termo: TEXTO_TELA });
  });

  it("voltar para 'a definir' zera prazo e termo (estado idêntico ao rascunho novo)", () => {
    const tela = escolherGarantiaGeralV3("tela", vazio, false);
    expect(escolherGarantiaGeralV3("nao_definida", tela, false)).toEqual({ modelo: "nao_definida", label: "Garantia a definir", prazoDias: 0, termo: "" });
  });

  it("termo editado manualmente é preservado em qualquer troca; prazo segue o modelo", () => {
    const meu = { modelo: "tela", label: "Troca de Tela", prazoDias: 90, termo: "Meu termo" };
    expect(escolherGarantiaGeralV3("bateria", meu, true).termo).toBe("Meu termo");
    expect(escolherGarantiaGeralV3("bateria", meu, true).prazoDias).toBe(garantiaTemplateV3("bateria")!.dias);
    expect(escolherGarantiaGeralV3("nao_definida", meu, true)).toMatchObject({ prazoDias: 0, termo: "Meu termo" });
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
    expect(escolherGarantiaGeralV3("bateria", restaurado, editado).termo).toBe(garantiaTemplateV3("bateria")!.texto);
  });
});

describe("Regra canônica por serviço — legal × contratual × não configurada × a definir", () => {
  it("zero dias no cadastro NÃO é renúncia: reparo durável recebe o piso legal de 90 dias, com aviso", () => {
    const p = padraoGarantiaServicoV3({ descricao: "Troca de tela", prazoCatalogoDias: 0 });
    expect(p).toMatchObject({ modeloId: "tela", prazoDias: 90, natureza: "legal", prazoLegalDias: 90 });
    expect(p.aviso).toMatch(/não configurada no cadastro/);
  });

  it("zero dias no cadastro de serviço NÃO durável ⇒ piso legal de 30 dias", () => {
    expect(padraoGarantiaServicoV3({ descricao: "Formatação do sistema", prazoCatalogoDias: 0 })).toMatchObject({ modeloId: "software", prazoDias: 30, natureza: "legal", prazoLegalDias: 30 });
  });

  it("prazo configurado igual ao legal: legal, sem aviso", () => {
    expect(padraoGarantiaServicoV3({ descricao: "Troca de bateria", prazoCatalogoDias: 90 })).toEqual({ modeloId: "bateria", prazoDias: 90, natureza: "legal", prazoLegalDias: 90 });
  });

  it("prazo configurado ABAIXO do legal nunca reduz a garantia: aplica o piso com aviso", () => {
    const p = padraoGarantiaServicoV3({ descricao: "Conector de carga", prazoCatalogoDias: 30 });
    expect(p).toMatchObject({ modeloId: "conector", prazoDias: 90, natureza: "legal" });
    expect(p.aviso).toMatch(/30 dias, abaixo do prazo legal/);
  });

  it("garantia contratual adicional: prazo cadastrado superior ao legal é preservado", () => {
    expect(padraoGarantiaServicoV3({ descricao: "Troca de tela", prazoCatalogoDias: 180 })).toEqual({ modeloId: "tela", prazoDias: 180, natureza: "contratual", prazoLegalDias: 90 });
    expect(classificarCoberturaGarantiaV3({ modeloId: "tela", prazoDias: 180 })).toMatchObject({ tipo: "legal_mais_contratual", prazoLegalDias: 90, adicionalContratualDias: 90 });
  });

  it("classificação desconhecida ⇒ 'a definir' com aviso, SEM inventar cobertura", () => {
    for (const p of [padraoGarantiaServicoV3({ descricao: "Serviço avulso" }), padraoGarantiaServicoV3({ descricao: "Serviço especial", prazoCatalogoDias: 0 }), padraoGarantiaServicoV3({ descricao: "Serviço especial", prazoCatalogoDias: 60 })]) {
      expect(p).toMatchObject({ modeloId: "nao_definida", prazoDias: 0, natureza: "a_definir" });
      expect(p.aviso).toMatch(/Classificação da garantia não identificada/);
    }
  });

  it("classificação desconhecida com prazo cadastrado ≥ 90 dias cobre qualquer piso: aceito", () => {
    expect(padraoGarantiaServicoV3({ descricao: "Serviço especial", prazoCatalogoDias: 120 })).toMatchObject({ modeloId: "personalizado", prazoDias: 120, natureza: "contratual" });
    expect(padraoGarantiaServicoV3({ descricao: "Serviço especial", prazoCatalogoDias: 90 })).toMatchObject({ modeloId: "personalizado", prazoDias: 90, natureza: "legal" });
  });

  it("itens manuais: classificado ⇒ piso legal do modelo; o padrão é sempre aceito pelo servidor", () => {
    for (const descricao of ["Troca de tela", "Reparo de placa", "Atualização de software", "Serviço avulso", ""]) {
      const p = padraoGarantiaServicoV3({ descricao });
      if (p.modeloId === "nao_definida") continue;
      expect(modeloGarantiaConhecidoV3(p.modeloId)).toBe(true);
      expect(validarPrazoGarantiaServicoV3(p.modeloId, p.prazoDias)).toBe(p.prazoDias);
    }
  });
});

describe("Justificativa (motivo + permissão) — só para redução ou divergência do cadastro", () => {
  const tela = padraoGarantiaServicoV3({ descricao: "Troca de tela", prazoCatalogoDias: 0 });
  const indef = padraoGarantiaServicoV3({ descricao: "Serviço avulso" });

  it("manter o padrão nunca exige", () => {
    expect(exigeJustificativaGarantiaV3(tela, { modeloId: "tela", prazoDias: 90 }, { doCatalogo: true })).toBe(false);
    expect(exigeJustificativaGarantiaV3(indef, { modeloId: "nao_definida", prazoDias: 0 }, { doCatalogo: false })).toBe(false);
  });

  it("reduzir abaixo do legal, ou trocar por modelo sem cobertura, exige", () => {
    expect(exigeJustificativaGarantiaV3(tela, { modeloId: "tela", prazoDias: 60 }, { doCatalogo: false })).toBe(true);
    expect(exigeJustificativaGarantiaV3(tela, { modeloId: "sem_garantia", prazoDias: 0 }, { doCatalogo: false })).toBe(true);
    expect(exigeJustificativaGarantiaV3(tela, { modeloId: "software", prazoDias: 30 }, { doCatalogo: false })).toBe(true);
    expect(exigeJustificativaGarantiaV3(tela, { modeloId: "nao_definida", prazoDias: 0 }, { doCatalogo: false })).toBe(true);
  });

  it("resolver 'a definir' com modelo publicado no prazo legal dele NÃO exige (sem bloquear a recepção)", () => {
    expect(exigeJustificativaGarantiaV3(indef, { modeloId: "tela", prazoDias: 90 }, { doCatalogo: true })).toBe(false);
    expect(exigeJustificativaGarantiaV3(indef, { modeloId: "software", prazoDias: 30 }, { doCatalogo: false })).toBe(false);
    expect(exigeJustificativaGarantiaV3(indef, { modeloId: "personalizado", prazoDias: 120 }, { doCatalogo: false })).toBe(false);
    expect(exigeJustificativaGarantiaV3(indef, { modeloId: "oxidacao", prazoDias: 0 }, { doCatalogo: false })).toBe(true);
    expect(exigeJustificativaGarantiaV3(indef, { modeloId: "tela", prazoDias: 45 }, { doCatalogo: false })).toBe(true);
  });

  it("contratual maior: livre no item manual, auditado no serviço do catálogo", () => {
    expect(exigeJustificativaGarantiaV3(tela, { modeloId: "tela", prazoDias: 180 }, { doCatalogo: false })).toBe(false);
    expect(exigeJustificativaGarantiaV3(tela, { modeloId: "tela", prazoDias: 180 }, { doCatalogo: true })).toBe(true);
  });

  it("prazo do modelo escolhido: a definir e sem cobertura ⇒ 0", () => {
    expect(prazoModeloGarantiaV3("nao_definida")).toBe(0);
    expect(prazoModeloGarantiaV3("oxidacao")).toBe(0);
    expect(prazoModeloGarantiaV3("software")).toBe(30);
  });
});

describe("Rascunhos antigos", () => {
  it("'padrao_90' (id inexistente) em item manual sem classificação ⇒ a definir (antes 90 dias inventados)", () => {
    const antigo = { id: "a", categoria: "servico", descricao: "Serviço avulso", garantiaModeloId: "padrao_90", garantiaDias: 90 };
    expect(normalizarGarantiaItemServicoV3(antigo)).toMatchObject({ garantiaModeloId: "nao_definida", garantiaDias: 0 });
  });

  it("'padrao_90' em reparo classificado ⇒ piso legal do modelo", () => {
    const antigo = { id: "a", categoria: "servico", descricao: "Troca de tela", garantiaModeloId: "padrao_90", garantiaDias: 90 };
    expect(normalizarGarantiaItemServicoV3(antigo)).toMatchObject({ garantiaModeloId: "tela", garantiaDias: 90 });
  });

  it("serviço do catálogo salvo como 'sem_garantia' por 0 dias no cadastro ⇒ padrão legal", () => {
    const antigo = { id: "b", categoria: "servico", descricao: "Troca de tela", garantiaModeloId: "sem_garantia", garantiaDias: 0, catalogoServicoId: "srv-1" };
    expect(normalizarGarantiaItemServicoV3(antigo)).toMatchObject({ garantiaModeloId: "tela", garantiaDias: 90 });
  });

  it("serviço do catálogo em rascunho antigo reaproveita os dias cadastrados (> 0)", () => {
    const cat = { id: "d", categoria: "servico", descricao: "Troca de tela", garantiaModeloId: "padrao_90", garantiaDias: 180, catalogoServicoId: "srv-1" };
    expect(normalizarGarantiaItemServicoV3(cat)).toMatchObject({ garantiaModeloId: "tela", garantiaDias: 180 });
  });

  it("itens válidos, 'a definir' e não-serviço ficam intactos", () => {
    const valido = { id: "b", categoria: "servico", descricao: "Tela", garantiaModeloId: "bateria", garantiaDias: 90 };
    expect(normalizarGarantiaItemServicoV3(valido)).toBe(valido);
    const ad = { id: "e", categoria: "servico", descricao: "Avulso", garantiaModeloId: "nao_definida", garantiaDias: 0 };
    expect(normalizarGarantiaItemServicoV3(ad)).toBe(ad);
    const peca = { id: "c", categoria: "peca", descricao: "Tela", garantiaModeloId: "padrao_90" };
    expect(normalizarGarantiaItemServicoV3(peca)).toBe(peca);
  });
});

describe("Coerência na leitura (pós-venda e impressão) — 0 dias não vira 'sem cobertura'", () => {
  const osCom = (extra: Record<string, unknown>) => ({ id: "os-1", storeId: "loja", ...extra }) as unknown as OrdemServico;

  it("OS sem reparo executado (garantia geral a definir não é gravada) ⇒ 'Garantia não definida'", () => {
    expect(lerGarantiaV3(osCom({ aberturaV3: {} }))).toMatchObject({ temGarantia: false, situacao: "nenhuma" });
    expect(termoGarantiaDaOSV3(osCom({ aberturaV3: {} })).titulo).toBe("Garantia não definida");
  });

  it("OS histórica com o estado inicial silencioso 'sem_garantia' (0 dias, sem termo) ⇒ não definida, não 'sem cobertura'", () => {
    expect(lerGarantiaV3(osCom({ aberturaV3: { garantiaPrevista: { modelo: "sem_garantia", label: "Sem garantia", prazoDias: 0 } } })).situacao).toBe("nenhuma");
  });

  it("escolha explícita sem cobertura com termo próprio segue 'sem cobertura'", () => {
    expect(lerGarantiaV3(osCom({ aberturaV3: { garantiaPrevista: { modelo: "oxidacao", label: "Oxidação", prazoDias: 0, termo: "Tentativa" } } })).situacao).toBe("sem_garantia");
  });

  it("linha aprovada com 0 dias e sem modelo ⇒ a definir; variante escolhida com 0 dias ⇒ sem cobertura", () => {
    const linha = (l: Record<string, unknown>) => osCom({ orcamento: { status: "aprovado", servicos: [{ id: "s1", descricao: "Serviço", ...l }] } });
    expect(lerCoberturasGarantiaV3(linha({ prazoGarantiaDias: 0 }))[0].modeloId).toBe("nao_definida");
    expect(lerGarantiaV3(linha({ prazoGarantiaDias: 0 })).situacao).toBe("nenhuma");
    expect(lerCoberturasGarantiaV3(linha({ prazoGarantiaDias: 0, varianteV3: { garantiaDias: 0 } }))[0].modeloId).toBe("sem_garantia");
  });

  it("termo de cobertura 'a definir' não presume prazo nem cobertura", () => {
    const t = termoCoberturaServicoV3({ linhaId: "x", descricao: "Avulso", modeloId: "nao_definida", prazoDias: 0, origem: "servico" });
    expect(t).toMatchObject({ titulo: "Garantia a definir", semCobertura: false, cobertura: [] });
    expect(t.prazoDias).toBeUndefined();
  });
});

describe("Achados da revisão independente", () => {
  it("OS histórica: linha única sem modelo não herda o antigo 'sem_garantia' silencioso da garantia geral", () => {
    const os = { id: "h", storeId: "l", aberturaV3: { garantiaPrevista: { modelo: "sem_garantia", prazoDias: 0 } }, orcamento: { status: "aprovado", servicos: [{ id: "s1", descricao: "Serviço", prazoGarantiaDias: 0 }] } } as unknown as OrdemServico;
    expect(lerCoberturasGarantiaV3(os)[0].modeloId).toBe("nao_definida");
    expect(lerGarantiaV3(os).situacao).toBe("nenhuma");
  });
});
