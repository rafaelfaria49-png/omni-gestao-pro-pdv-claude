import { readFileSync } from "node:fs"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { Prisma, PrismaClient } from "@/generated/prisma"
import { criarAdaptadorTeste } from "@/lib/saas/email/registro"
import { enfileirarNotificacao, processarOutbox } from "@/lib/saas/outbox"
import { executarCronSaas } from "@/lib/saas/cron"
import {
  avaliarElegibilidadeOutbox,
  type DbElegibilidade,
} from "@/lib/saas/comunicacao/elegibilidade"
import { enfileirarReguaComercial } from "@/lib/saas/comunicacao/regua"
import {
  gerarTokenDescadastro,
  listarPreferenciasComunicacao,
  processarDescadastroPorToken,
} from "@/lib/saas/comunicacao/descadastro"
import {
  listarAvisosInternosOrganizacao,
  registrarEstadoAvisoInterno,
} from "@/lib/saas/comunicacao/avisos-internos"
import { obterDetalheClienteComercial } from "@/lib/saas/plataforma/consultas"
import { reenviarComunicacaoPlataforma } from "@/lib/saas/plataforma/acoes"
import type { OperadorPlataforma } from "@/lib/saas/plataforma/rbac-core"
import { cifrarToken, gerarTokenBruto } from "@/lib/saas/tokens"

/**
 * OMNI-SAAS-005 — Suíte real em PostgreSQL 17 descartável (§14).
 *
 * Prova de ponta a ponta em banco real:
 *  1. Jornada completa de 7 dias + pós-teste (D0, D1, D3, D5/48h, D7, D10) com relógio controlado;
 *  2. Cron concorrente (zero duplicidades via FOR UPDATE SKIP LOCKED + dedupeKey UNIQUE);
 *  3. Cron atrasado sem rajada de mensagens antigas;
 *  4. Revalidação dinâmica com supressão limpa (status='suprimido', nunca 'falhou'):
 *     - teste prorrogado;
 *     - cliente que contrata no meio do teste;
 *     - cliente que paga antes do lembrete;
 *     - renovação, inadimplência/carência, cancelamento, reativação, suspensão, cortesia;
 *     - alteração de destinatário e membro revogado;
 *     - descadastro opcional com trilha append-only imutável + transacional/senha preservados;
 *  5. Outbox: falha transitória/backoff, permanente, teto de tentativas, lease vencido,
 *     resultado desconhecido dentro e fora da janela de 23h;
 *  6. Painel admin + RBAC D-12 + recusa de reenvio cego em resultado desconhecido;
 *  7. Notificações internas (lida/dispensada/obsoleta) sem mutar assinatura/cobrança;
 *  8. Isolamento multiloja, isolamento de ambientes e ZERO mutações financeiras dos lojistas;
 *  9. Recusa fail-closed do down.sql quando há dados na 005.
 */

const URL_TESTE = (process.env.SAAS_TEST_DATABASE_URL ?? "").trim()
if (!URL_TESTE) {
  throw new Error("BLOQUEIO_EXPLICITO_PG: defina SAAS_TEST_DATABASE_URL (PostgreSQL descartável preparado por scripts/saas/prepare-pg.mjs).")
}

const SEGREDO = "segredo-pg-saas-005-testes-integracao-32b"
process.env.NEXTAUTH_URL = "https://lab.omnigestao.invalid"
process.env.AUTH_SECRET = SEGREDO

const db = new PrismaClient({ datasourceUrl: URL_TESTE })

const ADMIN_PLAT: OperadorPlataforma = {
  adminUserId: "plat-admin-005",
  nome: "Admin Plataforma 005",
  email: "admin.plat@omnigestao.invalid",
  papel: "PLATFORM_ADMIN",
  origemPapel: "tabela_d12",
}

const SUPORTE_PLAT: OperadorPlataforma = {
  adminUserId: "plat-suporte-005",
  nome: "Suporte Plataforma 005",
  email: "suporte.plat@omnigestao.invalid",
  papel: "PLATFORM_SUPORTE",
  origemPapel: "tabela_d12",
}

const TABELAS_FINANCEIRAS_LOJISTA = [
  "vendas",
  "venda_itens",
  "contas_receber_titulos",
  "contas_pagar_titulos",
  "movimentacoes_financeiras",
  "sessoes_caixa",
  "movimentacoes_estoque",
  "estoque_produtos",
  "notas_fiscais",
] as const

async function retratoFinanceiroLojista(): Promise<Record<string, { n: number; h: string }>> {
  const out: Record<string, { n: number; h: string }> = {}
  for (const t of TABELAS_FINANCEIRAS_LOJISTA) {
    const [r] = await db.$queryRawUnsafe<{ n: number; h: string }[]>(
      `SELECT count(*)::int AS n, coalesce(md5(string_agg(to_jsonb(t)::text, '|' ORDER BY t.id)), '') AS h FROM "${t}" t`,
    )
    out[t] = r
  }
  return out
}

