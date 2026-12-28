import "server-only"
import { createHash } from "node:crypto"
import { parseMeliJson } from "../meli-json"
import { notificationSchema, type Notification } from "./contracts"

const MAX_BODY = 4096
const MAX_AGE_MS = 26 * 60 * 60_000
const CLOCK_SKEW_MS = 5 * 60_000

export async function readNotification(request: Request, now = Date.now()) {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json" ||
      request.headers.has("content-encoding") || new URL(request.url).search) return null
  const declared = request.headers.get("content-length")
  if (declared !== null && (!/^[0-9]{1,5}$/.test(declared) || Number(declared) > MAX_BODY)) return null
  const reader = request.body?.getReader()
  if (!reader) return null
  const decoder = new TextDecoder("utf-8", { fatal: true })
  try {
    let body = ""
    let size = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_BODY) {
        void reader.cancel().catch(() => {})
        return null
      }
      body += decoder.decode(value, { stream: true })
    }
    body += decoder.decode()
    const parsed = notificationSchema.safeParse(parseMeliJson(body))
    if (!parsed.success) return null
    const age = now - Date.parse(parsed.data.occurredAt)
    return age >= -CLOCK_SKEW_MS && age <= MAX_AGE_MS ? parsed.data : null
  } catch {
    return null
  } finally {
    reader.releaseLock()
  }
}

export function eventKey(event: Notification) {
  return createHash("sha256").update(JSON.stringify([
    event.appId, event.sellerId, event.topic, event.resourceId, event.id ?? event.occurredAt,
  ])).digest("hex")
}
