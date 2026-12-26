import { describe, expect, it } from "vitest"
import sharp from "sharp"
import { limparJpeg } from "./jpeg"

const foto = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: "orange" } })

describe("Foto recebida pelo servidor", () => {
  it("tira EXIF e localização e continua uma foto válida", async () => {
    const original = await foto(600, 400).withExif({ IFD0: { Copyright: "SEGREDO-DO-DONO" }, IFD3: { GPSLatitude: "23/1 30/1 0/1" } }).jpeg().toBuffer()
    expect(original.includes("SEGREDO-DO-DONO")).toBe(true)
    const limpo = limparJpeg(original)
    expect(limpo).toMatchObject({ largura: 600, altura: 400 })
    expect(Buffer.from(limpo!.bytes).includes("SEGREDO-DO-DONO")).toBe(false)
    const meta = await sharp(limpo!.bytes).metadata()
    expect([meta.format, meta.width, meta.height, meta.exif]).toEqual(["jpeg", 600, 400, undefined])
    expect((await sharp(limpo!.bytes).raw().toBuffer()).length).toBe(600 * 400 * 3)
  })
  it("aceita progressivo e recusa o que não é uma foto do tamanho certo", async () => {
    expect(limparJpeg(await foto(500, 500).jpeg({ progressive: true }).toBuffer())).toMatchObject({ largura: 500 })
    expect(limparJpeg(await foto(500, 500).png().toBuffer())).toBeNull()
    expect(limparJpeg(new TextEncoder().encode(`<svg onload="alert(1)">${"x".repeat(300)}</svg>`))).toBeNull()
    expect(limparJpeg(await foto(100, 100).jpeg().toBuffer())).toBeNull()
    expect(limparJpeg(await foto(3000, 2000).jpeg().toBuffer())).toBeNull()
    const inteira = await foto(500, 500).jpeg().toBuffer()
    expect(limparJpeg(inteira.subarray(0, inteira.length - 40))).toBeNull()
    expect(limparJpeg(new Uint8Array(0))).toBeNull()
  })
})