async function criarOrgComAssinatura(opts: {
  id: string
  nome: string
  email: string
  status?: string
  trialStartedAt?: Date | null
  trialEndsAt?: Date | null
  currentPeriodEnd?: Date | null
  graceEndsAt?: Date | null
  cortesiaAte?: Date | null
  provedorSubscriptionId?: string | null
  cancelAtPeriodEnd?: boolean
  suspendedMode?: string | null
  suspendedReason?: string | null
}) {
  const agora = new Date()
  const status = opts.status ?? "trialing"
  const trialStartedAt = opts.trialStartedAt !== undefined ? opts.trialStartedAt : agora
  const trialEndsAt = opts.trialEndsAt !== undefined ? opts.trialEndsAt : new Date(agora.getTime() + 7 * 86_400_000)

  await db.organization.create({
    data: {
      id: opts.id,
      nome: opts.nome,
      contatoEmail: opts.email,
      contatoWhatsapp: "5511999990000",
      origem: "assistido",
    },
  })

  await db.subscription.create({
    data: {
      id: `sub_${opts.id}`,
      organizationId: opts.id,
      planoId: "vendas_estoque",
      planoVersao: 1,
      status,
      trialStartedAt,
      trialEndsAt,
      currentPeriodEnd: opts.currentPeriodEnd ?? null,
      graceEndsAt: opts.graceEndsAt ?? null,
      cortesiaAte: opts.cortesiaAte ?? null,
      provedorSubscriptionId: opts.provedorSubscriptionId ?? null,
      cancelAtPeriodEnd: opts.cancelAtPeriodEnd ?? false,
      suspendedAt: status === "suspended" ? agora : null,
      suspendedMode: status === "suspended" ? (opts.suspendedMode ?? "limitado") : null,
      suspendedReason: status === "suspended" ? (opts.suspendedReason ?? "Suspensão de teste QA") : null,
      precoContratadoCentavos: 6990,
      limiteUsuariosPorLoja: 2,
    },
  })
}

let retratoInicialFinanceiro: Record<string, { n: number; h: string }>

beforeAll(async () => {
  await db.adminUser.createMany({
    data: [
      { id: ADMIN_PLAT.adminUserId, name: ADMIN_PLAT.nome, email: ADMIN_PLAT.email, password: "hash", role: "ADMIN", accessScope: "PLATFORM" },
      { id: SUPORTE_PLAT.adminUserId, name: SUPORTE_PLAT.nome, email: SUPORTE_PLAT.email, password: "hash", role: "ADMIN", accessScope: "PLATFORM" },
    ],
    skipDuplicates: true,
  })
  retratoInicialFinanceiro = await retratoFinanceiroLojista()
})

afterAll(async () => {
  await db.$disconnect()
})

