#!/usr/bin/env node
/**
 * OMNI-PDV-DOCUMENTOS-WHATSAPP-001 — dublê LOCAL da Graph API da Meta para o E2E isolado.
 * Processo próprio (o runner bloqueia o event loop com spawnSync). Só escuta em 127.0.0.1;
 * grava apenas metadados (rota, destino, nome do arquivo, se é PDF) — nunca o conteúdo.
 * Env: META_STUB_PORT, META_STUB_TOKEN, META_STUB_LOG.
 */
import { createServer } from "node:http"
import { appendFileSync } from "node:fs"

const port = Number(process.env.META_STUB_PORT)
const token = process.env.META_STUB_TOKEN ?? ""
const log = process.env.META_STUB_LOG ?? ""
if (!port || !token || !log) throw new Error("META_STUB_PORT/META_STUB_TOKEN/META_STUB_LOG obrigatórios.")
let seq = 0
createServer((req, res) => {
  const chunks = []
  req.on("data", (c) => chunks.push(c))
  req.on("end", () => {
    const body = Buffer.concat(chunks)
    const auth = req.headers.authorization === `Bearer ${token}`
    const rota = /\/media$/.test(req.url ?? "") ? "media" : /\/messages$/.test(req.url ?? "") ? "messages" : "outra"
    let resumo = { rota, auth, bytes: body.length }
    if (rota === "media") {
      const txt = body.toString("latin1")
      resumo = { ...resumo, pdf: txt.includes("%PDF-"), filename: /filename="([^"]+)"/.exec(txt)?.[1] ?? null }
    } else if (rota === "messages") {
      const j = JSON.parse(body.toString("utf8") || "{}")
      resumo = { ...resumo, to: j.to, type: j.type, mediaId: j.document?.id ?? null, filename: j.document?.filename ?? null, link: JSON.stringify(j).includes("link") }
    }
    appendFileSync(log, JSON.stringify(resumo) + "\n")
    res.setHeader("content-type", "application/json")
    if (!auth || rota === "outra") { res.statusCode = 401; res.end(JSON.stringify({ error: { message: "unauthorized", code: 190 } })); return }
    res.end(JSON.stringify(rota === "media" ? { id: `e2e-media-${++seq}` } : { messages: [{ id: `wamid.e2e.${++seq}` }] }))
  })
}).listen(port, "127.0.0.1", () => process.stdout.write(`META_STUB_READY ${port}\n`))
