// @vitest-environment jsdom
/** OMNI-COMMERCIAL-ENTERPRISE-EVOLUTION-001 · VC-07 — editor controlado de garantias por item. */
import React from "react"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import type { GarantiaItemPedido } from "@/lib/comercial/garantias/contrato"
import { GarantiasItensEditor, type LinhaGarantiaResumo } from "./GarantiasItensEditor"

afterEach(cleanup)

const linhas: LinhaGarantiaResumo[] = [
  { lineIndex: 0, descricao: "Fone Bluetooth", tipo: "produto" },
  { lineIndex: 1, descricao: "iPhone 13", aparelho: true },
  { lineIndex: 2, descricao: "Troca de tela", tipo: "servico" },
]

function Harness({ initial = [], onChange }: { initial?: GarantiaItemPedido[]; onChange: (v: GarantiaItemPedido[]) => void }) {
  const [v, setV] = React.useState<GarantiaItemPedido[]>(initial)
  return React.createElement(GarantiasItensEditor, {
    linhas, value: v, dataEntrega: "2026-11-27",
    onChange: (n: GarantiaItemPedido[]) => { setV(n); onChange(n) },
  })
}

it("aparelho por IMEI fica fora; marcar item cria garantia legal durável sem contratual", () => {
  const spy = vi.fn()
  render(React.createElement(Harness, { onChange: spy }))
  expect(screen.queryByLabelText("Garantia detalhada para iPhone 13")).toBeNull()
  fireEvent.click(screen.getByLabelText("Garantia detalhada para Fone Bluetooth"))
  expect(spy).toHaveBeenLastCalledWith([{ lineIndex: 0, duravel: true, contratualDias: 0 }])
  expect(screen.getByTestId("garantia-item-0-previa").textContent).toContain("25/02/2027")
})

it("contratual soma na prévia; não durável usa 30 dias; fabricante é opcional e removível", () => {
  const spy = vi.fn()
  render(React.createElement(Harness, { initial: [{ lineIndex: 0, duravel: true, contratualDias: 0 }], onChange: spy }))
  fireEvent.change(screen.getByLabelText("Contratual de Fone Bluetooth"), { target: { value: "90" } })
  expect(spy).toHaveBeenLastCalledWith([{ lineIndex: 0, duravel: true, contratualDias: 90 }])
  expect(screen.getByTestId("garantia-item-0-previa").textContent).toContain("26/05/2027")
  fireEvent.change(screen.getByLabelText("Natureza de Fone Bluetooth"), { target: { value: "nao_duravel" } })
  expect(spy).toHaveBeenLastCalledWith([{ lineIndex: 0, duravel: false, contratualDias: 90 }])
  fireEvent.click(screen.getByLabelText("Fabricante de Fone Bluetooth"))
  fireEvent.change(screen.getByLabelText("Texto do fabricante de Fone Bluetooth"), { target: { value: "JBL autorizada" } })
  expect(spy).toHaveBeenLastCalledWith([{ lineIndex: 0, duravel: false, contratualDias: 90, fabricante: { texto: "JBL autorizada", meses: 12 } }])
  fireEvent.click(screen.getByLabelText("Fabricante de Fone Bluetooth"))
  expect(spy).toHaveBeenLastCalledWith([{ lineIndex: 0, duravel: false, contratualDias: 90 }])
})

it("contratual é limitada a 1825 dias e desmarcar remove o item", () => {
  const spy = vi.fn()
  render(React.createElement(Harness, { initial: [{ lineIndex: 2, duravel: true, contratualDias: 0 }], onChange: spy }))
  fireEvent.change(screen.getByLabelText("Contratual de Troca de tela"), { target: { value: "99999" } })
  expect(spy).toHaveBeenLastCalledWith([{ lineIndex: 2, duravel: true, contratualDias: 1825 }])
  fireEvent.click(screen.getByLabelText("Garantia detalhada para Troca de tela"))
  expect(spy).toHaveBeenLastCalledWith([])
})