describe("OMNI-SAAS-005 · PostgreSQL Real", () => {
  it("1. Jornada completa de 7 dias + pós-teste com relógio controlado e deduplicação por marco", async () => {
    const inicio = new Date("2026-12-01T10:00:00.000Z")
    const fim = new Date("2026-12-08T10:00:00.000Z")
    await criarOrgComAssinatura({
      id: "org-jornada-7d",
      nome: "Loja Jornada 7D",
      email: "jornada7d@teste.invalid",
      trialStartedAt: inicio,
      trialEndsAt: fim,
    })

    const instantes = [
      new Date("2026-12-01T12:00:00.000Z"), // D0: boas_vindas
      new Date("2026-12-02T12:00:00.000Z"), // D1: primeiros_passos
      new Date("2026-12-04T12:00:00.000Z"), // D3: dicas_dia_3
      new Date("2026-12-06T12:00:00.000Z"), // D5: teste_vencendo_48h
      new Date("2026-12-08T12:00:00.000Z"), // D7: teste_vencido
      new Date("2026-12-11T12:00:00.000Z"), // D10: convite_pos_teste_3d
    ]

    const testeAdapter = criarAdaptadorTeste()
    for (const agora of instantes) {
      // Rodar 2× no mesmo instante prova idempotência (zero duplicidade)
      await enfileirarReguaComercial(db, { agoraOverride: agora, ambienteAtual: "laboratorio" })
      await enfileirarReguaComercial(db, { agoraOverride: agora, ambienteAtual: "laboratorio" })
      await processarOutbox(db, testeAdapter.adaptador, {
        validarAntesEnvio: (item) => avaliarElegibilidadeOutbox(db as DbElegibilidade, item, { agora, ambienteAtual: "laboratorio" }),
      })
    }

    const enviadas = await db.notificationOutbox.findMany({
      where: { organizationId: "org-jornada-7d", canal: "email" },
      select: { modelo: true, status: true },
      orderBy: { createdAt: "asc" },
    })
    expect(enviadas.map((e) => e.modelo)).toEqual([
      "saas.regua.boas_vindas",
      "saas.regua.primeiros_passos",
      "saas.regua.dicas_dia_3",
      "saas.regua.teste_vencendo_48h",
      "saas.regua.teste_vencido",
      "saas.regua.convite_pos_teste_3d",
    ])
    // criarAdaptadorTeste() retorna enviadoDeVerdade=false → gravado como 'registrado' (zero envio real)
    expect(enviadas.every((e) => e.status === "registrado")).toBe(true)
  })

  it("2. Cron concorrente e cron atrasado (zero duplicidade, zero rajada histórica)", async () => {
    const [{ agora }] = await db.$queryRaw<{ agora: Date }[]>(Prisma.sql`SELECT now() AS "agora"`)
    const inicio = new Date(agora.getTime() - 6 * 86_400_000)
    const fim = new Date(agora.getTime() + 1 * 86_400_000)
    await criarOrgComAssinatura({
      id: "org-atrasado-conc",
      nome: "Loja Cron Atrasado",
      email: "atrasado@teste.invalid",
      trialStartedAt: inicio,
      trialEndsAt: fim,
    })

    // Duas invocações concorrentes da régua e do cron no Dia 6 (relógio real do banco)
    await Promise.all([
      executarCronSaas(db, { SAAS_EMAIL_ENVIO: "off" }),
      executarCronSaas(db, { SAAS_EMAIL_ENVIO: "off" }),
    ])

    const linhas = await db.notificationOutbox.findMany({
      where: { organizationId: "org-atrasado-conc", canal: "email" },
      select: { modelo: true, status: true },
    })
    // Apenas teste_vencendo_48h (sem rajada de D0/D1/D3) e exatamente 1 linha (concorrência segura)
    expect(linhas).toHaveLength(1)
    expect(linhas[0].modelo).toBe("saas.regua.teste_vencendo_48h")
    expect(linhas[0].status).toBe("registrado")
  })

  it("3. Elegibilidade dinâmica suprime (status='suprimido', nunca 'falhou') em todas as mudanças de estado", async () => {
    const agora = new Date()
    const testeAdapter = criarAdaptadorTeste()

    // 3a. Teste prorrogado
    await criarOrgComAssinatura({
      id: "org-prorrogado",
      nome: "Org Prorrogado",
      email: "prorrogado@teste.invalid",
      trialEndsAt: new Date(agora.getTime() + 10 * 86_400_000),
    })
    await enfileirarNotificacao(db, {
      dedupeKey: "teste-sup:prorrogado",
      canal: "email",
      modelo: "saas.regua.teste_vencendo_48h",
      destino: "prorrogado@teste.invalid",
      organizationId: "org-prorrogado",
      dados: { organizationId: "org-prorrogado", empresa: "Org Prorrogado", ambiente: "laboratorio" },
    })

    // 3b. Cliente contratou durante o teste
    await criarOrgComAssinatura({
      id: "org-contratou",
      nome: "Org Contratou",
      email: "contratou@teste.invalid",
      status: "active",
      provedorSubscriptionId: "sub_prov_contratou",
      currentPeriodEnd: new Date(agora.getTime() + 30 * 86_400_000),
    })
    await enfileirarNotificacao(db, {
      dedupeKey: "teste-sup:contratou",
      canal: "email",
      modelo: "saas.regua.convite_pos_teste_3d",
      destino: "contratou@teste.invalid",
      organizationId: "org-contratou",
      dados: { organizationId: "org-contratou", empresa: "Org Contratou", ambiente: "laboratorio" },
    })

    // 3c. Cliente pagou antes do lembrete
    await db.billingCharge.create({
      data: {
        id: "chg_paga_005",
        organizationId: "org-contratou",
        subscriptionId: "sub_org-contratou",
        provedor: "laboratorio",
        ambiente: "laboratorio",
        provedorChargeId: "pay_ja_paga_005",
        metodo: "pix",
        valorCentavos: 6990,
        status: "paga",
        statusProvedor: "RECEIVED",
        venceEm: agora,
        pagoEm: agora,
        reconsultadaEm: agora,
      },
    })
    await enfileirarNotificacao(db, {
      dedupeKey: "teste-sup:paga",
      canal: "email",
      modelo: "saas.regua.pagamento_pendente",
      destino: "contratou@teste.invalid",
      organizationId: "org-contratou",
      dados: { organizationId: "org-contratou", empresa: "Org Contratou", cobranca: "pay_ja_paga_005", ambiente: "laboratorio" },
    })

    // 3d. Assinatura cancelada (não recebe renovação)
    await criarOrgComAssinatura({
      id: "org-cancelada",
      nome: "Org Cancelada",
      email: "cancelada@teste.invalid",
      status: "canceled",
      cancelAtPeriodEnd: true,
      currentPeriodEnd: new Date(agora.getTime() + 3 * 86_400_000),
    })
    await enfileirarNotificacao(db, {
      dedupeKey: "teste-sup:cancelada",
      canal: "email",
      modelo: "saas.regua.renovacao_proxima",
      destino: "cancelada@teste.invalid",
      organizationId: "org-cancelada",
      dados: { organizationId: "org-cancelada", empresa: "Org Cancelada", ambiente: "laboratorio" },
    })

    // 3e. Suspensão administrativa
    await criarOrgComAssinatura({
      id: "org-suspensa",
      nome: "Org Suspensa",
      email: "suspensa@teste.invalid",
      status: "suspended",
    })
    await enfileirarNotificacao(db, {
      dedupeKey: "teste-sup:suspensa",
      canal: "email",
      modelo: "saas.regua.dicas_dia_3",
      destino: "suspensa@teste.invalid",
      organizationId: "org-suspensa",
      dados: { organizationId: "org-suspensa", empresa: "Org Suspensa", ambiente: "laboratorio" },
    })

    // 3f. Cortesia ativa
    await criarOrgComAssinatura({
      id: "org-cortesia",
      nome: "Org Cortesia",
      email: "cortesia@teste.invalid",
      trialEndsAt: new Date(agora.getTime() + 12 * 3_600_000),
      cortesiaAte: new Date(agora.getTime() + 20 * 86_400_000),
    })
    await enfileirarNotificacao(db, {
      dedupeKey: "teste-sup:cortesia",
      canal: "email",
      modelo: "saas.regua.teste_vencendo_48h",
      destino: "cortesia@teste.invalid",
      organizationId: "org-cortesia",
      dados: { organizationId: "org-cortesia", empresa: "Org Cortesia", ambiente: "laboratorio" },
    })

    // 3g. Destinatário alterado / revogado
    await criarOrgComAssinatura({
      id: "org-dest-trocado",
      nome: "Org Destinatário Novo",
      email: "novo-dono@teste.invalid",
      trialEndsAt: new Date(agora.getTime() + 12 * 3_600_000),
    })
    await enfileirarNotificacao(db, {
      dedupeKey: "teste-sup:destinatario",
      canal: "email",
      modelo: "saas.regua.teste_vencendo_48h",
      destino: "antigo-dono@teste.invalid",
      organizationId: "org-dest-trocado",
      dados: { organizationId: "org-dest-trocado", empresa: "Org Destinatário Novo", ambiente: "laboratorio" },
    })

    // 3h. Isolamento de ambiente (sandbox vs laboratório)
    await enfileirarNotificacao(db, {
      dedupeKey: "teste-sup:ambiente",
      canal: "email",
      modelo: "saas.regua.teste_vencendo_48h",
      destino: "novo-dono@teste.invalid",
      organizationId: "org-dest-trocado",
      dados: { organizationId: "org-dest-trocado", empresa: "Org Destinatário Novo", ambiente: "sandbox" },
    })

    const res = await processarOutbox(db, testeAdapter.adaptador, {
      validarAntesEnvio: (item) => avaliarElegibilidadeOutbox(db as DbElegibilidade, item, { ambienteAtual: "laboratorio" }),
    })

    expect(res.suprimidas).toBe(8)
    expect(res.falhas).toBe(0)
    expect(testeAdapter.enviados).toHaveLength(0)

    const suprimidas = await db.notificationOutbox.findMany({
      where: { dedupeKey: { startsWith: "teste-sup:" } },
      select: { dedupeKey: true, status: true, suprimidoMotivo: true },
    })
    const porChave = new Map(suprimidas.map((s) => [s.dedupeKey, s]))
    expect(porChave.get("teste-sup:prorrogado")).toMatchObject({ status: "suprimido", suprimidoMotivo: "teste_prorrogado" })
    expect(porChave.get("teste-sup:contratou")).toMatchObject({ status: "suprimido", suprimidoMotivo: "ja_contratou_ou_ativo" })
    expect(porChave.get("teste-sup:paga")).toMatchObject({ status: "suprimido", suprimidoMotivo: "cobranca_ja_paga" })
    expect(porChave.get("teste-sup:cancelada")).toMatchObject({ status: "suprimido", suprimidoMotivo: "assinatura_cancelada" })
    expect(porChave.get("teste-sup:suspensa")).toMatchObject({ status: "suprimido", suprimidoMotivo: "organizacao_suspensa" })
    expect(porChave.get("teste-sup:cortesia")).toMatchObject({ status: "suprimido", suprimidoMotivo: "cortesia_ativa" })
    expect(porChave.get("teste-sup:destinatario")).toMatchObject({ status: "suprimido", suprimidoMotivo: "destinatario_alterado_ou_revogado" })
    expect(porChave.get("teste-sup:ambiente")).toMatchObject({ status: "suprimido", suprimidoMotivo: "ambiente_incompativel" })
  })

  it("4. Descadastro opcional sem login (append-only imutável) NÃO bloqueia transacional nem recuperação de senha", async () => {
    const agora = new Date()
    await criarOrgComAssinatura({
      id: "org-descadastro",
      nome: "Org Descadastro",
      email: "descadastro@teste.invalid",
      trialEndsAt: new Date(agora.getTime() + 24 * 3_600_000),
    })

    const token = gerarTokenDescadastro(
      { organizationId: "org-descadastro", categoria: "dicas_onboarding" },
      SEGREDO,
    )
    const rDesc = await processarDescadastroPorToken(db, token, SEGREDO, { ipHash: "hmac_ip_sintetico" })
    expect(rDesc.processado).toBe(true)

    const prefs = await listarPreferenciasComunicacao(db, "org-descadastro", "email")
    expect(prefs.find((p) => p.categoria === "dicas_onboarding")?.habilitado).toBe(false)
    expect(prefs.find((p) => p.categoria === "retencao_conversao")?.habilitado).toBe(true)

    // Prova que a trilha communication_preference_logs é append-only (UPDATE/DELETE recusados por gatilho)
    const [log] = await db.communicationPreferenceLog.findMany({ where: { organizationId: "org-descadastro" }, take: 1 })
    expect(log).toBeDefined()
    await expect(
      db.$executeRaw(Prisma.sql`DELETE FROM "communication_preference_logs" WHERE "id" = ${log.id}`),
    ).rejects.toThrow(/SAAS_REGISTRO_IMUTAVEL/)

    // Enfileira 1 opcional (dicas_dia_3), 1 transacional contratual (teste_vencendo_48h) e 1 recuperação de senha
    await enfileirarNotificacao(db, {
      dedupeKey: "desc-test:opcional",
      canal: "email",
      modelo: "saas.regua.dicas_dia_3",
      destino: "descadastro@teste.invalid",
      organizationId: "org-descadastro",
      dados: { organizationId: "org-descadastro", empresa: "Org Descadastro", ambiente: "laboratorio" },
    })
    await enfileirarNotificacao(db, {
      dedupeKey: "desc-test:transacional",
      canal: "email",
      modelo: "saas.regua.teste_vencendo_48h",
      destino: "descadastro@teste.invalid",
      organizationId: "org-descadastro",
      dados: { organizationId: "org-descadastro", empresa: "Org Descadastro", ambiente: "laboratorio" },
    })
    await enfileirarNotificacao(db, {
      dedupeKey: "desc-test:senha",
      canal: "email",
      modelo: "saas.senha.redefinir",
      destino: "descadastro@teste.invalid",
      organizationId: "org-descadastro",
      dados: { linkCifrado: cifrarToken(gerarTokenBruto(), SEGREDO) },
    })

    const testeAdapter = criarAdaptadorTeste()
    const res = await processarOutbox(db, testeAdapter.adaptador, {
      validarAntesEnvio: (item) => avaliarElegibilidadeOutbox(db as DbElegibilidade, item, { ambienteAtual: "laboratorio" }),
    })
    expect(res.suprimidas).toBe(1)
    expect(res.registradas).toBe(2)

    const [opt] = await db.notificationOutbox.findMany({ where: { dedupeKey: "desc-test:opcional" } })
    expect(opt.status).toBe("suprimido")
    expect(opt.suprimidoMotivo).toBe("descadastro_opcional")
    expect(testeAdapter.enviados.map((e) => e.modelo).sort()).toEqual([
      "saas.regua.teste_vencendo_48h",
      "saas.senha.redefinir",
    ])
  })

  it("5. Ponte de eventos internos (renovação, inadimplência/carência, cancelamento, reativação) sem duplicação", async () => {
    const agora = new Date()
    await criarOrgComAssinatura({
      id: "org-eventos-cobranca",
      nome: "Org Eventos Cobrança",
      email: "cobranca@teste.invalid",
      status: "active",
      provedorSubscriptionId: "sub_ev_cob",
      currentPeriodEnd: new Date(agora.getTime() + 4 * 86_400_000),
    })

    // Evento interno típico do SAAS-003 (pagamento confirmado + reativação)
    const evPag = await enfileirarNotificacao(db, {
      dedupeKey: "cobranca:cobranca_pagamento_confirmado:laboratorio:pay_005_ok",
      canal: "interno",
      modelo: "cobranca_pagamento_confirmado",
      destino: "organizacao:org-eventos-cobranca",
      organizationId: "org-eventos-cobranca",
      dados: { cobranca: "pay_005_ok", valorCentavos: 6990 },
    })
    const evReat = await enfileirarNotificacao(db, {
      dedupeKey: "cobranca:cobranca_reativacao:org-eventos-cobranca:sub_ev_cob",
      canal: "interno",
      modelo: "cobranca_reativacao",
      destino: "organizacao:org-eventos-cobranca",
      organizationId: "org-eventos-cobranca",
      dados: { primeiroVencimento: "2027-01-15" },
    })

    // Organização em past_due com carência acabando em 12h
    await criarOrgComAssinatura({
      id: "org-past-due",
      nome: "Org Past Due",
      email: "pastdue@teste.invalid",
      status: "past_due",
      provedorSubscriptionId: "sub_past_due_005",
      graceEndsAt: new Date(agora.getTime() + 12 * 3_600_000),
    })

    const r1 = await enfileirarReguaComercial(db, { ambienteAtual: "laboratorio" })
    const r2 = await enfileirarReguaComercial(db, { ambienteAtual: "laboratorio" })
    expect(r1.emailsDeEventosEnfileirados).toBeGreaterThanOrEqual(2)
    expect(r2.emailsDeEventosEnfileirados).toBe(0)

    const emailsCob = await db.notificationOutbox.findMany({
      where: { organizationId: "org-eventos-cobranca", canal: "email" },
      select: { modelo: true, origemNotificacaoId: true },
    })
    expect(emailsCob.some((e) => e.modelo === "saas.regua.pagamento_confirmado" && e.origemNotificacaoId === evPag.id)).toBe(true)
    expect(emailsCob.some((e) => e.modelo === "saas.regua.reativacao" && e.origemNotificacaoId === evReat.id)).toBe(true)
    expect(emailsCob.some((e) => e.modelo === "saas.regua.renovacao_proxima")).toBe(true)

    const emailsPastDue = await db.notificationOutbox.findMany({
      where: { organizationId: "org-past-due", canal: "email" },
      select: { modelo: true },
    })
    expect(emailsPastDue.map((e) => e.modelo).sort()).toEqual([
      "saas.regua.carencia_encerrando",
      "saas.regua.mensalidade_vencida",
    ])

    // P0-2: sem validarAntesEnvio, processarOutbox falha fechado e devolve saas.regua.* sem enviar
    const adSemVal = criarAdaptadorTeste()
    const rSemVal = await processarOutbox(db, adSemVal.adaptador)
    expect(adSemVal.enviados).toHaveLength(0)
    expect(rSemVal.devolvidosSemTentativa).toBeGreaterThanOrEqual(1)

    // Drena os itens pendentes deste teste COM revalidação dinâmica para não interferir na fila do teste 6
    await processarOutbox(db, criarAdaptadorTeste().adaptador, {
      validarAntesEnvio: (item) => avaliarElegibilidadeOutbox(db as DbElegibilidade, item, { ambienteAtual: "laboratorio" }),
    })
  })

  it("6. Outbox: falha transitória, permanente, teto, lease vencido e resultado desconhecido (dentro e fora de 23h)", async () => {
    // 6a. Falha permanente vai direto para falhou
    await enfileirarNotificacao(db, {
      dedupeKey: "outbox-res:perm",
      canal: "email",
      modelo: "saas.teste_infra",
      destino: "perm@teste.invalid",
      dados: { referencia: "perm" },
    })
    const adPerm = criarAdaptadorTeste([{ ok: false, tipo: "permanente", codigo: "http_422" }])
    await processarOutbox(db, adPerm.adaptador)
    const rowPerm = await db.notificationOutbox.findUniqueOrThrow({ where: { dedupeKey: "outbox-res:perm" } })
    expect(rowPerm.status).toBe("falhou")
    expect(rowPerm.ultimoErroTipo).toBe("permanente")

    // 6b. Falha transitória reagenda e vai até maxTentativas=2 → falhou
    await enfileirarNotificacao(db, {
      dedupeKey: "outbox-res:trans",
      canal: "email",
      modelo: "saas.teste_infra",
      destino: "trans@teste.invalid",
      maxTentativas: 2,
      dados: { referencia: "trans" },
    })
    const adTrans = criarAdaptadorTeste([
      { ok: false, tipo: "transitorio", codigo: "http_503" },
      { ok: false, tipo: "transitorio", codigo: "http_503" },
    ])
    await processarOutbox(db, adTrans.adaptador)
    const mid = await db.notificationOutbox.findUniqueOrThrow({ where: { dedupeKey: "outbox-res:trans" } })
    expect(mid.status).toBe("pendente")
    expect(mid.tentativas).toBe(1)
    // Avança proximaTentativaEm para o passado para disparar 2ª tentativa
    await db.$executeRaw(Prisma.sql`UPDATE "notification_outbox" SET "proximaTentativaEm" = now() - interval '1 minute' WHERE "dedupeKey" = 'outbox-res:trans'`)
    await processarOutbox(db, adTrans.adaptador)
    const fimTrans = await db.notificationOutbox.findUniqueOrThrow({ where: { dedupeKey: "outbox-res:trans" } })
    expect(fimTrans.status).toBe("falhou")
    expect(fimTrans.tentativas).toBe(2)

    // 6c. Resultado desconhecido DENTRO da janela de 23h é repetido com a MESMA idempotencyKey
    await enfileirarNotificacao(db, {
      dedupeKey: "outbox-res:desc-dentro",
      canal: "email",
      modelo: "saas.teste_infra",
      destino: "dentro@teste.invalid",
    })
    const adDescDentro = criarAdaptadorTeste([
      { ok: false, tipo: "desconhecido", codigo: "sem_resposta" },
      { ok: true, provedor: "teste", mensagemId: "ok_recuperado", enviadoDeVerdade: true },
    ])
    await processarOutbox(db, adDescDentro.adaptador)
    await db.$executeRaw(Prisma.sql`UPDATE "notification_outbox" SET "proximaTentativaEm" = now() - interval '1 minute' WHERE "dedupeKey" = 'outbox-res:desc-dentro'`)
    await processarOutbox(db, adDescDentro.adaptador)
    const rowDentro = await db.notificationOutbox.findUniqueOrThrow({ where: { dedupeKey: "outbox-res:desc-dentro" } })
    expect(rowDentro.status).toBe("enviado")
    expect(adDescDentro.enviados[0].idempotencyKey).toBe(adDescDentro.enviados[1].idempotencyKey)

    // 6d. Resultado desconhecido FORA da janela de 23h (ou lease vencido) é encerrado SEM reenviar
    await enfileirarNotificacao(db, {
      dedupeKey: "outbox-res:desc-fora",
      canal: "email",
      modelo: "saas.teste_infra",
      destino: "fora@teste.invalid",
    })
    await db.$executeRaw(Prisma.sql`
      UPDATE "notification_outbox"
         SET "status" = 'enviando', "lockedBy" = 'worker-morto',
             "lockedUntil" = now() - interval '10 minutes',
             "primeiraTentativaEm" = now() - interval '25 hours',
             "tentativas" = 1
       WHERE "dedupeKey" = 'outbox-res:desc-fora'`)
    const adDescFora = criarAdaptadorTeste()
    const rFora = await processarOutbox(db, adDescFora.adaptador)
    expect(rFora.resultadosDesconhecidosEncerrados).toBeGreaterThanOrEqual(1)
    expect(adDescFora.enviados).toHaveLength(0)
    const rowFora = await db.notificationOutbox.findUniqueOrThrow({ where: { dedupeKey: "outbox-res:desc-fora" } })
    expect(rowFora.status).toBe("falhou")
    expect(rowFora.ultimoErroTipo).toBe("desconhecido")
  })

  it("7. Painel administrativo, RBAC D-12 e recusa de reenvio cego em resultado desconhecido", async () => {
    await criarOrgComAssinatura({
      id: "org-painel-005",
      nome: "Org Painel 005",
      email: "painel005@teste.invalid",
    })
    await enfileirarNotificacao(db, {
      dedupeKey: "painel005:suprimida",
      canal: "email",
      modelo: "saas.regua.dicas_dia_3",
      destino: "painel005@teste.invalid",
      organizationId: "org-painel-005",
    })
    await db.$executeRaw(Prisma.sql`
      UPDATE "notification_outbox"
         SET "status" = 'suprimido', "suprimidoMotivo" = 'descadastro_opcional'
       WHERE "dedupeKey" = 'painel005:suprimida'`)

    // Reenvio auditado permitido para PLATFORM_SUPORTE quando não há resultado desconhecido
    const rSup = await reenviarComunicacaoPlataforma(
      db,
      { organizationId: "org-painel-005", modelo: "aviso_teste_vencendo", motivo: "Cliente solicitou novo aviso pelo atendimento", idempotencyKey: "sup-1" },
      SUPORTE_PLAT,
      SEGREDO,
    )
    expect(rSup.criada).toBe(true)

    // Agora simula uma notificação com resultado desconhecido na organização → recusa reenvio cego!
    await enfileirarNotificacao(db, {
      dedupeKey: "painel005:desconhecido",
      canal: "email",
      modelo: "saas.regua.teste_vencendo_48h",
      destino: "painel005@teste.invalid",
      organizationId: "org-painel-005",
    })
    await db.$executeRaw(Prisma.sql`
      UPDATE "notification_outbox"
         SET "status" = 'falhou', "ultimoErro" = 'resultado_desconhecido', "ultimoErroTipo" = 'desconhecido'
       WHERE "dedupeKey" = 'painel005:desconhecido'`)

    await expect(
      reenviarComunicacaoPlataforma(
        db,
        { organizationId: "org-painel-005", modelo: "aviso_teste_vencendo", motivo: "Tentativa de reenvio cego sobre resultado desconhecido", idempotencyKey: "adm-2" },
        ADMIN_PLAT,
        SEGREDO,
      ),
    ).rejects.toThrow(/resultado externo desconhecido/i)

    // Confere DTO completo no painel administrativo (sem vazar destino completo nem tokens)
    const detalhe = await obterDetalheClienteComercial(db, "org-painel-005")
    expect(detalhe).not.toBeNull()
    const notifs = detalhe!.notificacoes
    expect(notifs.some((n) => n.status === "suprimido" && n.suprimidoMotivo === "descadastro_opcional")).toBe(true)
    expect(notifs.some((n) => n.resultadoDesconhecido === true)).toBe(true)
    expect(notifs.some((n) => n.ehReenvio === true)).toBe(true)
    expect(notifs.every((n) => !n.destinoMascarado.includes("painel005@teste.invalid"))).toBe(true)
  })

  it("8. Notificações internas (lida/dispensada/obsoleta) NÃO alteram assinatura nem cobrança", async () => {
    const agora = new Date()
    await criarOrgComAssinatura({
      id: "org-interno-005",
      nome: "Org Aviso Interno",
      email: "interno@teste.invalid",
      trialStartedAt: new Date(agora.getTime() - 2 * 3_600_000),
      trialEndsAt: new Date(agora.getTime() + 6 * 86_400_000),
    })

    const subAntes = await db.subscription.findUniqueOrThrow({ where: { organizationId: "org-interno-005" } })
    const avisosAntes = await listarAvisosInternosOrganizacao(db, {
      organizationId: "org-interno-005",
      adminUserId: "user-loja-1",
    })
    const boasVindas = avisosAntes.find((a) => a.tipo === "boas_vindas")
    expect(boasVindas).toBeDefined()
    expect(boasVindas!.estado).toBe("nao_lida")

    await registrarEstadoAvisoInterno(db, {
      organizationId: "org-interno-005",
      adminUserId: "user-loja-1",
      chave: boasVindas!.chave,
      estado: "dispensada",
    })

    const avisosDepois = await listarAvisosInternosOrganizacao(db, {
      organizationId: "org-interno-005",
      adminUserId: "user-loja-1",
    })
    expect(avisosDepois.find((a) => a.tipo === "boas_vindas")?.estado).toBe("dispensada")

    // Outro usuário da mesma organização continua vendo como nao_lida (estado por usuário)
    const avisosOutro = await listarAvisosInternosOrganizacao(db, {
      organizationId: "org-interno-005",
      adminUserId: "user-loja-2",
    })
    expect(avisosOutro.find((a) => a.tipo === "boas_vindas")?.estado).toBe("nao_lida")

    // Assinatura 100% intocada
    const subDepois = await db.subscription.findUniqueOrThrow({ where: { organizationId: "org-interno-005" } })
    expect(subDepois.version).toBe(subAntes.version)
    expect(subDepois.status).toBe(subAntes.status)
    expect(subDepois.trialEndsAt?.toISOString()).toBe(subAntes.trialEndsAt?.toISOString())
  })

  it("9. Isolamento financeiro total dos lojistas + recusa fail-closed do down.sql com dados", async () => {
    // Retrato MD5 das 9 tabelas financeiras/operacionais do lojista idêntico antes e depois
    const retratoFinal = await retratoFinanceiroLojista()
    expect(retratoFinal).toEqual(retratoInicialFinanceiro)

    // down.sql deve RECUSAR execução porque há dados gravados na 005
    const downSql = readFileSync(
      join(process.cwd(), "prisma/migrations/20261217120000_saas_comunicacao_regua_005/down.sql"),
      "utf8",
    )
    const blocoDo = downSql.slice(downSql.indexOf("DO $$"), downSql.indexOf("END $$;") + "END $$;".length)
    await expect(db.$executeRawUnsafe(blocoDo)).rejects.toThrow(/SAAS_005_ROLLBACK_RECUSADO/)
  })
})
