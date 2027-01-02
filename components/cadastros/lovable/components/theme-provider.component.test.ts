// @vitest-environment jsdom
import React from "react"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { cleanup, render } from "@testing-library/react"
import { StudioThemeProvider } from "@/components/theme/ThemeProvider"
import { ThemeProvider } from "./theme-provider"

const CHAVE = "omni-studio-dual-theme"
const abrir = () => render(React.createElement(StudioThemeProvider, null, React.createElement(ThemeProvider, null, "Cadastros")))
beforeEach(() => { localStorage.clear(); document.documentElement.className = "" })
afterEach(cleanup)

describe("tema em Cadastros e no Estoque do cliente", () => {
  // Regressão: o provider local trocava `black-edition` por `black`, e a tela abria branca no tema padrão.
  it.each([[null, "black-edition"], ["black", "black-edition"], ["classic", "light"], ["light", "light"], ["midnight", "midnight"], ["ruby-black", "ruby-black"], ["coffee-gold", "coffee-gold"]])(
    "escolha %s mantém a classe %s do sistema", (salvo, classe) => {
      if (salvo) localStorage.setItem(CHAVE, salvo)
      abrir()
      expect([...document.documentElement.classList]).toEqual([classe])
      expect(localStorage.getItem(CHAVE)).toBe(salvo ?? "black")
    })
})
