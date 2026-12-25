import { describe, expect, it } from "vitest"
import { nomesDosBancos } from "./bancos"

describe("nomesDosBancos", () => {
  it("mostra até dois nomes e conta o resto, inclusive apps sem nome conhecido", () => {
    expect(nomesDosBancos([])).toBe("Nenhum")
    expect(nomesDosBancos(["br.com.uol.ps.myaccount"])).toBe("PagBank")
    expect(nomesDosBancos(["com.picpay", "br.com.intermedium"])).toBe("Inter, PicPay")
    expect(nomesDosBancos(["com.picpay", "br.com.intermedium", "com.neon", "app.outro"])).toBe("Inter, Neon e mais 2")
    expect(nomesDosBancos(["app.outro"])).toBe("1 aplicativo")
  })
})
