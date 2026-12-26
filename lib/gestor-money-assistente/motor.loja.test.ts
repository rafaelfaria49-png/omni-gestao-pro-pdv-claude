import { describe, expect, it, vi } from "vitest"
import { LOJA_CENTRO, lojaSimulada, montarCenario, PESSOAL_A, USUARIO_A } from "./cenario-teste"
import { TransporteSimulado } from "./simulacao"
import type { PerfilAutorizado, PortaLoja, VendasLoja } from "./tipos"

const SEM_VENDAS: VendasLoja = { quantidade: 0, totalCentavos: "0", aPrazoCentavos: "0",
  formasCentavos: { pix: "0", dinheiro: "0", debito: "0", credito: "0" }, ordensQuantidade: 0, ordensCentavos: "0", devolvidoCentavos: "0" }
const LOJA_NORTE: PerfilAutorizado = { ref: { tipo: "EMPRESA", perfilId: "pf_loja_norte", storeId: "store_norte" }, rotulo: "Loja Norte" }

function portaLoja(sobre: Partial<PortaLoja> = {}): PortaLoja {
  return { vendas: vi.fn(lojaSimulada.vendas), produtos: vi.fn(lojaSimulada.produtos), ordens: vi.fn(lojaSimulada.ordens), compras: vi.fn(lojaSimulada.compras), ...sobre }
}

function conversa(perfis: PerfilAutorizado[] = [PESSOAL_A, LOJA_CENTRO], loja: PortaLoja | null = portaLoja()) {
  const c = montarCenario({ perfisA: perfis })
  if (loja) c.deps.loja = loja
  c.deps.perfilDaTela = perfis.at(-1)!.ref
  const chat = new TransporteSimulado(c.deps, USUARIO_A)
  return { ...c, chat, perguntar: async (f: string) => { const r = await chat.texto(f); return { ...r, texto: r.mensagens.join("\n") } } }
}

