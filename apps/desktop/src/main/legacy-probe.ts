import { app, BrowserWindow } from "electron"
import { LEGACY_PRODUCTION_ORIGIN } from "../shared/build-config"
import { countLegacyPendingSales, OPS_STORAGE_PREFIX } from "../shared/legacy-drain"

/**
 * Lê, no MESMO perfil (partição) do app, quantas vendas pendentes existem no localStorage da
 * origem de Produção anterior. Abre só um arquivo estático (`/manifest.webmanifest`) numa janela
 * oculta, sem rodar o app web, sem preload e sem Node. Devolve `null` se não conseguir provar que
 * leu a origem anterior (fora do ar, redirecionada, tempo esgotado).
 */
export async function probeLegacyPendingSales(partition: string, log: (m: string) => void, timeoutMs = 8000): Promise<number | null> {
  // A janela oculta é a única aberta: sem este ouvinte, fechá-la encerraria o app (padrão do Electron).
  const keepAlive = () => {}
  app.on("window-all-closed", keepAlive)
  const probe = new BrowserWindow({
    show: false,
    webPreferences: { partition, sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true },
  })
  const timer = setTimeout(() => {
    if (!probe.isDestroyed()) probe.webContents.stop()
  }, timeoutMs)
  try {
    await probe.loadURL(new URL("/manifest.webmanifest", LEGACY_PRODUCTION_ORIGIN).toString())
    const landed = new URL(probe.webContents.getURL())
    if (landed.origin !== LEGACY_PRODUCTION_ORIGIN) {
      log(`legacy-probe redirecionada (${landed.host}); segue a origem nova`)
      return null
    }
    const dump = (await probe.webContents.executeJavaScript(
      `(() => { const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(${JSON.stringify(OPS_STORAGE_PREFIX)})) o[k] = localStorage.getItem(k) ?? "" } return o })()`,
      true,
    )) as Record<string, string>
    const pending = countLegacyPendingSales(dump ?? {})
    log(`legacy-probe chaves=${Object.keys(dump ?? {}).length} pendentes=${pending}`)
    return pending
  } catch (err) {
    log(`legacy-probe falhou: ${(err as Error).message.slice(0, 120)}`)
    return null
  } finally {
    clearTimeout(timer)
    if (!probe.isDestroyed()) probe.destroy()
    await new Promise((resolve) => setImmediate(resolve))
    app.removeListener("window-all-closed", keepAlive)
  }
}
