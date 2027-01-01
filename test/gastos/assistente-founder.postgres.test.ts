import { bancoG007, cenarioG007, CONFIG, corpoMeta, dinheiro, drenar, encerrarG007, ENV, habilitadoG007, ingress,
  comPessoalTeste, operator, owner, SEGREDO, worker, type CenarioG007, type ExtraMensagemMeta } from "./assistente-fixtures"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { createHash, createHmac } from "node:crypto"
import { criarDownloaderMidiaSimulado } from "@/lib/gestor-money-assistente/multimodal/midia-seguranca"
import { criarProviderTranscricaoSimulado } from "@/lib/gestor-money-assistente/multimodal/audio-g009"
import { criarProviderDocumentoSimulado } from "@/lib/gestor-money-assistente/multimodal/documento-g010"
import { CREDENCIAL_PILOTO_FOUNDER, configuracaoPilotoFounder, sessaoFounder, travarSessaoFounder,
  VALIDADE_SESSAO_FOUNDER_MS } from "@/lib/gestor-money-assistente/whatsapp/piloto-founder"
import { CONSENTIMENTO_PILOTO_FOUNDER, confirmarPareamentoPorMensagem, iniciarPareamento, revogarVinculo } from "@/lib/gestor-money-assistente/whatsapp/vinculo"
import { processarWebhookGestao } from "@/lib/gestor-money-assistente/whatsapp/webhook"
import { requireFinanceiroPerfilAccessPorPrincipal } from "@/lib/gastos/access"
import { configurarCanal } from "@/lib/gastos/channels"
import { prepararRevisaoGasto } from "@/lib/gastos/operacoes"
import { aplicarOperacaoGasto } from "@/lib/gastos/apply"
import { rodarWorker } from "@/lib/gastos/worker"
import { processadorStagingGestao, reconciliarConversasGestao } from "@/lib/gestor-money-assistente/whatsapp/gateway"
import { enviarRespostasPendentes } from "@/lib/gestor-money-assistente/whatsapp/respostas"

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

async function turno(c: CenarioG007, texto: string, contexto: string, deps = { env: ambientePiloto(c) }) {
  const n = c.sim.enviados.length
  expect((await entregar(c, c.T1, texto, { contexto })).body).toMatchObject({ persistidas: 1 })
  await drenar(c, deps)
  return c.sim.enviados.slice(n).at(-1)
}

