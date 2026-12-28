import { describe, expect, it } from "vitest";
import type { OrdemServico } from "@/types/os";
import {
  chipsGarantiaLegaisV3,
  classificarVencimentoOrcamentoV3,
  filtrarOrcamentosV3,
  formFromOrcamentoV3,
  formToOrcamentoDiretoInputV3,
  limparNomeLojaClienteV3,
  montarLinhasOrcamentoDiretoV3,
  montarPreviaClienteOrcamentoDiretoV3,
  novoGrupoDiretoV3,
  novoServicoItemDiretoV3,
  novaVarianteDiretaV3,
  orcamentoDiretoFormVazioV3,
  previaTotaisOrcamentoDiretoV3,
  validarOrcamentoDiretoInputV3,
} from "./orcamento-direto-model";
import { montarMensagemOrcamentoV4 } from "@/lib/operacoes-v4/orcamento-mensagem";

function formValidoBase() {
  const f = orcamentoDiretoFormVazioV3("2026-12-28");
  f.clienteModo = "novo";
  f.clienteNovoNome = "Maria Souza";
  f.clienteNovoTelefone = "(11) 99999-8888";
  f.aparelhoMarca = "Apple";
  f.aparelhoModelo = "iPhone 13";
  f.defeitoRelatado = "Tela quebrada";
  f.servicos = [
    novoServicoItemDiretoV3({
      id: "srv-1",
      descricao: "Troca de tela",
      valor: 450,
      garantiaModeloId: "tela",
      garantiaNaturezaV3: "duravel",
      garantiaDiasV3: 90,
      prazoTextoV3: "2 horas",
      custoV3: 180,
    }),
  ];
  f.observacaoInterna = "Fornecedor secreto XPTO - margem alta";
  return f;
}

describe("orcamento-direto-model — garantia legal irredutível (CDC)", () => {
  it("chips de garantia nunca oferecem 0 dias (sem garantia)", () => {
    expect(chipsGarantiaLegaisV3("duravel")).not.toContain(0);
    expect(chipsGarantiaLegaisV3("nao_duravel")).not.toContain(0);
    expect(Math.min(...chipsGarantiaLegaisV3("duravel"))).toBe(90);
    expect(Math.min(...chipsGarantiaLegaisV3("nao_duravel"))).toBe(30);
  });

  it("bloqueia garantia abaixo de 90 dias em reparo físico (ex.: troca de tela)", () => {
    const f = formValidoBase();
    f.servicos[0]!.garantiaDiasV3 = 30;
    const erro = validarOrcamentoDiretoInputV3(formToOrcamentoDiretoInputV3(f));
    expect(erro).toMatch(/90 dias/);
  });

  it("bloqueia 0 dias mesmo em serviço marcado como não durável", () => {
    const f = formValidoBase();
    f.servicos[0] = novoServicoItemDiretoV3({
      descricao: "Atualização de software",
      valor: 80,
      garantiaModeloId: "software",
      garantiaNaturezaV3: "nao_duravel",
      garantiaDiasV3: 0,
    });
    const erro = validarOrcamentoDiretoInputV3(formToOrcamentoDiretoInputV3(f));
    expect(erro).toMatch(/30 dias/);
  });

  it("aceita 30 dias em serviço não durável explícito e 180 dias em reparo durável", () => {
    const f = formValidoBase();
    f.servicos[0]!.garantiaDiasV3 = 180;
    f.servicos.push(
      novoServicoItemDiretoV3({
        descricao: "Backup e configuração",
        valor: 70,
        garantiaModeloId: "software",
        garantiaNaturezaV3: "nao_duravel",
        garantiaDiasV3: 30,
      }),
    );
    expect(validarOrcamentoDiretoInputV3(formToOrcamentoDiretoInputV3(f))).toBeNull();
  });

  it("bloqueia variante de grupo de escolha com garantia abaixo do piso legal", () => {
    const f = formValidoBase();
    const g = novoGrupoDiretoV3("Escolha a tela");
    g.variantes = [
      novaVarianteDiretaV3({ rotulo: "Incell", valor: 250, garantiaDias: 30 }),
      novaVarianteDiretaV3({ rotulo: "Original", valor: 550, garantiaDias: 90 }),
    ];
    f.grupos = [g];
    const erro = validarOrcamentoDiretoInputV3(formToOrcamentoDiretoInputV3(f));
    expect(erro).toMatch(/90 dias/);
  });
});

