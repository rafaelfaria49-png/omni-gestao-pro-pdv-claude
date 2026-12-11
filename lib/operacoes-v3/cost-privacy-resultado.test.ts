// C6 · SEC-02 — redação da OS dentro do RESULTADO das actions (recebimento, entrega, status, garantia).
import { describe, expect, it } from "vitest";
import { redigirOSDoResultadoV3 } from "./cost-privacy";

const os = {
  id: "os-1",
  valorTotal: 300,
  pecas: [{ id: "p1", nome: "Tela", valorUnitario: 300, custoUnitario: 120 }],
  orcamento: { pecas: [{ id: "p1", custoUnitario: 120 }], servicos: [{ id: "s1", valor: 100, custoV3: 40 }], total: 300 },
};

describe("redigirOSDoResultadoV3", () => {
  it("sem verCustos: tira custo de `os`, `resultado.os` e da OS devolvida diretamente; mantém o resto", () => {
    const r1 = redigirOSDoResultadoV3({ os, pagamento: { recebido: 300 }, operacaoId: "op" }, false);
    expect(JSON.stringify(r1)).not.toMatch(/custoUnitario|custoV3/);
    expect(r1).toMatchObject({ pagamento: { recebido: 300 }, operacaoId: "op", os: { id: "os-1", valorTotal: 300 } });

    const r2 = redigirOSDoResultadoV3({ estado: "CONFIRMADO", resultado: { os, valorRecebido: 300 } }, false);
    expect(JSON.stringify(r2)).not.toMatch(/custoUnitario|custoV3/);
    expect(r2).toMatchObject({ estado: "CONFIRMADO", resultado: { valorRecebido: 300 } });

    const r3 = redigirOSDoResultadoV3(os, false);
    expect(JSON.stringify(r3)).not.toMatch(/custoUnitario|custoV3/);
    expect(r3).toMatchObject({ id: "os-1", orcamento: { total: 300 } });
  });

  it("com verCustos: devolve o MESMO objeto, sem cópia", () => {
    const r = { os };
    expect(redigirOSDoResultadoV3(r, true)).toBe(r);
    expect(redigirOSDoResultadoV3(os, true)).toBe(os);
  });
});
