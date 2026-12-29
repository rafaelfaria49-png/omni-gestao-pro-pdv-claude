import { describe, expect, it } from "vitest";
import type { OrdemServico } from "@/types/os";
import {
  alternarModoServicoBlocoV3,
  calcularResumoInternoOrcamentoDiretoV3,
  chipsGarantiaLegaisV3,
  classificarVencimentoOrcamentoV3,
  filtrarOrcamentosV3,
  formFromOrcamentoV3,
  formToOrcamentoDiretoInputV3,
  limparNomeLojaClienteV3,
  montarLinhasOrcamentoDiretoV3,
  montarPreviaClienteOrcamentoDiretoV3,
  novaOpcaoServicoDiretoV3,
  novoServicoBlocoDiretoV3,
  novoServicoItemDiretoV3,
  orcamentoDiretoFormVazioV3,
  previaTotaisOrcamentoDiretoV3,
  validarOrcamentoDiretoFormV3,
  validarOrcamentoDiretoInputV3,
} from "./orcamento-direto-model";
import { montarMensagemOrcamentoDiretoV3 } from "./orcamento-mensagem-v3";

function formValidoBase() {
  const f = orcamentoDiretoFormVazioV3("2026-12-28");
  f.clienteModo = "novo";
  f.clienteNovoNome = "Maria Souza";
  f.clienteNovoTelefone = "(11) 99999-8888";
  f.aparelhoMarca = "Apple";
  f.aparelhoModelo = "iPhone 15";
  f.defeitoRelatado = "Tela quebrada";
  f.blocos = [
    novoServicoBlocoDiretoV3({
      id: "blc-1",
      nome: "Troca de tela",
      modo: "unico",
      garantiaModeloId: "tela",
      garantiaNaturezaV3: "duravel",
      opcoes: [
        novaOpcaoServicoDiretoV3({
          id: "opc-1",
          rotulo: "Original",
          valor: 450,
          custoV3: 180,
          garantiaDias: 90,
          prazoTexto: "2 horas",
        }),
      ],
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
    f.blocos[0]!.opcoes[0]!.garantiaDias = 30;
    const erro = validarOrcamentoDiretoFormV3(f);
    expect(erro).toMatch(/90 dias/);
  });

  it("bloqueia 0 dias mesmo em serviço marcado como não durável", () => {
    const f = formValidoBase();
    f.blocos = [
      novoServicoBlocoDiretoV3({
        nome: "Atualização de software",
        modo: "unico",
        garantiaModeloId: "software",
        garantiaNaturezaV3: "nao_duravel",
        opcoes: [novaOpcaoServicoDiretoV3({ valor: 80, garantiaDias: 0 })],
      }),
    ];
    const erro = validarOrcamentoDiretoFormV3(f);
    expect(erro).toMatch(/30 dias/);
  });

  it("aceita 30 dias em serviço não durável explícito e 180 dias em reparo durável", () => {
    const f = formValidoBase();
    f.blocos[0]!.opcoes[0]!.garantiaDias = 180;
    f.blocos.push(
      novoServicoBlocoDiretoV3({
        nome: "Backup e configuração",
        modo: "unico",
        garantiaModeloId: "software",
        garantiaNaturezaV3: "nao_duravel",
        opcoes: [novaOpcaoServicoDiretoV3({ valor: 70, garantiaDias: 30 })],
      }),
    );
    expect(validarOrcamentoDiretoFormV3(f)).toBeNull();
  });

  it("bloqueia alternativa com garantia abaixo do piso legal", () => {
    const f = formValidoBase();
    f.blocos = [
      novoServicoBlocoDiretoV3({
        nome: "Troca de tela",
        modo: "alternativas",
        garantiaModeloId: "tela",
        garantiaNaturezaV3: "duravel",
        opcoes: [
          novaOpcaoServicoDiretoV3({ rotulo: "Incell", valor: 350, garantiaDias: 30 }),
          novaOpcaoServicoDiretoV3({ rotulo: "Original", valor: 500, garantiaDias: 90 }),
        ],
      }),
    ];
    const erro = validarOrcamentoDiretoFormV3(f);
    expect(erro).toMatch(/90 dias/);
  });
});