describe("orcamento-direto-model — complementares somam, alternativas não somam", () => {
  it("soma serviços complementares e exibe faixa (sem somar alternativas)", () => {
    const f = formValidoBase();
    f.servicos = [
      novoServicoItemDiretoV3({
        id: "srv-mo",
        descricao: "Mão de obra",
        valor: 50,
        garantiaModeloId: "personalizado",
        garantiaNaturezaV3: "duravel",
        garantiaDiasV3: 90,
      }),
      novoServicoItemDiretoV3({
        id: "srv-pel",
        descricao: "Película 3D",
        valor: 30,
        kindV3: "brinde",
      }),
    ];
    const g = novoGrupoDiretoV3("Escolha a tela");
    g.variantes = [
      novaVarianteDiretaV3({ id: "v1", rotulo: "Tela Incell", valor: 200, garantiaDias: 90 }),
      novaVarianteDiretaV3({ id: "v2", rotulo: "Tela Original", valor: 500, garantiaDias: 180 }),
    ];
    f.grupos = [g];

    const tot = previaTotaisOrcamentoDiretoV3(f);
    // Complementar (50) + brinde (0) + alternativa min/max (200/500) => 250..550 (NUNCA 750!)
    expect(tot.faixa).toEqual({ min: 250, max: 550 });
    expect(tot.total).toBe(250);

    const { servicos, gruposV3 } = montarLinhasOrcamentoDiretoV3(formToOrcamentoDiretoInputV3(f));
    expect(gruposV3).toHaveLength(1);
    expect(servicos.filter((s) => s.grupoId === gruposV3[0]!.id)).toHaveLength(2);
  });

  it("com opção escolhida, total vira exato (sem somar a outra alternativa)", () => {
    const f = formValidoBase();
    f.servicos = [
      novoServicoItemDiretoV3({
        id: "srv-mo",
        descricao: "Limpeza",
        valor: 50,
        garantiaModeloId: "limpeza_tecnica",
        garantiaNaturezaV3: "nao_duravel",
        garantiaDiasV3: 30,
      }),
    ];
    const g = novoGrupoDiretoV3("Escolha a tela");
    g.variantes = [
      novaVarianteDiretaV3({ id: "v1", rotulo: "Incell", valor: 200, garantiaDias: 90 }),
      novaVarianteDiretaV3({ id: "v2", rotulo: "Original", valor: 500, garantiaDias: 180, selecionadaV3: true }),
    ];
    f.grupos = [g];

    const tot = previaTotaisOrcamentoDiretoV3(f);
    expect(tot.faixa).toBeUndefined();
    expect(tot.total).toBe(550);
  });
});

describe("orcamento-direto-model — privacidade de custos e mensagem ao vivo", () => {
  it("nunca vaza custo, lucro, margem nem observação interna na prévia e mensagem", () => {
    const f = formValidoBase();
    f.observacaoCliente = "Parcelamos em até 3x.";
    const view = montarPreviaClienteOrcamentoDiretoV3(f, { nomeFantasia: "Loja 1 - RafaCell" }, "OS-0123");
    const msg = montarMensagemOrcamentoV4(view);

    expect(view.loja.nome).toBe("RafaCell");
    expect(msg).toContain("RafaCell");
    expect(msg).toContain("Garantia:");
    expect(msg).toContain("Prazo: 2 horas");
    expect(msg).toContain("Parcelamos em até 3x.");
    expect(msg).not.toContain("180");
    expect(msg).not.toContain("XPTO");
    expect(msg).not.toContain("margem");
    expect(JSON.stringify(view)).not.toContain("custoV3");
    expect(JSON.stringify(view)).not.toContain("observacaoInterna");
  });

  it("formFromOrcamentoV3 omite custos e obs interna quando podeVerCustos=false", () => {
    const os = {
      id: "os-1",
      codigo: "OS-100",
      cliente: { id: "c1", nome: "João", telefone: "11999990000" },
      equipamento: { marca: "Samsung", modelo: "A54", defeitoRelatado: "Tela" },
      orcamento: {
        id: "orc-1",
        status: "enviado",
        desconto: 0,
        total: 350,
        criadoEm: "2026-12-28T10:00:00.000Z",
        servicos: [
          { id: "s1", descricao: "Troca de tela", valor: 350, custoV3: 150, garantiaDiasV3: 90, garantiaModeloId: "tela" },
        ],
        pecas: [{ id: "p1", nome: "Cola", quantidade: 1, valorUnitario: 10, custoUnitario: 4 }],
      },
      comercialV4: { tipo: "orcamento_pre_os", statusComercial: "enviado", observacaoInterna: "Segredo" },
    } as unknown as OrdemServico;

    const semPerm = formFromOrcamentoV3(os, { podeVerCustos: false, modo: "duplicar" });
    expect(semPerm.servicos[0]?.custoV3).toBeUndefined();
    expect(semPerm.pecas[0]?.custoUnitario).toBeUndefined();
    expect(semPerm.observacaoInterna).toBe("");

    const comPerm = formFromOrcamentoV3(os, { podeVerCustos: true, modo: "editar" });
    expect(comPerm.servicos[0]?.custoV3).toBe(150);
    expect(comPerm.pecas[0]?.custoUnitario).toBe(4);
    expect(comPerm.observacaoInterna).toBe("Segredo");
  });
});

