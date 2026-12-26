import { expect, test, type Page } from "@playwright/test"

test.use({
  permissions: ["camera", "microphone"],
  launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
})

async function abrirAssistente(page: Page, mobile: boolean, multimodal = true) {
  await page.goto(`/gestor-money/preview?multimodal=${multimodal ? "ativo" : "indisponivel"}`)
  await expect(page.getByTestId("gestor-money-dashboard")).toBeVisible({ timeout: 45_000 })
  if (mobile) {
    await page.getByTestId("mobile-nav-assistente").click()
  } else {
    await page.getByTestId("nav-assistente").click()
  }
  const conversa = page.getByTestId("assistant-conversation")
  await expect(conversa.getByLabel("Mensagem ao assistente")).toBeEnabled({ timeout: 45_000 })
  if (mobile) {
    // A conversa ocupa a tela inteira: microfone e câmera ficam à vista e só o histórico rola.
    await expect(page.getByTestId("mobile-bottom-nav")).toBeHidden()
    for (const name of ["Gravar áudio", "Abrir câmera"]) {
      await expect(conversa.getByRole("button", { name })).toBeInViewport({ ratio: 1 })
    }
    expect(await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)).toBeLessThanOrEqual(1)
  }
  return conversa
}

test("corrige e confirma a proposta, e recupera o histórico do perfil", async ({ page, isMobile }, testInfo) => {
  const erros: string[] = []
  page.on("pageerror", erro => erros.push(erro.message))
  page.on("console", msg => {
    if (msg.type() === "error" && /hydrat|auth.*session|ClientFetchError/i.test(msg.text())) erros.push(msg.text())
  })
  let conversa = await abrirAssistente(page, isMobile)
  const campo = conversa.getByLabel("Mensagem ao assistente")
  const enviar = conversa.getByRole("button", { name: "Enviar", exact: true })
  await campo.fill("Gastei 42 reais no mercado no Pix no Nubank")
  await enviar.click()
  const confirmar = conversa.getByRole("button", { name: "Confirmar gasto", exact: true })
  await expect(confirmar).toBeVisible()
  await campo.fill("sim")
  await enviar.click()
  await expect(conversa.getByRole("log")).toContainText("toque no botão Confirmar do cartão")
  await conversa.getByRole("button", { name: "Corrigir" }).click()
  await conversa.getByLabel("Valor correto").fill("45,00")
  await conversa.getByRole("button", { name: "Aplicar" }).click()
  await expect(conversa.getByTestId("confirmation-card")).toContainText(/R\$\s*45,00/)
  await expect(confirmar).toBeEnabled()
  await confirmar.click()
  await expect(conversa.getByRole("log")).toContainText(/Registrado ✅.*45,00/)
  // A página termina junto com o conteúdo: mensagens antigas não criam rolagem em branco.
  expect(await page.evaluate(() => document.documentElement.scrollHeight - document.querySelector("main")!.getBoundingClientRect().bottom - window.scrollY)).toBeLessThanOrEqual(1)
  await expect(confirmar).toHaveCount(0)

  conversa = await abrirAssistente(page, isMobile)
  await expect(conversa.getByRole("log")).toContainText("Gastei 42 reais no mercado no Pix no Nubank")
  if (isMobile) {
    await page.getByTestId("profile-pill").click()
    await page.getByTestId("profile-menu-empresa").click()
  } else {
    await page.getByTestId("profile-switch-empresa").filter({ visible: true }).click()
  }
  await expect(page.getByTestId("gestor-money-root")).toHaveAttribute("data-profile-scope", "EMPRESA")
  await expect(conversa.getByLabel("Mensagem ao assistente")).toBeEnabled()
  await expect(conversa.getByRole("log")).not.toContainText("Gastei 42 reais no mercado no Pix no Nubank")
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
  expect(erros).toEqual([])
  await testInfo.attach("conversa-empresa", { body: await page.screenshot(), contentType: "image/png" })
})

test("da segunda vez já vem pronto, e um toque troca o que foi completado", async ({ page, isMobile }) => {
  const conversa = await abrirAssistente(page, isMobile)
  const dizer = async (texto: string) => {
    await conversa.getByLabel("Mensagem ao assistente").fill(texto)
    await conversa.getByRole("button", { name: "Enviar", exact: true }).click()
  }
  await dizer("Gastei 50 no posto")
  await conversa.getByRole("button", { name: "Pix", exact: true }).click()
  await conversa.getByRole("button", { name: "Nubank", exact: true }).click()
  await conversa.getByRole("button", { name: "Confirmar gasto", exact: true }).click()
  await expect(conversa.getByRole("log")).toContainText(/Registrado ✅.*50,00/)

  await dizer("Gastei 32 na padaria")
  const cartao = conversa.getByTestId("confirmation-card")
  await expect(cartao).toContainText("Usei o perfil aberto na tela e o pagamento da última vez.")
  await expect(cartao).toContainText("Nubank")
  await cartao.getByRole("button", { name: "É da empresa", exact: true }).click()
  await conversa.getByRole("button", { name: "Dinheiro", exact: true }).click()
  await conversa.getByRole("button", { name: "Itaú PJ", exact: true }).click()
  await expect(cartao).toContainText("Loja Centro")
  await expect(cartao).not.toContainText("Usei o perfil")
  // Só o primeiro gasto foi gravado: o segundo continua esperando a confirmação.
  await expect(conversa.getByRole("log").getByText(/Registrado ✅/)).toHaveCount(1)
})