describe("orcamento-direto-model — SERVIÇO → OPÇÕES DO SERVIÇO (sem cobrança duplicada)", () => {
  it("selecionar serviço do catálogo cria cartão apenas como identificação (valor inicial = 0)", () => {
    const bloco = novoServicoBlocoDiretoV3({
      nome: "Troca de tela",
      catalogoServicoId: "cat-tela-1",
      garantiaCatalogoDias: 180,
      prazoPadrao: "2 horas",
    });
    expect(bloco.nome).toBe("Troca de tela");
    expect(bloco.modo).toBe("unico");
    expect(bloco.opcoes).toHaveLength(1);
    expect(bloco.opcoes[0]!.valor).toBe(0);
    expect(bloco.opcoes[0]!.garantiaDias).toBe(180);
    expect(bloco.opcoes[0]!.prazoTexto).toBe("2 horas");
  });

  it("cenário canônico: Troca de tela (350/420/500) + Troca de bateria (200) → 550 / 620 / 700 sem duplicidade", () => {
    const f = formValidoBase();
    f.blocos = [
      novoServicoBlocoDiretoV3({
        id: "blc-tela",
        nome: "Troca de tela",
        modo: "alternativas",
        garantiaModeloId: "tela",
        garantiaNaturezaV3: "duravel",
        opcoes: [
          novaOpcaoServicoDiretoV3({ id: "op-incell", rotulo: "Incell", valor: 350, custoV3: 150, garantiaDias: 90 }),
          novaOpcaoServicoDiretoV3({ id: "op-prem", rotulo: "Premium", valor: 420, custoV3: 200, garantiaDias: 90 }),
          novaOpcaoServicoDiretoV3({ id: "op-orig", rotulo: "Original", valor: 500, custoV3: 260, garantiaDias: 180 }),
        ],
      }),
      novoServicoBlocoDiretoV3({
        id: "blc-bat",
        nome: "Troca de bateria",
        modo: "unico",
        garantiaModeloId: "bateria",
        garantiaNaturezaV3: "duravel",
        opcoes: [
          novaOpcaoServicoDiretoV3({ id: "op-bat", rotulo: "Premium", valor: 200, custoV3: 80, garantiaDias: 90 }),
        ],
      }),
    ];

    expect(validarOrcamentoDiretoFormV3(f)).toBeNull();
    const input = formToOrcamentoDiretoInputV3(f);
    // Apenas 1 serviço fixo (Troca de bateria) + 1 grupo (Troca de tela) — ZERO cobrança duplicada do título!
    expect(input.servicos).toHaveLength(1);
    expect(input.servicos[0]!.descricao).toBe("Troca de bateria (Premium)");
    expect(input.servicos[0]!.valor).toBe(200);
    expect(input.grupos).toHaveLength(1);
    expect(input.grupos[0]!.rotulo).toBe("Troca de tela");
    expect(input.grupos[0]!.variantes.map((v) => v.valor)).toEqual([350, 420, 500]);

    const tot = previaTotaisOrcamentoDiretoV3(f);
    expect(tot.faixa).toEqual({ min: 550, max: 700 });

    const view = montarPreviaClienteOrcamentoDiretoV3(f, { nomeFantasia: "RafaCell" }, "OS-0999");
    expect(view.grupos[0]!.variantes.map((v) => v.totalComOpcao)).toEqual([550, 620, 700]);

    const msg = montarMensagemOrcamentoDiretoV3(view);
    expect(msg).toContain("Incell + Troca de bateria (Premium): *R$ 550,00*");
    expect(msg).toContain("Premium + Troca de bateria (Premium): *R$ 620,00*");
    expect(msg).toContain("Original + Troca de bateria (Premium): *R$ 700,00*");
    expect(msg).toContain("de R$ 550,00 a R$ 700,00");
    expect(msg).not.toContain("1.470");
    expect(msg).not.toContain("*Opção*");
  });

  it("trocar de Preço único para Oferecer alternativas reaproveita dados e não cria cobrança duplicada", () => {
    const f = formValidoBase();
    f.blocos = [
      novoServicoBlocoDiretoV3({
        id: "blc-tela",
        nome: "Troca de tela",
        modo: "unico",
        opcoes: [
          novaOpcaoServicoDiretoV3({
            id: "op-1",
            rotulo: "Incell",
            valor: 350,
            custoV3: 150,
            garantiaDias: 90,
            prazoTexto: "2 horas",
          }),
        ],
      }),
    ];

    // Converte para alternativas
    const blocoAlt = alternarModoServicoBlocoV3(f.blocos[0]!, "alternativas");
    expect(blocoAlt.modo).toBe("alternativas");
    expect(blocoAlt.opcoes).toHaveLength(2);
    expect(blocoAlt.opcoes[0]!.rotulo).toBe("Incell");
    expect(blocoAlt.opcoes[0]!.valor).toBe(350);
    expect(blocoAlt.opcoes[0]!.custoV3).toBe(150);

    // Preenche segunda opção Original R$ 500
    blocoAlt.opcoes[1]!.rotulo = "Original";
    blocoAlt.opcoes[1]!.valor = 500;
    f.blocos = [blocoAlt];

    const input = formToOrcamentoDiretoInputV3(f);
    expect(input.servicos).toHaveLength(0); // Nenhuma cobrança fixa remanescente!
    expect(input.grupos).toHaveLength(1);
    expect(previaTotaisOrcamentoDiretoV3(f).faixa).toEqual({ min: 350, max: 500 });

    // Volta para preço único mantendo a primeira opção
    const blocoUnicoDeVolta = alternarModoServicoBlocoV3(blocoAlt, "unico");
    expect(blocoUnicoDeVolta.modo).toBe("unico");
    expect(blocoUnicoDeVolta.opcoes).toHaveLength(1);
    expect(blocoUnicoDeVolta.opcoes[0]!.valor).toBe(350);
  });

  it("suporta mão de obra separada e desconto geral sem perder regras de alternativas", () => {
    const f = formValidoBase();
    f.blocos = [
      novoServicoBlocoDiretoV3({
        nome: "Tela de reposição",
        modo: "alternativas",
        opcoes: [
          novaOpcaoServicoDiretoV3({ rotulo: "Incell", valor: 250, garantiaDias: 90 }),
          novaOpcaoServicoDiretoV3({ rotulo: "Original", valor: 450, garantiaDias: 180 }),
        ],
      }),
    ];
    f.extrasSeparados = [
      novoServicoItemDiretoV3({
        descricao: "Mão de obra técnica",
        valor: 80,
        garantiaModeloId: "personalizado",
        garantiaNaturezaV3: "duravel",
        garantiaDiasV3: 90,
      }),
    ];
    f.desconto = 30;

    const tot = previaTotaisOrcamentoDiretoV3(f);
    // (250 + 80 - 30) = 300 .. (450 + 80 - 30) = 500
    expect(tot.faixa).toEqual({ min: 300, max: 500 });
    expect(validarOrcamentoDiretoFormV3(f)).toBeNull();
  });

  it("com opção escolhida no grupo, total vira exato (sem somar a outra alternativa)", () => {
    const f = formValidoBase();
    f.blocos = [
      novoServicoBlocoDiretoV3({
        nome: "Troca de tela",
        modo: "alternativas",
        opcoes: [
          novaOpcaoServicoDiretoV3({ id: "v1", rotulo: "Incell", valor: 350, garantiaDias: 90 }),
          novaOpcaoServicoDiretoV3({ id: "v2", rotulo: "Original", valor: 500, garantiaDias: 180, selecionadaV3: true }),
        ],
      }),
      novoServicoBlocoDiretoV3({
        nome: "Limpeza",
        modo: "unico",
        garantiaModeloId: "limpeza_tecnica",
        garantiaNaturezaV3: "nao_duravel",
        opcoes: [novaOpcaoServicoDiretoV3({ valor: 50, garantiaDias: 30 })],
      }),
    ];

    const tot = previaTotaisOrcamentoDiretoV3(f);
    expect(tot.faixa).toBeUndefined();
    expect(tot.total).toBe(550);

    const { servicos, gruposV3 } = montarLinhasOrcamentoDiretoV3(formToOrcamentoDiretoInputV3(f));
    expect(gruposV3).toHaveLength(1);
    expect(servicos.filter((s) => s.grupoId === gruposV3[0]!.id)).toHaveLength(2);
  });

  it("impede propostas incompletas (opção sem nome, nome duplicado ou valor <= 0) e omite vazias da prévia", () => {
    const f = formValidoBase();
    f.blocos = [
      novoServicoBlocoDiretoV3({
        nome: "Troca de tela",
        modo: "alternativas",
        opcoes: [
          novaOpcaoServicoDiretoV3({ rotulo: "Original", valor: 500, garantiaDias: 90 }),
          novaOpcaoServicoDiretoV3({ rotulo: "", valor: 0, garantiaDias: 90 }),
        ],
      }),
    ];

    // Prévia ao vivo ignora a opção vazia (nunca imprime "*Opção*")
    const view = montarPreviaClienteOrcamentoDiretoV3(f, { nomeFantasia: "RafaCell" }, "PRÉVIA");
    const msg = montarMensagemOrcamentoDiretoV3(view);
    expect(msg).not.toContain("*Opção*");
    expect(msg).not.toContain("R$ 0,00");

    // Validação bloqueia salvar proposta incompleta
    expect(validarOrcamentoDiretoFormV3(f)).toMatch(/nome da opção 2/i);

    // Nomes duplicados também bloqueiam
    f.blocos[0]!.opcoes[1]!.rotulo = "original";
    f.blocos[0]!.opcoes[1]!.valor = 350;
    expect(validarOrcamentoDiretoFormV3(f)).toMatch(/mesmo nome/i);

    // Preço zero em preço único não-cortesia bloqueia
    const fZero = formValidoBase();
    fZero.blocos[0]!.opcoes[0]!.valor = 0;
    expect(validarOrcamentoDiretoFormV3(fZero)).toMatch(/maior que R\$ 0,00/i);
  });
});

