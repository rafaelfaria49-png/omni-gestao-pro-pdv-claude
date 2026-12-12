// GOAL OPS-V4-MULTI-SERVICOS-UI-003 — UX multi-serviço (lógica pura).
// Interação DOM (dropdown/foco) é verificada em browser; aqui cobre-se toda a
// regra testável sem DOM: busca, snapshot, linhas, totais e compatibilidade.
import { describe, expect, it } from "vitest";
import { filtrarServicosCatalogoV4, type ServicoCatalogoV4 } from "@/components/operacoes-v4-preview/use-servicos-v4";
import {
  garantiaLinhaServicoV4,
  erroGarantiaLegalLinhaV4,
  atualizarLinhaServicoV4,
  erroLinhaServicoV4,
  linhaServicoDoCatalogoV4,
  linhaValidaServicoV4,
  novaLinhaServicoV4,
  paraServicosAutorizadosV4,
  type ServicoLinhaFormV4,
  removerLinhaServicoV4,
  totaisServicosV4,
} from "./servicos-autorizados-form";
import { buildNovaOSDraftFromFormV4 } from "./nova-os-draft-from-form";

const CATALOGO: ServicoCatalogoV4[] = [
  { id: "svc-tela", nome: "Troca de tela", preco: 2000, custo: 766.7, garantia: 90, tempo: "2 horas", termo: "", active: true },
  { id: "svc-tampa", nome: "Troca de tampa traseira", preco: 450, custo: 180, garantia: 30, tempo: "1 hora", termo: "", active: true },
  { id: "svc-limp", nome: "Limpeza", preco: 80, custo: 10, garantia: 0, tempo: "30 min", termo: "", active: true },
  { id: "svc-off", nome: "Tela antiga", preco: 100, custo: 10, garantia: 0, tempo: "1 hora", termo: "", active: false },
];

describe("A. lista não aparece com query vazia", () => {
  it("query vazia/em branco/curta → []", () => {
    expect(filtrarServicosCatalogoV4(CATALOGO, "")).toEqual([]);
    expect(filtrarServicosCatalogoV4(CATALOGO, "   ")).toEqual([]);
    expect(filtrarServicosCatalogoV4(CATALOGO, "t")).toEqual([]);
  });
});

describe("B. query encontra o serviço", () => {
  it('"limp" retorna Limpeza (e não os inativos)', () => {
    const r = filtrarServicosCatalogoV4(CATALOGO, "limp");
    expect(r.map((s) => s.nome)).toEqual(["Limpeza"]);
  });
  it('"tela" retorna tela e tampa (case-insensitive), sem inativos', () => {
    const r = filtrarServicosCatalogoV4(CATALOGO, "TELA");
    expect(r.map((s) => s.nome)).toEqual(["Troca de tela"]);
  });
});

describe("C. selecionar catálogo preserva catalogoServicoId", () => {
  it("snapshot carrega nome/preço/custo/garantia/prazo + id real", () => {
    const l = linhaServicoDoCatalogoV4("linha-1", CATALOGO[0]!);
    expect(l).toMatchObject({
      key: "linha-1",
      nome: "Troca de tela",
      valor: 2000,
      custo: 766.7,
      garantia: 90,
      prazo: "2 horas",
      catalogoServicoId: "svc-tela",
      confirmada: false,
    });
  });
});

describe("D. adicionar Tela + Tampa", () => {
  it("servicosAutorizados.length === 2", () => {
    const linhas = [
      { ...linhaServicoDoCatalogoV4("linha-1", CATALOGO[0]!), confirmada: true },
      { ...linhaServicoDoCatalogoV4("linha-2", CATALOGO[1]!), confirmada: true },
    ];
    expect(paraServicosAutorizadosV4(linhas)).toHaveLength(2);
  });
});

describe("E. editar preço de uma linha", () => {
  it("só aquela linha muda (snapshot editável, sem voltar ao catálogo)", () => {
    const linhas = [
      { ...linhaServicoDoCatalogoV4("linha-1", CATALOGO[0]!), confirmada: true },
      { ...linhaServicoDoCatalogoV4("linha-2", CATALOGO[1]!), confirmada: true },
    ];
    const editadas = atualizarLinhaServicoV4(linhas, "linha-2", { valor: 500 });
    expect(editadas[0]!.valor).toBe(2000);
    expect(editadas[1]!.valor).toBe(500);
    const contrato = paraServicosAutorizadosV4(editadas);
    expect(contrato[1]!.valor).toBe(500);
  });
});

describe("F. remover uma linha recalcula o total", () => {
  it("remove só a linha e o total cai para 2000", () => {
    const linhas = [
      { ...linhaServicoDoCatalogoV4("linha-1", CATALOGO[0]!), confirmada: true },
      { ...linhaServicoDoCatalogoV4("linha-2", CATALOGO[1]!), confirmada: true },
    ];
    const resto = removerLinhaServicoV4(linhas, "linha-2");
    expect(resto).toHaveLength(1);
    expect(totaisServicosV4(resto).venda).toBe(2000);
  });
});

