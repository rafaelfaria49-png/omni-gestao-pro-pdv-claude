import { beforeEach, describe, expect, it, vi } from "vitest"
import type { FotoSalva } from "./foto-regras"

const h = vi.hoisted(() => ({ servidor: [] as FotoSalva[], n: 0, falharNa: 0, capas: 0 }))
vi.mock("@/app/actions/produto-ficha", () => ({
  removerFotoProduto: async (_l: string, _p: string, id: string) => {
    h.servidor = h.servidor.filter((f) => f.id !== id).map((f, i) => ({ ...f, capa: i === 0 }))
    return { ok: true, fotos: h.servidor }
  },
  definirCapaProduto: async (_l: string, _p: string, id: string) => {
    h.capas += 1
    h.servidor = [...h.servidor.filter((f) => f.id === id), ...h.servidor.filter((f) => f.id !== id)].map((f, i) => ({ ...f, capa: i === 0 }))
    return { ok: true, fotos: h.servidor }
  },
}))

import { FICHA_SEM_FOTOS, fotosDaFicha, fotosPendentes, sincronizarFotos } from "./enviar-fotos"

const nova = (chave: string) => ({ chave, url: `blob:${chave}`, blob: new Blob([chave]) })
beforeEach(() => {
  Object.assign(h, { servidor: [], n: 0, falharNa: 0, capas: 0 })
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe("/api/produtos/p%201/fotos")
    expect((init.headers as Record<string, string>)["x-assistec-loja-id"]).toBe("loja-a")
    h.n += 1
    if (h.n === h.falharNa) return Response.json({ error: "Foto recusada." }, { status: 415 })
    h.servidor = [...h.servidor, { id: `s${h.n}`, url: `https://x.test/${h.n}.jpg`, capa: h.servidor.length === 0 }]
    return Response.json({ fotos: h.servidor })
  }))
})

describe("Envio das fotos da ficha", () => {
  it("sem fotos não faz nada", async () => {
    expect(fotosPendentes(FICHA_SEM_FOTOS)).toBe(false)
    expect(fotosPendentes(fotosDaFicha([{ id: "a", url: "u", capa: true }]))).toBe(false)
    expect(await sincronizarFotos("loja-a", "p 1", FICHA_SEM_FOTOS)).toEqual({ estado: FICHA_SEM_FOTOS, erro: null })
  })
  it("na falha guarda o que já foi e a nova tentativa envia só o resto", async () => {
    h.falharNa = 2
    const ficha = { ...FICHA_SEM_FOTOS, fotos: [nova("a"), nova("b"), nova("c")] }
    const primeira = await sincronizarFotos("loja-a", "p 1", ficha)
    expect(primeira.erro).toBe("Foto recusada.")
    expect(primeira.estado.fotos.map((f) => f.id)).toEqual(["s1", undefined, undefined])
    expect(fotosPendentes(primeira.estado)).toBe(true)
    const segunda = await sincronizarFotos("loja-a", "p 1", primeira.estado)
    expect(segunda.erro).toBeNull()
    expect(segunda.estado.fotos.map((f) => f.id)).toEqual(["s1", "s3", "s4"])
    expect(h.servidor).toHaveLength(3)
    expect(fotosPendentes(segunda.estado)).toBe(false)
  })
  it("edição: remove, envia e troca a capa para a primeira da tela", async () => {
    h.servidor = [{ id: "a", url: "ua", capa: true }, { id: "b", url: "ub", capa: false }]
    const ficha = fotosDaFicha(h.servidor)
    const editada = { ...ficha, fotos: [nova("n"), ficha.fotos[1]], removidas: ["a"] }
    const r = await sincronizarFotos("loja-a", "p 1", editada)
    expect(r.erro).toBeNull()
    expect(h.capas).toBe(1)
    expect(h.servidor.map((f) => f.id)).toEqual(["s1", "b"])
    expect(fotosPendentes(r.estado)).toBe(false)
  })
  it("sem conexão explica e preserva tudo", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("rede") }))
    const ficha = { ...FICHA_SEM_FOTOS, fotos: [nova("a")] }
    expect(await sincronizarFotos("loja-a", "p 1", ficha)).toEqual({ estado: ficha, erro: "Sem conexão para enviar as fotos." })
  })
})
