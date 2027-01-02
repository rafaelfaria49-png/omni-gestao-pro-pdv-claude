import { describe, expect, it } from "vitest";
import { loadCatalogoIndex } from "@/lib/catalogo-aparelhos/catalogo-loader";
import { nomesDoCatalogo } from "./aparelho";
import { completarDdd, lerFrase, periodoEmDias, prazoEscrito } from "./frase";

// Sábado.
const hoje = "2027-01-02";
const nomes = nomesDoCatalogo(loadCatalogoIndex());
const ler = (texto: string) => lerFrase(texto, { hoje, nomes });
const aparelho = (texto: string) => {
  const a = ler(texto).aparelho;
  return a ? `${a.marca} ${a.modelo}` : "";
};

describe("frase completa", () => {
  it("entende a frase do exemplo", () => {
    expect(ler("Orçamento para o João, 99111-0001, iPhone 11, trocar a tela, 350, fica pronto amanhã")).toMatchObject({
      tipo: "orcamento", nome: "João", telefone: "991110001", aparelho: { marca: "Apple", modelo: "iPhone 11" },
      servicos: [{ nome: "Troca de tela", centavos: 35000 }], prazoTexto: "Amanhã, 03/01", previsao: { dia: "2027-01-03", hora: "" },
    });
  });

  it("não depende de vírgula, ordem nem maiúscula", () => {
    const esperado = { nome: "João", telefone: "14991110001", servicos: [{ nome: "Troca de tela", centavos: 35000 }] };
    for (const texto of [
      "joão 14 99111-0001 iphone 11 trocar a tela 350",
      "iphone 11 do joão trocar a tela 350 reais telefone 14991110001",
      "Troca a tela do iPhone 11 do João por R$ 350,00 (14) 99111-0001",
      "João, (14) 9 9111 0001. iPhone 11. Troca de tela. R$350",
    ]) {
      const lida = ler(texto);
      expect(lida, texto).toMatchObject(esperado);
      expect(lida.aparelho, texto).toEqual({ marca: "Apple", modelo: "iPhone 11" });
    }
  });

  it("lê o jeito falado, com números por extenso", () => {
    expect(ler("Faz um orçamento pra dona Maria Aparecida, o celular dela é um Galaxy A54, a tela tá quebrada, vai ficar em quatrocentos e oitenta reais, entrego na segunda-feira às três da tarde")).toMatchObject({
      tipo: "orcamento", nome: "Maria Aparecida", aparelho: { marca: "Samsung", modelo: "Galaxy A54" },
      servicos: [{ nome: "Troca de tela", centavos: 48000 }], defeito: "Tela tá quebrada",
      prazoTexto: "Segunda, 04/01 às 15h", previsao: { dia: "2027-01-04", hora: "15:00" },
    });
  });

  it("reconhece abertura de O.S.", () => {
    const lida = ler("Abre uma OS pro Carlos da Silva, ele deixou aqui um Moto G54, não carrega, fica pronto em 2 horas, 180 reais com garantia de 90 dias");
    expect(lida).toMatchObject({
      tipo: "os", nome: "Carlos da Silva", servicos: [{ nome: "Troca do conector de carga", centavos: 18000 }],
      defeito: "Não carrega", prazoTexto: "2 horas", garantiaDias: 90,
    });
    expect(lida.aparelho?.marca).toBe("Motorola");
  });

  it("separa o preço de cada serviço e junta quando o preço é um só", () => {
    expect(ler("Ana, iPhone 12, tela 600 e bateria 250").servicos).toEqual([{ nome: "Troca de tela", centavos: 60000 }, { nome: "Troca de bateria", centavos: 25000 }]);
    expect(ler("Ana, iPhone 12, trocar tela e bateria, 800").servicos).toEqual([{ nome: "Troca de tela e troca de bateria", centavos: 80000 }]);
  });
});

