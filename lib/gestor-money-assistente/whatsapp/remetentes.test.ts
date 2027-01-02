import { describe, expect, it, vi } from "vitest"
import { createHmac } from "node:crypto"
import type { PrismaClient } from "@/generated/prisma"
import { remetentePermitido, telefoneCanonico } from "./remetentes"
import { processarWebhookGestao } from "./webhook"

const DONO = "+5514990000001"
const PRODUCAO = { OMNI_DEPLOY_PLATFORM: "selfhost", OMNI_DEPLOY_ENV: "production" }

describe("quem pode falar com o canal de gestão", () => {
  it("em produção (web ou worker) sem lista ninguém entra; com lista, só quem está nela", () => {
    for (const env of [PRODUCAO, { VERCEL_ENV: "production" }, { GASTOS_WORKER_ENV: "producao" }]) {
      expect(remetentePermitido(env, DONO)).toBe(false)
      expect(remetentePermitido({ ...env, GESTOR_MONEY_WHATSAPP_REMETENTES: "  " }, DONO)).toBe(false)
      const comLista = { ...env, GESTOR_MONEY_WHATSAPP_REMETENTES: `${DONO}, +5514990000002` }
      expect(remetentePermitido(comLista, DONO)).toBe(true)
      expect(remetentePermitido(comLista, "+5514990000003")).toBe(false)
    }
  })

  it("lista com item inválido fecha tudo; fora de produção a ausência não restringe, mas a lista vale", () => {
    expect(remetentePermitido({ ...PRODUCAO, GESTOR_MONEY_WHATSAPP_REMETENTES: `${DONO},todos` }, DONO)).toBe(false)
    expect(remetentePermitido({ ...PRODUCAO, GESTOR_MONEY_WHATSAPP_REMETENTES: `${DONO},` }, DONO)).toBe(false)
    expect(remetentePermitido({}, DONO)).toBe(true)
    expect(remetentePermitido({ GESTOR_MONEY_WHATSAPP_REMETENTES: "+5514990000002" }, DONO)).toBe(false)
  })

  it("celular brasileiro sem o nono dígito é a mesma pessoa; fixo e outros países ficam como estão", () => {
    expect(telefoneCanonico("+551490000001")).toBe(DONO)
    expect(telefoneCanonico(DONO)).toBe(DONO)
    expect(telefoneCanonico("+551433330000")).toBe("+551433330000")
    expect(telefoneCanonico("+12025550123")).toBe("+12025550123")
    expect(remetentePermitido({ ...PRODUCAO, GESTOR_MONEY_WHATSAPP_REMETENTES: DONO }, "+551490000001")).toBe(true)
  })

  it("webhook em produção: mensagem de estranho é descartada antes de gravar; a do dono é gravada com o telefone completo", async () => {
    const segredo = "segredo-sintetico", canalId = "00000000-0000-4000-8000-000000000001"
    const canal = { canalId, papel: "GESTAO", ativo: true, versao: 2, wabaId: "33", phoneNumberId: "15", appId: "14", credencialRef: "WHATSAPP_CANAL_TOKEN_GESTAO_PROD",
      telefoneE164: "+5514990009999" }
    const createMany = vi.fn(async (_: { data: Array<{ remetenteE164: string; conteudoHash: string }> }) => ({ count: 1 }))
    const tx = { whatsAppCanal: { findUnique: async () => canal }, gastoJob: { createMany: async () => ({ count: 1 }), findUniqueOrThrow: async () => ({ id: "j" }) },
      whatsAppGestaoInbox: { createMany, findUniqueOrThrow: async () => ({ id: "i", conteudoHash: createMany.mock.lastCall![0].data[0].conteudoHash }) } }
    const transacao = vi.fn(async (f: (t: typeof tx) => unknown) => f(tx))
    const ingress = { whatsAppCanal: { findUnique: async () => canal }, whatsAppGestaoInbox: { findFirst: async () => null }, $transaction: transacao } as unknown as PrismaClient
    const env = { ...PRODUCAO, GESTOR_MONEY_ENABLED: "true", GESTOR_MONEY_WHATSAPP_GESTAO: "ligado", GESTOR_MONEY_WHATSAPP_APP_SECRET: segredo, GESTOR_MONEY_WHATSAPP_REMETENTES: DONO }
    const enviar = (from?: string, extra: object = {}) => {
      const raw = JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: "33", changes: [{ field: "messages", value: { metadata: { phone_number_id: "15" },
        messages: [{ id: "wamid.1", from, timestamp: "1798000000", type: "text", text: { body: "gastei 50 no posto" }, ...extra }] } }] }] })
      return processarWebhookGestao({ rawBody: raw, assinatura: "sha256=" + createHmac("sha256", segredo).update(raw).digest("hex"), env, ingress })
    }
    expect(await enviar("5511988887777")).toEqual({ status: 200, body: { ok: true, persistidas: 0, ignoradas: 1 }, motivos: ["REMETENTE_NAO_LIBERADO"] })
    expect(await enviar()).toMatchObject({ motivos: ["REMETENTE_AUSENTE"] })
    expect(transacao).not.toHaveBeenCalled()
    expect(await enviar("551490000001")).toEqual({ status: 200, body: { ok: true, persistidas: 1, ignoradas: 0 } })
    expect(createMany.mock.lastCall![0].data[0].remetenteE164).toBe(DONO)
    // Formato real da Meta: base64, com `=`, `+` e `/`, também na mensagem respondida.
    const id = "wamid.HBgNNTUxNDk5MDAwMDAwMRUCABIYIEE1QzNE+0/GQTkyMzQ1Njc4OTBBQkNERUY1Njc4OQA=="
    expect(await enviar("5514990000001", { id, context: { id } })).toEqual({ status: 200, body: { ok: true, persistidas: 1, ignoradas: 0 } })
    expect(await enviar("5514990000001", { id: "wamid com espaço" })).toMatchObject({ motivos: ["INGRESSO_INVALIDO"] })
  })
})
