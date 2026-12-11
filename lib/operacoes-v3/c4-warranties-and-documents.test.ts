import { describe, expect, it } from "vitest";
import { encodeQrModules } from "@/lib/fiscal/danfce/qr-matrix";
import { GARANTIA_PROPOSTAS_CDC_19_V3 } from "./garantia-propostas-cdc";
import { empresaSnapshotGarantiaV3 } from "./garantia-termos-model";
import { sugerirGarantiaPorDescricaoV3 } from "./garantia-textos";

describe("C4 · Sugestão de garantia por fronteira de palavra Unicode", () => {
  it("evita falsos positivos como 'ci' em 'serviço especial' ou 'transferência'", () => {
    expect(sugerirGarantiaPorDescricaoV3("Serviço especial sob consulta")).toBeNull();
    expect(sugerirGarantiaPorDescricaoV3("Transferência de dados entre aparelhos")).toBeNull();
    expect(sugerirGarantiaPorDescricaoV3("Higienização básica")).toBeNull();
  });

  it("continua reconhecendo corretamente palavras inteiras de reparo", () => {
    expect(sugerirGarantiaPorDescricaoV3("Troca de CI de carga na placa")).toBe("conector");
    expect(sugerirGarantiaPorDescricaoV3("Troca de CI Tristar")).toBe("placa");
    expect(sugerirGarantiaPorDescricaoV3("Troca de tela OLED")).toBe("tela");
    expect(sugerirGarantiaPorDescricaoV3("Substituição de bateria")).toBe("bateria");
  });
});

describe("C4 · 19 Propostas CDC de Garantia (gate jurídico preservado)", () => {
  it("contém 19 modelos completos, todos com prazo legal >= 90d e pendenteRevisaoJuridica=true", () => {
    expect(GARANTIA_PROPOSTAS_CDC_19_V3).toHaveLength(19);
    for (const p of GARANTIA_PROPOSTAS_CDC_19_V3) {
      expect(p.pendenteRevisaoJuridica).toBe(true);
      expect(p.prazoLegalDias).toBe(90);
      expect(p.secoes.oQueCobre.length).toBeGreaterThan(0);
      expect(p.secoes.naoCobertoComNexoCausal.length).toBeGreaterThan(0);
      expect(p.secoes.preservacaoDireitosCdc).toContain("8.078/1990");
    }
  });
});

describe("C4 · Sanitização de logo em empresaSnapshotGarantiaV3 e QR de bancada", () => {
  it("aceita logo PNG/HTTPS e bloqueia SVG/javascript malicioso", () => {
    const ok = empresaSnapshotGarantiaV3(
      { name: "RafaCell", cnpj: "00.000.000/0001-00" },
      { logoUrl: "https://cdn.example.com/logo.png", responsavel: "Rafael" },
    );
    expect(ok.logoUrl).toBe("https://cdn.example.com/logo.png");
    expect(ok.responsavel).toBe("Rafael");

    const blocked = empresaSnapshotGarantiaV3(
      { name: "RafaCell" },
      { logoUrl: "data:image/svg+xml,<svg onload=alert(1)/>" },
    );
    expect(blocked.logoUrl).toBe("");
  });

  it("gera matriz QR ISO/IEC 18004 válida para rota segura da OS sem credenciais", () => {
    const matrix = encodeQrModules("/dashboard/operacoes-v3?os=os_demo_123");
    expect(matrix.length).toBeGreaterThanOrEqual(21);
    expect(matrix.length).toBe(matrix[0]?.length);
  });
});