describe("mais de um preço", () => {
  const dois = [{ nome: "Troca de tela", centavos: 120000 }, { nome: "Troca de bateria", centavos: 40000 }];
  it.each(["Diego, iPhone 14, bateria e tela, tela 1200, bateria 400", "Diego, iPhone 14, trocar tela e bateria, 1200 a tela e 400 a bateria", "Diego, iPhone 14, tela R$ 1.200,00 e bateria R$ 400,00"])("%s", (texto) => {
    expect(ler(texto).servicos).toEqual(expect.arrayContaining(dois));
    expect(ler(texto).avisos).toEqual([]);
  });

  it("qualidades viram opções para o cliente escolher", () => {
    expect(ler("orçamento tela a54 original 650 paralela 350 cliente bruno").servicos).toEqual([
      { nome: "Troca de tela", centavos: null, opcoes: [{ rotulo: "Original", centavos: 65000 }, { rotulo: "Paralela", centavos: 35000 }] },
    ]);
  });

  it("na dúvida não chuta e avisa", () => {
    const lida = ler("Ana, iPhone 11, tela e bateria, 500, 300, 200");
    expect(lida.servicos.map((s) => s.centavos)).toEqual([null, null]);
    expect(lida.avisos).toHaveLength(1);
  });
});

describe("o que não foi dito fica vazio", () => {
  it("nunca inventa preço, telefone ou prazo", () => {
    expect(ler("Pedro, iPhone 11, trocar a tela")).toMatchObject({ nome: "Pedro", telefone: "", servicos: [{ nome: "Troca de tela", centavos: null }], prazoTexto: "", previsao: null, garantiaDias: null });
    expect(ler("bom dia")).toMatchObject({ nome: "", aparelho: null, servicos: [], telefone: "" });
  });

  it("número do aparelho, prazo, garantia, memória e parcelas não viram preço", () => {
    for (const texto of ["iPhone 13 de 128 GB do Pedro, trocar bateria, 3 dias", "Pedro, Galaxy A15, tela, garantia de 90 dias, em 3x", "Pedro, Redmi Note 12, tela, dia 15", "Pedro, Galaxy S23, tela, 15/01"]) {
      expect(ler(texto).servicos[0]?.centavos, texto).toBeNull();
    }
  });

  it("sinal não é o preço e a pessoa é avisada", () => {
    const lida = ler("OS da Ana, iPhone 11, tela, 350, deixou 100 de sinal");
    expect(lida.servicos).toEqual([{ nome: "Troca de tela", centavos: 35000 }]);
    expect(lida.avisos).toHaveLength(1);
  });
});

describe("aparelho", () => {
  it.each([
    ["tela do iphone 11 pro max", "Apple iPhone 11 Pro Max"],
    ["tela do iphone 11 pro", "Apple iPhone 11 Pro"],
    ["bateria iphone xr", "Apple iPhone XR"],
    ["tela a15", "Samsung Galaxy A15"],
    ["tela samsung a15 5g", "Samsung Galaxy A15 5G"],
    ["tela do g54", "Motorola Moto G54"],
    ["redmi note 12 tela", "Redmi Redmi Note 12"],
    ["tela do iphone13", "Apple iPhone 13"],
  ])("%s", (texto, esperado) => {
    expect(aparelho(texto).replace(/\s+/g, " ")).toBe(esperado.replace("Redmi Redmi", "Redmi"));
  });

  it("DDD 11 logo depois de outro número não confunde o aparelho", () => {
    expect(ler("Ana 11 99111-0001 iphone 12 tela 500")).toMatchObject({ nome: "Ana", telefone: "11991110001", aparelho: { modelo: "iPhone 12" } });
    expect(ler("Ana iphone 11 99111-0001 tela 500")).toMatchObject({ nome: "Ana", telefone: "991110001", aparelho: { modelo: "iPhone 11" } });
  });

  it("fora do catálogo guarda o que foi dito", () => {
    expect(ler("notebook Dell do Marcos não liga").aparelho).toEqual({ marca: "Dell", modelo: "Notebook" });
    expect(ler("notebook Dell do Marcos não liga")).toMatchObject({ nome: "Marcos", servicos: [{ nome: "Diagnóstico", centavos: null }], defeito: "Não liga" });
  });
});