test.describe("dispositivos virtuais do Chromium", () => {
  test("envia áudio gravado e fotografa um comprovante para leitura", async ({ page, isMobile }) => {
    const conversa = await abrirAssistente(page, isMobile)
    await conversa.getByRole("button", { name: "Gravar áudio" }).click()
    await expect(conversa.getByRole("status").filter({ hasText: "Gravando" })).toBeVisible()
    // O gravador gera seu primeiro trecho em 300 ms.
    await page.waitForTimeout(700)
    await conversa.getByRole("button", { name: "Concluir gravação" }).click()
    await expect(conversa.locator("audio[controls]")).toBeVisible()
    await conversa.getByRole("button", { name: "Enviar", exact: true }).click()
    await expect(conversa.getByRole("log")).toContainText("Áudio enviado")
    await expect(conversa.getByRole("log")).toContainText(/185,00/)
    await conversa.getByRole("button", { name: "Cancelar", exact: true }).click()
    await expect(conversa.getByRole("log")).toContainText("Operação cancelada")

    await conversa.getByRole("button", { name: "Abrir câmera" }).click()
    const video = conversa.locator("video")
    await expect(video).toBeVisible()
    await expect.poll(() => video.evaluate(element => (element as HTMLVideoElement).videoWidth)).toBeGreaterThan(0)
    await conversa.getByRole("button", { name: "Tirar foto" }).click()
    await expect(video).toHaveCount(0)
    await expect(conversa.getByAltText("Prévia do comprovante")).toBeVisible()
    await conversa.getByRole("button", { name: "Enviar", exact: true }).click()
    await expect(conversa.getByRole("log")).toContainText("Documento enviado")
    await conversa.getByLabel("Mensagem ao assistente").fill("Nubank")
    await conversa.getByRole("button", { name: "Enviar", exact: true }).click()
    await expect(conversa.getByRole("log")).toContainText(/249,90/)
    await expect(conversa.getByRole("log")).not.toContainText("Registrado ✅")
  })
})

test("permite upload após negar captura e mostra leitura indisponível", async ({ page, isMobile }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
      value: () => Promise.reject(new DOMException("Permissão negada", "NotAllowedError")),
    })
  })
  const conversa = await abrirAssistente(page, isMobile, false)
  await expect(conversa.getByRole("alert")).toHaveCount(0)
  await conversa.getByRole("button", { name: "Abrir câmera" }).click()
  await expect(conversa.getByRole("alert")).toContainText("Permissão de captura negada")
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+wWjgAAAAASUVORK5CYII=", "base64")
  await conversa.locator('input[type="file"]').nth(1).setInputFiles({ name: "sintetico.png", mimeType: "image/png", buffer: png })
  await expect(conversa.getByAltText("Prévia do comprovante")).toBeVisible()
  await conversa.getByRole("button", { name: "Enviar", exact: true }).click()
  await expect(conversa.getByRole("alert")).toContainText(/indisponível/i)
  await conversa.getByRole("button", { name: "Remover anexo" }).click()
  await expect(conversa.getByAltText("Prévia do comprovante")).toHaveCount(0)
  await expect(conversa.getByLabel("Mensagem ao assistente")).toBeEnabled()
})

test("no app Android, Foto usa a câmera do aparelho e reduz a imagem", async ({ page, isMobile }) => {
  await page.addInitScript(() => {
    const ua = navigator.userAgent
    Object.defineProperty(navigator, "userAgent", { get: () => `${ua} GestorMoneyAndroid/1.0.0` })
  })
  const conversa = await abrirAssistente(page, isMobile)
  const seletor = page.waitForEvent("filechooser")
  await conversa.getByRole("button", { name: "Abrir câmera" }).click()
  const grande = Buffer.from(await page.evaluate(async () => {
    const canvas = document.createElement("canvas")
    canvas.width = 3000
    canvas.height = 4000
    const ctx = canvas.getContext("2d")!
    const pixels = ctx.createImageData(3000, 4000)
    for (let i = 0; i < pixels.data.length; i += 1) pixels.data[i] = i % 4 === 3 ? 255 : Math.random() * 256
    ctx.putImageData(pixels, 0, 0)
    return canvas.toDataURL("image/jpeg", 0.6).split(",")[1]
  }), "base64")
  expect(grande.length).toBeGreaterThan(2 * 1024 * 1024)
  await (await seletor).setFiles({ name: "foto.jpg", mimeType: "image/jpeg", buffer: grande })
  const previa = conversa.getByAltText("Prévia do comprovante")
  await expect(previa).toBeVisible()
  expect(await previa.evaluate((img: HTMLImageElement) => img.decode().then(() => img.naturalHeight))).toBe(2400)
})
