import { execFileSync } from "node:child_process"
import path from "node:path"
import { createHash } from "node:crypto"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { Prisma, PrismaClient } from "@/generated/prisma"
import {
  alterarPrecoContratado,
  concederCortesia,
  concederDescontoComercial,
  estenderTeste,
  OperacaoAssinaturaRecusada,
  reativarAssinatura,
  revogarCortesia,
  suspenderAssinatura,
} from "@/lib/saas/assinatura-admin"
import { contratarAssinatura } from "@/lib/saas/billing/contratacao"
import { provedorLaboratorioGlobal } from "@/lib/saas/billing/laboratorio"
import { MARCA_LABORATORIO, _reiniciarAtestacaoParaTeste } from "@/lib/saas/cadastro/laboratorio"
import { registrarAuditoriaPlataforma } from "@/lib/saas/platform-audit"
import {
  AcaoPlataformaRecusada,
  calcularPreviaVinculacaoPiloto,
  conciliarOrganizacaoManualPlataforma,
  criarClienteComercialManual,
  reenviarComunicacaoPlataforma,
  vincularPilotoComercial,
} from "@/lib/saas/plataforma/acoes"
import {
  consultarResumoComercial,
  listarClientesComerciais,
  listarPendenciasComerciais,
  obterDetalheClienteComercial,
} from "@/lib/saas/plataforma/consultas"
import {
  concederPapelPlataforma,
  papelTemPermissao,
  resolverOperadorPlataforma,
  revogarPapelPlataforma,
  type OperadorPlataforma,
} from "@/lib/saas/plataforma/rbac-core"

/**
 * OMNI-SAAS-004B — Suíte PostgreSQL REAL (banco descartável preparado por `scripts/saas/prepare-pg.mjs`).
 *
 * Prova de ponta a ponta contra o banco real:
 *  1. RBAC D-12 (Admin vs Suporte vs Lojista ADMIN bloqueado, revogação imediata + sessionVersion).
 *  2. Paridade SQL independente de TODOS os KPIs (sem teste em receita, sem cortesia em MRR,
 *     cron atrasado, carência, estorno/chargeback, coorte de conversão, isolamento de ambiente).
 *  3. Listagem, busca, filtros, paginação, ordenação, detalhe completo e central de pendências
 *     com ZERO exposição de dados sensíveis.
 *  4. Atomicidade de auditoria (rollback integral se auditoria falhar) e CAS `expectedVersion` (409).
 *  5. Extensão concorrente de teste respeitando teto de 30 dias via `FOR UPDATE`.
 *  6. Suspensão e reativação preservando `statusAntesSuspensao`.
 *  7. Preço personalizado e desconto preservados na contratação posterior com provedor sintético
 *     e bloqueados quando há recorrência ativa (`RECORRENCIA_ATIVA_NO_PROVEDOR`).
 *  8. Vinculação sintética de piloto em laboratório com prévia de impacto, proteção de `loja-1`/`loja-2`,
 *     preservação integral de usuários e dados operacionais.
 *  9. Reenvio idempotente (token novo para cadastro pendente, nunca link expirado; canal interno).
 * 10. Conciliação manual com provedor sintético fora de transação e auditoria.
 * 11. Isolamento financeiro comprovado por hash MD5 antes/depois nas tabelas transacionais dos lojistas.
 * 12. Recusa de rollback do `down.sql` da migration D-12 quando existem dados gravados.
 */

const URL_DB = process.env.SAAS_TEST_DATABASE_URL ?? ""
if (!/^postgresql:\/\/[^@]+@(localhost|127\.0\.0\.1):/.test(URL_DB)) {
  throw new Error("BLOQUEIO_EXPLICITO_PG: defina SAAS_TEST_DATABASE_URL apontando para PostgreSQL descartável local.")
}

const db = new PrismaClient({ datasourceUrl: URL_DB })
const SEGREDO_TESTE = "segredo-sintetico-saas-004b-teste-com-mais-de-32-chars"

let adminUserId = ""
let suporteUserId = ""
let lojistaAdminId = ""
let operadorAdmin: OperadorPlataforma
let operadorSuporte: OperadorPlataforma