describe("Assistente responde sobre a loja", () => {
  it("“Quanto vendi hoje?” responde as vendas e não abre lançamento (erro corrigido)", async () => {
    const loja = portaLoja(), c = conversa(undefined, loja)
    const r = await c.perguntar("Quanto vendi hoje?")
    expect(r.codigo).toBe("consulta")
    expect(r.consulta).toMatchObject({ tipo: "VENDAS", fonte: "REGISTROS_DA_LOJA" })
    expect(loja.vendas).toHaveBeenCalledWith(expect.anything(), { dataInicio: "2026-11-27", dataFim: "2026-11-27" })
    expect(r.texto).toBe(["A loja vendeu R$ 1.234,50 hoje, em 12 vendas.", "• A prazo: R$ 300,00",
      "• Devoluções no período, ainda não descontadas: R$ 50,00", "• Ordens de serviço cobradas, fora desse valor: R$ 450,00 em 3 OS",
      "Vendas e OS juntas: R$ 1.684,50.", "(Loja Centro · registros da loja)"].join("\n"))
    expect((await c.perguntar("sim")).codigo).toBe("nada_pendente")
    expect(c.execucao.aplicadas.size).toBe(0)
  })

  it("“Quanto a Maria está devendo?” soma só os títulos da Maria (erro corrigido)", async () => {
    const r = await conversa().perguntar("Quanto a Maria está devendo?")
    expect(r.mensagens.slice(0, 3)).toEqual(["Maria Teste deve R$ 630,00 em 2 títulos.",
      "• Venda a prazo 1: R$ 500,00 — venceu 10/11/2026", "• Venda a prazo 2: R$ 130,00 — vence 10/12/2026"])
    expect(r.texto).not.toMatch(/Você ainda deve|Mariana|999/)
  })

  it("devedores, atrasados e total a receber", async () => {
    const c = conversa()
    expect((await c.perguntar("quem está me devendo?")).texto).toContain("2 pessoas estão com R$ 930,00 em aberto:\n• Maria Teste: R$ 630,00 (vencido: R$ 500,00)\n• Mariana Exemplo: R$ 300,00")
    expect((await c.perguntar("quais clientes estão atrasados?")).texto).toContain("1 pessoa está com R$ 500,00 vencidos:\n• Maria Teste: R$ 500,00")
    expect((await c.perguntar("quanto tenho a receber?")).texto).toContain("Você tem R$ 930,00 a receber em aberto.\nJá venceu: R$ 500,00 em 1 título.")
    expect((await c.perguntar("quanto o Roberto deve?")).texto).toContain("Não encontrei valor em aberto no nome de “Roberto”.")
  })

  it("produtos, formas de pagamento, OS e compras do cliente", async () => {
    const loja = portaLoja(), c = conversa(undefined, loja)
    expect((await c.perguntar("Qual o produto mais vendido?")).texto).toContain("Mais vendidos neste mês:\n1. Película 3D: 45 unidades · R$ 900,00\n2. Cabo USB-C: 1 unidade · R$ 29,90")
    expect((await c.perguntar("Quantas películas vendi este mês?")).texto).toContain("“películas”: 45 unidades vendidas neste mês, somando R$ 900,00.")
    expect(loja.produtos).toHaveBeenLastCalledWith(expect.anything(), { dataInicio: "2026-11-01", dataFim: "2026-11-27" }, "pelicula")
    expect((await c.perguntar("quanto vendi no cartão hoje?")).texto).toContain("A loja vendeu R$ 300,00 no cartão hoje.\n• Débito: R$ 100,00\n• Crédito: R$ 200,00")
    expect((await c.perguntar("quanto vendi a prazo este mês?")).texto).toContain("A loja vendeu R$ 300,00 a prazo neste mês.")
    expect((await c.perguntar("Quantas OS abertas?")).texto).toBe(["7 ordens de serviço em aberto agora, 1 atrasada.", "• Aberta: 4", "• Aguardando peça: 3", "Para olhar primeiro:",
      "• OS 123 · Maria Teste · Samsung A12 · Aguardando peça (atrasada)", "… e mais 6.", "Além disso, 2 orçamentos ainda sem OS.", "(Loja Centro · registros da loja)"].join("\n"))
    loja.ordens = async () => ({ total: 1, atrasadas: 0, orcamentos: 0, porSituacao: { aberta: 1 }, lista: [{ numero: "OS-2026-00002", cliente: "Maria Teste", aparelho: "", situacao: "aberta", atrasada: false }] })
    expect((await c.perguntar("como está a OS 2?")).mensagens[0]).toBe("• OS-2026-00002 · Maria Teste · Aberta")
    expect((await c.perguntar("o que a Maria comprou?")).texto).toContain("Maria Teste fez 2 compras, somando R$ 159,90.\nÚltima em 20/11/2026: 1× Capa.")
    expect(loja.compras).toHaveBeenCalledWith(expect.anything(), "Maria", null)
  })

  it("faturei é venda na loja e recebimento no Pessoal; comparação usa o mesmo trecho do mês passado", async () => {
    const vendas = vi.fn(lojaSimulada.vendas), loja = portaLoja({ vendas })
    expect((await conversa(undefined, loja).perguntar("quanto faturei este mês?")).consulta?.tipo).toBe("VENDAS")
    expect((await conversa([LOJA_CENTRO, PESSOAL_A], loja).perguntar("quanto faturei este mês?")).consulta?.tipo).toBe("RECEITAS")
    vendas.mockClear()
    vendas.mockImplementationOnce(lojaSimulada.vendas).mockResolvedValueOnce({ ...SEM_VENDAS, quantidade: 5, totalCentavos: "100000" })
    expect((await conversa(undefined, loja).perguntar("vendi mais que no mês passado?")).texto).toContain("Diferença: R$ 234,50 a mais.")
    expect(vendas.mock.calls.map(x => x[1])).toEqual([{ dataInicio: "2026-11-01", dataFim: "2026-11-27" }, { dataInicio: "2026-10-01", dataFim: "2026-10-27" }])
  })

  it("com a aba Pessoal aberta, a venda é a da única loja; no pessoal dito, explica", async () => {
    const c = conversa([LOJA_CENTRO, PESSOAL_A])
    expect((await c.perguntar("quanto vendi hoje?")).texto).toContain("(Loja Centro · registros da loja)")
    expect((await c.perguntar("quanto vendi hoje no pessoal?")).codigo).toBe("consulta_so_da_loja")
    expect((await conversa([PESSOAL_A]).perguntar("quanto vendi hoje?")).codigo).toBe("consulta_so_da_loja")
  })

  it("“a loja vendeu” não é o nome de uma loja", async () => {
    for (const f of ["quanto a loja vendeu hoje?", "quanto a loja faturou este mês?", "quanto a loja já vendeu?"]) {
      expect((await conversa().perguntar(f)).texto).toContain("(Loja Centro")
    }
  })

  it("com duas lojas usa a da tela, aceita o nome e nunca escolhe sozinho", async () => {
    expect((await conversa([PESSOAL_A, LOJA_CENTRO, LOJA_NORTE]).perguntar("quanto a loja vendeu hoje?")).texto).toContain("(Loja Norte")
    expect((await conversa([PESSOAL_A, LOJA_CENTRO, LOJA_NORTE]).perguntar("quanto a loja centro vendeu hoje?")).texto).toContain("(Loja Centro")
    const r = await conversa([LOJA_CENTRO, LOJA_NORTE, PESSOAL_A]).perguntar("quanto vendi hoje?")
    expect(r.codigo).toBe("consulta_perfil_ambiguo")
    expect(r.texto).toBe("De qual loja? Loja Centro, Loja Norte. Abra a loja no topo da tela e pergunte de novo.")
  })

  it("sem acesso, sem a porta ou com falha: nenhum número", async () => {
    const negada = await conversa(undefined, portaLoja({ vendas: async () => null })).perguntar("quanto vendi hoje?")
    expect(negada).toMatchObject({ codigo: "loja_sem_acesso", texto: "Seu usuário não tem acesso a vendas dessa loja." })
    expect(negada.consulta).toBeUndefined()
    expect((await conversa(undefined, null).perguntar("quanto vendi hoje?")).codigo).toBe("loja_so_no_app")
    const falha = await conversa(undefined, portaLoja({ vendas: async () => { throw new Error("detalhe interno") } })).perguntar("quanto vendi hoje?")
    expect(falha.codigo).toBe("consulta_indisponivel")
    expect(falha.texto).not.toMatch(/detalhe|R\$/)
  })

  it("pergunta que não sabe responder não vira lançamento, e lançamento aberto não se perde", async () => {
    const c = conversa()
    const r = await c.perguntar("quanto a Maria vendeu?")
    expect(r.codigo).toBe("pergunta_sem_resposta")
    expect(r.texto).toContain("“quanto vendi hoje?”")
    expect((await c.perguntar("sim")).codigo).toBe("nada_pendente")
    await c.perguntar("gastei 50 no mercado")
    expect((await c.perguntar("quanto vendi hoje?")).texto).toMatch(/R\$ 1\.234,50[\s\S]*Lembrete/)
    expect((await c.perguntar("cancelar")).codigo).toBe("cancelado")
  })
})
