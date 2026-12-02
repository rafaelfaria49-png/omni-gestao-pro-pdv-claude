import { bancoG007, cenarioG007, corpoMeta, dinheiro, drenar, encerrarG007, ENV, habilitadoG007, ingress,
  owner, SEGREDO, type CenarioG007, type ExtraMensagemMeta } from "./assistente-fixtures"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { createHash, createHmac } from "node:crypto"
import { criarDownloaderMidiaSimulado } from "@/lib/gestor-money-assistente/multimodal/midia-seguranca"
import { criarProviderTranscricaoSimulado } from "@/lib/gestor-money-assistente/multimodal/audio-g009"
import { criarProviderDocumentoSimulado } from "@/lib/gestor-money-assistente/multimodal/documento-g010"
import { CREDENCIAL_PILOTO_FOUNDER, configuracaoPilotoFounder, sessaoFounder } from "@/lib/gestor-money-assistente/whatsapp/piloto-founder"
import { CONSENTIMENTO_PILOTO_FOUNDER, confirmarPareamentoPorMensagem, iniciarPareamento, revogarVinculo } from "@/lib/gestor-money-assistente/whatsapp/vinculo"
import { processarWebhookGestao } from "@/lib/gestor-money-assistente/whatsapp/webhook"

const suite = habilitadoG007 ? describe : describe.skip
const hash = (b: Buffer) => createHash("sha256").update(b).digest("hex")

function ambientePiloto(c: CenarioG007) {
  return { ...ENV, [CREDENCIAL_PILOTO_FOUNDER]: "fixture-gestor",
    GESTOR_MONEY_WHATSAPP_PILOTO_FOUNDER: "ligado", GESTOR_MONEY_WHATSAPP_PILOTO_PRIVACIDADE: "founder-app-exclusivo-v1",
    GESTOR_MONEY_WHATSAPP_PILOTO_USER_ID: c.U1, GESTOR_MONEY_WHATSAPP_PILOTO_REMETENTE: c.T1,
    GESTOR_MONEY_WHATSAPP_PILOTO_DESTINO: c.canal.telefoneE164, GESTOR_MONEY_WHATSAPP_PILOTO_PHONE_ID: c.canal.phoneNumberId,
    GESTOR_MONEY_WHATSAPP_PILOTO_WABA_ID: c.canal.wabaId, GESTOR_MONEY_WHATSAPP_PILOTO_APP_ID: c.canal.appId }
}

function entregar(c: CenarioG007, remetente: string, texto: string, extra: ExtraMensagemMeta = {}, env = ambientePiloto(c)) {
  const { raw, assinatura } = corpoMeta(c, remetente, texto, extra)
  return processarWebhookGestao({ rawBody: raw, assinatura, env, ingress, appPiloto: async () => owner })
}

async function parearPiloto(c: CenarioG007) {
  const d = await iniciarPareamento(owner, { userId: c.U1, telefoneE164: c.T1, consentimentoVersao: CONSENTIMENTO_PILOTO_FOUNDER })
  const r = await entregar(c, c.T1, `/gestor vincular ${d.codigo}`, { wamid: `wamid.piloto.${d.desafioId}` })
  expect(r.body).toMatchObject({ persistidas: 1 })
  const row = await owner.whatsAppGestaoInbox.findFirstOrThrow({ where: { externalMessageId: `wamid.piloto.${d.desafioId}` } })
  expect(row.conteudo).toMatchObject({ tipo: "pareamento-piloto", desafioId: d.desafioId, hash: expect.stringMatching(/^[a-f0-9]{64}$/) })
  expect(row.conteudo).not.toHaveProperty("texto")
  await drenar(c, { env: ambientePiloto(c) })
  const replay = await confirmarPareamentoPorMensagem(owner, { remetenteE164: c.T1, piloto: {
    userId: c.U1, desafioId: d.desafioId, inboxId: row.id, hash: (row.conteudo as { hash: string }).hash,
  } })
  expect(replay.tipo).toBe("VINCULADO")
  expect(await owner.gmAssistVinculo.count({ where: { desafioId: d.desafioId } })).toBe(1)
  const abertura = c.sim.enviados.at(-1)!
  expect(abertura.texto).toContain("Sessão Gestor Money aberta por 30 minutos")
  expect(abertura.para).toBe(c.T1)
  return abertura.externalMessageId
}

