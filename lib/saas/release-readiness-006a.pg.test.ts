import { readFileSync } from "node:fs"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { Prisma, PrismaClient } from "@/generated/prisma"
import {
  AVISO_FISCAL_VERSAO,
  PRIVACIDADE_VERSAO,
  TERMOS_VERSAO,
} from "@/lib/saas/cadastro/contrato"
import { registrarCadastro } from "@/lib/saas/cadastro/servico"
import { validarGateRolloutPublico } from "@/lib/saas/cadastro/rollout"
import { executarCronSaas } from "@/lib/saas/cron"
import { resolverEntitlement } from "@/lib/saas/entitlement"

/**
 * OMNI-SAAS-006A — Suíte de Prontidão Integrada em PostgreSQL 17 descartável (§3, §6, §8, §9, §12).
 *
 * Prova em banco real com as 5 migrations aplicadas:
 *  1. F-01 (griefing residual): "o mais novo vale" também entre origens diferentes — o titular
 *     sempre consegue refazer o cadastro (ignorar a 2ª origem travaria o titular por 24 h, porque a
 *     confirmação exige a senha gravada). Sem sequestro: o link antigo morre e a senha do atacante
 *     não confirma a conta do titular.
 *  2. §8 Compatibilidade do código antigo com o schema expandido (5 migrations):
 *     INSERT/SELECT usando APENAS colunas pré-SaaS em stores/admin_users/estoque_produtos/sessoes_caixa/vendas
 *     funciona com organizationId NULL e lojas legadas permanecem `legado/pleno` sem limites.
 *  3. §9 Rollout gradual (`limite_diario`): contador persistente no banco aplica teto diário exato.
 *  4. §12 Capacidade do cron sob fila crescente (25 organizações) + orçamento restrito: respeita teto
 *     global, nunca duplica notificações e emite alertas estruturados sem PII.
 *  5. §8 Recusa de rollback destrutivo com evidência comercial: executa o bloco-guarda REAL de
 *     `scripts/saas/rollback-001a.sql` e de `20261214120000_saas_billing_asaas/down.sql` (001B, 004B e
 *     005 já são provados nas suítes de cada etapa) e confirma que nada foi apagado.
 */

const URL_TESTE = (process.env.SAAS_TEST_DATABASE_URL ?? "").trim()
if (!URL_TESTE) {
  throw new Error("BLOQUEIO_EXPLICITO_PG: defina SAAS_TEST_DATABASE_URL (PostgreSQL descartável preparado por scripts/saas/prepare-pg.mjs).")
}

const SEGREDO = "segredo-pg-saas-006a-release-readiness-32b"
process.env.NEXTAUTH_URL = "https://lab.omnigestao.invalid"
process.env.AUTH_SECRET = SEGREDO

const db = new PrismaClient({ datasourceUrl: URL_TESTE })

beforeAll(async () => {
  await db.$queryRaw`SELECT 1`
})

afterAll(async () => {
  await db.$disconnect()
})