describe("orcamento-direto-model — vencimentos e filtros", () => {
  const mk = (id: string, over: Record<string, unknown>) =>
    ({
      id,
      codigo: `OS-${id}`,
      status: "aguardando_aprovacao",
      criadoEm: "2026-12-28T12:00:00.000Z",
      cliente: { id: "c1", nome: "Carlos", telefone: "11988887777" },
      equipamento: { marca: "Apple", modelo: "iPhone 11", defeitoRelatado: "Tela" },
      orcamento: { id: `orc-${id}`, status: "enviado", total: 300, desconto: 0, servicos: [], pecas: [] },
      ...over,
    }) as unknown as OrdemServico;

  it("classifica vencido, vence_hoje, vencendo e valido no fuso da loja", () => {
    expect(
      classificarVencimentoOrcamentoV3(
        mk("1", { orcamento: { id: "o1", status: "enviado", validoAte: "2026-12-27T15:00:00.000Z", servicos: [], pecas: [] } }),
        "2026-12-28",
      ).situacao,
    ).toBe("vencido");
    expect(
      classificarVencimentoOrcamentoV3(
        mk("2", { orcamento: { id: "o2", status: "enviado", validoAte: "2026-12-28T23:59:59.000Z", servicos: [], pecas: [] } }),
        "2026-12-28",
      ).situacao,
    ).toBe("vence_hoje");
    expect(
      classificarVencimentoOrcamentoV3(
        mk("3", { orcamento: { id: "o3", status: "enviado", validoAte: "2026-12-30T15:00:00.000Z", servicos: [], pecas: [] } }),
        "2026-12-28",
      ).situacao,
    ).toBe("vencendo");
    expect(
      classificarVencimentoOrcamentoV3(
        mk("4", { orcamento: { id: "o4", status: "enviado", validoAte: "2027-01-05T15:00:00.000Z", servicos: [], pecas: [] } }),
        "2026-12-28",
      ).situacao,
    ).toBe("valido");
  });

  it("filtra por tipo (pré-OS vs OS), busca e vencimento", () => {
    const pre = mk("pre", {
      comercialV4: { tipo: "orcamento_pre_os", statusComercial: "enviado" },
      orcamento: { id: "op", status: "enviado", validoAte: "2026-12-26T15:00:00.000Z", servicos: [{ id: "s", descricao: "Troca bateria", valor: 150 }], pecas: [] },
    });
    const os = mk("os", {
      orcamento: { id: "oo", status: "enviado", validoAte: "2027-01-10T15:00:00.000Z", servicos: [{ id: "s", descricao: "Placa", valor: 400 }], pecas: [] },
    });

    expect(filtrarOrcamentosV3([pre, os], { busca: "", tipo: "pre_os", status: "todos", vencimento: "todos", periodo: "todos" }, "2026-12-28")).toEqual([pre]);
    expect(filtrarOrcamentosV3([pre, os], { busca: "bateria", tipo: "todos", status: "todos", vencimento: "todos", periodo: "todos" }, "2026-12-28")).toEqual([pre]);
    expect(filtrarOrcamentosV3([pre, os], { busca: "", tipo: "todos", status: "todos", vencimento: "vencidos", periodo: "todos" }, "2026-12-28")).toEqual([pre]);
  });

  it("remove prefixo interno da loja", () => {
    expect(limparNomeLojaClienteV3("Loja 1 - RafaCell")).toBe("RafaCell");
    expect(limparNomeLojaClienteV3("RafaCell Center")).toBe("RafaCell Center");
  });
});