describe("G/H. dois serviços: total, custo e lucro", () => {
  it("total 2450, custo 946,70, lucro 1503,30", () => {
    const linhas = [
      { ...linhaServicoDoCatalogoV4("linha-1", CATALOGO[0]!), confirmada: true },
      { ...linhaServicoDoCatalogoV4("linha-2", CATALOGO[1]!), confirmada: true },
    ];
    const tot = totaisServicosV4(linhas);
    expect(tot.qtd).toBe(2);
    expect(tot.venda).toBe(2450);
    expect(tot.custo).toBeCloseTo(946.7, 2);
    expect(tot.lucro).toBeCloseTo(1503.3, 2);
    expect(tot.margem).toBeCloseTo(61.4, 1);
  });
});

describe("I. item manual sem catalogoServicoId é válido", () => {
  it("linha manual entra no contrato sem a chave de catálogo", () => {
    const manual = {
      ...novaLinhaServicoV4("linha-9"),
      nome: "Reparo de trilha no conector",
      valor: 300,
      custo: 40,
      garantia: 30,
      prazo: "3 horas",
      confirmada: true,
    };
    expect(linhaValidaServicoV4(manual)).toBe(true);
    const contrato = paraServicosAutorizadosV4([manual]);
    expect(contrato).toHaveLength(1);
    expect(contrato[0]!.descricao).toBe("Reparo de trilha no conector");
    expect("catalogoServicoId" in contrato[0]!).toBe(false);
  });
});

describe("J/K. prazo e garantias individuais sobrevivem", () => {
  it("prazoTexto e garantiaDias por linha chegam ao draft", () => {
    const linhas = [
      { ...linhaServicoDoCatalogoV4("linha-1", CATALOGO[0]!), confirmada: true },
      { ...linhaServicoDoCatalogoV4("linha-2", CATALOGO[1]!), confirmada: true },
    ];
    const draft = buildNovaOSDraftFromFormV4(
      {
        clienteExistente: null,
        clienteNovo: { nome: "Vanessa" },
        equipamentoTipo: "celular",
        marca: "Apple",
        modelo: "iPhone 17 Pro Max",
        defeitoRelatado: "Tela e tampa danificadas",
        origem: "balcao",
        tipoEntrada: "servico_autorizado",
        servicosAutorizados: paraServicosAutorizadosV4(linhas),
      },
      new Date("2026-09-09T12:00:00.000Z"),
    );
    expect(draft.itens).toHaveLength(2);
    expect(draft.itens[0]).toMatchObject({ prazoTexto: "2 horas", garantiaDias: 90 });
    // Reparo durável cadastrado com 30 dias: o prazo legal de 90 prevalece (POLISH-001).
    expect(draft.itens[1]).toMatchObject({ prazoTexto: "1 hora", garantiaDias: 90 });
  });
});

describe("L/M. diagnóstico e retorno não regridem", () => {
  it("diagnóstico ignora serviços (sem exigir valor)", () => {
    const draft = buildNovaOSDraftFromFormV4(
      {
        clienteExistente: null,
        clienteNovo: { nome: "Ana" },
        equipamentoTipo: "celular",
        marca: "Apple",
        modelo: "13",
        defeitoRelatado: "Não liga",
        origem: "balcao",
        tipoEntrada: "precisa_diagnostico",
        servicosAutorizados: [{ descricao: "X", valor: 10, custo: 0, garantiaDias: 0 }],
      },
      new Date("2026-09-09T12:00:00.000Z"),
    );
    expect(draft.itens).toEqual([]);
  });
  it("retorno/garantia ignora serviços e preserva origem", () => {
    const draft = buildNovaOSDraftFromFormV4(
      {
        clienteExistente: null,
        clienteNovo: { nome: "Beto" },
        equipamentoTipo: "celular",
        marca: "Apple",
        modelo: "13",
        defeitoRelatado: "Voltou",
        origem: "garantia",
        tipoEntrada: "retorno_garantia",
        servicosAutorizados: [{ descricao: "X", valor: 10, custo: 0, garantiaDias: 0 }],
      },
      new Date("2026-09-09T12:00:00.000Z"),
    );
    expect(draft.itens).toEqual([]);
    expect(draft.recepcao.origem).toBe("garantia");
  });
  it("linha vazia é inválida (sem fantasma no contrato)", () => {
    const vazia = novaLinhaServicoV4("linha-1");
    expect(linhaValidaServicoV4(vazia)).toBe(false);
    expect(erroLinhaServicoV4(vazia)).toMatch(/descri/);
    expect(paraServicosAutorizadosV4([vazia])).toEqual([]);
  });
});