describe("prazo", () => {
  it.each([
    ["fica pronto hoje às 17h", "Hoje às 17h", "2027-01-02", "17:00"],
    ["pronto na hora", "Na hora", "2027-01-02", ""],
    ["em uma hora", "1 hora", "2027-01-02", ""],
    ["em meia hora", "30 minutos", "2027-01-02", ""],
    ["entrego em 3 dias", "3 dias, até 05/01", "2027-01-05", ""],
    ["em 2 dias úteis", "2 dias úteis, até 05/01", "2027-01-05", ""],
    ["pra sexta", "Sexta, 08/01", "2027-01-08", ""],
    ["pronto dia 15", "Sexta, 15/01", "2027-01-15", ""],
    ["fica pronto às cinco da tarde", "Hoje às 17h", "2027-01-02", "17:00"],
    ["amanhã de manhã", "Amanhã, 03/01, de manhã", "2027-01-03", ""],
  ])("%s", (dito, texto, dia, hora) => {
    expect(ler(`João, iPhone 11, tela 350, ${dito}`)).toMatchObject({ nome: "João", prazoTexto: texto, previsao: { dia, hora }, servicos: [{ centavos: 35000 }] });
  });

  it("dia em que o aparelho chegou não é prazo", () => {
    expect(ler("João deixou hoje um iPhone 11 com a tela quebrada")).toMatchObject({ nome: "João", prazoTexto: "", previsao: null });
  });
});

describe("nome do cliente", () => {
  it.each([
    ["orçamento pra Rachel, iPhone 11, tela", "Rachel"],
    ["O.S. do seu Abraão dos Passos, Galaxy A15, bateria", "Abraão dos Passos"],
    ["cliente: Ana Paula de Souza; iPhone 11; tela", "Ana Paula de Souza"],
    ["a dona Rosa trouxe um iPhone 11 rosa com a tela trincada", "Rosa"],
    ["troca a tela do iPhone 11 preto da Estela", "Estela"],
    ["MARIA SILVA IPHONE 11 TELA 350", "Maria Silva"],
    ["Preciso de um orçamento de tela para iPhone 11", ""],
    ["Trocar bateria do iPhone 12, 250 reais, pronto hoje", ""],
  ])("%s", (texto, nome) => {
    expect(ler(texto).nome).toBe(nome);
  });
});

describe("apoios", () => {
  it("completa o DDD da loja só quando falta", () => {
    expect(completarDdd("991110001", "(14) 3333-0000")).toBe("14991110001");
    expect(completarDdd("991110001", "5514933330000")).toBe("14991110001");
    expect(completarDdd("11991110001", "(14) 3333-0000")).toBe("11991110001");
    expect(completarDdd("991110001", "")).toBe("991110001");
    expect(completarDdd("991110001", "(00) 00000-0000")).toBe("991110001");
  });

  it.each([
    ["sexta às 15h", { previsaoDia: "2027-01-08", previsaoHora: "15:00" }],
    ["Amanhã", { previsaoDia: "2027-01-03", previsaoHora: "" }],
    ["3 dias", { previsaoDia: "2027-01-05", previsaoHora: "" }],
    ["1 semana", { previsaoDia: "2027-01-09", previsaoHora: "" }],
    ["dia 10", { previsaoDia: "2027-01-10", previsaoHora: "" }],
  ])("prazo escrito à mão: %s", (texto, esperado) => {
    expect(prazoEscrito(texto, "2027-01-02")).toMatchObject(esperado);
  });

  it("prazo que não é data fica como foi escrito", () => {
    expect(prazoEscrito(" quando chegar a peça ", "2027-01-02")).toEqual({ prazoTexto: "quando chegar a peça", previsaoDia: "", previsaoHora: "" });
    expect(prazoEscrito("", "2027-01-02")).toEqual({ prazoTexto: "", previsaoDia: "", previsaoHora: "" });
  });

  it("período em dias", () => {
    expect([periodoEmDias("90 dias"), periodoEmDias("6 meses"), periodoEmDias("1 ano"), periodoEmDias("sem garantia")]).toEqual([90, 180, 365, null]);
  });
});
