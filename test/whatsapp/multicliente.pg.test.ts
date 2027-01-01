/**
 * WHATSAPP-MULTICLIENTE-001 — PostgreSQL descartável, migration real e uma Graph API de mentira no loopback.
 * Prova: cada loja envia com a própria chave; cliente sem telefone é guardado e respondido; fora das 24 horas nada
 * sai; a resposta automática só fala do dono do telefone, respeita ensaio e freio geral, e não cruza lojas.
 */
import { execFileSync } from "node:child_process"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import { join } from "node:path"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { REGRA_SUGERIDA } from "@/lib/cadastros/telas/regra"

const URL_BANCO = process.env.WHATSAPP_TEST_DATABASE_URL ?? ""
const descartavel = /^postgres(ql)?:\/\/[^@]+@(127\.0\.0\.1|localhost)(:\d+)?\/[a-z0-9_]*(_ci|_qa|_teste)(\?|$)/.test(URL_BANCO)
const MIGRATION = join(process.cwd(), "prisma/migrations/20270101140000_whatsapp_multicliente")

describe("WhatsApp de cada cliente (PostgreSQL)", () => {
  if (!descartavel || process.env.DATABASE_URL !== URL_BANCO) throw new Error("BLOQUEIO_EXPLICITO_PG: defina WHATSAPP_TEST_DATABASE_URL e DATABASE_URL iguais (PostgreSQL local descartável, banco terminado em _ci, _qa ou _teste).")
  const A = "cliente-sol", B = "cliente-lua"
  const NUMERO: Record<string, string> = { [A]: "111111111", [B]: "222222222" }
  const MARIA = "5514991110001"
  const cofre = Buffer.alloc(32, 9)
  const pedidos: { url: string; auth: string; corpo: Record<string, unknown> }[] = []
  let meta: Server, recusar = false, n = 0
  let db: typeof import("@/lib/prisma").prisma
  let m: {
    receber: typeof import("@/lib/whatsapp-meta-cloud-webhook").processMetaWhatsAppWebhookPayload
    servico: typeof import("@/lib/whatsapp/whatsapp-service")
    auto: typeof import("@/lib/whatsapp/resposta-automatica/servico")
    guardar: typeof import("@/lib/whatsapp/token-cofre").guardarToken
  }

  const executar = (arquivo: string) =>
    execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "execute", "--schema", "prisma/schema.prisma", "--file", join(MIGRATION, arquivo)],
      { env: { ...process.env, DATABASE_URL: URL_BANCO, DIRECT_URL: URL_BANCO }, stdio: "pipe" })

  /** Uma mensagem de texto como a Meta entrega. `de` = telefone ou código da pessoa. */
  const chega = async (loja: string, de: { telefone?: string; codigo?: string; nome?: string }, texto: string, atraso = 0) => {
    const quem = { ...(de.telefone ? { wa_id: de.telefone } : {}), ...(de.codigo ? { user_id: de.codigo } : {}), profile: { name: de.nome ?? "Maria" } }
    await m.receber({ object: "whatsapp_business_account", entry: [{ id: "WABA", changes: [{ field: "messages", value: {
      messaging_product: "whatsapp", metadata: { phone_number_id: NUMERO[loja] }, contacts: [quem],
      messages: [{ id: `wamid.IN${++n}`, type: "text", text: { body: texto }, timestamp: String(Math.floor(Date.now() / 1000) - atraso),
        ...(de.telefone ? { from: de.telefone } : {}), ...(de.codigo ? { from_user_id: de.codigo } : {}) }],
    } }] }] })
  }
  const conversaDe = (loja: string) => db.whatsAppConversation.findMany({ where: { storeId: loja }, include: { contact: true, messages: { orderBy: { createdAt: "asc" } } } })
  const ajustar = (loja: string, modo: "desligado" | "ensaio" | "ligado", assuntos: string[], textoHorario = "") =>
    m.auto.salvarAjusteDaLoja(loja, { modo, config: { assuntos: Object.fromEntries(["precoTela", "produto", "statusOs", "garantia", "horario"].map((a) => [a, assuntos.includes(a)])) as never, textoHorario } }, { id: "u", nome: "Dona" })
  const registros = (loja: string) => m.auto.ultimosRegistros(loja)
  const enviados = () => pedidos.filter((p) => p.url.endsWith("/messages"))
  const textoEnviado = () => String((enviados().at(-1)?.corpo.text as { body?: string } | undefined)?.body ?? (enviados().at(-1)?.corpo.image as { caption?: string } | undefined)?.caption ?? "")

  beforeAll(async () => {
    executar("down.sql")
    executar("migration.sql")
    meta = createServer((req, res) => {
      const partes: Buffer[] = []
      req.on("data", (p: Buffer) => partes.push(p)).on("end", () => {
        pedidos.push({ url: req.url ?? "", auth: req.headers.authorization ?? "", corpo: JSON.parse(Buffer.concat(partes).toString() || "{}") as Record<string, unknown> })
        res.writeHead(recusar ? 400 : 200, { "Content-Type": "application/json" })
        res.end(JSON.stringify(recusar ? { error: { code: 131047, message: "x" } } : { messages: [{ id: `wamid.OUT${++n}` }] }))
      })
    })
    await new Promise<void>((ok) => meta.listen(0, "127.0.0.1", ok))
    vi.stubEnv("WHATSAPP_GRAPH_BASE_URL_LOOPBACK", `http://127.0.0.1:${(meta.address() as AddressInfo).port}`)
    vi.stubEnv("WHATSAPP_TOKEN_ENCRYPTION_KEY", cofre.toString("base64"))
    db = (await import("@/lib/prisma")).prisma
    m = {
      receber: (await import("@/lib/whatsapp-meta-cloud-webhook")).processMetaWhatsAppWebhookPayload,
      servico: await import("@/lib/whatsapp/whatsapp-service"),
      auto: await import("@/lib/whatsapp/resposta-automatica/servico"),
      guardar: (await import("@/lib/whatsapp/token-cofre")).guardarToken,
    }
    vi.spyOn(console, "info").mockImplementation(() => {})
  }, 60_000)

  beforeEach(async () => {
    pedidos.length = 0
    recusar = false
    vi.stubEnv("WHATSAPP_RESPOSTA_AUTOMATICA_ENVIO", "ligado")
    await db.productMedia.deleteMany()
    await db.produto.deleteMany()
    await db.ordemServico.deleteMany()
    await db.whatsAppMessage.deleteMany()
    await db.whatsAppConversation.deleteMany()
    await db.whatsAppContact.deleteMany()
    await db.cliente.deleteMany()
    await db.whatsAppAutomationLog.deleteMany()
    await db.whatsAppRespostaAutomatica.deleteMany()
    await db.whatsAppPhoneNumber.deleteMany()
    await db.telaPrecoModelo.deleteMany()
    await db.telasConfigLoja.deleteMany()
    for (const loja of [A, B]) {
      await db.store.upsert({ where: { id: loja }, create: { id: loja, name: loja }, update: {} })
      const phoneNumberId = NUMERO[loja]!
      await db.whatsAppPhoneNumber.create({ data: {
        storeId: loja, phoneNumberId, wabaId: `waba-${loja}`, displayPhone: "", active: true, tokenEnvKey: `WHATSAPP_ACCESS_TOKEN_${loja.toUpperCase().replace("-", "_")}`,
        tokenCifrado: m.guardar(`chave-${loja}`, { storeId: loja, phoneNumberId }, cofre),
      } })
    }
  })
  afterAll(async () => {
    vi.unstubAllEnvs()
    await new Promise((ok) => meta.close(ok))
    await db.$disconnect()
  })

  it("o banco recusa chave em texto aberto e modo desconhecido", async () => {
    await expect(db.whatsAppPhoneNumber.updateMany({ where: { storeId: A }, data: { tokenCifrado: "EAAG-segredo" } })).rejects.toThrow()
    await expect(db.whatsAppRespostaAutomatica.create({ data: { storeId: A, modo: "sempre", config: {} } })).rejects.toThrow()
    await expect(db.whatsAppRespostaAutomatica.create({ data: { storeId: A, modo: "ensaio", config: [] } })).rejects.toThrow()
  })

  it("cada loja envia pelo próprio número, com a própria chave; a linha copiada de outra loja não envia", async () => {
    for (const loja of [A, B]) {
      await chega(loja, { telefone: MARIA }, "bom dia")
      const [c] = await conversaDe(loja)
      await m.servico.sendCloudApiTextAndRecord(loja, c!.id, "Olá!")
      expect(enviados().at(-1)).toMatchObject({ url: expect.stringContaining(`/${NUMERO[loja]}/messages`), auth: `Bearer chave-${loja}`, corpo: { to: MARIA } })
    }
    const daB = await db.whatsAppPhoneNumber.findUniqueOrThrow({ where: { phoneNumberId: NUMERO[B] } })
    await db.whatsAppPhoneNumber.update({ where: { phoneNumberId: NUMERO[A] }, data: { tokenCifrado: daB.tokenCifrado } })
    const [c] = await conversaDe(A)
    await expect(m.servico.sendCloudApiTextAndRecord(A, c!.id, "Olá!")).rejects.toThrow()
    expect(enviados()).toHaveLength(2)
  })

  it("cliente que esconde o telefone é guardado, respondido pelo código e continua o mesmo quando o telefone aparece", async () => {
    await chega(A, { codigo: "BR.777", nome: "Maria" }, "oi, vocês consertam tablet?")
    const [antes] = await conversaDe(A)
    expect(antes).toMatchObject({ contact: { phoneDigits: "id:BR.777", displayName: "Maria" }, messages: [{ body: "oi, vocês consertam tablet?" }] })
    await m.servico.sendCloudApiTextAndRecord(A, antes!.id, "Consertamos!")
    expect(enviados()[0]!.corpo).toMatchObject({ recipient: "BR.777", type: "text" })
    expect(enviados()[0]!.corpo).not.toHaveProperty("to")
    await chega(A, { codigo: "BR.777", telefone: MARIA }, "esse é meu número")
    const depois = await conversaDe(A)
    expect(depois).toHaveLength(1)
    expect(depois[0]).toMatchObject({ id: antes!.id, contact: { phoneDigits: MARIA } })
    expect(depois[0]!.messages).toHaveLength(3)
  })

  it("quem já tinha conversa pelo telefone não vira duas pessoas", async () => {
    await chega(A, { telefone: MARIA }, "primeira")
    await chega(A, { codigo: "BR.777" }, "sem telefone")
    expect(await db.whatsAppContact.count({ where: { storeId: A } })).toBe(2)
    await chega(A, { telefone: MARIA, codigo: "BR.777" }, "com os dois")
    const contatos = await db.whatsAppContact.findMany({ where: { storeId: A } })
    expect(contatos).toMatchObject([{ phoneDigits: MARIA, waExternalId: "BR.777" }])
    expect((await conversaDe(A)).flatMap((c) => c.messages)).toHaveLength(3)
    await chega(A, { codigo: "BR.777" }, "escondeu de novo")
    expect(await db.whatsAppContact.count({ where: { storeId: A } })).toBe(1)
  })

  it("depois de 24 horas a mensagem comum não sai nem fica gravada como enviada", async () => {
    await chega(A, { telefone: MARIA }, "oi")
    const [c] = await conversaDe(A)
    await db.whatsAppMessage.updateMany({ where: { conversationId: c!.id }, data: { createdAt: new Date(Date.now() - 25 * 3_600_000) } })
    await expect(m.servico.sendCloudApiTextAndRecord(A, c!.id, "Olá")).rejects.toMatchObject({ name: "ForaDoPrazoError" })
    expect(enviados()).toHaveLength(0)
    expect((await conversaDe(A))[0]!.messages).toHaveLength(1)
  })

  const telas = async (loja: string) => {
    await db.telasConfigLoja.create({ data: { storeId: loja, regra: REGRA_SUGERIDA as never } })
    await db.telaPrecoModelo.create({ data: { storeId: loja, marca: "Samsung", modelo: "Galaxy A54", modeloKey: "samsung a54", opcoes: { entrada: { custoCentavos: 11000 } } } })
  }

  it("nasce desligada: sem ajuste salvo ninguém é respondido", async () => {
    await telas(A)
    await chega(A, { telefone: MARIA }, "quanto fica a tela do a54?")
    expect(enviados()).toHaveLength(0)
    expect(await registros(A)).toEqual([])
  })

  it("ensaio só registra; sem o freio geral liberado, ligada também é ensaio", async () => {
    await telas(A)
    await ajustar(A, "ensaio", ["precoTela"])
    await chega(A, { telefone: MARIA }, "quanto fica a tela do a54?")
    vi.stubEnv("WHATSAPP_RESPOSTA_AUTOMATICA_ENVIO", "")
    await ajustar(A, "ligado", ["precoTela"])
    await chega(A, { telefone: "5514991110002" }, "quanto fica a tela do a54?")
    expect(enviados()).toHaveLength(0)
    const r = await registros(A)
    expect(r.map((x) => x.resultado)).toEqual(["ensaio", "ensaio"])
    expect(r[0]!.resposta).toContain("Galaxy A54")
    expect(JSON.stringify(r)).not.toMatch(/11000|110,00|custo|margem/i)
    expect((await conversaDe(A)).flatMap((c) => c.messages).filter((x) => x.direction === "outbound")).toHaveLength(0)
  })

  it("ligada: responde o preço da tabela uma vez, avisa que é automática e só na loja que ligou", async () => {
    await telas(A)
    await telas(B)
    await ajustar(A, "ligado", ["precoTela"])
    for (const loja of [A, B]) await chega(loja, { telefone: MARIA }, "quanto fica a tela do a54?")
    expect(enviados()).toHaveLength(1)
    expect(enviados()[0]!.auth).toBe(`Bearer chave-${A}`)
    expect(textoEnviado()).toContain("escreva atendente")
    await chega(A, { telefone: MARIA }, "quanto custa a tela do a54?")
    expect(enviados()).toHaveLength(1)
    const [c] = await conversaDe(A)
    expect(c!.messages.find((x) => x.direction === "outbound")?.payload).toMatchObject({ automatica: true })
  })

  it("atendente na conversa, pedido de pessoa, mensagem atrasada e assunto desmarcado: nada sai", async () => {
    await telas(A)
    await ajustar(A, "ligado", ["precoTela"])
    await chega(A, { telefone: MARIA }, "bom dia")
    const [c] = await conversaDe(A)
    await m.servico.sendCloudApiTextAndRecord(A, c!.id, "Oi, Maria!")
    await chega(A, { telefone: MARIA }, "quanto fica a tela do a54?")
    await chega(A, { telefone: "5514991110002" }, "quero falar com um atendente")
    await chega(A, { telefone: "5514991110002" }, "quanto fica a tela do a54?")
    await chega(A, { telefone: "5514991110003" }, "quanto fica a tela do a54?", 3600)
    await chega(A, { telefone: "5514991110004" }, "que horas vocês fecham?")
    await chega(A, { telefone: "5514991110005" }, "oi")
    await db.whatsAppConversation.updateMany({ where: { storeId: A, contact: { phoneDigits: "5514991110005" } }, data: { humanMode: true } })
    await chega(A, { telefone: "5514991110005" }, "quanto fica a tela do a54?")
    expect(enviados().map((e) => (e.corpo.text as { body: string }).body)).toEqual(["Oi, Maria!"])
    expect(await registros(A)).toEqual([])
  })

  it("horário sai com o texto da loja; se a Meta recusa, fica registrado que não saiu", async () => {
    await ajustar(A, "ligado", ["horario"], "Das 8h às 18h. Rua das Flores, 120.")
    await chega(A, { telefone: MARIA }, "que horas vocês fecham?")
    expect(textoEnviado()).toMatch(/^Das 8h às 18h/)
    recusar = true
    await chega(A, { telefone: "5514991110002" }, "qual o endereço?")
    expect((await registros(A)).map((r) => r.resultado)).toEqual(["falhou", "enviada"])
  })

  const cliente = (loja: string, phone: string, name = "Maria") => db.cliente.create({ data: { storeId: loja, name, phone } })
  const ordem = (loja: string, clienteId: string, codigo: string, status: string, extra: object = {}) => db.ordemServico.create({ data: {
    storeId: loja, clienteId, numero: codigo, status: status === "entregue" ? "Entregue" : status === "pronta" ? "Pronto" : "Aberto",
    payload: { id: codigo, codigo, storeId: loja, status, equipamento: { marca: "Samsung", modelo: `Galaxy ${codigo}` }, cliente: { nome: "Maria" }, ...extra },
  } })

  it("andamento: fala só das OS abertas do dono do telefone, na loja certa", async () => {
    const maria = await cliente(A, "(14) 99111-0001"), joao = await cliente(A, "(14) 99111-0002", "João"), outra = await cliente(B, "(14) 99111-0001")
    await ordem(A, maria.id, "OS-1", "pronta")
    await ordem(A, maria.id, "OS-2", "entregue")
    await ordem(A, joao.id, "OS-3", "em_execucao")
    await ordem(B, outra.id, "OS-4", "em_execucao")
    await ajustar(A, "ligado", ["statusOs"])
    await chega(A, { telefone: MARIA }, "meu celular já ficou pronto?")
    expect(textoEnviado()).toContain("Galaxy OS-1* (OS-1) está pronto")
    expect(textoEnviado()).not.toMatch(/OS-2|OS-3|OS-4/)
  })

  it("andamento: sem certeza de quem é, ou com orçamento esperando resposta, fica para uma pessoa", async () => {
    const maria = await cliente(A, "(14) 99111-0001")
    await ordem(A, maria.id, "OS-1", "aguardando_aprovacao")
    await ajustar(A, "ligado", ["statusOs"])
    await chega(A, { telefone: MARIA }, "meu celular já ficou pronto?")
    await db.ordemServico.deleteMany({})
    await ordem(A, maria.id, "OS-5", "pronta")
    await cliente(A, "14991110001", "Irmã da Maria")
    await chega(A, { telefone: MARIA }, "meu celular já ficou pronto?")
    await chega(A, { telefone: "5514990000000" }, "meu celular já ficou pronto?")
    await chega(A, { codigo: "BR.9" }, "meu celular já ficou pronto?")
    expect(enviados()).toHaveLength(0)
  })

  it("garantia: diz até quando vale a que está ativa", async () => {
    const maria = await cliente(A, "14991110001")
    const entregueEm = new Date(Date.now() - 20 * 86_400_000).toISOString()
    await ordem(A, maria.id, "OS-1", "entregue", { entregueEm, entregaV3: { entregueEm }, aberturaV3: { garantiaPrevista: { modelo: "personalizado", prazoDias: 90 } } })
    await ajustar(A, "ligado", ["garantia"])
    await chega(A, { telefone: MARIA }, "minha garantia vale até quando?")
    expect(textoEnviado()).toMatch(/Galaxy OS-1\* \(OS-1\): garantia até \d{2}\/\d{2}\/\d{4}\./)
  })

  it("produto: manda foto e preço quando só um serve; com dois parecidos, sem foto ou sem estoque, não", async () => {
    const criar = async (name: string, stock = 3, foto = true) => {
      const p = await db.produto.create({ data: { storeId: A, name, price: 39.9, precoCusto: 11.5, stock } })
      if (foto) await db.productMedia.create({ data: { storeId: A, productId: p.id, url: `https://fotos.exemplo/${p.id}.jpg`, isPrimary: true } })
      return p
    }
    await criar("Capinha iPhone 11 transparente")
    await criar("Capinha iPhone 11 Pro transparente")
    await criar("Capinha iPhone 13 preta", 0)
    await criar("Capinha iPhone 14 azul", 3, false)
    await ajustar(A, "ligado", ["produto"])
    await chega(A, { telefone: "5514991110002" }, "tem capinha do iphone 13?")
    await chega(A, { telefone: "5514991110003" }, "tem capinha do iphone 14?")
    await chega(A, { telefone: "5514991110004" }, "tem capinha do iphone 11?")
    expect(enviados()).toHaveLength(0)
    await db.produto.updateMany({ where: { name: { contains: "Pro" } }, data: { stock: 0 } })
    await chega(A, { telefone: MARIA }, "tem capinha do iphone 11?")
    expect(enviados().at(-1)!.corpo).toMatchObject({ type: "image", image: { link: expect.stringContaining("https://fotos.exemplo/") } })
    expect(textoEnviado()).toMatch(/Capinha iPhone 11 transparente\nR\$\s39,90/)
    expect(textoEnviado()).not.toMatch(/11,5/)
  })
})
