/**
 * Coexistence (account_update) com PostgreSQL descartável, papéis G006 reais e o worker oficial.
 * Cada cenário usa WABA/número próprios: o marcador de desconexão é por WABA e não pode atingir outras suítes do grupo.
 */
import { cenarioG007, corpoMeta, dinheiro, drenar, encerrarG007, bancoG007, CONFIG, ENV, habilitadoG007, ingress, leitor, operator, owner,
  comPessoalTeste, parear, receber, SEGREDO, worker } from "./assistente-fixtures"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { createHmac, randomUUID } from "node:crypto"
import { configurarCanal, registrarCanal } from "@/lib/gastos/channels"
import { rodarWorker } from "@/lib/gastos/worker"
import { processadorStagingGestao } from "@/lib/gestor-money-assistente/whatsapp/gateway"
import { processarWebhookGestao } from "@/lib/gestor-money-assistente/whatsapp/webhook"
import { canalDesconectado } from "@/lib/gestor-money-assistente/whatsapp/coexistencia/desconexao"
import { encaminharAccountUpdateGestao } from "@/lib/gestor-money-assistente/whatsapp/coexistencia/ponte-comercial"

const suite = habilitadoG007 ? describe : describe.skip

async function cenarioIsolado() {
  const c = await cenarioG007()
  await configurarCanal(operator, c.canal.canalId, c.canal.versao, false)
  const n = (BigInt("0x" + randomUUID().replaceAll("-", "").slice(0, 12)) % BigInt("10000000000000")).toString().padStart(13, "0")
  const base = await registrarCanal(operator, { phoneNumberId: "702" + n, wabaId: "703" + n, appId: "710007", telefoneE164: "+19" + n,
    papel: "GESTAO", storeId: null, credencialRef: "WHATSAPP_CANAL_TOKEN_G007_SYNTHETIC" })
  const canal = await configurarCanal(operator, base.canalId, 1, true)
  return { ...c, canal }
}
type Cenario = Awaited<ReturnType<typeof cenarioIsolado>>

function accountUpdate(c: Cenario, event: string, time = 1764763200) {
  const raw = JSON.stringify({ object: "whatsapp_business_account", entry: [{ id: c.canal.wabaId, time, changes: [{ field: "account_update",
    value: { event, waba_info: { waba_id: c.canal.wabaId, owner_business_id: "1" },
      ...(event === "PARTNER_REMOVED" ? { disconnection_info: { reason: "PRIMARY_INACTIVITY", initiated_by: "SYSTEM" } } : {}) } }] }] })
  return { raw, assinatura: "sha256=" + createHmac("sha256", SEGREDO).update(raw).digest("hex") }
}

const entregar = (corpo: { raw: string; assinatura: string }) => processarWebhookGestao({ rawBody: corpo.raw, assinatura: corpo.assinatura, env: ENV, ingress })
const marcadores = (canalId: string) => owner.whatsAppGestaoInbox.count({ where: { canalId, conteudo: { path: ["desconexaoMeta"], equals: true } } })

