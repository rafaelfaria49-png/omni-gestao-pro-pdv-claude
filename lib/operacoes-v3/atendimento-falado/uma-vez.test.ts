import { describe, expect, it, vi } from "vitest";
import { criarUmaVez } from "./uma-vez";

describe("salvar uma vez só", () => {
  it("o mesmo número devolve o mesmo resultado, mesmo com os dois pedidos juntos", async () => {
    const umaVez = criarUmaVez<string>();
    const fazer = vi.fn(async () => "OS-1");
    expect(await Promise.all([umaVez("a", fazer), umaVez("a", fazer)])).toEqual(["OS-1", "OS-1"]);
    expect(await umaVez("a", fazer)).toBe("OS-1");
    expect(fazer).toHaveBeenCalledTimes(1);
  });

  it("outro número faz de novo", async () => {
    const umaVez = criarUmaVez<number>();
    let n = 0;
    expect([await umaVez("a", async () => ++n), await umaVez("b", async () => ++n)]).toEqual([1, 2]);
  });

  it("falhou: a próxima tentativa roda de verdade", async () => {
    const umaVez = criarUmaVez<string>();
    await expect(umaVez("a", async () => Promise.reject(new Error("sem permissão")))).rejects.toThrow("sem permissão");
    expect(await umaVez("a", async () => "ok")).toBe("ok");
  });

  it("esquece depois de dez minutos", async () => {
    let t = 0;
    const umaVez = criarUmaVez<number>(() => t);
    let n = 0;
    await umaVez("a", async () => ++n);
    t = 11 * 60_000;
    expect(await umaVez("a", async () => ++n)).toBe(2);
  });
});
