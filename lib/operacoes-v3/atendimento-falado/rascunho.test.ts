import { describe, expect, it } from "vitest";
import { loadCatalogoIndex } from "@/lib/catalogo-aparelhos/catalogo-loader";
import { validarNovaOSDraftV3 } from "@/lib/operacoes-v3/nova-os-model";
import { montarLinhasOrcamentoDiretoV3, validarOrcamentoDiretoInputV3 } from "@/lib/operacoes-v3/orcamento-direto-model";
import { nomesDoCatalogo } from "./aparelho";
import { completarDdd, lerFrase, type FraseLida } from "./frase";
import {
  aplicarPrecoDaLoja, atendimentoVazio, donoDoTelefone, escolherOpcao, garantiaDoServico, mensagemDaOS, novaOpcaoRascunho, novoServicoRascunho, oQueFalta, paraOrcamento, paraOS, rascunhoDaLeitura, totalDoAtendimento,
  type AtendimentoRascunho,
} from "./rascunho";
import type { ApoioAtendimento } from "./tipos";

const hoje = "2027-01-02";
const nomes = nomesDoCatalogo(loadCatalogoIndex());
const semApoio: ApoioAtendimento = { clientes: [], clienteCerto: null, precos: null };
const comDdd = (f: FraseLida): FraseLida => ({ ...f, telefone: completarDdd(f.telefone, "(14) 3333-0000") });
const daFrase = (texto: string, apoio: Partial<ApoioAtendimento> = {}) =>
  rascunhoDaLeitura({ ...semApoio, ...apoio, frase: comDdd(lerFrase(texto, { hoje, nomes })) });
const completo = (parte: Partial<AtendimentoRascunho> = {}): AtendimentoRascunho => ({
  ...atendimentoVazio(), nome: "João", telefone: "(14) 99111-0001", marca: "Apple", modelo: "iPhone 11", servicos: [novoServicoRascunho({ nome: "Troca de tela", valor: 350 })], ...parte,
});

describe("da frase até o orçamento", () => {
  it("o exemplo sai pronto para salvar", () => {
    const r = daFrase("Orçamento para o João, 99111-0001, iPhone 11, trocar a tela, 350, fica pronto amanhã");
    expect(r).toMatchObject({ nome: "João", telefone: "14991110001", marca: "Apple", modelo: "iPhone 11", prazoTexto: "Amanhã, 03/01", previsaoDia: "2027-01-03" });
    const o = paraOrcamento(r, hoje);
    expect(o.ok).toBe(true);
    if (!o.ok) return;
    expect(validarOrcamentoDiretoInputV3(o.input)).toBeNull();
    expect(o.input.cliente).toEqual({ modo: "novo", nome: "João", telefone: "14991110001" });
    expect(o.input.servicos).toEqual([expect.objectContaining({ descricao: "Troca de tela", valor: 350, garantiaDiasV3: 90, prazoTextoV3: "Amanhã, 03/01", garantiaModeloId: "tela" })]);
    expect(montarLinhasOrcamentoDiretoV3(o.input).servicos).toHaveLength(1);
  });

  it("usa a validade escolhida nas Configurações", () => {
    expect(paraOrcamento(completo(), hoje, 15)).toMatchObject({ ok: true, input: { validadeDias: 15 } });
    expect(paraOrcamento(completo(), hoje)).toMatchObject({ ok: true, input: { validadeDias: 7 } });
  });

  it("todo serviço reconhecido passa nas regras do orçamento e da O.S.", () => {
    for (const nome of [
      "Aplicação de película", "Troca da tampa traseira", "Troca da lente da câmera", "Troca da câmera traseira", "Troca da câmera frontal", "Troca da câmera", "Troca do conector de carga", "Troca de tela", "Troca de bateria",
      "Troca do alto-falante", "Troca do microfone", "Troca do botão", "Reparo na placa", "Desbloqueio", "Formatação e atualização de software", "Limpeza e desoxidação", "Backup e transferência de dados", "Diagnóstico",
      "Conserto de carcaça", "Troca de tela e troca de bateria", "Troca de tela e aplicação de película",
    ]) {
      const r = completo({ servicos: [novoServicoRascunho({ nome, valor: 100 })] });
      const o = paraOrcamento(r, hoje);
      expect(o, nome).toMatchObject({ ok: true });
      const os = paraOS(r);
      expect(os, nome).toMatchObject({ ok: true });
      if (os.ok) expect(validarNovaOSDraftV3(os.draft), nome).toBeNull();
    }
  });

  it("garantia dita abaixo da lei sobe para o mínimo; acima é respeitada", () => {
    const dias = (garantiaDias: number | null) => {
      const o = paraOrcamento(completo({ servicos: [novoServicoRascunho({ nome: "Troca de tela", valor: 350, garantiaDias })] }), hoje);
      return o.ok ? o.input.servicos[0]!.garantiaDiasV3 : null;
    };
    expect([dias(null), dias(30), dias(180)]).toEqual([90, 90, 180]);
    expect(garantiaDoServico("Formatação e atualização de software").minimo).toBe(30);
  });
});