suite("Coexistence: desconexão (account_update) com PostgreSQL e worker oficial", () => {
  beforeAll(bancoG007)
  afterAll(encerrarG007)

  it("bloqueia ingresso, staging e respostas pendentes; é idempotente; reconexão não libera; só o operador reativa; dinheiro intacto", async () => {
    const c = await cenarioIsolado()
    await parear(c, c.U1, c.T1)
    const ler = leitor(c); ler(c.T1)
    const antes = await dinheiro([c.P1, c.P2, c.E1, c.E2])

    // Mensagem processada até a resposta ficar PENDENTE (staging sem ciclo de envio).
    await receber(c, c.T1, "quanto gastei este mês no perfil pessoal?")
    await rodarWorker(worker, { ...CONFIG, modo: "STAGING" }, { once: true, signal: new AbortController().signal,
      staging: processadorStagingGestao(comPessoalTeste({ env: ENV })) })
    const pendentes = await owner.gmAssistResposta.count({ where: { canalId: c.canal.canalId, estado: "PENDENTE" } })
    expect(pendentes).toBeGreaterThan(0)
    // Outra mensagem já no inbox antes da desconexão (staging ainda não rodou).
    await receber(c, c.T1, "gastei 30 no mercado pessoal")

    const desconexao = accountUpdate(c, "PARTNER_REMOVED")
    expect(await entregar(desconexao)).toMatchObject({ status: 200, body: { ok: true, desconexoes: 1 } })
    expect((await entregar(desconexao)).status).toBe(200) // reentrega da Meta
    expect(await marcadores(c.canal.canalId)).toBe(1)
    expect(await canalDesconectado(ingress, c.canal.canalId, c.canal.versao)).toBe(true)

    // Nova mensagem do usuário vinculado é ignorada no ingresso.
    const nova = corpoMeta(c, c.T1, "quanto gastei hoje pessoal?")
    expect((await entregar(nova)).body).toMatchObject({ persistidas: 0 })

    await drenar(c)
    expect(ler(c.T1)).toHaveLength(0)
    expect(await owner.gmAssistResposta.count({ where: { canalId: c.canal.canalId, estado: "FALHA", falhaCodigo: "CANAL_DESCONECTADO" } }))
      .toBe(pendentes)
    const jobs = await owner.gastoJob.findMany({ where: { inbox: { canalId: c.canal.canalId } }, select: { estado: true, falhaCodigo: true, inbox: { select: { conteudo: true } } } })
    expect(jobs.filter(j => j.estado === "ESTACIONADO" && j.falhaCodigo === "CANAL_ALTERADO")).toHaveLength(1)
    expect(jobs.filter(j => (j.inbox?.conteudo as { desconexaoMeta?: boolean } | null)?.desconexaoMeta === true && j.estado === "CONCLUIDO")).toHaveLength(1)

    // ACCOUNT_RECONNECTED não libera nada.
    expect((await entregar(accountUpdate(c, "ACCOUNT_RECONNECTED", 1764766800))).body).not.toHaveProperty("desconexoes")
    expect((await entregar(corpoMeta(c, c.T1, "/gestor saldo"))).body).toMatchObject({ persistidas: 0 })
    expect(await dinheiro([c.P1, c.P2, c.E1, c.E2])).toEqual(antes)

    // Só o operador libera (nova versão do canal); o marcador antigo deixa de valer, o histórico fica.
    const inativo = await configurarCanal(operator, c.canal.canalId, c.canal.versao, false)
    const ativo = await configurarCanal(operator, c.canal.canalId, inativo.versao, true)
    expect(await canalDesconectado(ingress, c.canal.canalId, ativo.versao)).toBe(false)
    expect(await marcadores(c.canal.canalId)).toBe(1)
    await receber({ ...c, canal: ativo }, c.T1, "quanto gastei este mês no perfil pessoal?")
    await drenar({ ...c, canal: ativo })
    expect(ler(c.T1).length).toBeGreaterThan(0)
  })

  it("ponte do webhook comercial grava o marcador só na WABA financeira e nunca lança", async () => {
    const c = await cenarioIsolado()
    const outra = await cenarioIsolado()
    const r = await encaminharAccountUpdateGestao(JSON.parse(accountUpdate(c, "ACCOUNT_OFFBOARDED").raw),
      { auditoria: owner, ingress: () => ingress })
    expect(r).toEqual({ eventos: 1, registradas: 1 })
    expect(await marcadores(c.canal.canalId)).toBe(1)
    expect(await marcadores(outra.canal.canalId)).toBe(0)
    expect(await owner.logsAuditoria.count({ where: { action: "whatsapp_meta_account_update", detail: "ACCOUNT_OFFBOARDED" } })).toBeGreaterThan(0)
    // Canal já inativo: nada a marcar, sem erro.
    await configurarCanal(operator, outra.canal.canalId, outra.canal.versao, false)
    expect(await encaminharAccountUpdateGestao(JSON.parse(accountUpdate(outra, "PARTNER_REMOVED").raw), { auditoria: owner, ingress: () => ingress }))
      .toEqual({ eventos: 1, registradas: 0 })
  })
})