function rodarApenasStaging(env: ReturnType<typeof ambientePiloto>) {
  return rodarWorker(worker, { ...CONFIG, modo: "STAGING" },
    { once: true, signal: new AbortController().signal, staging: processadorStagingGestao(comPessoalTeste({ env })) })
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
    expect((await entregar(c, c.T1, "/gestor resumo pessoal", { contexto: abertura },
      { ...env, GESTOR_MONEY_WHATSAPP_PILOTO_USER_ID: c.U2 })).body).toMatchObject({ persistidas: 0 })
    expect((await entregar(c, c.T1, "/gestor resumo pessoal", { contexto: abertura },
      { ...env, GESTOR_MONEY_WHATSAPP_PILOTO_WABA_ID: "999999" })).body).toMatchObject({ persistidas: 0 })
    expect(configuracaoPilotoFounder({ ...env, GASTOS_WORKER_ENV: "producao" })).toBeNull()
    const { raw } = corpoMeta(c, c.T1, "/gestor quanto gastei este mês pessoal?", { contexto: abertura })
    const appPiloto = vi.fn(async () => owner)
    const assinaturaValida = "sha256=" + createHmac("sha256", SEGREDO).update(raw).digest("hex")
    expect((await processarWebhookGestao({ rawBody: raw, assinatura: assinaturaValida, env, ingress: owner, appPiloto })).status).toBe(503)
    expect(appPiloto).not.toHaveBeenCalled()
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

  it("cria conta fixa e limite pela conversa, avisa do limite depois do gasto e nada grava sem a resposta à proposta", async () => {
    const c = await cenarioG007(CREDENCIAL_PILOTO_FOUNDER)
    const abertura = await parearPiloto(c)
    const pedir = async (texto: string, contexto = abertura) => (await turno(c, texto, contexto))!
    const fixas = () => owner.gmRecorrencia.count({ where: { perfilId: c.P1 } })
    const proposta = await pedir("/gestor internet 120 todo dia 10 pessoal")
    expect(proposta.texto).toContain("Conta fixa: Internet, R$ 120,00, todo mês, dia 10.")
    await pedir("/gestor sim", abertura)
    expect(await fixas()).toBe(0)
    const atual = await pedir("/gestor internet 120 todo dia 10 pessoal")
    expect((await pedir("/gestor sim", atual.externalMessageId)).texto).toContain("Registrado ✅ Conta fixa: Internet")
    expect(await fixas()).toBe(1)
    expect((await dinheiro([c.P1])).ops).toHaveLength(0)
    expect((await pedir("/gestor quais são minhas contas fixas no pessoal?")).texto).toContain("Internet: R$ 120,00")

    const limite = await pedir("/gestor limite de 300 para mercado no pessoal")
    expect(limite.texto).toMatch(/Limite de R\$ 300,00 por mês/)
    await pedir("/gestor sim", limite.externalMessageId)
    const gasto = await pedir("/gestor gastei 250 no mercado no pix pelo nubank pessoal")
    const n = c.sim.enviados.length
    await pedir("/gestor sim", gasto.externalMessageId)
    const textos = c.sim.enviados.slice(n).map(m => m.texto)
    expect(textos.filter(t => t.includes("Registrado ✅"))).toHaveLength(1)
    expect(textos.filter(t => t.includes("Perto do limite"))).toHaveLength(1)
  })

  it("revogar encerra a sessão e cancela uma renovação já enfileirada", async () => {
    const c = await cenarioG007(CREDENCIAL_PILOTO_FOUNDER)
    await parearPiloto(c)
    const pendente = await iniciarPareamento(owner, { userId: c.U1, telefoneE164: c.T1, consentimentoVersao: CONSENTIMENTO_PILOTO_FOUNDER })
    expect((await entregar(c, c.T1, `/gestor vincular ${pendente.codigo}`)).body).toMatchObject({ persistidas: 1 })
    await revogarVinculo(owner, { userId: c.U1, motivo: "USUARIO", encerrarPiloto: true })
    await drenar(c, { env: ambientePiloto(c) })
    expect(await owner.gmAssistVinculo.findUnique({ where: { ativoUsuario: c.U1 } })).toBeNull()
    expect(await owner.gmAssistDesafio.findUnique({ where: { id: pendente.desafioId } })).toMatchObject({ estado: "CANCELADO" })
    expect(c.sim.enviados).toHaveLength(1)
  })

  it("protege gravação G004 contra revogação concorrente e revalida o prazo antes do commit", async () => {
    const c = await cenarioG007(CREDENCIAL_PILOTO_FOUNDER)
    await parearPiloto(c)
    const piloto = configuracaoPilotoFounder(ambientePiloto(c))!
    const vinculo = (await sessaoFounder(owner, piloto))!
    const verificar = async () => ({ userId: c.U1 })
    const perfil = { tipo: "PESSOAL", perfilId: c.P1 }
    const base = await requireFinanceiroPerfilAccessPorPrincipal(verificar, perfil, "edit")
    if (!base.ok) throw new Error("perfil da fixture sem autorização")
    const revisao = await prepararRevisaoGasto(base.contexto, { grupoChave: `review-${c.id}`,
      proposta: { tipo: "RECEITA_RECEBIDA", descricao: "Teste sintético", valorCentavos: "1000", moeda: "BRL",
        carteiraId: `${c.P1}-NU`, dataPagamento: new Date().toISOString(), formaPagamento: "pix" } })
    let verificacoes = 0
    const comSessao = await requireFinanceiroPerfilAccessPorPrincipal(Object.assign(verificar, {
      naTransacao: async (tx: Parameters<typeof travarSessaoFounder>[0]) => {
        if (++verificacoes > 1) return false // sessão expira depois das escritas, antes do COMMIT
        const ativa = await travarSessaoFounder(tx, piloto, vinculo.id)
        await expect(owner.$queryRaw`SELECT id FROM gm_assist_vinculos WHERE id=${vinculo.id} FOR UPDATE NOWAIT`)
          .rejects.toMatchObject({ meta: { code: "55P03" } })
        return ativa
      },
    }), perfil, "edit")
    if (!comSessao.ok) throw new Error("vínculo da fixture sem autorização")
    await expect(aplicarOperacaoGasto(comSessao.contexto, { revisaoId: revisao.id, versaoEsperada: revisao.versao, chave: `review-${c.id}` }))
      .rejects.toMatchObject({ code: "acesso_negado" })
    expect(verificacoes).toBe(2)
    const estado = await dinheiro([c.P1])
    expect(estado.ops).toHaveLength(0)
    expect(estado.movimentos).toHaveLength(0)
    expect(await owner.gastoOutbox.count({ where: { perfilId: c.P1 } })).toBe(0)
  })

  it("descarta uma resposta e um resultado financeiro já enfileirados ao revogar a sessão", async () => {
    const c = await cenarioG007(CREDENCIAL_PILOTO_FOUNDER)
    const abertura = await parearPiloto(c)
    const proposta = await turno(c, "/gestor gastei 30 no mercado no pix pelo nubank pessoal", abertura)
    const env = ambientePiloto(c)
    const consulta = await entregar(c, c.T1, "/gestor qual é o meu saldo pessoal?", { contexto: abertura })
    expect(consulta.body).toMatchObject({ persistidas: 1 })
    await rodarApenasStaging(env)
    expect(await owner.gmAssistResposta.count({ where: { canalId: c.canal.canalId, estado: "PENDENTE" } })).toBe(1)
    expect((await entregar(c, c.T1, "/gestor sim", { contexto: proposta!.externalMessageId })).body).toMatchObject({ persistidas: 1 })
    await rodarApenasStaging(env)
    expect((await dinheiro([c.P1])).ops).toHaveLength(1)
    const enviosAntes = c.sim.enviados.length
    await revogarVinculo(owner, { userId: c.U1, motivo: "USUARIO", encerrarPiloto: true })
    await drenar(c, { env })
    expect(c.sim.enviados).toHaveLength(enviosAntes)
    expect(await owner.gmAssistResposta.findFirst({ where: { canalId: c.canal.canalId, estado: "FALHA" } }))
      .toMatchObject({ falhaCodigo: "PILOTO_SESSAO_INVALIDA", texto: null })
  })

  it("um worker atrasado não inicia o envio após perder seu lease", async () => {
    const c = await cenarioG007(CREDENCIAL_PILOTO_FOUNDER)
    const abertura = await parearPiloto(c)
    const env = ambientePiloto(c)
    expect((await entregar(c, c.T1, "/gestor qual é o meu saldo pessoal?", { contexto: abertura })).body)
      .toMatchObject({ persistidas: 1 })
    await rodarApenasStaging(env)
    const original = worker.$queryRaw.bind(worker)
    const consultaCanal = vi.spyOn(worker, "$queryRaw").mockImplementation((query, ...params) => {
      const resultado = original(query, ...params)
      if (!Array.isArray(query) || !query.join("").includes("g006_canal_vigente")) return resultado
      return (async () => {
        await new Promise(resolve => setTimeout(resolve, 2100))
        return resultado
      })() as typeof resultado
    })
    try {
      await enviarRespostasPendentes(owner, worker, c.sim, { env, leaseMs: 2000, timeoutMs: 700, limite: 1 })
      expect(c.sim.enviados).toHaveLength(1)
    } finally {
      consultaCanal.mockRestore()
    }
  })

  it("reconciliação exige origem vigente e resposta manual à proposta original", async () => {
    const c = await cenarioG007(CREDENCIAL_PILOTO_FOUNDER)
    const abertura = await parearPiloto(c)
    const proposta = (await turno(c, "/gestor gastei 41 no mercado no pix pelo nubank pessoal", abertura))!
    const executar = vi.fn(async () => ({ ok: false, tipo: "INCERTO", codigo: "timeout" } as const))
    const deps = { env: ambientePiloto(c), execucao: { executar } }
    expect((await turno(c, "/gestor sim", proposta.externalMessageId, deps))?.texto).toContain("proposta original")
    expect((await turno(c, "/gestor sim", abertura, deps))?.texto).toContain("proposta original")
    expect(executar).toHaveBeenCalledTimes(1)
    await configurarCanal(operator, c.canal.canalId, c.canal.versao, true)
    await reconciliarConversasGestao(worker, comPessoalTeste(deps), 0)
    expect(executar).toHaveBeenCalledTimes(1)
    expect((await dinheiro([c.P1])).ops).toHaveLength(0)
  })

  it("ao expirar no retorno do provedor de áudio, descarta o texto transcrito e a resposta", async () => {
    const c = await cenarioG007(CREDENCIAL_PILOTO_FOUNDER)
    const abertura = await parearPiloto(c)
    const ogg = Buffer.from("OggS\x00\x02\x00\x00expiracao")
    const provido = criarProviderTranscricaoSimulado({ [hash(ogg)]: "Gastei 100 no mercado no pix pelo nubank pessoal" })
    let avancou = false
    const original = owner.$queryRaw.bind(owner)
    const relogio = vi.spyOn(owner, "$queryRaw").mockImplementation((query, ...params) => {
      if (avancou && Array.isArray(query) && query.join("") === "SELECT clock_timestamp() AS agora") {
        return Promise.resolve([{ agora: new Date(Date.now() + VALIDADE_SESSAO_FOUNDER_MS) }]) as ReturnType<typeof owner.$queryRaw>
      }
      return original(query, ...params)
    })
    try {
      const r = await entregar(c, c.T1, "", { contexto: abertura, audio: { id: "revisao-ogg", mime_type: "audio/ogg" } })
      expect(r.body).toMatchObject({ persistidas: 1 })
      await drenar(c, { env: ambientePiloto(c), downloaderMidia: criarDownloaderMidiaSimulado(new Map([["revisao-ogg", { bytes: ogg }]])),
        provedorAudio: { ...provido, async transcrever(input) { const resultado = await provido.transcrever(input); avancou = true; return resultado } } })
      expect(avancou).toBe(true)
      expect(c.sim.enviados).toHaveLength(1)
      expect(await owner.gmAssistMensagem.count({ where: { conversa: { adminUserId: c.U1 } } })).toBe(0)
      expect((await dinheiro([c.P1])).ops).toHaveLength(0)
    } finally {
      relogio.mockRestore()
    }
  })
})
