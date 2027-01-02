import { describe, expect, it } from "vitest"
import { getStoreListing, parseStoreListing } from "./store-listing"
import { parseReleasesBaseUrl } from "./release-manifest"

describe("canal Microsoft Store (falha fechado)", () => {
  it("sem variável ou malformado: canal desligado", () => {
    expect(getStoreListing({})).toBeNull()
    for (const v of ["", "abc", "https://apps.microsoft.com/detail/9NBLGGH4NNS1", "1NBLGGH4NNS1", "9NBLGGH4NNS", "9NBLGGH4NNS1X", "9NBL-GH4NNS1"])
      expect(parseStoreListing(v)).toBeNull()
  })
  it("ID válido vira link oficial da Store", () => {
    expect(parseStoreListing(" 9nblggh4nns1 ")).toEqual({ productId: "9NBLGGH4NNS1", url: "https://apps.microsoft.com/detail/9NBLGGH4NNS1" })
  })
})

describe("download público nunca depende do GitHub", () => {
  it.each(["https://github.com", "https://objects.githubusercontent.com", "https://x.github.io", "https://GITHUB.COM"])("%s é recusado", (u) => {
    expect(parseReleasesBaseUrl(u)).toBeNull()
  })
  it("origem própria https segue aceita", () => {
    expect(parseReleasesBaseUrl("https://downloads.example.com")?.origin).toBe("https://downloads.example.com")
  })
})