const TABELAS_LOJISTA = [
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

async function snapshotFinanceiroLojista(): Promise<string> {
  const partes: string[] = []
  for (const tabela of TABELAS_LOJISTA) {
    const linhas = await db.$queryRawUnsafe<{ linha: string }[]>(
      `SELECT row_to_json(t)::text AS "linha" FROM "${tabela}" t ORDER BY 1`,
    )
    partes.push(`${tabela}:${linhas.length}:${linhas.map((l) => l.linha).join("|")}`)
  }
  return createHash("md5").update(partes.join("\n")).digest("hex")
}

let hashLojistaInicial = ""

beforeAll(async () => {
  const lab = provedorLaboratorioGlobal()
  lab.clientes.clear()
  lab.assinaturas.clear()
  lab.cobrancas.clear()
  lab.checkouts.clear()
  _reiniciarAtestacaoParaTeste()
  const [{ b }] = await db.$queryRaw<{ b: string }[]>(Prisma.sql`SELECT current_database() AS "b"`)
  const labId = "lab-saas-004b-pg-test"
  await db.$executeRawUnsafe(`COMMENT ON DATABASE "${b}" IS '${MARCA_LABORATORIO}${labId}'`)
  // Garante lojas e usuários sintéticos para RBAC D-12
  await db.store.upsert({
    where: { id: "loja-1" },
    create: { id: "loja-1", name: "RafaCell Legada Sintetica", profile: "ASSISTENCIA" },
    update: {},
  })
  await db.store.upsert({
    where: { id: "loja-piloto-lab-004b" },
    create: {
      id: "loja-piloto-lab-004b",
      name: "Piloto Sintetico 004B",
      profile: "VARIEDADES",
      moduleAccess: { version: 1, modules: ["home", "pdv", "sales", "cash", "catalog", "stock", "reports", "settings", "service", "finance"] },
    },
    update: {},
  })

  const admin = await db.adminUser.create({
    data: {
      name: "Admin Plataforma 004B",
      email: "admin.004b@plataforma.invalid",
      password: "$2a$10$sinteticoHashNuncaExposto00000000000000000000000000000",
      role: "SUPER_ADMIN",
      accessScope: "PLATFORM",
      active: true,
    },
  })
  adminUserId = admin.id

  const suporte = await db.adminUser.create({
    data: {
      name: "Suporte Plataforma 004B",
      email: "suporte.004b@plataforma.invalid",
      password: "$2a$10$sinteticoHashNuncaExposto11111111111111111111111111111",
      role: "OPERADOR",
      accessScope: "PLATFORM",
      active: true,
    },
  })
  suporteUserId = suporte.id

  const lojista = await db.adminUser.create({
    data: {
      name: "Admin de Loja 004B",
      email: "lojista.admin.004b@loja.invalid",
      password: "$2a$10$sinteticoHashNuncaExposto22222222222222222222222222222",
      role: "ADMIN",
      accessScope: "STORE",
      lojaId: "loja-piloto-lab-004b",
      active: true,
    },
  })
  lojistaAdminId = lojista.id

  // Cria 2 usuarios extras na loja piloto para provocar excedente (3 > 2) na previa de impacto
  for (let i = 1; i <= 2; i++) {
    await db.adminUser.create({
      data: {
        name: `Operador Piloto ${i}`,
        email: `op.piloto.${i}.004b@loja.invalid`,
        password: "$2a$10$sinteticoHashNuncaExposto33333333333333333333333333333",
        role: "OPERADOR",
        accessScope: "STORE",
        lojaId: "loja-piloto-lab-004b",
        active: true,
      },
    })
  }

  operadorAdmin = {
    adminUserId,
    nome: admin.name,
    email: admin.email,
    papel: "PLATFORM_ADMIN",
    origemPapel: "autoridade_plataforma_legada",
  }
  operadorSuporte = {
    adminUserId: suporteUserId,
    nome: suporte.name,
    email: suporte.email,
    papel: "PLATFORM_SUPORTE",
    origemPapel: "tabela_d12",
  }

  hashLojistaInicial = await snapshotFinanceiroLojista()
})

afterAll(async () => {
  await db.$disconnect()
})

describe("SAAS-004B PG — 1. RBAC D-12, revogacao imediata e bloqueio de lojista", () => {
  it("tabela platform_operator_roles nasce vazia; ADMIN de loja nunca recebe acesso comercial", async () => {
    const qtd = await db.platformOperatorRole.count()
    expect(qtd).toBe(0)

    const resLojista = await resolverOperadorPlataforma(db, { user: { id: lojistaAdminId } }, { falharSeTabelaAusente: true })
    expect(resLojista.ok).toBe(false)
    if (!resLojista.ok) expect(resLojista.status).toBe(403)

    // Conceder papel D-12 a usuario de loja e recusado no servidor
    await expect(
      db.$transaction((tx) =>
        concederPapelPlataforma(tx, lojistaAdminId, "PLATFORM_SUPORTE", {
          adminUserId,
          motivo: "Tentativa indevida de escalar lojista",
        }),
      ),
    ).rejects.toThrow("USUARIO_DE_LOJA_PROIBIDO")
  })

  it("concede PLATFORM_SUPORTE, aplica restricoes D-12 e revoga imediatamente incrementando sessionVersion", async () => {
    await db.$transaction((tx) =>
      concederPapelPlataforma(tx, suporteUserId, "PLATFORM_SUPORTE", {
        adminUserId,
        motivo: "Homologacao D-12 de suporte em laboratorio",
      }),
    )

    const authSup = await resolverOperadorPlataforma(db, { user: { id: suporteUserId } }, { falharSeTabelaAusente: true })
    expect(authSup.ok).toBe(true)
    if (authSup.ok) {
      expect(authSup.operador.papel).toBe("PLATFORM_SUPORTE")
      expect(papelTemPermissao(authSup.operador.papel, "consulta")).toBe(true)
      expect(papelTemPermissao(authSup.operador.papel, "estender_teste_suporte")).toBe(true)
      expect(papelTemPermissao(authSup.operador.papel, "admin_comercial")).toBe(false)
    }

    const antesUser = await db.adminUser.findUniqueOrThrow({ where: { id: suporteUserId }, select: { sessionVersion: true } })
    await db.$transaction((tx) =>
      revogarPapelPlataforma(tx, suporteUserId, {
        adminUserId,
        motivo: "Teste de revogacao imediata do papel D-12",
      }),
    )
    const depoisUser = await db.adminUser.findUniqueOrThrow({ where: { id: suporteUserId }, select: { sessionVersion: true } })
    expect(depoisUser.sessionVersion).toBe(antesUser.sessionVersion + 1)

    // Acesso imediatamente negado no banco (sem esperar JWT expirar)
    const authRevogado = await resolverOperadorPlataforma(db, { user: { id: suporteUserId } }, { falharSeTabelaAusente: true })
    expect(authRevogado.ok).toBe(false)
    if (!authRevogado.ok) {
      expect(authRevogado.status).toBe(403)
      expect(authRevogado.codigo).toBe("PAPEL_REVOGADO")
    }

    // Reativa suporte para testes subsequentes
    await db.$transaction((tx) =>
      concederPapelPlataforma(tx, suporteUserId, "PLATFORM_SUPORTE", {
        adminUserId,
        motivo: "Reativacao de suporte para demais testes PG",
      }),
    )
  })
})

describe("SAAS-004B PG — 2. Paridade SQL de KPIs, consultas reais, pendencias e redacao sensivel", () => {
  const envLab = {
    SAAS_PROVISIONAMENTO_COMERCIAL: "on",
    SAAS_ENTITLEMENT_ENFORCE: "on",
  }

  let orgAtivaId = ""
  let orgTesteAtivoId = ""
  let orgCronAtrasadoId = ""
  let orgCortesiaId = ""
  let orgCanceladaId = ""

  it("cria base sintetica heterogenea e confere 100% de paridade entre consultarResumoComercial e SQL independente", async () => {
    // 1. Org teste ativo (vence em 24h -> entra em testesAtivos e testesProximosVencimento48h, R$ 0 receita)
    const c1 = await criarClienteComercialManual(
      db,
      { storeName: "Loja Teste 24h", name: "Ana Teste", email: "ana.teste@lab.invalid", whatsapp: "11991110001", branch: "comercio", motivo: "Criacao manual para teste KPI 004B" },
      operadorAdmin,
      envLab,
    )
    orgTesteAtivoId = c1.organizationId
    await db.$executeRaw(Prisma.sql`UPDATE "subscriptions" SET "trialEndsAt" = now() + interval '24 hours' WHERE "organizationId" = ${orgTesteAtivoId}`)

    // 2. Org com cron atrasado (status ainda 'trialing', mas trialEndsAt passou ontem -> deve contar em testesVencidos!)
    const c2 = await criarClienteComercialManual(
      db,
      { storeName: "Loja Cron Atrasado", name: "Bruno Atraso", email: "bruno.atraso@lab.invalid", whatsapp: "11991110002", branch: "supermercado", motivo: "Criacao manual para teste cron atrasado" },
      operadorAdmin,
      envLab,
    )
    orgCronAtrasadoId = c2.organizationId
    await db.$executeRaw(Prisma.sql`UPDATE "subscriptions" SET "trialStartedAt" = now() - interval '16 days', "trialEndsAt" = now() - interval '2 days' WHERE "organizationId" = ${orgCronAtrasadoId}`)

    // 3. Org com cortesia vigente sobre teste vencido (NAO deve entrar em assinaturasAtivas nem em MRR!)
    const c3 = await criarClienteComercialManual(
      db,
      { storeName: "Loja Cortesia", name: "Carla Cortesia", email: "carla.cortesia@lab.invalid", whatsapp: "11991110003", branch: "variedades", motivo: "Criacao manual para teste cortesia" },
      operadorAdmin,
      envLab,
    )
    orgCortesiaId = c3.organizationId
    await db.$executeRaw(Prisma.sql`UPDATE "subscriptions" SET "status" = 'trial_expired', "trialStartedAt" = now() - interval '17 days', "trialEndsAt" = now() - interval '3 days', "cortesiaAte" = now() + interval '10 days' WHERE "organizationId" = ${orgCortesiaId}`)

    // 4. Org assinatura ativa paga no laboratorio (entra em MRR, receita recebida, coorte convertida)
    const c4 = await criarClienteComercialManual(
      db,
      { storeName: "Loja Ativa Paga", name: "Diego Pago", email: "diego.pago@lab.invalid", whatsapp: "11991110004", branch: "assistencia", motivo: "Criacao manual para teste assinatura paga" },
      operadorAdmin,
      envLab,
    )
    orgAtivaId = c4.organizationId
    const subAtiva = await db.subscription.findUniqueOrThrow({ where: { organizationId: orgAtivaId } })
    await db.$executeRaw(Prisma.sql`
      UPDATE "subscriptions"
         SET "status" = 'active',
             "provedor" = 'laboratorio',
             "provedorAmbiente" = 'laboratorio',
             "provedorSubscriptionId" = 'sub_lab_kpi_01',
             "currentPeriodStart" = now() - interval '5 days',
             "currentPeriodEnd" = now() + interval '25 days',
             "graceEndsAt" = now() + interval '30 days'
       WHERE "id" = ${subAtiva.id}`)
    await db.billingCharge.createMany({
      data: [
        {
          organizationId: orgAtivaId,
          subscriptionId: subAtiva.id,
          provedor: "laboratorio",
          ambiente: "laboratorio",
          provedorChargeId: "pay_lab_paga_01",
          metodo: "pix",
          valorCentavos: 6990,
          status: "paga",
          statusProvedor: "CONFIRMED",
          venceEm: new Date(),
          pagoEm: new Date(),
          reconsultadaEm: new Date(),
        },
        {
          organizationId: orgAtivaId,
          subscriptionId: subAtiva.id,
          provedor: "laboratorio",
          ambiente: "laboratorio",
          provedorChargeId: "pay_lab_pend_01",
          metodo: "pix",
          valorCentavos: 6990,
          status: "pendente",
          statusProvedor: "PENDING",
          venceEm: new Date(Date.now() + 86_400_000),
          reconsultadaEm: new Date(),
        },
        {
          organizationId: orgAtivaId,
          subscriptionId: subAtiva.id,
          provedor: "laboratorio",
          ambiente: "laboratorio",
          provedorChargeId: "pay_lab_estorno_01",
          metodo: "cartao",
          valorCentavos: 3500,
          status: "estornada",
          statusProvedor: "REFUNDED",
          venceEm: new Date(),
          estornadoEm: new Date(),
          reconsultadaEm: new Date(),
        },
        // Cobranca em outro ambiente (sandbox) NAO deve vazar para laboratorio nem producao!
        {
          organizationId: orgAtivaId,
          subscriptionId: subAtiva.id,
          provedor: "asaas",
          ambiente: "sandbox",
          provedorChargeId: "pay_sbx_isolada_01",
          metodo: "pix",
          valorCentavos: 99900,
          status: "paga",
          statusProvedor: "CONFIRMED",
          venceEm: new Date(),
          pagoEm: new Date(),
          reconsultadaEm: new Date(),
        },
      ],
    })

    // 5. Org cancelada no periodo (historico de cancelamento)
    const c5 = await criarClienteComercialManual(
      db,
      { storeName: "Loja Cancelada", name: "Eva Cancelada", email: "eva.cancel@lab.invalid", whatsapp: "11991110005", branch: "moda", motivo: "Criacao manual para teste cancelamento" },
      operadorAdmin,
      envLab,
    )
    orgCanceladaId = c5.organizationId
    const subCanc = await db.subscription.findUniqueOrThrow({ where: { organizationId: orgCanceladaId } })
    await db.subscription.update({
      where: { id: subCanc.id },
      data: { status: "canceled", canceledAt: new Date(), currentPeriodEnd: new Date(Date.now() + 5 * 86_400_000) },
    })
    await db.subscriptionHistory.create({
      data: { subscriptionId: subCanc.id, de: "active", para: "canceled", ator: "loja:teste", versao: subCanc.version + 1, motivo: "cancelamento teste" },
    })

    // Comparacao com consultas SQL independentes
    const resumoLab = await consultarResumoComercial(db, { periodo: "30d", ambiente: "laboratorio" })
    const resumoProd = await consultarResumoComercial(db, { periodo: "30d", ambiente: "producao" })

    const [sqlOrgs] = await db.$queryRaw<{ total: number }[]>(Prisma.sql`SELECT COUNT(*)::int AS "total" FROM "organizations"`)
    const [sqlPagaLab] = await db.$queryRaw<{ soma: number }[]>(Prisma.sql`
      SELECT COALESCE(SUM("valorCentavos"), 0)::int AS "soma" FROM "billing_charges" WHERE "ambiente" = 'laboratorio' AND "status" = 'paga'`)
    const [sqlPendLab] = await db.$queryRaw<{ soma: number }[]>(Prisma.sql`
      SELECT COALESCE(SUM("valorCentavos"), 0)::int AS "soma" FROM "billing_charges" WHERE "ambiente" = 'laboratorio' AND "status" IN ('pendente', 'vencida')`)
    const [sqlEstLab] = await db.$queryRaw<{ soma: number; qtd: number }[]>(Prisma.sql`
      SELECT COALESCE(SUM("valorCentavos"), 0)::int AS "soma", COUNT(*)::int AS "qtd" FROM "billing_charges" WHERE "ambiente" = 'laboratorio' AND "status" IN ('estornada', 'estorno_parcial', 'contestada')`)

    expect(resumoLab.totalOrganizacoes).toBe(sqlOrgs.total)
    expect(resumoLab.testesAtivos).toBe(1) // apenas orgTesteAtivoId
    expect(resumoLab.testesProximosVencimento48h).toBe(1)
    expect(resumoLab.testesVencidos).toBe(2) // orgCronAtrasadoId + orgCortesiaId
    expect(resumoLab.acessoPorCortesia).toBe(1) // orgCortesiaId
    expect(resumoLab.assinaturasAtivas).toBe(1) // apenas orgAtivaId (cortesia e teste NAO entram!)
    expect(resumoLab.assinaturasContratadas).toBe(1)
    expect(resumoLab.assinaturasCanceladas).toBe(1)
    expect(resumoLab.mrrContratadoCentavos).toBe(6990)
    expect(resumoLab.receitaRecebidaPeriodoCentavos).toBe(sqlPagaLab.soma)
    expect(resumoLab.valoresPendentesCentavos).toBe(sqlPendLab.soma)
    expect(resumoLab.estornosEChargebacksCentavos).toBe(sqlEstLab.soma)
    expect(resumoLab.estornosEChargebacksQtd).toBe(sqlEstLab.qtd)
    expect(resumoLab.cancelamentosPeriodo).toBe(1)
    // Coorte: 4 encerrados (cronAtrasado, cortesia, ativa, cancelada), 1 convertida ativa => 25.0%
    expect(resumoLab.coorteTestesEncerrados).toBe(4)
    expect(resumoLab.coorteConvertidosAtivos).toBe(1)
    expect(resumoLab.taxaConversaoPct).toBe(25)

    // Isolamento estrito de ambientes (P1-5): assinatura e cobrancas de laboratorio NAO vazam para producao!
    expect(resumoProd.assinaturasAtivas).toBe(0)
    expect(resumoProd.assinaturasContratadas).toBe(0)
    expect(resumoProd.receitaRecebidaPeriodoCentavos).toBe(0)
    expect(resumoProd.valoresPendentesCentavos).toBe(0)
    expect(resumoProd.mrrContratadoCentavos).toBe(0)
  })

  it("consulta clientes (busca, filtro, ordenacao, paginacao), detalhe e pendencias SEM vazar dados sensiveis", async () => {
    const lista = await listarClientesComerciais(db, {
      busca: "Ativa Paga",
      situacao: "active",
      alertaConciliacao: "todos",
      ordenarPor: "empresa",
      direcao: "asc",
      pagina: 1,
      tamanhoPagina: 10,
    })
    expect(lista.total).toBe(1)
    expect(lista.itens[0].organizationId).toBe(orgAtivaId)

    const detalhe = await obterDetalheClienteComercial(db, orgAtivaId)
    expect(detalhe).not.toBeNull()
    expect(detalhe!.cobrancas.length).toBeGreaterThanOrEqual(3)

    const pendencias = await listarPendenciasComerciais(db)
    expect(pendencias.some((p) => p.categoria === "teste_proximo_vencimento" && p.organizationId === orgTesteAtivoId)).toBe(true)

    const serializado = JSON.stringify({ lista, detalhe, pendencias })
    expect(serializado).not.toMatch(/senhaHash|passwordHash|tokenHash|linkCifrado|\$2a\$|\$aact_/i)
  })
})

describe("SAAS-004B PG — 3. Auditoria atomica, CAS expectedVersion, concorrencia, suspensao/reativacao", () => {
  let orgId = ""

  beforeAll(async () => {
    const c = await criarClienteComercialManual(
      db,
      { storeName: "Loja Acoes 004B", name: "Fabio Acoes", email: "fabio.acoes@lab.invalid", whatsapp: "11992220001", branch: "comercio", motivo: "Base para testes de acoes administrativas" },
      operadorAdmin,
      { SAAS_PROVISIONAMENTO_COMERCIAL: "on", SAAS_ENTITLEMENT_ENFORCE: "on" },
    )
    orgId = c.organizationId
  })

  it("recusa expectedVersion desatualizado (CONFLITO_VERSAO) e reverte mutacao se auditoria falhar", async () => {
    const sub = await db.subscription.findUniqueOrThrow({ where: { organizationId: orgId } })

    await expect(
      db.$transaction((tx) =>
        estenderTeste(tx, orgId, 3, {
          adminUserId,
          motivo: "Teste conflito de versao esperado",
          expectedVersion: sub.version + 99,
        }),
      ),
    ).rejects.toMatchObject({ codigo: "CONFLITO_VERSAO" })

    // Rollback integral se auditoria falhar dentro da mesma transacao
    const antes = await db.subscription.findUniqueOrThrow({ where: { organizationId: orgId } })
    await expect(
      db.$transaction(async (tx) => {
        await estenderTeste(tx, orgId, 2, {
          adminUserId,
          motivo: "Extensao que deve sofrer rollback por erro de auditoria",
          expectedVersion: antes.version,
        })
        // Simula falha de auditoria forcada na mesma transacao (motivo vazio viola registrarAuditoriaPlataforma)
        await registrarAuditoriaPlataforma(tx, { atorId: adminUserId, acao: "teste.estender", motivo: "" })
      }),
    ).rejects.toThrow()

    const depois = await db.subscription.findUniqueOrThrow({ where: { organizationId: orgId } })
    expect(depois.version).toBe(antes.version)
    expect(depois.trialEndsAt?.toISOString()).toBe(antes.trialEndsAt?.toISOString())
  })

  it("extensao concorrente de teste respeita teto de 30 dias via FOR UPDATE + CAS", async () => {
    const sub = await db.subscription.findUniqueOrThrow({ where: { organizationId: orgId } })
    // Duas extensoes paralelas de 12 dias cada sobre um teste de 14 dias (14+12=26 <= 30, 26+12=38 > 30!)
    const [r1, r2] = await Promise.allSettled([
      db.$transaction((tx) =>
        estenderTeste(tx, orgId, 12, { adminUserId, motivo: "Extensao concorrente 1", expectedVersion: sub.version }),
      ),
      db.$transaction((tx) =>
        estenderTeste(tx, orgId, 12, { adminUserId, motivo: "Extensao concorrente 2", expectedVersion: sub.version }),
      ),
    ])
    const sucessos = [r1, r2].filter((r) => r.status === "fulfilled")
    const falhas = [r1, r2].filter((r) => r.status === "rejected")
    expect(sucessos).toHaveLength(1)
    expect(falhas).toHaveLength(1)
    const finalSub = await db.subscription.findUniqueOrThrow({ where: { organizationId: orgId } })
    expect(finalSub.version).toBe(sub.version + 1)
    const duracaoDias = (finalSub.trialEndsAt!.getTime() - finalSub.trialStartedAt!.getTime()) / 86_400_000
    expect(duracaoDias).toBeLessThanOrEqual(30)
  })

  it("suspensao e reativacao preservam statusAntesSuspensao e cortesia concede/revoga atomicamente", async () => {
    let sub = await db.subscription.findUniqueOrThrow({ where: { organizationId: orgId } })
    const ate = new Date(Date.now() + 10 * 86_400_000)
    await db.$transaction((tx) =>
      concederCortesia(tx, orgId, ate, { adminUserId, motivo: "Cortesia homologacao 004B", expectedVersion: sub.version }),
    )
    sub = await db.subscription.findUniqueOrThrow({ where: { organizationId: orgId } })
    expect(sub.cortesiaAte).not.toBeNull()

    await db.$transaction((tx) =>
      revogarCortesia(tx, orgId, { adminUserId, motivo: "Revogacao de cortesia homologacao", expectedVersion: sub.version }),
    )
    sub = await db.subscription.findUniqueOrThrow({ where: { organizationId: orgId } })
    const statusAntes = sub.status

    await db.$transaction((tx) =>
      suspenderAssinatura(tx, orgId, "limitado", { adminUserId, motivo: "Suspensao administrativa teste", expectedVersion: sub.version }),
    )
    sub = await db.subscription.findUniqueOrThrow({ where: { organizationId: orgId } })
    expect(sub.status).toBe("suspended")
    expect(sub.statusAntesSuspensao).toBe(statusAntes)

    await db.$transaction((tx) =>
      reativarAssinatura(tx, orgId, { adminUserId, motivo: "Reativacao administrativa teste", expectedVersion: sub.version }),
    )
    sub = await db.subscription.findUniqueOrThrow({ where: { organizationId: orgId } })
    expect(sub.status).toBe(statusAntes)
    expect(sub.statusAntesSuspensao).toBeNull()
  })
})

describe("SAAS-004B PG — 4. Preco personalizado, desconto e preservacao na contratacao posterior (§7)", () => {
  it("aplica preco personalizado + desconto, preserva na contratacao com provedor sintetico e bloqueia alteracao apos recorrencia ativa", async () => {
    const c = await criarClienteComercialManual(
      db,
      { storeName: "Loja Preco Custom", name: "Gabi Custom", email: "gabi.custom@lab.invalid", whatsapp: "11993330001", branch: "comercio", motivo: "Teste preco custom e desconto 004B" },
      operadorAdmin,
      { SAAS_PROVISIONAMENTO_COMERCIAL: "on", SAAS_ENTITLEMENT_ENFORCE: "on" },
    )
    const orgId = c.organizationId
    let sub = await db.subscription.findUniqueOrThrow({ where: { organizationId: orgId } })

    // 1. Preco personalizado: R$ 50,00/loja (5000 centavos) sobre assinatura recem-criada (version = 0 — P0-2!)
    expect(sub.version).toBe(0)
    const pRes = await db.$transaction((tx) =>
      alterarPrecoContratado(tx, orgId, 5000, {
        adminUserId,
        motivo: "Condicao comercial especial para rede parceira",
        expectedVersion: 0,
      }),
    )
    expect(pRes.precoContratadoCentavos).toBe(5000)

    // 1B. Desconto fixo exagerado que deixaria abaixo de R$ 1,00 e RECUSADO (P1-2, nao silenciosamente clampado!)
    await expect(
      db.$transaction((tx) =>
        concederDescontoComercial(
          tx,
          orgId,
          { tipo: "valor_fixo_centavos", valor: 99999, escopo: "por_loja", validoAte: null },
          { adminUserId, motivo: "Teste recusa desconto abaixo do minimo", expectedVersion: pRes.version },
        ),
      ),
    ).rejects.toMatchObject({ codigo: "DESCONTO_EXCEDE_MINIMO" })

    // 1C. Desconto temporario com validoAte e bloqueado na contratacao (P1-4: nunca vira recorrencia permanente!)
    const dTemp = await db.$transaction((tx) =>
      concederDescontoComercial(
        tx,
        orgId,
        { tipo: "percentual", valor: 10, escopo: "por_loja", validoAte: new Date(Date.now() + 60 * 86_400_000) },
        { adminUserId, motivo: "Desconto temporario para testar trava na contratacao", expectedVersion: pRes.version },
      ),
    )
    const adaptador = provedorLaboratorioGlobal()
    const bloqTemp = await contratarAssinatura(
      db,
      adaptador,
      { organizationId: orgId, adminUserId: c.userId },
      { metodo: "pix", documento: "52998224725", urlBase: "http://127.0.0.1:3000" },
    )
    expect(bloqTemp.ok).toBe(false)
    if (!bloqTemp.ok) expect(bloqTemp.codigo).toBe("DESCONTO_TEMPORARIO_NAO_HOMOLOGADO")

    // 2. Desconto comercial permanente (validoAte = null): 10% por loja -> 5000 - 500 = 4500 centavos
    const dRes = await db.$transaction((tx) =>
      concederDescontoComercial(
        tx,
        orgId,
        { tipo: "percentual", valor: 10, escopo: "por_loja", validoAte: null },
        { adminUserId, motivo: "Desconto comercial permanente de 10% negociado", expectedVersion: dTemp.version },
      ),
    )
    expect(dRes.precoContratadoCentavos).toBe(4500)
    expect(dRes.descontoAplicadoCentavos).toBe(500)

    // 3. Contratacao posterior DEVE usar exatamente 4500 centavos (nao sobrescrever por 6990!)
    const contratacao = await contratarAssinatura(
      db,
      adaptador,
      { organizationId: orgId, adminUserId: c.userId },
      { metodo: "pix", documento: "52998224725", urlBase: "http://127.0.0.1:3000" },
    )
    expect(contratacao.ok).toBe(true)

    sub = await db.subscription.findUniqueOrThrow({ where: { organizationId: orgId } })
    expect(sub.precoContratadoCentavos).toBe(4500)
    expect(sub.provedorSubscriptionId).not.toBeNull()

    // 4. Com recorrencia ativa no provedor, alterar preco ou desconto e BLOQUEADO com RECORRENCIA_ATIVA_NO_PROVEDOR
    await expect(
      db.$transaction((tx) =>
        alterarPrecoContratado(tx, orgId, 4000, {
          adminUserId,
          motivo: "Tentativa de alterar preco com recorrencia ativa",
          expectedVersion: sub.version,
        }),
      ),
    ).rejects.toBeInstanceOf(OperacaoAssinaturaRecusada)
    await expect(
      db.$transaction((tx) =>
        concederDescontoComercial(
          tx,
          orgId,
          { tipo: "percentual", valor: 20, escopo: "por_loja", validoAte: null },
          { adminUserId, motivo: "Tentativa de alterar desconto com recorrencia ativa", expectedVersion: sub.version },
        ),
      ),
    ).rejects.toMatchObject({ codigo: "RECORRENCIA_ATIVA_NO_PROVEDOR" })
  })
})

describe("SAAS-004B PG — 5. Vinculacao sintetica de piloto, reenvio idempotente e conciliacao manual", () => {
  it("previa e vinculacao de piloto em laboratorio protegem loja-1 e preservam usuarios e moduleAccess", async () => {
    // Bloqueado em Production mesmo com flag ON
    await expect(
      vincularPilotoComercial(
        db,
        { storeId: "loja-piloto-lab-004b", contatoEmail: "p@lab.invalid", contatoWhatsapp: "11994440001", motivo: "Teste bloqueio prod", confirmacaoImpacto: true },
        operadorAdmin,
        { VERCEL_ENV: "production", SAAS_VINCULAR_PILOTO_LABORATORIO: "on" },
      ),
    ).rejects.toMatchObject({ codigo: "VINCULACAO_PILOTO_DESLIGADA" })

    const envPilotoLab = {
      SAAS_VINCULAR_PILOTO_LABORATORIO: "on",
      SAAS_LABORATORIO_ID: "lab-saas-004b-pg-test",
      DATABASE_URL: URL_DB,
      DIRECT_URL: URL_DB,
    }
    _reiniciarAtestacaoParaTeste()

    // Sem atestacao de laboratorio valida -> recusado (P1-6)
    await expect(
      vincularPilotoComercial(
        db,
        { storeId: "loja-piloto-lab-004b", contatoEmail: "p@lab.invalid", contatoWhatsapp: "11994440001", motivo: "Teste sem atestacao de banco", confirmacaoImpacto: true },
        operadorAdmin,
        { SAAS_VINCULAR_PILOTO_LABORATORIO: "on", SAAS_LABORATORIO_ID: "id-invalido" },
      ),
    ).rejects.toMatchObject({ codigo: "LABORATORIO_NAO_ATESTADO" })

    // Loja legada protegida (loja-1 / RafaCell) sempre recusada
    _reiniciarAtestacaoParaTeste()
    await expect(
      vincularPilotoComercial(
        db,
        { storeId: "loja-1", contatoEmail: "r@lab.invalid", contatoWhatsapp: "11994440002", motivo: "Tentativa indevida em loja-1", confirmacaoImpacto: true },
        operadorAdmin,
        envPilotoLab,
      ),
    ).rejects.toMatchObject({ codigo: "LOJA_LEGADA_PROTEGIDA" })

    // Previa de impacto detecta modulos fora do plano (service, finance) e excedente de usuarios (3 > 2)
    const previa = await calcularPreviaVinculacaoPiloto(db, "loja-piloto-lab-004b")
    expect(previa.jaVinculada).toBe(false)
    expect(previa.exigeConfirmacaoImpacto).toBe(true)
    expect(previa.modulosRestringidos).toEqual(expect.arrayContaining(["service", "finance"]))
    expect(previa.usuariosAtivosAtuais).toBe(3)
    expect(previa.excedenteUsuarios).toBe(1)

    // Sem confirmar impacto -> 422
    await expect(
      vincularPilotoComercial(
        db,
        { storeId: "loja-piloto-lab-004b", contatoEmail: "piloto@lab.invalid", contatoWhatsapp: "11994440003", motivo: "Sem confirmacao de impacto", confirmacaoImpacto: false },
        operadorAdmin,
        envPilotoLab,
      ),
    ).rejects.toMatchObject({ codigo: "CONFIRMACAO_IMPACTO_OBRIGATORIA" })

    // Com confirmacao explicita em laboratorio -> vincula preservando usuarios e moduleAccess!
    const vinculado = await vincularPilotoComercial(
      db,
      { storeId: "loja-piloto-lab-004b", contatoEmail: "piloto@lab.invalid", contatoWhatsapp: "11994440003", motivo: "Vinculacao sintetica homologada em laboratorio", confirmacaoImpacto: true },
      operadorAdmin,
      envPilotoLab,
    )
    expect(vinculado.organizationId).toBeTruthy()

    const usuariosAtivosDepois = await db.adminUser.count({ where: { lojaId: "loja-piloto-lab-004b", active: true } })
    expect(usuariosAtivosDepois).toBe(3) // nenhum usuario desativado!

    // Segunda vinculacao da mesma loja -> 409 LOJA_JA_VINCULADA
    await expect(
      vincularPilotoComercial(
        db,
        { storeId: "loja-piloto-lab-004b", contatoEmail: "piloto@lab.invalid", contatoWhatsapp: "11994440003", motivo: "Segunda vinculacao deve falhar", confirmacaoImpacto: true },
        operadorAdmin,
        envPilotoLab,
      ),
    ).rejects.toMatchObject({ codigo: "LOJA_JA_VINCULADA" })
  })

  it("reenvio de verificacao gera novo token (nunca reutiliza expirado) e reenvio por organizacao e idempotente", async () => {
    const cad = await db.signupRequest.create({
      data: {
        nome: "Helena Cadastro",
        nomeLoja: "Loja Helena",
        emailNormalizado: "helena.cad@lab.invalid",
        emailAberto: "helena.cad@lab.invalid",
        chaveTesteEmail: "helena.cad@lab.invalid",
        whatsapp: "5511995550001",
        senhaHash: "$2a$10$sinteticoHashNuncaExposto44444444444444444444444444444",
        tokenHash: "hash_antigo_expirado_00000000000000000000000000000000000000000",
        expiraEm: new Date(Date.now() - 3_600_000), // expirado!
        termosVersao: "2026-12-01",
        privacidadeVersao: "2026-12-01",
        avisoFiscalVersao: "2026-12-01",
        consentimentoEm: new Date(),
        status: "pendente",
        ipHash: "ip_hash_teste",
      },
    })

    // Dois reenvios CONCORRENTES com a mesma chave (P2-2): FOR UPDATE serializa, um cria e o outro reutiliza sem 409!
    const [r1, r2] = await Promise.all([
      reenviarComunicacaoPlataforma(
        db,
        { signupRequestId: cad.id, modelo: "verificacao_cadastro", motivo: "Cliente solicitou novo link de verificacao", idempotencyKey: "idem-signup-01" },
        operadorSuporte,
        SEGREDO_TESTE,
      ),
      reenviarComunicacaoPlataforma(
        db,
        { signupRequestId: cad.id, modelo: "verificacao_cadastro", motivo: "Repeticao concorrente idempotente", idempotencyKey: "idem-signup-01" },
        operadorSuporte,
        SEGREDO_TESTE,
      ),
    ])
    expect([r1.criada, r2.criada].filter(Boolean)).toHaveLength(1)
    expect(r1.outboxId).toBe(r2.outboxId)
    const cadAtualizado = await db.signupRequest.findUniqueOrThrow({ where: { id: cad.id } })
    expect(cadAtualizado.tokenHash).not.toBe(cad.tokenHash) // token NOVO gerado!
    expect(cadAtualizado.expiraEm.getTime()).toBeGreaterThan(Date.now())
  })

  it("conciliacao manual roda com provedor sintetico fora de transacao e grava auditoria", async () => {
    const org = await db.organization.findFirstOrThrow({ where: { nome: "Loja Preco Custom" } })
    const prevEnv = { ...process.env }
    process.env.SAAS_COBRANCA = "on"
    process.env.SAAS_COBRANCA_AMBIENTE = "laboratorio"
    process.env.SAAS_LABORATORIO_ID = "lab-saas-004b-pg-test"
    process.env.ASAAS_WEBHOOK_TOKEN = "tok-webhook-laboratorio-saas-004b-0123456789"
    delete process.env.VERCEL
    delete process.env.VERCEL_ENV
    _reiniciarAtestacaoParaTeste()
    try {
      const res = await conciliarOrganizacaoManualPlataforma(
        db,
        { organizationId: org.id, motivo: "Conferencia manual administrativa em laboratorio" },
        operadorAdmin,
      )
      expect(res.ambiente).toBe("laboratorio")
      expect(res.resumo.erro).toBeNull()
      const log = await db.platformAuditLog.findFirst({
        where: { organizationId: org.id, acao: "cobranca.conciliar_manual" },
      })
      expect(log).not.toBeNull()
    } finally {
      process.env = prevEnv
    }
  })
})

describe("SAAS-004B PG — 6. Isolamento financeiro dos lojistas e trava de rollback down.sql", () => {
  it("nenhuma operacao comercial alterou tabelas financeiras/estoque/caixa/fiscal dos lojistas (MD5 identico)", async () => {
    const hashFinal = await snapshotFinanceiroLojista()
    expect(hashFinal).toBe(hashLojistaInicial)
  })

  it("down.sql da migration D-12 recusa rollback quando existem papeis ou preco personalizado/desconto", async () => {
    const downPath = path.resolve(__dirname, "../../../prisma/migrations/20261216120000_saas_platform_rbac_d12/down.sql")
    const psql = process.env.PSQL || "psql"
    let falhou = false
    try {
      execFileSync(psql, [URL_DB, "-v", "ON_ERROR_STOP=1", "-f", downPath], { stdio: "pipe" })
    } catch (e) {
      const stderr = String((e as { stderr?: Buffer }).stderr ?? "")
      expect(stderr).toContain("ROLLBACK_RECUSADO")
      falhou = true
    }
    expect(falhou).toBe(true)
  })
})