describe("cliente", () => {
  const ana = { id: "c1", nome: "Ana Paula de Souza", telefone: "(14) 99222-0002" };

  it("cliente certo entra com o nome e o telefone do cadastro", () => {
    const r = daFrase("Ana Paula, 99222-0002, iPhone 12, bateria 280", { clientes: [ana], clienteCerto: "c1" });
    expect(r).toMatchObject({ clienteId: "c1", nome: "Ana Paula de Souza", telefone: "14992220002" });
    const o = paraOrcamento(r, hoje);
    expect(o.ok && o.input.cliente).toMatchObject({ modo: "existente", clienteId: "c1" });
  });

  it("na dúvida não liga ao cadastro", () => {
    expect(daFrase("Ana, iPhone 12, bateria 280", { clientes: [ana], clienteCerto: null })).toMatchObject({ clienteId: null, nome: "Ana", telefone: "" });
  });
});

describe("preço da loja", () => {
  const telas: ApoioAtendimento["precos"] = { origem: "telas", opcoes: [{ rotulo: "Incell", centavos: 32000, garantiaDias: 90 }, { rotulo: "Original", centavos: 65000, garantiaDias: 180 }] };

  it("o preço dito vale mais que o do cadastro", () => {
    expect(daFrase("João, iPhone 11, tela 350", { precos: telas }).servicos[0]).toMatchObject({ valor: 350, opcoes: [], daLoja: false });
  });

  it("sem preço dito, as opções da tabela vão para o cliente escolher", () => {
    const r = daFrase("João, 99111-0001, iPhone 11, tela", { precos: telas });
    expect(r.servicos[0]).toMatchObject({ valor: null, daLoja: true });
    const o = paraOrcamento(r, hoje);
    expect(o.ok && o.input.grupos[0]!.variantes.map((v) => [v.rotulo, v.valor, v.garantiaDias])).toEqual([["Incell", 320, 90], ["Original", 650, 180]]);
    expect(oQueFalta(r, "os")).toMatchObject({ campo: "valor" });
    const escolhido = escolherOpcao(r.servicos[0]!, r.servicos[0]!.opcoes[1]!.id);
    expect(escolhido).toMatchObject({ nome: "Troca de tela (Original)", valor: 650, garantiaDias: 180, opcoes: [] });
    expect(paraOS({ ...r, servicos: [escolhido] }).ok).toBe(true);
  });

  it("um preço só no cadastro preenche o valor", () => {
    expect(aplicarPrecoDaLoja(novoServicoRascunho({ nome: "Troca de bateria" }), { origem: "servicos", opcoes: [{ rotulo: "Troca de bateria iPhone 11", centavos: 25000, garantiaDias: 120 }] })).toMatchObject({
      nome: "Troca de bateria", valor: 250, garantiaDias: 120, daLoja: true,
    });
  });
});

describe("o que falta", () => {
  it.each([
    [{ nome: "" }, "cliente", "cliente"],
    [{ telefone: "" }, "telefone", null],
    [{ telefone: "99111-0001" }, "telefone", "telefone"],
    [{ modelo: "" }, "aparelho", "aparelho"],
    [{ marca: "" }, "aparelho", "aparelho"],
    [{ servicos: [] }, "servico", "servico"],
    [{ servicos: [novoServicoRascunho({ nome: "Troca de tela" })] }, "valor", null],
    [{ servicos: [novoServicoRascunho({ valor: 100 })] }, "servico", "servico"],
  ] as const)("%j", (parte, noOrcamento, naOS) => {
    const r = completo(parte as Partial<AtendimentoRascunho>);
    expect(oQueFalta(r, "orcamento")?.campo ?? null).toBe(noOrcamento);
    expect(oQueFalta(r, "os")?.campo ?? null).toBe(naOS);
  });

  it("dois serviços sem nenhum texto não travam e contam no total", () => {
    const r = completo({ servicos: [novoServicoRascunho({ nome: "Troca de tela", valor: 350.1 }), novoServicoRascunho({ nome: "Troca de bateria", valor: 200.2 }), novoServicoRascunho()] });
    expect(totalDoAtendimento(r)).toBe(550.3);
    expect(paraOrcamento(r, hoje)).toMatchObject({ ok: true });
  });
});