describe("orcamento-direto-model — lucro bruto por opção e privacidade", () => {
  it("desconta brindes, quantidade, descontos individuais e geral sem cobrar cortesia", () => {
    const f = formValidoBase();
    f.blocos[0]!.opcoes[0]!.desconto = 30;
    f.pecas = [
      { id: "brinde", nome: "Película", quantidade: 2, valorUnitario: 0, custoUnitario: 5, kindV3: "brinde" },
      { id: "peca", nome: "Cabo", quantidade: 2, valorUnitario: 30, desconto: 10, custoUnitario: 10, kindV3: "cobrado" },
    ];
    f.extrasSeparados = [
      novoServicoItemDiretoV3({ descricao: "Cortesia", kindV3: "brinde", custoV3: 15 }),
      novoServicoItemDiretoV3({ descricao: "Mão de obra", valor: 50, desconto: 5, custoV3: 10 }),
    ];
    f.desconto = 20;
    const totais = previaTotaisOrcamentoDiretoV3(f);
    expect(totais.total).toBe(495);
    expect(calcularResumoInternoOrcamentoDiretoV3(f).exato).toEqual({ custo: 235, lucroBruto: 260 });
    expect(calcularResumoInternoOrcamentoDiretoV3(f).exato?.lucroBruto).toBe(totais.lucro);
    delete f.pecas[0]!.custoUnitario;
    expect(calcularResumoInternoOrcamentoDiretoV3(f)).toMatchObject({ itensSemCusto: 1 });
    expect(calcularResumoInternoOrcamentoDiretoV3(f).exato).toBeUndefined();
  });

  it("preserva desconto das alternativas e calcula a faixa com piso zero de receita", () => {
    const f = formValidoBase();
    f.blocos[0]!.modo = "alternativas";
    f.blocos[0]!.opcoes = [
      novaOpcaoServicoDiretoV3({ rotulo: "Incell", valor: 350, desconto: 50, custoV3: 100 }),
      novaOpcaoServicoDiretoV3({ rotulo: "Original", valor: 500, desconto: 20, custoV3: 240 }),
    ];
    f.pecas = [{ id: "brinde", nome: "Capinha", quantidade: 1, valorUnitario: 0, custoUnitario: 15, kindV3: "brinde" }];
    f.desconto = 20;
    expect(calcularResumoInternoOrcamentoDiretoV3(f).faixaLucro).toEqual({ min: 165, max: 205 });
    expect(montarPreviaClienteOrcamentoDiretoV3(f).grupos[0]!.variantes[0]!.valorVariante).toBe(300);
    f.desconto = 400;
    expect(calcularResumoInternoOrcamentoDiretoV3(f).faixaLucro).toEqual({ min: -175, max: -115 });
    f.blocos[0]!.opcoes[0]!.selecionadaV3 = true;
    delete f.blocos[0]!.opcoes[1]!.custoV3;
    expect(calcularResumoInternoOrcamentoDiretoV3(f).exato).toEqual({ custo: 115, lucroBruto: -115 });
  });
  it("calcula lucro bruto por opção e não exibe lucro único enganoso antes da escolha", () => {
    const f = formValidoBase();
    f.blocos = [
      novoServicoBlocoDiretoV3({
        id: "b1",
        nome: "Troca de tela",
        modo: "alternativas",
        opcoes: [
          novaOpcaoServicoDiretoV3({ id: "o1", rotulo: "Incell", valor: 350, custoV3: 150, garantiaDias: 90 }),
          novaOpcaoServicoDiretoV3({ id: "o2", rotulo: "Original", valor: 500, garantiaDias: 90 }),
        ],
      }),
    ];

    // Com custo faltando em 1 opção: sinaliza itensSemCusto e NÃO inventa faixaLucro ou exato
    const rParcial = calcularResumoInternoOrcamentoDiretoV3(f);
    expect(rParcial.temAlternativas).toBe(true);
    expect(rParcial.exato).toBeUndefined();
    expect(rParcial.faixaLucro).toBeUndefined();
    expect(rParcial.itensSemCusto).toBe(1);
    expect(rParcial.porOpcao).toEqual([
      expect.objectContaining({ rotuloOpcao: "Incell", custo: 150, lucroBruto: 200, custoNaoInformado: false }),
      expect.objectContaining({ rotuloOpcao: "Original", custo: null, lucroBruto: null, custoNaoInformado: true }),
    ]);

    // Preenchendo todos os custos: mostra faixa de lucro bruto estimado (200 a 260)
    f.blocos[0]!.opcoes[1]!.custoV3 = 240;
    const rCompleto = calcularResumoInternoOrcamentoDiretoV3(f);
    expect(rCompleto.itensSemCusto).toBe(0);
    expect(rCompleto.exato).toBeUndefined();
    expect(rCompleto.faixaLucro).toEqual({ min: 200, max: 260 });
  });

  it("nunca vaza custo, lucro, margem nem observação interna na prévia e mensagem", () => {
    const f = formValidoBase();
    f.observacaoCliente = "Parcelamos em até 3x.";
    const view = montarPreviaClienteOrcamentoDiretoV3(f, { nomeFantasia: "Loja 1 - RafaCell" }, "OS-0123");
    const msg = montarMensagemOrcamentoDiretoV3(view);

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

  it("formFromOrcamentoV3 hidrata blocos corretamente e omite custos quando podeVerCustos=false", () => {
    const os = {
      id: "os-1",
      codigo: "OS-100",
      cliente: { id: "c1", nome: "João", telefone: "11999990000" },
      equipamento: { marca: "Samsung", modelo: "A54", defeitoRelatado: "Tela" },
      orcamento: {
        id: "orc-1",
        status: "enviado",
        desconto: 0,
        total: 550,
        criadoEm: "2026-12-28T10:00:00.000Z",
        gruposV3: [{ id: "g1", rotulo: "Troca de tela", regra: "escolha_1" }],
        servicos: [
          {
            id: "v1",
            grupoId: "g1",
            descricao: "Incell",
            valor: 350,
            desconto: 25,
            custoV3: 150,
            garantiaModeloId: "tela",
            varianteV3: { rotulo: "Incell", garantiaDias: 90 },
          },
          {
            id: "v2",
            grupoId: "g1",
            descricao: "Original",
            valor: 500,
            custoV3: 250,
            garantiaModeloId: "tela",
            varianteV3: { rotulo: "Original", garantiaDias: 180 },
          },
          {
            id: "s1",
            descricao: "Troca de bateria (Premium)",
            valor: 200,
            desconto: 10,
            custoV3: 80,
            garantiaDiasV3: 90,
            garantiaModeloId: "bateria",
          },
        ],
        pecas: [{ id: "p1", nome: "Cola", quantidade: 1, valorUnitario: 10, custoUnitario: 4 }],
      },
      comercialV4: { tipo: "orcamento_pre_os", statusComercial: "enviado", observacaoInterna: "Segredo" },
    } as unknown as OrdemServico;

    const semPerm = formFromOrcamentoV3(os, { podeVerCustos: false, modo: "duplicar" });
    expect(semPerm.blocos).toHaveLength(2);
    expect(semPerm.blocos[0]!.modo).toBe("alternativas");
    expect(semPerm.blocos[0]!.nome).toBe("Troca de tela");
    expect(semPerm.blocos[0]!.opcoes[0]?.custoV3).toBeUndefined();
    expect(semPerm.blocos[1]!.modo).toBe("unico");
    expect(semPerm.blocos[1]!.nome).toBe("Troca de bateria");
    expect(semPerm.blocos[1]!.opcoes[0]!.rotulo).toBe("Premium");
    expect(semPerm.blocos[1]!.opcoes[0]?.custoV3).toBeUndefined();
    expect(semPerm.pecas[0]?.custoUnitario).toBeUndefined();
    expect(semPerm.observacaoInterna).toBe("");

    const comPerm = formFromOrcamentoV3(os, { podeVerCustos: true, modo: "editar" });
    expect(comPerm.blocos[0]!.opcoes[0]?.custoV3).toBe(150);
    expect(comPerm.blocos[1]!.opcoes[0]?.custoV3).toBe(80);
    expect(comPerm.pecas[0]?.custoUnitario).toBe(4);
    expect(comPerm.blocos[0]!.opcoes[0]?.desconto).toBe(25);
    expect(comPerm.blocos[1]!.opcoes[0]?.desconto).toBe(10);
    const linhas = montarLinhasOrcamentoDiretoV3(formToOrcamentoDiretoInputV3(comPerm));
    expect(linhas.servicos.find((s) => s.id === "v1")?.desconto).toBe(25);
    expect(linhas.servicos.find((s) => s.id === "s1")?.desconto).toBe(10);
    expect(comPerm.observacaoInterna).toBe("Segredo");
    // Round-trip sem cobrança duplicada
    expect(validarOrcamentoDiretoInputV3(formToOrcamentoDiretoInputV3(comPerm), { modo: "editar" })).toBeNull();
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