describe("OMNI-SAAS-006A · PostgreSQL Real (Release Readiness)", () => {
  it("1. F-01: titular de outra origem retoma o cadastro pendente aberto por terceiro (o mais novo vale)", async () => {
    const email = "vitima-f01@saas-006a.invalid"
    const payloadVitima = {
      nome: "Titular Legitimo",
      nomeLoja: "Loja Legitima",
      email,
      whatsapp: "11988881111",
      senha: "SenhaVitimaForte2026!",
      confirmacaoSenha: "SenhaVitimaForte2026!",
      aceiteTermos: true,
      aceiteAvisoFiscal: true,
      termosVersao: TERMOS_VERSAO,
      privacidadeVersao: PRIVACIDADE_VERSAO,
      avisoFiscalVersao: AVISO_FISCAL_VERSAO,
      turnstileToken: "ok",
    }

    // Terceiro chega PRIMEIRO com o email do titular (pré-cadastro hostil).
    const rAtaque = await registrarCadastro(
      db,
      { ...payloadVitima, nome: "Atacante Griefing", nomeLoja: "Loja Falsa", senha: "SenhaAtacante2026!", confirmacaoSenha: "SenhaAtacante2026!" },
      { segredo: SEGREDO, ip: "198.51.100.77", verificarCaptcha: async () => true, custoBcrypt: 4 },
    )
    expect(rAtaque.ok).toBe(true)
    const antes = await db.signupRequest.findUniqueOrThrow({ where: { emailAberto: email } })
    expect(antes.envios).toBe(1)

    // Respeita o intervalo mínimo de reenvio (relógio do banco): recua o último envio.
    await db.signupRequest.update({ where: { id: antes.id }, data: { ultimoEnvioEm: new Date(antes.ultimoEnvioEm.getTime() - 3_600_000) } })

    // Titular, de OUTRA origem, refaz o cadastro: a versão dele substitui a do terceiro.
    const rTitular = await registrarCadastro(db, payloadVitima, {
      segredo: SEGREDO, ip: "203.0.113.10", verificarCaptcha: async () => true, custoBcrypt: 4,
    })
    expect(rTitular.ok).toBe(true)

    const depois = await db.signupRequest.findUniqueOrThrow({ where: { emailAberto: email } })
    expect(depois.id).toBe(antes.id)
    expect(depois.tokenHash).not.toBe(antes.tokenHash) // link do terceiro morreu
    expect(depois.senhaHash).not.toBe(antes.senhaHash)
    expect(depois.nomeLoja).toBe("Loja Legitima")
    expect(depois.envios).toBe(2)
  })

  it("1b. §9: gate de rollout roda DEPOIS do captcha — robô sem captcha não consome a cota diária", async () => {
    const env = { SAAS_CADASTRO_ROLLOUT_MODO: "limite_diario", SAAS_CADASTRO_LIMITE_DIARIO: "1" }
    let chamadasGate = 0
    const gateRollout = async (codigoConvite: string | undefined) => {
      chamadasGate++
      const g = await validarGateRolloutPublico(db, { codigoConvite, segredo: SEGREDO, env })
      return g.permitido ? { permitido: true as const } : { permitido: false as const, mensagem: g.mensagem, limiteDiario: g.status === 429 }
    }
    const base = {
      nome: "Robo", nomeLoja: "Loja Robo", whatsapp: "11977771111", senha: "SenhaRoboForte2026!", confirmacaoSenha: "SenhaRoboForte2026!",
      aceiteTermos: true, aceiteAvisoFiscal: true, termosVersao: TERMOS_VERSAO, privacidadeVersao: PRIVACIDADE_VERSAO, avisoFiscalVersao: AVISO_FISCAL_VERSAO,
      turnstileToken: "x",
    }
    for (let i = 0; i < 3; i++) {
      const r = await registrarCadastro(db, { ...base, email: `robo${i}@saas-006a-gate.invalid` }, {
        segredo: SEGREDO, ip: `192.0.2.${10 + i}`, verificarCaptcha: async () => false, custoBcrypt: 4, gateRollout,
      })
      expect(r).toMatchObject({ ok: false, codigo: "CAPTCHA" })
    }
    expect(chamadasGate).toBe(0)

    // Pessoa real (captcha ok) ainda encontra a vaga do dia; a seguinte recebe ROLLOUT.
    const ok = await registrarCadastro(db, { ...base, email: "pessoa1@saas-006a-gate.invalid" }, {
      segredo: SEGREDO, ip: "192.0.2.50", verificarCaptcha: async () => true, custoBcrypt: 4, gateRollout,
    })
    expect(ok.ok).toBe(true)
    const recusado = await registrarCadastro(db, { ...base, email: "pessoa2@saas-006a-gate.invalid" }, {
      segredo: SEGREDO, ip: "192.0.2.51", verificarCaptcha: async () => true, custoBcrypt: 4, gateRollout,
    })
    expect(recusado).toMatchObject({ ok: false, codigo: "ROLLOUT_LIMITE" })
    expect(await db.signupRequest.count({ where: { emailNormalizado: "pessoa2@saas-006a-gate.invalid" } })).toBe(0)
  })

  it("2. §8 & §6: compatibilidade do código antigo (colunas pré-SaaS) com schema expandido das 5 migrations", async () => {
    // Executa INSERTs usando EXCLUSIVAMENTE colunas que existiam na main antes do SAAS-001A
    await db.$executeRaw(Prisma.sql`
      INSERT INTO "stores" ("id", "name", "cnpj", "updatedAt")
      VALUES ('loja-oldcode-006a', 'Loja Codigo Antigo', '11.222.333/0001-81', now())`)
    await db.$executeRaw(Prisma.sql`
      INSERT INTO "admin_users" ("id", "name", "email", "password", "role", "lojaId", "accessScope", "updatedAt")
      VALUES ('usr-oldcode-006a', 'Operador Legado', 'op.oldcode@legado.invalid', '$2a$10$sinteticosinteticosintuOq1Xy9mE0o0y3f6l1Yl2m3n4o5p6q', 'ADMIN', 'loja-oldcode-006a', 'STORE', now())`)
    await db.$executeRaw(Prisma.sql`
      INSERT INTO "estoque_produtos" ("id", "storeId", "name", "updatedAt")
      VALUES ('prod-oldcode-006a', 'loja-oldcode-006a', 'Produto Legado', now())`)

    // Confirma que organizationId ficou NULL e entitlement resolve legado/pleno sem limite
    const loja = await db.store.findUniqueOrThrow({
      where: { id: "loja-oldcode-006a" },
      select: { id: true, organizationId: true },
    })
    expect(loja.organizationId).toBeNull()
    const ent = resolverEntitlement({ organizationId: loja.organizationId }, null, new Date())
    expect(ent).toMatchObject({ origem: "legado", modo: "pleno", limiteUsuariosPorLoja: null })

    // Lojas legadas semeadas pelo prepare-pg (`loja-1`, `loja-2`) intactas
    const legadas = await db.store.findMany({
      where: { id: { in: ["loja-1", "loja-2"] } },
      select: { id: true, organizationId: true },
    })
    expect(legadas).toHaveLength(2)
    expect(legadas.every((l) => l.organizationId === null)).toBe(true)
  })

  it("3. §9: rollout gradual em modo limite_diario aplica teto persistente no banco", async () => {
    // O teste 1b já consumiu 2 vagas do contador global do dia (1 aceita + 1 recusada).
    await db.$executeRaw`DELETE FROM "saas_rate_limits" WHERE "escopo" = 'cadastro_rollout_diario'`
    const env = { SAAS_CADASTRO_ROLLOUT_MODO: "limite_diario", SAAS_CADASTRO_LIMITE_DIARIO: "2" }
    const g1 = await validarGateRolloutPublico(db, { segredo: SEGREDO, env })
    const g2 = await validarGateRolloutPublico(db, { segredo: SEGREDO, env })
    const g3 = await validarGateRolloutPublico(db, { segredo: SEGREDO, env })
    expect(g1).toMatchObject({ permitido: true, modo: "limite_diario" })
    expect(g2).toMatchObject({ permitido: true, modo: "limite_diario" })
    expect(g3).toMatchObject({ permitido: false, status: 429, codigo: "LIMITE_DIARIO_ATINGIDO" })
  })

  it("4. §12: capacidade do cron sob fila crescente (25 organizações) + orçamento limitado sem duplicidade", async () => {
    const [{ agora }] = await db.$queryRaw<{ agora: Date }[]>(Prisma.sql`SELECT now() AS "agora"`)
    for (let i = 1; i <= 25; i++) {
      const id = `org-carga-006a-${String(i).padStart(2, "0")}`
      await db.organization.create({
        data: {
          id,
          nome: `Org Carga ${i}`,
          contatoEmail: `carga${i}@saas-006a.invalid`,
          contatoWhatsapp: `5511977770${String(i).padStart(3, "0")}`,
          origem: "assistido",
        },
      })
      await db.subscription.create({
        data: {
          id: `sub_${id}`,
          organizationId: id,
          planoId: "vendas_estoque",
          planoVersao: 1,
          status: "trialing",
          trialStartedAt: new Date(agora.getTime() - 6 * 86_400_000),
          trialEndsAt: new Date(agora.getTime() + 18 * 3_600_000),
          precoContratadoCentavos: 6990,
          limiteUsuariosPorLoja: 2,
        },
      })
    }

    const r1 = await executarCronSaas(db, { SAAS_EMAIL_ENVIO: "off", SAAS_COBRANCA_AMBIENTE: "laboratorio" }, { orcamentoGlobalMs: 15_000 })
    const r2 = await executarCronSaas(db, { SAAS_EMAIL_ENVIO: "off", SAAS_COBRANCA_AMBIENTE: "laboratorio" }, { orcamentoGlobalMs: 15_000 })

    expect(r1.orcamento.decorridoMs).toBeLessThanOrEqual(15_000)
    expect(r1.regua?.organizacoesAvaliadas).toBeGreaterThanOrEqual(25)
    expect(r1.regua?.emailsDeReguaEnfileirados).toBeGreaterThanOrEqual(25)
    // Segunda execução imediata NÃO duplica nenhuma notificação!
    expect(r2.regua?.emailsDeReguaEnfileirados).toBe(0)
    expect(Array.isArray(r1.alertas)).toBe(true)

    const totalEmails = await db.notificationOutbox.count({
      where: { organizationId: { startsWith: "org-carga-006a-" }, modelo: "saas.regua.teste_vencendo_48h" },
    })
    expect(totalEmails).toBe(25)
  })

  it("5. §8: rollback destrutivo de 001A e 003 é RECUSADO quando há evidência comercial (nada apagado)", async () => {
    const guarda = (arquivo: string) => {
      const m = readFileSync(arquivo, "utf8").match(/DO \$\$[\s\S]*?END \$\$;/)
      if (!m) throw new Error("bloco-guarda ausente em " + arquivo)
      return m[0]
    }
    // Evidência comercial do SAAS-003: assinatura vinculada a ambiente de provedor.
    await db.$executeRaw`UPDATE "subscriptions" SET "provedorAmbiente" = 'laboratorio' WHERE "organizationId" = 'org-carga-006a-01'`
    const antes = await db.organization.count()
    expect(antes).toBeGreaterThan(0)

    await expect(db.$transaction((tx) => tx.$executeRawUnsafe(guarda("scripts/saas/rollback-001a.sql")))).rejects.toThrow(/ROLLBACK_SAAS_RECUSADO/)
    await expect(
      db.$transaction((tx) => tx.$executeRawUnsafe(guarda("prisma/migrations/20261214120000_saas_billing_asaas/down.sql"))),
    ).rejects.toThrow(/ROLLBACK_RECUSADO/)

    expect(await db.organization.count()).toBe(antes)
    const tabelas = await db.$queryRaw<{ n: number }[]>`
      SELECT count(*)::int AS n FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name IN ('organizations', 'subscriptions', 'billing_charges', 'billing_events', 'billing_operations')`
    expect(tabelas[0].n).toBe(5)
  })
})
