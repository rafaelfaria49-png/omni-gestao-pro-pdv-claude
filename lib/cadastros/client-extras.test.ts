import { describe, expect, it } from "vitest"
import { clientEditorTags } from "./client-privacy"
import { EXTRAS_VAZIOS, etiquetasComMarcas, lerExtras, mesclarExtras, normalizarExtras, validarExtras, type ClienteExtras } from "./client-extras"

/** Exatamente o que a tela antiga gravava. */
const ANTIGO = {
  labels: ["Atacado"], rg_ie: "12.345.678-9", birthDate: "1990-04-02", gender: "Feminino", whatsapp: "(14) 99999-1001", phoneSecondary: "(14) 3761-0000",
  address: { cep: "18730-000", street: "Rua das Flores", number: "120", neighborhood: "Centro", state: "SP", complement: "Fundos", reference: "Ao lado da padaria" },
  financial: { creditLimit: 500, permitsFiado: true, notes: "Paga dia 10", inadimplente: true, carteiraPadrao: "banco-itau" },
  operational: { notes: "Prefere WhatsApp", source: "Instagram", tecnicoResponsavel: "Paulo", vip: true },
  extraFuturo: { guardar: true },
}
const cheio: ClienteExtras = {
  rgIe: "12.345.678-9", nascimento: "1990-04-02", genero: "Feminino", whatsapp: "(14) 99999-1001", telefoneSecundario: "(14) 3761-0000", complemento: "Fundos",
  referencia: "Ao lado da padaria", permiteFiado: true, limiteCredito: 500, carteiraPadrao: "banco-itau", obsFinanceiras: "Paga dia 10", origem: "Instagram", tecnicoResponsavel: "Paulo",
}

describe("campos da ficha antiga na ficha nova", () => {
  it("lê todos os campos que só a tela antiga tinha", () => {
    expect(lerExtras(ANTIGO)).toEqual(cheio)
    expect(etiquetasComMarcas(ANTIGO, ANTIGO.labels)).toEqual(["Atacado", "VIP", "Inadimplente"])
  })
  it("lê o formato solto da importação e o que não é objeto", () => {
    expect(lerExtras({ rg: "111", complemento: "Casa 2" })).toMatchObject({ rgIe: "111", complemento: "Casa 2" })
    expect(lerExtras({ inscricaoEstadual: "ISENTO" }).rgIe).toBe("ISENTO")
    for (const v of [null, undefined, ["VIP"], "x", 3]) expect(lerExtras(v)).toEqual(EXTRAS_VAZIOS)
  })
  it("salvar sem mudar nada preserva tudo, inclusive o que a ficha não mostra", () => {
    const tags = { ...ANTIGO, labels: ["Atacado", "VIP", "Inadimplente"] }
    expect(mesclarExtras(tags, lerExtras(tags))).toEqual(tags)
  })
  it("a marca de VIP e a de inadimplente seguem as etiquetas", () => {
    const sem = mesclarExtras({ ...ANTIGO, labels: ["Atacado"] }, cheio)
    expect(sem).toMatchObject({ operational: { vip: false }, financial: { inadimplente: false } })
    expect(mesclarExtras({ labels: ["vip"] }, EXTRAS_VAZIOS)).toMatchObject({ operational: { vip: true } })
  })
  it("apagar o RG importado não faz o valor antigo reaparecer", () => {
    expect(mesclarExtras({ address: { street: "Rua A", complement: "Fundos" } }, EXTRAS_VAZIOS).address).toEqual({ street: "Rua A" })
    const depois = mesclarExtras({ rg: "111", complemento: "Casa 2", nomeFantasia: "Loja" }, EXTRAS_VAZIOS)
    expect(lerExtras(depois)).toEqual(EXTRAS_VAZIOS)
    expect(depois.nomeFantasia).toBe("Loja")
  })
  it("as listagens continuam sem RG, nascimento, telefones extras e fiado", () => {
    const visivel = JSON.stringify(clientEditorTags(ANTIGO))
    for (const segredo of ["12.345.678-9", "1990-04-02", "99999-1001", "3761-0000", "Paga dia 10", "banco-itau", "500"]) expect(visivel).not.toContain(segredo)
  })
})

describe("entrada do navegador", () => {
  it("aceita só o formato da ficha e descarta o resto", () => {
    expect(normalizarExtras({ ...cheio, storeId: "loja-b", totalSpent: 9 })).toEqual(cheio)
    for (const ruim of [null, [], "x", {}, { ...cheio, rgIe: 3 }, { ...cheio, permiteFiado: "sim" }, { ...cheio, limiteCredito: "500" }]) expect(normalizarExtras(ruim)).toBeNull()
  })
  it("confere telefone, nascimento e limite, sem travar valor antigo que ninguém mexeu", () => {
    expect(validarExtras({ ...EXTRAS_VAZIOS, whatsapp: "123" })).toHaveProperty("whatsapp")
    expect(validarExtras({ ...EXTRAS_VAZIOS, whatsapp: "123" }, { ...EXTRAS_VAZIOS, whatsapp: "123" })).toEqual({})
    expect(validarExtras({ ...EXTRAS_VAZIOS, telefoneSecundario: "+55 (14) 3761-0000" })).toEqual({})
    for (const data of ["2030-01-01", "1990-02-31", "02/04/1990"]) expect(validarExtras({ ...EXTRAS_VAZIOS, nascimento: data }, EXTRAS_VAZIOS, "2026-12-27")).toHaveProperty("nascimento")
    for (const limite of [-1, Number.NaN, 1e12]) expect(validarExtras({ ...EXTRAS_VAZIOS, limiteCredito: limite })).toHaveProperty("limiteCredito")
  })
})
