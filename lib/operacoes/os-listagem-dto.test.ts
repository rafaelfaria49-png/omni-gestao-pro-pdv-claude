import { describe, expect, it } from "vitest";
import { comDadosSensiveisDoDetalhe, MARCA_LISTAGEM_SEM_SENSIVEIS, projetarOSListagem } from "./os-listagem-dto";

const FOTO = "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD";
const ASSINATURA = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAE";

function osCompleta() {
  return {
    id: "os-1",
    storeId: "loja-a",
    status: "pronta",
    observacoes: "Data: entregar amanhã",
    senhaEquipamento: "7391",
    senhaEquipamentoTipo: "numerica",
    equipamento: { marca: "Apple", modelo: "iPhone 12", imei: "356789012345678", senha: "7391" },
    provaEntradaV3: {
      versao: 1,
      fotos: [{ id: "f1", categoria: "frontal", dataUrl: FOTO, tamanho: 1000, criadoEm: "2026-01-01" }],
      credenciais: { pin: "8462", senha: "7391", senhaTipo: "numerica", contaGoogle: "cliente@gmail.example", contaApple: "x@icloud.example", faceId: true },
      assinaturaCliente: { dataUrl: ASSINATURA, criadoEm: "2026-01-01", por: "Cliente" },
      identificacao: { imei: "356789012345678" },
    },
    entregaV3: { recebidoPor: "Cliente", assinaturaRetirada: { dataUrl: ASSINATURA, criadoEm: "2026-01-02" }, fotosSaida: [{ id: "s1", dataUrl: FOTO }] },
    anexos: [{ id: "a1", nome: "nota.pdf", url: "data:application/pdf;base64,JVBERi0x" }],
    orcamento: { total: 420, servicos: [{ descricao: "Tela", valor: 420 }] },
    timeline: [{ id: "e1", conteudo: "OS criada." }],
  };
}

describe("A2-001 · F12 — projeção de listagem da OS", () => {
  it("remove senha, PIN e contas do aparelho; mantém só o tipo e os flags", () => {
    const p = projetarOSListagem(osCompleta()) as Record<string, any>;
    expect(p).not.toHaveProperty("senhaEquipamento");
    expect(p.senhaEquipamentoTipo).toBe("numerica");
    expect(p.equipamento).not.toHaveProperty("senha");
    expect(p.equipamento).toMatchObject({ marca: "Apple", modelo: "iPhone 12", imei: "356789012345678" });
    expect(p.provaEntradaV3.credenciais).toEqual({ senhaTipo: "numerica", faceId: true });
    expect(JSON.stringify(p)).not.toMatch(/7391|8462|gmail|icloud/);
  });

  it("troca toda imagem embarcada por vazio (fotos e assinaturas de entrada e retirada), mantendo a contagem", () => {
    const p = projetarOSListagem(osCompleta()) as Record<string, any>;
    expect(p.provaEntradaV3.fotos).toHaveLength(1);
    expect(p.provaEntradaV3.fotos[0]).toMatchObject({ id: "f1", categoria: "frontal", dataUrl: "" });
    expect(p.provaEntradaV3.assinaturaCliente.dataUrl).toBe("");
    expect(p.entregaV3.assinaturaRetirada.dataUrl).toBe("");
    expect(p.entregaV3.fotosSaida[0].dataUrl).toBe("");
    const semAnexos = { ...p, anexos: undefined };
    expect(JSON.stringify(semAnexos)).not.toContain("base64");
  });

  it("preserva `anexos` (o HUB legado regrava a lista inteira) e todo o resto operacional", () => {
    const os = osCompleta();
    const p = projetarOSListagem(os) as Record<string, any>;
    expect(p.anexos).toEqual(os.anexos);
    expect(p.observacoes).toBe("Data: entregar amanhã");
    expect(p.orcamento).toEqual(os.orcamento);
    expect(p.timeline).toEqual(os.timeline);
    expect(p.entregaV3.recebidoPor).toBe("Cliente");
    expect(p[MARCA_LISTAGEM_SEM_SENSIVEIS]).toBe(true);
  });

  it("não muta a entrada", () => {
    const os = osCompleta();
    const copia = JSON.parse(JSON.stringify(os));
    projetarOSListagem(os);
    expect(os).toEqual(copia);
  });

  it("detalhe legado: linha da lista + campos sensíveis do detalhe autorizado da MESMA OS", () => {
    const completa = osCompleta();
    const lista = { ...(projetarOSListagem(completa) as Record<string, any>), observacoes: "editado depois" };
    const v = comDadosSensiveisDoDetalhe(lista, completa as never) as Record<string, any>;
    expect(v.senhaEquipamento).toBe("7391");
    expect(v.equipamento.senha).toBe("7391");
    expect(v.provaEntradaV3.fotos[0].dataUrl).toBe(FOTO);
    expect(v.observacoes).toBe("editado depois");
    expect(v).not.toHaveProperty(MARCA_LISTAGEM_SEM_SENSIVEIS);
    expect(comDadosSensiveisDoDetalhe(lista, { ...completa, id: "outra" } as never)).toBe(lista);
    expect(comDadosSensiveisDoDetalhe(lista, null)).toBe(lista);
  });

  it("A3 · P-2: senha do legado `aparelho.senha` sai da listagem (tipo fica) e volta pelo detalhe", () => {
    const completa = { ...osCompleta(), aparelho: { imei: "350000000000001", senha: "2468", senhaTipo: "numerica" } };
    const p = projetarOSListagem(completa) as Record<string, any>;
    expect(p.aparelho).toEqual({ imei: "350000000000001", senhaTipo: "numerica" });
    expect(JSON.stringify(p)).not.toContain("2468");
    expect(completa.aparelho.senha).toBe("2468");
    const v = comDadosSensiveisDoDetalhe(p, completa as never) as Record<string, any>;
    expect(v.aparelho).toEqual({ imei: "350000000000001", senha: "2468", senhaTipo: "numerica" });
  });
});