describe("ordem de serviço", () => {
  const agora = new Date("2027-01-02T13:00:00-03:00");

  it("leva itens, prazo e defeito; o servidor recebe tudo pronto", () => {
    const os = paraOS(completo({ defeito: "Tela quebrada", prazoTexto: "Amanhã, 03/01 às 15h", previsaoDia: "2027-01-03", previsaoHora: "15:00" }), agora);
    expect(os.ok).toBe(true);
    if (!os.ok) return;
    expect(os.draft).toMatchObject({
      cliente: { nome: "João", telefone: "(14) 99111-0001" }, equipamento: { tipo: "Smartphone", marca: "Apple", modelo: "iPhone 11" }, problema: { defeitoRelatado: "Tela quebrada" },
      recepcao: { dataEntrada: agora.toISOString(), previsaoEntrega: "2027-01-03T18:00:00.000Z" },
      itens: [{ descricao: "Troca de tela", valorUnitario: 350, garantiaDias: 90, garantiaModeloId: "tela", baixaEstoque: false }],
    });
  });

  it("serviço sem preço não vira cobrança", () => {
    const os = paraOS(completo({ modelo: "Notebook", marca: "Dell", servicos: [novoServicoRascunho({ nome: "Diagnóstico" })], defeito: "Não liga" }), agora);
    expect(os.ok && os.draft.itens).toEqual([]);
    expect(os.ok && os.draft.problema.defeitoRelatado).toBe("Não liga. Diagnóstico");
    expect(os.ok && os.draft.equipamento.tipo).toBe("Notebook");
  });

  it("a mensagem só repete o que foi conferido", () => {
    const texto = mensagemDaOS(completo({ prazoTexto: "Amanhã, 03/01" }), "Loja Teste", "OS-10");
    expect(texto).toContain("Olá, João! Aqui é da *Loja Teste*");
    expect(texto).toContain("🔧 Troca de tela: R$ 350,00");
    expect(texto).toContain("Previsão: Amanhã, 03/01");
    expect(mensagemDaOS(completo({ servicos: [novoServicoRascunho({ nome: "Diagnóstico" })] }), "Loja Teste", "OS-10")).not.toContain("R$");
    expect(novaOpcaoRascunho("Incell", 320).garantiaDias).toBeNull();
  });
});

describe("qual serviço abrir quando falta algo", () => {
  const tela = novoServicoRascunho({ nome: "Troca de tela", opcoes: [novaOpcaoRascunho("Entrada", 380, 90), novaOpcaoRascunho("Top", 1040, 365)] });
  const bateria = novoServicoRascunho({ nome: "Troca de bateria" });
  const r = completo({ servicos: [tela, bateria] });

  it("no orçamento, as opções de tela podem ir assim; falta é o valor da bateria", () => {
    expect(oQueFalta(r, "orcamento")).toMatchObject({ campo: "valor", servicoId: bateria.id });
  });

  it("na O.S., precisa saber qual tela vai ser colocada", () => {
    expect(oQueFalta(r, "os")).toMatchObject({ campo: "valor", servicoId: tela.id });
  });
});

describe("telefone que já é de outro cadastro", () => {
  const maria = { id: "m", nome: "Maria", telefone: "5514991110001" };
  it("avisa antes de salvar, em qualquer escrita do número", () => {
    expect(donoDoTelefone(completo(), [maria])).toBe(maria);
  });
  it("não atrapalha quem já escolheu o cliente nem número diferente", () => {
    expect(donoDoTelefone(completo({ clienteId: "m" }), [maria])).toBeUndefined();
    expect(donoDoTelefone(completo({ telefone: "(11) 99111-0001" }), [maria])).toBeUndefined();
    expect(donoDoTelefone(completo({ telefone: "" }), [{ ...maria, telefone: "" }])).toBeUndefined();
  });
});
