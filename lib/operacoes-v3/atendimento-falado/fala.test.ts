import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { loadCatalogoIndex } from "@/lib/catalogo-aparelhos/catalogo-loader";
import { nomesDoCatalogo } from "./aparelho";
import { completarPelaFala } from "./completar-fala";
import { lerFrase } from "./frase";
import { extensaoDaGravacao, transcreverAtendimento } from "./voz";

const nomes = nomesDoCatalogo(loadCatalogoIndex());
const ler = (t: string) => lerFrase(t, { hoje: "2027-01-02", nomes });

describe("IA só completa o que faltou na fala", () => {
  it("não é chamada quando a leitura já achou nome, aparelho e serviço", async () => {
    const ia = vi.fn();
    const lida = ler("João, iPhone 11, trocar a tela");
    expect(await completarPelaFala("João, iPhone 11, trocar a tela", lida, nomes, ia)).toBe(lida);
    expect(ia).not.toHaveBeenCalled();
  });

  it("só aceita palavras que foram ditas, e nunca número", async () => {
    const fala = "é aquele menino o hugo ele quer ver o flash que não acende";
    const lida = { ...ler(fala), nome: "", servicos: [] };
    const ia = vi.fn(async () => ({ nome: "Hugo", aparelho: "iPhone 15", servico: "ver o flash", preco: 900 }));
    const r = await completarPelaFala(fala, lida, nomes, ia as never);
    expect(r).toMatchObject({ nome: "Hugo", aparelho: null, servicos: [{ nome: "Ver o flash", centavos: null }] });
  });

  it("se a IA falhar, fica o que já se sabia", async () => {
    const erro = vi.spyOn(console, "error").mockImplementation(() => {});
    const lida = ler("iPhone 11, trocar a tela 350");
    expect(await completarPelaFala("iPhone 11, trocar a tela 350", lida, nomes, vi.fn(async () => { throw new Error("fora do ar: segredo"); }) as never)).toBe(lida);
    expect(JSON.stringify(erro.mock.calls)).not.toContain("segredo");
    erro.mockRestore();
  });
});

describe("gravação vira texto", () => {
  const chaveAntes = process.env.OPENAI_API_KEY;
  afterEach(() => {
    if (chaveAntes === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = chaveAntes;
  });
  const audio = new Uint8Array([1, 2, 3]);
  const webm = { mime: "audio/webm", ext: "webm" };
  const resposta = (corpo: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(corpo), { status })) as unknown as typeof fetch;

  it("aceita os formatos do celular e recusa o resto", () => {
    expect(extensaoDaGravacao("audio/webm;codecs=opus")).toEqual(webm);
    expect(extensaoDaGravacao("audio/mp4")?.ext).toBe("m4a");
    expect(extensaoDaGravacao("video/mp4")).toBeNull();
    expect(extensaoDaGravacao(null)).toBeNull();
  });

  it("sem chave não chama ninguém e ensina a digitar", async () => {
    delete process.env.OPENAI_API_KEY;
    const rede = resposta({});
    expect(await transcreverAtendimento(audio, webm, rede)).toMatchObject({ ok: false, status: 503, mensagem: expect.stringContaining("digitar") });
    expect(rede).not.toHaveBeenCalled();
  });

  it("devolve o texto limpo; crédito esgotado, recusa e silêncio viram frases claras", async () => {
    process.env.OPENAI_API_KEY = "chave-de-teste";
    const erro = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await transcreverAtendimento(audio, webm, resposta({ text: "  João,\n iPhone 11 " }))).toEqual({ ok: true, texto: "João, iPhone 11" });
    expect(await transcreverAtendimento(audio, webm, resposta({ error: { type: "insufficient_quota" } }, 429))).toMatchObject({ ok: false, mensagem: expect.stringContaining("crédito") });
    expect(await transcreverAtendimento(audio, webm, resposta({}, 500))).toMatchObject({ ok: false, status: 502 });
    expect(await transcreverAtendimento(audio, webm, resposta({ text: " " }))).toMatchObject({ ok: false, status: 422 });
    expect(JSON.stringify(erro.mock.calls)).not.toContain("chave-de-teste");
    erro.mockRestore();
  });
});