describe("POLISH-001 — garantia da linha V4 segue a regra canônica", () => {
  it("0 dias no cadastro ⇒ prazo legal; sem classificação ⇒ a definir; prazo digitado num 'a definir' vira personalizado", () => {
    expect(linhaServicoDoCatalogoV4("k1", { id: "c", nome: "Troca de tela", preco: 1, custo: 0, garantia: 0, tempo: "—" })).toMatchObject({ garantiaModeloId: "tela", garantia: 90 });
    expect(garantiaLinhaServicoV4({ nome: "Serviço avulso", garantia: 0 })).toEqual({ garantiaModeloId: "nao_definida", garantia: 0 });
    expect(garantiaLinhaServicoV4({ nome: "Serviço avulso", garantia: 120 })).toEqual({ garantiaModeloId: "personalizado", garantia: 120 });
    expect(garantiaLinhaServicoV4({ nome: "Troca de bateria", garantia: 0 })).toEqual({ garantiaModeloId: "bateria", garantia: 90 });
  });
});

describe("POLISH-001 — contrato enviado ao servidor = garantia exibida (sem precisar Confirmar)", () => {
  it("linha 'a definir' com prazo digitado vai como personalizado; linha classificada vai com o modelo canônico", () => {
    const base = { valor: 100, custo: 0, prazo: "", confirmado: false } as const;
    const out = paraServicosAutorizadosV4([
      { ...base, key: "a", nome: "Serviço especial", garantia: 120, garantiaModeloId: "nao_definida" },
      { ...base, key: "b", nome: "Troca de tela", garantia: 0 },
    ] as unknown as ServicoLinhaFormV4[]);
    expect(out.map((s) => [s.garantiaModeloId, s.garantiaDias])).toEqual([["personalizado", 120], ["tela", 90]]);
  });
});

describe("FINAL-CI — V4 aplica a garantia legal irredutível e a natureza declarada (mesma regra do servidor)", () => {
  const linha = (over: Partial<ServicoLinhaFormV4>): ServicoLinhaFormV4 => ({ key: "k", nome: "", valor: 100, custo: 0, garantia: 0, prazo: "", catalogoServicoId: null, confirmada: false, erro: null, ...over });
  it("software sem natureza fica a definir; declarada não durável ⇒ software 30; durável ⇒ 90", () => {
    expect(garantiaLinhaServicoV4(linha({ nome: "Formatação" }))).toEqual({ garantiaModeloId: "nao_definida", garantia: 0 });
    expect(garantiaLinhaServicoV4(linha({ nome: "Formatação", garantiaNatureza: "nao_duravel" }))).toEqual({ garantiaModeloId: "software", garantia: 30 });
    expect(garantiaLinhaServicoV4(linha({ nome: "Formatação", garantiaNatureza: "duravel" }))).toEqual({ garantiaModeloId: "software", garantia: 90 });
  });
  it("abaixo do legal é erro da linha (Confirmar e Criar OS bloqueados); motivo não contorna", () => {
    expect(erroLinhaServicoV4(linha({ nome: "Troca de tela", garantiaModeloId: "tela", garantia: 30, garantiaMotivo: "cliente pediu" }))).toMatch(/prazo legal de 90 dias/);
    expect(erroLinhaServicoV4(linha({ nome: "Troca de tampa traseira", garantiaModeloId: "sem_garantia", garantia: 0 }))).toMatch(/não reduzem/);
    expect(erroLinhaServicoV4(linha({ nome: "Formatação", garantiaModeloId: "software", garantia: 30 }))).toMatch(/confirme a natureza/);
    expect(erroLinhaServicoV4(linha({ nome: "Formatação", garantiaModeloId: "software", garantia: 30, garantiaNatureza: "nao_duravel" }))).toBeNull();
    expect(erroGarantiaLegalLinhaV4(linha({ nome: "Serviço avulso" }))).toBeNull();
  });
  it("natureza declarada mantém os dias contratuais do catálogo (mesmo padrão do servidor, sem motivo inesperado)", () => {
    const l = linhaServicoDoCatalogoV4("f", { id: "c", nome: "Formatação", preco: 90, custo: 0, garantia: 60, tempo: "—" });
    expect(garantiaLinhaServicoV4({ ...l, garantiaModeloId: undefined, garantia: 0, garantiaNatureza: "nao_duravel" })).toEqual({ garantiaModeloId: "software", garantia: 60 });
  });
  it("tampa traseira do catálogo com 0 dias ⇒ reparo durável 90 (não câmera); contrato envia a natureza", () => {
    const l = linhaServicoDoCatalogoV4("t", { id: "c", nome: "Troca de tampa traseira", preco: 100, custo: 0, garantia: 0, tempo: "—" });
    expect(l).toMatchObject({ garantiaModeloId: "personalizado", garantia: 90, catalogoNome: "Troca de tampa traseira" });
    const [s] = paraServicosAutorizadosV4([{ ...linha({ nome: "Formatação", garantiaNatureza: "nao_duravel" }) }]);
    expect(s).toMatchObject({ garantiaModeloId: "software", garantiaDias: 30, garantiaNatureza: "nao_duravel" });
  });
});
