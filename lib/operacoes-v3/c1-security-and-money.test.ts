import { describe, expect, it } from "vitest";
import type { OrdemServico } from "@/types/os";
import { getEnterprisePermissions } from "@/lib/auth/enterprise-permissions";
import {
  preservarCustosPersistidosEdicaoV3,
  redigirCustosEdicaoCompletaV3,
  redigirCustosOSV3,
  redigirPreviaEdicaoV3,
} from "./cost-privacy";
import { versionarDocumentosEdicaoOSV3 } from "./edicao-documentos-model";
import { formatBRLInput, parseBRLInput, roundMoney2 } from "./money-brl";
import { montarDocumentoOSV3, urlImagemSeguraPrintV3 } from "./print-model";
import type { EdicaoCompletaV3 } from "./edicao-completa-model";

function mockOS(extra: Record<string, unknown> = {}): OrdemServico {
  return {
    id: "os-sec-1",
    codigo: "OS-2026-0099",
    storeId: "loja-1",
    criadoEm: "2026-12-01T10:00:00Z",
    atualizadoEm: "2026-12-01T10:00:00Z",
    status: "em_reparo",
    clienteId: "cli-1",
    cliente: { id: "cli-1", nome: "João Teste", telefone: "11999990000" },
    equipamento: { tipo: "Smartphone", marca: "Apple", modelo: "iPhone 14 Pro", defeitoRelatado: "Tela trincada", senha: "SEGREDO-TEXTO" },
    senhaEquipamento: "1-2-5-8-9",
    senhaEquipamentoTipo: "padrao",
    provaEntradaV3: {
      identificacao: { modelo: "iPhone 14 Pro", serial: "SN1", imei: "123", cor: "Preto", operadora: "Vivo" },
      estadoFisico: [],
      avarias: [],
      acessorios: [],
      fotos: [],
      credenciais: { pin: "2580", senhaTipo: "padrao", senha: "1-2-5-8-9", contaGoogle: "a@gmail.com", contaApple: "b@icloud.com" },
    },
    orcamento: {
      id: "orc-1",
      status: "aprovado",
      criadoEm: "2026-12-01T10:00:00Z",
      desconto: 0,
      total: 550,
      servicos: [
        { id: "s1", descricao: "Troca de tela", valor: 550, custoV3: 270, kindV3: "cobrado" },
      ],
      pecas: [
        { id: "p1", nome: "Capinha Silicone", quantidade: 1, valorUnitario: 0, custoUnitario: 8, kindV3: "brinde" },
        { id: "p2", nome: "Película 3D", quantidade: 1, valorUnitario: 0, custoUnitario: 4, kindV3: "brinde" },
        { id: "p3", nome: "Cola B7000", quantidade: 1, valorUnitario: 0, custoUnitario: 5, kindV3: "interno" },
      ],
    },
    timeline: [],
    ...extra,
  } as unknown as OrdemServico;
}

describe("C1 · SEC-01 — Proteção absoluta de credenciais em documentos e snapshots", () => {
  it("montarDocumentoOSV3 nunca expõe senha textual nem padrão 3×3 na via cliente nem na via interna", () => {
    const os = mockOS();
    const viaCliente = montarDocumentoOSV3(os, undefined, { variante: "cliente" });
    const viaInterna = montarDocumentoOSV3(os, undefined, { variante: "interna", podeVerCustos: true });

    expect(viaCliente.senha.temSenha).toBe(true);
    expect(viaCliente.senha.valor).toBe("");
    expect(viaCliente.senha.sequencia).toEqual([]);
    expect(JSON.stringify(viaCliente)).not.toContain("1-2-5-8-9");
    expect(JSON.stringify(viaCliente)).not.toContain("SEGREDO-TEXTO");
    expect(JSON.stringify(viaCliente)).not.toContain("2580");

    expect(viaInterna.senha.temSenha).toBe(true);
    expect(viaInterna.senha.valor).toBe("");
    expect(viaInterna.senha.sequencia).toEqual([]);
    expect(JSON.stringify(viaInterna)).not.toContain("1-2-5-8-9");
    expect(JSON.stringify(viaInterna)).not.toContain("SEGREDO-TEXTO");
  });

  it("versionarDocumentosEdicaoOSV3 remove credenciais em texto claro dos snapshots históricos", () => {
    const antes = mockOS();
    const depois = mockOS({ observacaoCliente: "Atualizado" });
    const versionado = versionarDocumentosEdicaoOSV3(antes, depois, "2026-12-02T12:00:00Z", "Correção de observação");
    const snapJson = JSON.stringify((versionado as unknown as { documentosOSVersoesV3: unknown[] }).documentosOSVersoesV3);
    expect(snapJson).not.toContain("1-2-5-8-9");
    expect(snapJson).not.toContain("SEGREDO-TEXTO");
    expect(snapJson).not.toContain("2580");
    expect(snapJson).not.toContain("a@gmail.com");
    expect(snapJson).not.toContain("b@icloud.com");
  });

  it("urlImagemSeguraPrintV3 bloqueia SVG e javascript: e aceita apenas raster seguro ou https", () => {
    expect(urlImagemSeguraPrintV3("data:image/svg+xml;base64,PHN2Zz4=")).toBe("");
    expect(urlImagemSeguraPrintV3("javascript:alert(1)")).toBe("");
    expect(urlImagemSeguraPrintV3("data:image/png;base64,iVBORw0KGgo=")).toBe("data:image/png;base64,iVBORw0KGgo=");
    expect(urlImagemSeguraPrintV3("https://cdn.omnigestao.com/logo.png")).toBe("https://cdn.omnigestao.com/logo.png");
  });
});