suite("Coexistência restrita ao Founder com PostgreSQL e o worker oficial", () => {
  beforeAll(bancoG007)
  afterAll(encerrarG007)

  it("preserva a exclusão comercial do G006 e rejeita remessas sem o canal, remetente, consentimento e contexto exatos", async () => {
    const c = await cenarioG007(CREDENCIAL_PILOTO_FOUNDER)
    const env = ambientePiloto(c)
    await expect(owner.whatsAppPhoneNumber.create({ data: { storeId: c.L1, phoneNumberId: c.canal.phoneNumberId,
      displayPhone: c.canal.telefoneE164, wabaId: c.canal.wabaId } })).rejects.toThrow(/G006 canal conflitante/)
    expect((await entregar(c, c.T1, "/gestor resumo", { contexto: "wamid.inexistente" })).body).toMatchObject({ persistidas: 0 })
    expect((await entregar(c, c.T2, "/gestor vincular 123456")).body).toMatchObject({ persistidas: 0 })
    expect((await entregar(c, c.T1, "/gestor vincular 123456", {}, { ...env, GESTOR_MONEY_WHATSAPP_PILOTO_PRIVACIDADE: "" })).body)
      .toMatchObject({ persistidas: 0 })
    const abertura = await parearPiloto(c)
    const { raw } = corpoMeta(c, c.T1, "/gestor quanto gastei este mês pessoal?", { contexto: abertura })
    const eco = raw.replace('"field":"messages"', '"field":"smb_message_echoes"')
    const assinatura = "sha256=" + createHmac("sha256", SEGREDO).update(eco).digest("hex")
    expect((await processarWebhookGestao({ rawBody: eco, assinatura, env, ingress, appPiloto: async () => owner })).body).toMatchObject({ persistidas: 0 })
    expect((await processarWebhookGestao({ rawBody: raw, assinatura, env, ingress })).status).toBe(401)
    expect((await entregar(c, c.T1, "quero um orçamento", { contexto: abertura })).body).toMatchObject({ persistidas: 0 })
    expect((await entregar(c, c.T1, "/gestor resumo pessoal")).body).toMatchObject({ persistidas: 0 })
    expect((await entregar(c, c.T2, "/gestor resumo pessoal", { contexto: abertura })).body).toMatchObject({ persistidas: 0 })
    const antiga = c.sim.enviados.length
    await entregar(c, c.T1, "/gestor quanto gastei este mês pessoal?", { contexto: abertura })
    await revogarVinculo(owner, { userId: c.U1, motivo: "USUARIO" })
    await drenar(c, { env })
    expect(c.sim.enviados).toHaveLength(antiga)
    const nova = await parearPiloto(c)
    expect((await entregar(c, c.T1, "/gestor resumo pessoal", { contexto: abertura })).body).toMatchObject({ persistidas: 0 })
    expect((await entregar(c, c.T1, "/gestor resumo pessoal", { contexto: nova })).body).toMatchObject({ persistidas: 1 })
    expect(await sessaoFounder(owner, configuracaoPilotoFounder(env)!, new Date(0))).toBeNull()
    await drenar(c, { env })
  })

  it("consulta, registra despesa e receita após resposta à proposta e processa os três formatos de mídia", async () => {
    const c = await cenarioG007(CREDENCIAL_PILOTO_FOUNDER)
    const abertura = await parearPiloto(c)
    const ogg = Buffer.from("OggS\x00\x02\x00\x00piloto")
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1])
    const pdf = Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Page >>\nendobj\n%%EOF")
    const baixar = criarDownloaderMidiaSimulado(new Map([["piloto-audio", { bytes: ogg }],
      ["piloto-jpeg", { bytes: jpeg }], ["piloto-pdf", { bytes: pdf }]]))
    const downloaderMidia = { baixar: vi.fn(baixar.baixar) }
    const deps = { env: ambientePiloto(c), downloaderMidia,
      provedorAudio: criarProviderTranscricaoSimulado({ [hash(ogg)]: "Quanto gastei este mês no perfil pessoal?" }),
      provedorDocumento: criarProviderDocumentoSimulado({
        [hash(jpeg)]: { legibilidade: "LEGIVEL", tipoDocumento: "NOTA_FISCAL", valorTotalCentavos: "24000", fornecedor: "Fornecedor fixture" },
        [hash(pdf)]: { legibilidade: "LEGIVEL", tipoDocumento: "EXTRATO", valorTotalCentavos: "17000" },
      }),
    }
    const turno = async (texto: string, contexto = abertura, extra: ExtraMensagemMeta = {}) => {
      const n = c.sim.enviados.length
      expect((await entregar(c, c.T1, texto, { contexto, ...extra })).body).toMatchObject({ persistidas: 1 })
      await drenar(c, deps)
      const respostas = c.sim.enviados.slice(n)
      expect(respostas.every(r => r.para === c.T1)).toBe(true)
      return respostas.at(-1)!
    }
    expect((await turno("/gestor qual é o meu saldo pessoal?")).texto).toMatch(/saldo/i)
    const despesa = await turno("/gestor gastei 250 no mercado no pix pelo nubank pessoal")
    expect(despesa.texto).toContain("Despesa de R$ 250,00")
    expect((await dinheiro([c.P1, c.P2, c.E1, c.E2])).ops).toHaveLength(0)
    const propostaAtual = await turno("/gestor sim", abertura)
    expect(propostaAtual.texto).toContain("versão anterior")
    expect((await dinheiro([c.P1])).ops).toHaveLength(0)
    expect((await turno("/gestor sim", propostaAtual.externalMessageId)).texto).toContain("Registrado ✅")
    const receita = await turno("/gestor recebi 1500 de um cliente no pix pelo itaú pj na Loja Centro")
    expect(receita.texto).toContain("Receita de R$ 1.500,00")
    expect((await dinheiro([c.E1, c.E2])).ops).toHaveLength(0)
    await turno("/gestor sim", receita.externalMessageId)
    expect((await dinheiro([c.P1])).ops).toHaveLength(1)
    expect((await dinheiro([c.E1])).ops.map(op => op.tipo)).toEqual(["RECEITA_RECEBIDA"])
    expect((await dinheiro([c.P2, c.E2])).ops).toHaveLength(0)
    expect((await entregar(c, c.T1, "", { audio: { id: "piloto-audio" } })).body).toMatchObject({ persistidas: 0 })
    expect(downloaderMidia.baixar).not.toHaveBeenCalled()
    expect((await turno("", abertura, { audio: { id: "piloto-audio", mime_type: "audio/ogg" } })).texto).toMatch(/gastou/i)
    expect((await turno("", abertura, { image: { id: "piloto-jpeg", mime_type: "image/jpeg", caption: "pessoal" } })).texto)
      .toContain("R$ 240,00")
    expect((await turno("", abertura, { document: { id: "piloto-pdf", mime_type: "application/pdf" } })).texto).toMatch(/extrato|nenhum lançamento/i)
    expect(downloaderMidia.baixar).toHaveBeenCalledTimes(3)
    expect((await dinheiro([c.P1, c.P2, c.E1, c.E2])).ops).toHaveLength(2)
  })
})
