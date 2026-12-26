/** Juntar nomes nunca tira cashback em silêncio, e escolher o grupo exige a permissão do Clube. */
import { beforeEach, describe, expect, it, vi } from "vitest"
import { getEnterprisePermissions } from "@/lib/auth/enterprise-permissions"

const h = vi.hoisted(() => ({ ler: vi.fn(), ligar: vi.fn(), permissoes: vi.fn() }))
vi.mock("server-only", () => ({}))
vi.mock("@/lib/prisma", () => ({ prisma: {} }))
vi.mock("@/lib/loyalty/server/category-mapping", () => ({ lerClubeDasCategorias: h.ler, ligarCategoriasAoClube: h.ligar }))
vi.mock("@/lib/auth/enterprise-permissions", async (original) => ({ ...(await original<object>()), getPermissionsFromSession: h.permissoes }))

import { levarClubeNasTrocas, ligarNoClube } from "./clube-categorias"

const acesso = { storeId: "loja-a", session: { user: { id: "u-1" } } as never }
const clube = (podeLigar = true) => ({
  podeLigar, grupos: [{ code: "cabos", label: "Cabos", cashback: "3% a 7%" }, { code: "gerais", label: "Gerais", cashback: "1% a 3%" }],
  nomes: { cabos: "cabos", "cabo usb": "cabos", diversos: "gerais" },
})

beforeEach(() => {
  vi.clearAllMocks()
  h.ler.mockResolvedValue(clube())
  h.permissoes.mockReturnValue(getEnterprisePermissions("ADMIN"))
})

describe("juntar nomes com o Clube ligado", () => {
  it("para quando o cashback sumiria e ninguém escolheu o grupo", async () => {
    expect(await levarClubeNasTrocas(acesso, [{ de: ["Cabo USB"], para: "Fios" }])).toContain("“Fios” ainda não está no Clube")
    expect(h.ligar).not.toHaveBeenCalled()
    h.ler.mockResolvedValue(clube(false))
    expect(await levarClubeNasTrocas(acesso, [{ de: ["Cabo USB"], para: "Fios" }])).toContain("Peça a quem cuida do Clube")
  })

  it("liga só os nomes que faltam, de uma vez", async () => {
    expect(await levarClubeNasTrocas(acesso, [
      { de: ["Cabo USB"], para: "Fios", grupo: "cabos" }, { de: ["x"], para: "CABOS", grupo: "gerais" }, { de: ["y"], para: "Brindes", grupo: null }, { de: ["z"], para: "Sobras" },
    ])).toBeNull()
    expect(h.ligar).toHaveBeenCalledExactlyOnceWith({}, { storeId: "loja-a", actorUserId: "u-1", ligacoes: [{ nome: "Fios", grupo: "cabos" }] })
  })

  it("“sem cashback” escolhido pela pessoa e loja sem Clube seguem sem mexer nas regras", async () => {
    expect(await levarClubeNasTrocas(acesso, [{ de: ["Cabo USB"], para: "Fios", grupo: null }])).toBeNull()
    h.ler.mockResolvedValue(null)
    expect(await levarClubeNasTrocas(acesso, [{ de: ["Cabo USB"], para: "Fios" }])).toBeNull()
    expect(h.ligar).not.toHaveBeenCalled()
  })
})

describe("escolher o grupo", () => {
  it("exige a permissão do Clube e um nome que caiba nas regras", async () => {
    h.permissoes.mockReturnValue(getEnterprisePermissions("OPERADOR"))
    expect(await ligarNoClube(acesso, [{ nome: "Fios", grupo: "cabos" }])).toContain("Seu acesso não muda")
    h.permissoes.mockReturnValue(getEnterprisePermissions("ADMIN"))
    expect(await ligarNoClube(acesso, [{ nome: "F".repeat(81), grupo: "cabos" }])).toContain("até 80 letras")
    expect(h.ligar).not.toHaveBeenCalled()
  })

  it("falha do Clube vira aviso, sem detalhe técnico", async () => {
    const erro = vi.spyOn(console, "error").mockImplementation(() => {})
    h.ligar.mockRejectedValue(new Error("segredo do banco"))
    expect(await ligarNoClube(acesso, [{ nome: "Fios", grupo: "cabos" }])).toBe("Não foi possível mudar o Clube agora. Tente de novo.")
    expect(JSON.stringify(erro.mock.calls)).not.toContain("segredo")
    erro.mockRestore()
  })
})
