import { describe, expect, it } from "vitest";
import type { OrdemServico } from "@/types/os";
import { chavesTituloDasOrdensV3, comPagamentoDoTituloV3 } from "./espelho-pagamento";

const LOJA = "loja-x";
const os = (id: string, pagamentoV3?: unknown) => ({ id, pagamentoV3 }) as unknown as OrdemServico;
const titulo = (id: string, valor: number, pagos: number[]) => ({
  localKey: chavesTituloDasOrdensV3(LOJA, [{ id }])[0]!,
  valor,
  payload: { historico: pagos.map((v, i) => ({ tipo: "pagamento", valor: v, at: `2026-12-2${i}T12:00:00Z` })) },
});
const pago = (o: OrdemServico) => (o as unknown as { pagamentoV3?: { status: string; recebido: number } }).pagamentoV3;

describe("pagamento da O.S. lido do título", () => {
  it("O.S. recebida pelo F9 ou Financeiro aparece paga mesmo com a cópia dizendo em aberto", () => {
    const [o] = comPagamentoDoTituloV3(LOJA, [os("1", { status: "aberto", recebido: 0, total: 200 })], [titulo("1", 200, [80, 120])]);
    expect(pago(o!)).toMatchObject({ recebido: 200, saldo: 0 });
  });

  it("sem título, ou sem nada recebido e sem cópia, a O.S. fica como está", () => {
    const semTitulo = os("2", { status: "pendente" });
    const semNada = os("3");
    const r = comPagamentoDoTituloV3(LOJA, [semTitulo, semNada], [titulo("3", 100, [])]);
    expect(r[0]).toBe(semTitulo);
    expect(r[1]).toBe(semNada);
  });

  it("título de outra O.S. não interfere", () => {
    const o = os("4", { status: "pendente" });
    expect(comPagamentoDoTituloV3(LOJA, [o], [titulo("5", 100, [100])])[0]).toBe(o);
  });
});