describe("C1 · SEC-02 — Matriz RBAC operacoes.verCustos e redação server-side", () => {
  it("concede verCustos apenas para admin e gerente, negando tecnico/caixa/vendedor", () => {
    expect(getEnterprisePermissions("ADMIN").operacoes.verCustos).toBe(true);
    expect(getEnterprisePermissions("GERENTE").operacoes.verCustos).toBe(true);
    expect(getEnterprisePermissions("TECNICO").operacoes.verCustos).toBe(false);
    expect(getEnterprisePermissions("CAIXA").operacoes.verCustos).toBe(false);
    expect(getEnterprisePermissions("VENDEDOR").operacoes.verCustos).toBe(false);
  });

  it("redigirCustosOSV3 remove custos de serviços, peças, snapshots e timeline quando podeVerCustos=false", () => {
    const os = mockOS();
    const versionado = versionarDocumentosEdicaoOSV3(os, os, "2026-12-02T12:00:00Z", "Versão teste");
    const redigido = redigirCustosOSV3(versionado, false);
    const raw = JSON.stringify(redigido);

    expect(raw).not.toContain("custoV3");
    expect(raw).not.toContain("custoUnitario");
    expect(raw).not.toContain("custoInterno");
    // Dados comerciais ao cliente permanecem intactos
    expect(redigido.orcamento?.total).toBe(550);
    expect(redigido.orcamento?.servicos?.[0]?.valor).toBe(550);
  });

  it("Via Interna omite custo/lucro quando podeVerCustos=false", () => {
    const os = mockOS();
    const docTecnico = montarDocumentoOSV3(os, undefined, { variante: "interna", podeVerCustos: false });
    expect(docTecnico.interno?.custosVisiveis).toBe(false);
    expect(docTecnico.interno?.custo).toBe(0);
    expect(docTecnico.interno?.lucro).toBe(0);
    expect(docTecnico.interno?.itensInternos[0]?.custo).toBe(0);
  });

  it("preservarCustosPersistidosEdicaoV3 protege custos salvos quando usuário sem verCustos edita a OS", () => {
    const persistido: EdicaoCompletaV3 = {
      cliente: { id: "c1", nome: "João", documento: "", telefone: "", email: "" },
      equipamento: { tipo: "Smartphone", marca: "Apple", modelo: "iPhone 14", numeroSerie: "", imei: "", cor: "", operadora: "" },
      recepcao: { recebidoPor: "Ana", localFisico: "Balcão" },
      problema: "Tela",
      observacaoCliente: "",
      servicos: [{ id: "s1", descricao: "Troca de tela", valor: 550, custoV3: 270 }],
      pecas: [{ id: "p1", nome: "Capinha", quantidade: 1, valorUnitario: 0, custoUnitario: 8 }],
      desconto: 0,
      pagamento: { vencimento: "", formaPreferida: "PIX" },
      garantias: [],
    };
    const carregadoTecnico = redigirCustosEdicaoCompletaV3(persistido, false);
    expect(carregadoTecnico.servicos[0].custoV3).toBeUndefined();
    expect(carregadoTecnico.pecas[0].custoUnitario).toBeUndefined();

    const entradaTecnico: EdicaoCompletaV3 = {
      ...carregadoTecnico,
      problema: "Tela trincada com falha de toque",
      servicos: [{ ...carregadoTecnico.servicos[0], custoV3: 0 }],
    };
    const mesclado = preservarCustosPersistidosEdicaoV3(entradaTecnico, persistido);
    expect(mesclado.servicos[0].custoV3).toBe(270);
    expect(mesclado.pecas[0].custoUnitario).toBe(8);

    const previa = redigirPreviaEdicaoV3([{ campo: "Serviços", antes: persistido.servicos, depois: mesclado.servicos }], false);
    expect(JSON.stringify(previa)).not.toContain("270");
  });
});

describe("C1 · §7 Motor monetário pt-BR (zero bug 0100,00)", () => {
  it("interpreta 100, 100,50, 0100,00, 1.234,56 e distingue vazio (null) de zero (0)", () => {
    expect(parseBRLInput("")).toBeNull();
    expect(parseBRLInput("   ")).toBeNull();
    expect(parseBRLInput("0")).toBe(0);
    expect(parseBRLInput("0,00")).toBe(0);
    expect(parseBRLInput("100")).toBe(100);
    expect(parseBRLInput("0100,00")).toBe(100);
    expect(parseBRLInput("100,50")).toBe(100.5);
    expect(parseBRLInput("300")).toBe(300);
    expect(parseBRLInput("1.234,56")).toBe(1234.56);
    expect(parseBRLInput("R$ 1.234,56")).toBe(1234.56);
    expect(Number.isNaN(parseBRLInput("abc"))).toBe(true);
    expect(roundMoney2(268.004)).toBe(268);
  });

  it("formata corretamente em pt-BR sem prefixo R$ e respeita emptyWhenZero", () => {
    expect(formatBRLInput(null)).toBe("");
    expect(formatBRLInput(0)).toBe("0,00");
    expect(formatBRLInput(0, { emptyWhenZero: true })).toBe("");
    expect(formatBRLInput(100)).toBe("100,00");
    expect(formatBRLInput(1234.56)).toBe("1.234,56");
  });
});
