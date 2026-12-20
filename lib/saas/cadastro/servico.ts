import bcrypt from "bcryptjs"
import { z } from "zod"
import type { Prisma, PrismaClient } from "@/generated/prisma"
import { newPasswordSchema } from "@/lib/auth/password-policy"
import { enfileirarNotificacao, type OutboxDb } from "@/lib/saas/outbox"
import { consumirLimite, consumirLimites, type RegraLimite } from "@/lib/saas/rate-limit"
import { cifrarToken, formatoTokenValido, gerarTokenBruto, hashToken, hmacIdentificador } from "@/lib/saas/tokens"
import {
  AVISO_FISCAL_VERSAO,
  INTERVALO_MIN_REENVIO_SEGUNDOS,
  MAX_ENVIOS_VERIFICACAO,
  MENSAGEM_CADASTRO_RECEBIDO,
  MENSAGEM_RECUPERACAO,
  MENSAGEM_REENVIO,
  PRIVACIDADE_VERSAO,
  TERMOS_VERSAO,
  VALIDADE_REDEFINICAO_MINUTOS,
  VALIDADE_VERIFICACAO_HORAS,
  cadastroSchema,
  chaveTesteEmail,
  dominioDescartavel,
  errosPorCampo,
  normalizarEmail,
} from "./contrato"
import { lerRelogioBanco, provisionarOrganizacao, testeJaUsado, type EtapaProvisionamento } from "./provisionar"

/**
 * Serviço do cadastro self-service e da recuperação de senha (SAAS-001B).
 *
 * Regras transversais:
 * - Respostas PÚBLICAS idênticas para email novo, existente ou pendente (sem enumeração); a
 *   diferença está só no conteúdo do email (arquitetura §5.2).
 * - Tokens: 256 bits; banco guarda só sha256; outbox guarda o token CIFRADO; log/auditoria nunca.
 * - Limites persistentes (`saas_rate_limits`) por origem (HMAC do IP), por email (HMAC) e global.
 * - Relógio do BANCO (`clock_timestamp()`) para expiração e início do teste.
 * - Toda decisão que muda estado é compare-and-set (UPDATE … WHERE estado lido).
 */

export type Db = PrismaClient

export type Contexto = {
  /** AUTH_SECRET — chave do HMAC e da cifra do link. */
  segredo: string
  ip: string
  /** Verificação anti-robô (Turnstile); injetada para testes. */
  verificarCaptcha: (token: string | undefined) => Promise<boolean>
  /**
   * SAAS-006A (§9): gate de rollout gradual (convite / limite diário), aplicado SÓ depois do captcha
   * e do limite por origem — robô sem captcha não consome a cota do dia nem testa convites.
   */
  gateRollout?: (codigoConvite: string | undefined) => Promise<{ permitido: true } | { permitido: false; mensagem: string; limiteDiario?: boolean }>
  /** Custo do bcrypt (12 em produção; testes podem baixar). */
  custoBcrypt?: number
}

export type RespostaPublica =
  | { ok: true; mensagem: string }
  | { ok: false; codigo: "INVALIDO"; campos: Record<string, string> }
  | { ok: false; codigo: "CAPTCHA"; mensagem: string }
  | { ok: false; codigo: "LIMITE"; mensagem: string }
  | { ok: false; codigo: "INDISPONIVEL"; mensagem: string }
  | { ok: false; codigo: "ROLLOUT" | "ROLLOUT_LIMITE"; mensagem: string }

const MSG_LIMITE = "Muitas tentativas a partir desta conexão. Aguarde alguns minutos e tente de novo."
const MSG_CAPTCHA = "Não conseguimos confirmar que você não é um robô. Recarregue a página e tente de novo."
const MSG_INDISPONIVEL = "Não conseguimos processar agora. Nada foi alterado. Tente de novo em instantes."

const TX = { timeout: 20_000, maxWait: 10_000 } as const

function codigoPrisma(e: unknown): { code?: string; target?: string } {
  const err = e as { code?: unknown; meta?: { target?: unknown } } | null
  const t = err?.meta?.target
  return { code: typeof err?.code === "string" ? err.code : undefined, target: Array.isArray(t) ? t.join(",") : typeof t === "string" ? t : undefined }
}

export function mascararEmail(email: string): string {
  const at = email.lastIndexOf("@")
  if (at < 1) return "***"
  const local = email.slice(0, at)
  return `${local.slice(0, Math.min(2, local.length))}***${email.slice(at)}`
}

/** Provedor do captcha fora do ar/timeout: a rota responde INDISPONIVEL (nada foi gravado). */
export class ErroProvedorCaptcha extends Error {
  constructor() { super("CAPTCHA_PROVEDOR_INDISPONIVEL") }
}

function regraIp(ctx: Pick<Contexto, "segredo" | "ip">, prefixo: string, porHora: number): RegraLimite {
  return { escopo: `${prefixo}:ip`, chave: hmacIdentificador(ctx.segredo, "ip", ctx.ip), limite: porHora, janelaSegundos: 3600 }
}

function regraGlobal(prefixo: string, global10min: number): RegraLimite {
  return { escopo: `${prefixo}:global`, chave: "global", limite: global10min, janelaSegundos: 600 }
}

/**
 * Freio por origem em ORDEM (R-03): (1) limite por IP — recusou, para aqui sem tocar no teto global;
 * (2) captcha (quando a rota tem); (3) teto global. Assim só pedidos que passaram pelo próprio limite
 * por origem E por um captcha resolvido (token de uso único) consomem o teto global: um robô sem
 * captcha, ou preso no limite do próprio IP, não consegue esgotar o cadastro dos outros.
 */
async function freioOrigem(
  db: Db, ctx: Pick<Contexto, "segredo" | "ip">, prefixo: string, porHora: number, global10min: number,
  captcha?: () => Promise<boolean>,
): Promise<"ok" | "LIMITE" | "CAPTCHA"> {
  if (!(await consumirLimite(db, regraIp(ctx, prefixo, porHora))).permitido) return "LIMITE"
  if (captcha && !(await captcha())) return "CAPTCHA"
  if (!(await consumirLimite(db, regraGlobal(prefixo, global10min))).permitido) return "LIMITE"
  return "ok"
}

function respostaFreio(f: "LIMITE" | "CAPTCHA"): RespostaPublica {
  return f === "LIMITE" ? { ok: false, codigo: "LIMITE", mensagem: MSG_LIMITE } : { ok: false, codigo: "CAPTCHA", mensagem: MSG_CAPTCHA }
}

function regraEmail(ctx: Contexto, prefixo: string, email: string, limite: number, janelaSegundos: number): RegraLimite {
  return { escopo: `${prefixo}:email`, chave: hmacIdentificador(ctx.segredo, "email", email), limite, janelaSegundos }
}

async function enfileirarVerificacao(tx: Prisma.TransactionClient, ctx: Contexto, c: { id: string; nome: string; nomeLoja: string; emailNormalizado: string; envios: number }, token: string) {
  await enfileirarNotificacao(tx as unknown as OutboxDb, {
    dedupeKey: `verify:${c.id}:${c.envios}`,
    canal: "email",
    modelo: "saas.cadastro.verificacao",
    destino: c.emailNormalizado,
    // Só o token CIFRADO; o link é montado no envio. (Chave sem "token" no nome por regra da outbox.)
    dados: { nome: c.nome, nomeLoja: c.nomeLoja, linkCifrado: cifrarToken(token, ctx.segredo) },
    // Link vale 24 h: não adianta tentar por mais tempo.
    maxTentativas: 5,
  })
}

// ───────────────────────────── cadastro ─────────────────────────────

export const LIMITES_CADASTRO = { porIpHora: 5, global10min: 30, porEmailDia: 5 } as const

export async function registrarCadastro(db: Db, bruto: unknown, ctx: Contexto): Promise<RespostaPublica> {
  const parsed = cadastroSchema.safeParse(bruto)
  if (!parsed.success) return { ok: false, codigo: "INVALIDO", campos: errosPorCampo(parsed.error.issues) }
  const d = parsed.data
  const email = normalizarEmail(d.email)
  if (dominioDescartavel(email)) return { ok: false, codigo: "INVALIDO", campos: { email: "Use um email permanente (endereços temporários não são aceitos)." } }

  try {
    const freio = await freioOrigem(db, ctx, "cadastro", LIMITES_CADASTRO.porIpHora, LIMITES_CADASTRO.global10min, () => ctx.verificarCaptcha(d.turnstileToken))
    if (freio !== "ok") return respostaFreio(freio)
    if (ctx.gateRollout) {
      const gate = await ctx.gateRollout(d.codigoConvite)
      // Mesma resposta para qualquer email (sem oráculo de existência): só depende do convite/cota.
      if (!gate.permitido) return { ok: false, codigo: gate.limiteDiario ? "ROLLOUT_LIMITE" : "ROLLOUT", mensagem: gate.mensagem }
    }
    // Limite por email é SILENCIOSO: excedeu → mesma resposta, nenhum email (anti email-bombing).
    const porEmail = await consumirLimites(db, [regraEmail(ctx, "cadastro", email, LIMITES_CADASTRO.porEmailDia, 86_400)])
    // bcrypt sempre (antes de ramificar): tempo de resposta não revela se o email existe.
    const senhaHash = await bcrypt.hash(d.senha, ctx.custoBcrypt ?? 12)
    if (!porEmail.permitido) return { ok: true, mensagem: MENSAGEM_CADASTRO_RECEBIDO }

    const dados = {
      nome: d.nome, nomeLoja: d.nomeLoja, whatsapp: d.whatsapp, documento: d.documento ?? null,
      chaveTesteEmail: chaveTesteEmail(email), termosVersao: TERMOS_VERSAO, privacidadeVersao: PRIVACIDADE_VERSAO,
      avisoFiscalVersao: AVISO_FISCAL_VERSAO, ipHash: hmacIdentificador(ctx.segredo, "ip", ctx.ip),
    }
    for (let tentativa = 0; tentativa < 3; tentativa++) {
      try {
        await db.$transaction(async (tx) => {
          const agora = await lerRelogioBanco(tx)
          const expiraEm = new Date(agora.getTime() + VALIDADE_VERIFICACAO_HORAS * 3_600_000)

          const usuario = await tx.adminUser.findUnique({ where: { email }, select: { id: true } })
          if (usuario) {
            // Já tem conta: email diferente ("entre ou recupere a senha"), no máximo 1 por dia.
            await enfileirarNotificacao(tx as unknown as OutboxDb, {
              dedupeKey: `conta-existente:${hmacIdentificador(ctx.segredo, "email", email).slice(0, 32)}:${agora.toISOString().slice(0, 10)}`,
              canal: "email", modelo: "saas.cadastro.conta_existente", destino: email,
            })
            return
          }

          const aberto = await tx.signupRequest.findUnique({ where: { emailAberto: email } })
          if (aberto && aberto.expiraEm.getTime() > agora.getTime()) {
            // Cadastro pendente ainda válido: o envio mais novo vale (dados + senha + link novo); o
            // link anterior deixa de existir. Respeita o teto de reenvios e o intervalo mínimo.
            // SAAS-006A (F-01): NÃO ignorar envios de outra origem — como a confirmação exige a
            // senha gravada, quem chegasse primeiro travaria o titular por 24 h com UM captcha.
            // "O mais novo vale" obriga o griefing a repetir captcha + limite por IP (residual P2).
            if (aberto.envios >= MAX_ENVIOS_VERIFICACAO) return
            if (agora.getTime() - aberto.ultimoEnvioEm.getTime() < INTERVALO_MIN_REENVIO_SEGUNDOS * 1000) return
            const token = gerarTokenBruto()
            const envios = aberto.envios + 1
            const r = await tx.signupRequest.updateMany({
              where: { id: aberto.id, status: "pendente", envios: aberto.envios, tokenHash: aberto.tokenHash },
              data: { ...dados, senhaHash, tokenHash: hashToken(token), expiraEm, envios, ultimoEnvioEm: agora, consentimentoEm: agora },
            })
            if (r.count !== 1) return // mudou em paralelo (outro envio ou verificação): o outro venceu
            await enfileirarVerificacao(tx, ctx, { id: aberto.id, nome: d.nome, nomeLoja: d.nomeLoja, emailNormalizado: email, envios }, token)
            return
          }
          if (aberto) {
            // Pendente vencido: encerra (libera o email) e abre um novo.
            await tx.signupRequest.updateMany({
              where: { id: aberto.id, status: "pendente" },
              data: { status: "expirado", emailAberto: null, senhaHash: "" },
            })
          }
          const token = gerarTokenBruto()
          const novo = await tx.signupRequest.create({
            data: { ...dados, emailNormalizado: email, emailAberto: email, senhaHash, tokenHash: hashToken(token), expiraEm, envios: 1, ultimoEnvioEm: agora, consentimentoEm: agora, status: "pendente" },
            select: { id: true },
          })
          await enfileirarVerificacao(tx, ctx, { id: novo.id, nome: d.nome, nomeLoja: d.nomeLoja, emailNormalizado: email, envios: 1 }, token)
        }, TX)
        return { ok: true, mensagem: MENSAGEM_CADASTRO_RECEBIDO }
      } catch (e) {
        // Dois cadastros simultâneos do MESMO email: o UNIQUE de emailAberto barra o segundo, que
        // tenta de novo e cai no ramo "pendente" (sem duplicar).
        if (codigoPrisma(e).code === "P2002") continue
        throw e
      }
    }
    return { ok: true, mensagem: MENSAGEM_CADASTRO_RECEBIDO }
  } catch {
    return { ok: false, codigo: "INDISPONIVEL", mensagem: MSG_INDISPONIVEL }
  }
}

const reenvioSchema = z.object({
  email: z.string().trim().max(254).email("Informe um email válido."),
  turnstileToken: z.string().max(2048).optional(),
  site: z.string().max(0).optional(),
}).strict()

export async function reenviarVerificacao(db: Db, bruto: unknown, ctx: Contexto): Promise<RespostaPublica> {
  const parsed = reenvioSchema.safeParse(bruto)
  if (!parsed.success) return { ok: false, codigo: "INVALIDO", campos: errosPorCampo(parsed.error.issues) }
  const email = normalizarEmail(parsed.data.email)
  try {
    const freio = await freioOrigem(db, ctx, "reenvio", 10, 60, () => ctx.verificarCaptcha(parsed.data.turnstileToken))
    if (freio !== "ok") return respostaFreio(freio)
    const porEmail = await consumirLimites(db, [regraEmail(ctx, "reenvio", email, 6, 86_400)])
    if (!porEmail.permitido) return { ok: true, mensagem: MENSAGEM_REENVIO }

    await db.$transaction(async (tx) => {
      const agora = await lerRelogioBanco(tx)
      const aberto = await tx.signupRequest.findUnique({ where: { emailAberto: email } })
      if (!aberto) return
      if (aberto.envios >= MAX_ENVIOS_VERIFICACAO) return
      if (agora.getTime() - aberto.ultimoEnvioEm.getTime() < INTERVALO_MIN_REENVIO_SEGUNDOS * 1000) return
      const token = gerarTokenBruto()
      const envios = aberto.envios + 1
      // Reenvio também serve para cadastro pendente VENCIDO (antes do cron encerrá-lo): link novo, 24 h.
      const r = await tx.signupRequest.updateMany({
        where: { id: aberto.id, status: "pendente", envios: aberto.envios, tokenHash: aberto.tokenHash },
        data: { tokenHash: hashToken(token), expiraEm: new Date(agora.getTime() + VALIDADE_VERIFICACAO_HORAS * 3_600_000), envios, ultimoEnvioEm: agora },
      })
      if (r.count !== 1) return
      await enfileirarVerificacao(tx, ctx, { id: aberto.id, nome: aberto.nome, nomeLoja: aberto.nomeLoja, emailNormalizado: email, envios }, token)
    }, TX)
    return { ok: true, mensagem: MENSAGEM_REENVIO }
  } catch {
    return { ok: false, codigo: "INDISPONIVEL", mensagem: MSG_INDISPONIVEL }
  }
}

// ───────────────────────────── verificação ─────────────────────────────

export type EstadoVerificacao =
  | { estado: "invalido" }
  | { estado: "expirado"; emailMascarado: string }
  | { estado: "pendente"; nome: string; nomeLoja: string; emailMascarado: string }
  | { estado: "concluido"; email: string; comTeste: boolean }
  | { estado: "nao_concluido"; motivo: "email_ja_cadastrado" }
  | { estado: "senha_incorreta" }

/** Só leitura: a página mostra QUAL conta será criada antes de a pessoa confirmar. */
export async function consultarVerificacao(db: Db, token: unknown): Promise<EstadoVerificacao> {
  if (!formatoTokenValido(token)) return { estado: "invalido" }
  const c = await db.signupRequest.findUnique({ where: { tokenHash: hashToken(token) } })
  if (!c) return { estado: "invalido" }
  return estadoDe(db, c, await lerRelogioBanco(db as unknown as Prisma.TransactionClient))
}

async function estadoDe(
  db: Pick<Db, "subscription"> | Prisma.TransactionClient,
  c: { status: string; expiraEm: Date; emailNormalizado: string; nome: string; nomeLoja: string; motivoFalha: string | null; id: string },
  agora: Date,
): Promise<EstadoVerificacao> {
  if (c.status === "provisionado") {
    const sub = await db.subscription.findFirst({ where: { organization: { origemCadastroId: c.id } }, select: { status: true } })
    return { estado: "concluido", email: c.emailNormalizado, comTeste: sub?.status === "trialing" }
  }
  if (c.status === "falhou") return { estado: "nao_concluido", motivo: "email_ja_cadastrado" }
  if (c.status !== "pendente" || c.expiraEm.getTime() <= agora.getTime()) return { estado: "expirado", emailMascarado: mascararEmail(c.emailNormalizado) }
  return { estado: "pendente", nome: c.nome, nomeLoja: c.nomeLoja, emailMascarado: mascararEmail(c.emailNormalizado) }
}

export type OpcoesConfirmacao = {
  /** Gancho de teste: lançar numa etapa prova o rollback. */
  aoEtapa?: (etapa: EtapaProvisionamento) => void | Promise<void>
}

/**
 * Confirma o email e provisiona. Idempotente: repetir com o mesmo token (clique duplo, duas abas,
 * resposta perdida depois do commit) devolve `concluido` sem criar nada novo.
 *
 * Exige a SENHA escolhida no cadastro (contra pré-sequestro de conta): quem conhece só o email de
 * alguém pode reenviar o cadastro pendente com a própria senha — o link novo chega à vítima, mas
 * a conta só nasce se quem confirma souber a senha gravada. Senha errada não consome o token.
 */
export async function confirmarVerificacao(db: Db, token: unknown, senha: unknown, opts: OpcoesConfirmacao = {}): Promise<EstadoVerificacao> {
  if (!formatoTokenValido(token)) return { estado: "invalido" }
  const tokenHash = hashToken(token)
  // bcrypt FORA da transação (não segura lock/conexão). O CAS abaixo exige o MESMO senhaHash.
  const previo = await db.signupRequest.findUnique({ where: { tokenHash }, select: { status: true, senhaHash: true } })
  let senhaHashConferido: string | null = null
  if (previo?.status === "pendente") {
    const ok = typeof senha === "string" && senha.length > 0 && senha.length <= 200 && previo.senhaHash !== "" && (await bcrypt.compare(senha, previo.senhaHash))
    if (!ok) return { estado: "senha_incorreta" }
    senhaHashConferido = previo.senhaHash
  }
  let forcarSemTeste = false
  for (let tentativa = 0; tentativa < 3; tentativa++) {
    try {
      return await db.$transaction(async (tx) => {
        const agora = await lerRelogioBanco(tx)
        const c = await tx.signupRequest.findUnique({ where: { tokenHash } })
        if (!c) return { estado: "invalido" } as const
        if (c.status !== "pendente" || c.expiraEm.getTime() <= agora.getTime()) return estadoDe(tx, c, agora)
        // Ficou pendente entre a leitura e a transação (corrida rara): exige nova conferência.
        if (senhaHashConferido === null || c.senhaHash !== senhaHashConferido) return { estado: "senha_incorreta" } as const

        // Consumo do token por compare-and-set. A 2ª transação concorrente espera o lock da linha,
        // relê (READ COMMITTED) e não casa mais: devolve o estado já gravado pela 1ª.
        const consumo = await tx.signupRequest.updateMany({
          where: { id: c.id, tokenHash, senhaHash: senhaHashConferido, status: "pendente", expiraEm: { gt: agora } },
          data: { status: "provisionado", usadoEm: agora, emailAberto: null, senhaHash: "" },
        })
        if (consumo.count !== 1) {
          const atual = await tx.signupRequest.findUnique({ where: { id: c.id } })
          return atual && atual.tokenHash === tokenHash ? estadoDe(tx, atual, agora) : ({ estado: "invalido" } as const)
        }

        // O email virou conta entre o cadastro e a verificação (ex.: provisionamento assistido).
        if (await tx.adminUser.findUnique({ where: { email: c.emailNormalizado }, select: { id: true } })) {
          await tx.signupRequest.update({ where: { id: c.id }, data: { status: "falhou", motivoFalha: "email_ja_cadastrado" } })
          await enfileirarNotificacao(tx as unknown as OutboxDb, {
            dedupeKey: `cadastro-nao-concluido:${c.id}`, canal: "email", modelo: "saas.cadastro.nao_concluido", destino: c.emailNormalizado,
          })
          return { estado: "nao_concluido", motivo: "email_ja_cadastrado" } as const
        }

        const comTeste = !forcarSemTeste && !(await testeJaUsado(tx, c))
        await provisionarOrganizacao(tx, { cadastro: c, comTeste, aoEtapa: opts.aoEtapa })
        return { estado: "concluido", email: c.emailNormalizado, comTeste } as const
      }, TX)
    } catch (e) {
      const { code, target } = codigoPrisma(e)
      if (code === "P2002" && target && /emailNormalizado|documento|trial_grants/.test(target)) {
        // Outro cadastro levou o mesmo email-chave/documento de teste no mesmo instante: a conta
        // nasce sem teste (nunca dois testes para a mesma pessoa/empresa).
        forcarSemTeste = true
        continue
      }
      if (code === "P2002" || code === "P2034") continue // corrida com outra criação: relê o estado
      throw e
    }
  }
  throw new Error("CONFIRMACAO_SEM_CONVERGENCIA")
}

// ───────────────────────────── recuperação de senha ─────────────────────────────

const esqueciSchema = reenvioSchema

/**
 * Elegível à recuperação self-service: usuário ATIVO, de loja (accessScope STORE), membro de uma
 * organização comercial. Contas legadas (sem organização) e de plataforma continuam com o
 * processo atual (reset pelo administrador) — "lojas legadas nunca mudam de comportamento".
 */
async function usuarioElegivelRecuperacao(db: Db, email: string): Promise<{ id: string } | null> {
  return db.adminUser.findFirst({
    where: { email, active: true, accessScope: "STORE", organizationMemberships: { some: {} } },
    select: { id: true },
  })
}

export async function solicitarRedefinicao(db: Db, bruto: unknown, ctx: Contexto): Promise<RespostaPublica> {
  const parsed = esqueciSchema.safeParse(bruto)
  if (!parsed.success) return { ok: false, codigo: "INVALIDO", campos: errosPorCampo(parsed.error.issues) }
  const email = normalizarEmail(parsed.data.email)
  try {
    const freio = await freioOrigem(db, ctx, "senha", 5, 60, () => ctx.verificarCaptcha(parsed.data.turnstileToken))
    if (freio !== "ok") return respostaFreio(freio)
    // F-02: a cota silenciosa por email é também por ORIGEM (3/h por email+IP) e só um teto maior
    // (10/h) é por email puro — um atacante de outro IP não esgota a recuperação da própria vítima
    // com 3 pedidos; precisaria de 10 captchas resolvidos por hora.
    const porEmail = await consumirLimites(db, [
      regraEmail(ctx, "senha-origem", `${email}|${hmacIdentificador(ctx.segredo, "ip", ctx.ip)}`, 3, 3600),
      regraEmail(ctx, "senha", email, 10, 3600),
    ])
    if (!porEmail.permitido) return { ok: true, mensagem: MENSAGEM_RECUPERACAO }

    const usuario = await usuarioElegivelRecuperacao(db, email)
    if (!usuario) return { ok: true, mensagem: MENSAGEM_RECUPERACAO }
    await db.$transaction(async (tx) => {
      const agora = await lerRelogioBanco(tx)
      // Link novo invalida os anteriores ainda não usados.
      await tx.passwordResetToken.updateMany({ where: { adminUserId: usuario.id, usadoEm: null, invalidadoEm: null }, data: { invalidadoEm: agora } })
      const token = gerarTokenBruto()
      const criado = await tx.passwordResetToken.create({
        data: { adminUserId: usuario.id, tokenHash: hashToken(token), expiraEm: new Date(agora.getTime() + VALIDADE_REDEFINICAO_MINUTOS * 60_000), ipHash: hmacIdentificador(ctx.segredo, "ip", ctx.ip), createdAt: agora },
        select: { id: true },
      })
      await enfileirarNotificacao(tx as unknown as OutboxDb, {
        dedupeKey: `reset:${criado.id}`, canal: "email", modelo: "saas.senha.redefinir", destino: email,
        dados: { linkCifrado: cifrarToken(token, ctx.segredo) }, maxTentativas: 3,
      })
    }, TX)
    return { ok: true, mensagem: MENSAGEM_RECUPERACAO }
  } catch {
    return { ok: false, codigo: "INDISPONIVEL", mensagem: MSG_INDISPONIVEL }
  }
}

const redefinirSchema = z.object({
  token: z.string().max(100),
  senha: newPasswordSchema,
  confirmacaoSenha: z.string().max(200),
}).strict().superRefine((d, c) => {
  if (d.senha !== d.confirmacaoSenha) c.addIssue({ code: "custom", path: ["confirmacaoSenha"], message: "As senhas não conferem." })
})

export type ResultadoRedefinicao =
  | { ok: true }
  | { ok: false; codigo: "INVALIDO"; campos: Record<string, string> }
  | { ok: false; codigo: "TOKEN_INVALIDO"; mensagem: string }
  | { ok: false; codigo: "LIMITE" | "INDISPONIVEL"; mensagem: string }

const MSG_TOKEN = "Este link não vale mais (expirou, já foi usado ou um link mais novo foi pedido). Peça um novo."

/**
 * Troca a senha com o token. Uso único (compare-and-set); incrementa `sessionVersion` — o callback
 * `jwt` de auth.ts derruba TODOS os tokens anteriores — e revoga as linhas de `admin_sessions`
 * (revogação por sessão, quando ligada). Nenhum login automático: a pessoa entra com a senha nova.
 */
export async function redefinirSenha(db: Db, bruto: unknown, ctx: Pick<Contexto, "segredo" | "ip" | "custoBcrypt">): Promise<ResultadoRedefinicao> {
  const parsed = redefinirSchema.safeParse(bruto)
  if (!parsed.success) return { ok: false, codigo: "INVALIDO", campos: errosPorCampo(parsed.error.issues) }
  if (!formatoTokenValido(parsed.data.token)) return { ok: false, codigo: "TOKEN_INVALIDO", mensagem: MSG_TOKEN }
  try {
    const tokenHash = hashToken(parsed.data.token)
    if (!(await consumirLimite(db, regraIp(ctx, "redefinir", 20))).permitido) return { ok: false, codigo: "LIMITE", mensagem: MSG_LIMITE }
    // Sem captcha nesta rota: o teto global (que protege o custo do bcrypt) só é consumido por quem
    // apresenta um token VIVO. Token inexistente/usado/vencido sai aqui, sem bcrypt e sem gastar o teto.
    const agoraPrevio = await lerRelogioBanco(db as unknown as Prisma.TransactionClient)
    const vivo = await db.passwordResetToken.findFirst({ where: { tokenHash, usadoEm: null, invalidadoEm: null, expiraEm: { gt: agoraPrevio } }, select: { id: true } })
    if (!vivo) return { ok: false, codigo: "TOKEN_INVALIDO", mensagem: MSG_TOKEN }
    if (!(await consumirLimite(db, regraGlobal("redefinir", 120))).permitido) return { ok: false, codigo: "LIMITE", mensagem: MSG_LIMITE }
    const hash = await bcrypt.hash(parsed.data.senha, ctx.custoBcrypt ?? 12)
    return await db.$transaction(async (tx) => {
      const agora = await lerRelogioBanco(tx)
      const t = await tx.passwordResetToken.findUnique({ where: { tokenHash }, select: { id: true, adminUserId: true } })
      if (!t) return { ok: false, codigo: "TOKEN_INVALIDO", mensagem: MSG_TOKEN } as const
      const uso = await tx.passwordResetToken.updateMany({
        where: { id: t.id, usadoEm: null, invalidadoEm: null, expiraEm: { gt: agora } },
        data: { usadoEm: agora },
      })
      if (uso.count !== 1) return { ok: false, codigo: "TOKEN_INVALIDO", mensagem: MSG_TOKEN } as const
      const u = await tx.adminUser.updateMany({
        // F-09: elegibilidade conferida de novo no USO (não só no pedido): quem virou plataforma ou
        // saiu da organização dentro da validade do link não redefine por email.
        where: { id: t.adminUserId, active: true, accessScope: "STORE", organizationMemberships: { some: {} } },
        data: { password: hash, mustChangePassword: false, sessionVersion: { increment: 1 } },
      })
      if (u.count !== 1) throw new Error("REDEFINICAO_USUARIO_INATIVO")
      await tx.passwordResetToken.updateMany({ where: { adminUserId: t.adminUserId, usadoEm: null, invalidadoEm: null }, data: { invalidadoEm: agora } })
      await tx.adminSession.updateMany({ where: { userId: t.adminUserId, revokedAt: null }, data: { revokedAt: agora, revokedReason: "password_reset" } })
      const destino = await tx.adminUser.findUniqueOrThrow({ where: { id: t.adminUserId }, select: { email: true } })
      await enfileirarNotificacao(tx as unknown as OutboxDb, {
        dedupeKey: `senha-alterada:${t.id}`, canal: "email", modelo: "saas.senha.alterada", destino: destino.email,
      })
      return { ok: true } as const
    }, TX)
  } catch (e) {
    if (e instanceof Error && e.message === "REDEFINICAO_USUARIO_INATIVO") return { ok: false, codigo: "TOKEN_INVALIDO", mensagem: MSG_TOKEN }
    return { ok: false, codigo: "INDISPONIVEL", mensagem: MSG_INDISPONIVEL }
  }
}

// ───────────────────────────── manutenção (cron) ─────────────────────────────

export type ResumoManutencaoCadastro = { cadastrosExpirados: number; cadastrosApagados: number; tokensSenhaApagados: number }

/**
 * Cadastro pendente vencido → `expirado` (libera o email, zera o hash da senha). Expirados/falhos
 * sem organização há mais de 7 dias são apagados (LGPD: dado de quem não concluiu). Tokens de
 * senha vencidos há mais de 7 dias também.
 */
export async function manutencaoCadastros(db: Pick<Db, "$executeRaw">): Promise<ResumoManutencaoCadastro> {
  const cadastrosExpirados = await db.$executeRaw`
    UPDATE "signup_requests" SET "status" = 'expirado', "emailAberto" = NULL, "senhaHash" = '', "updatedAt" = clock_timestamp()
    WHERE "status" = 'pendente' AND "expiraEm" <= clock_timestamp()`
  const cadastrosApagados = await db.$executeRaw`
    DELETE FROM "signup_requests" s
    WHERE s."status" IN ('expirado', 'falhou') AND s."updatedAt" < clock_timestamp() - interval '7 days'
      AND NOT EXISTS (SELECT 1 FROM "organizations" o WHERE o."origemCadastroId" = s."id")`
  const tokensSenhaApagados = await db.$executeRaw`
    DELETE FROM "password_reset_tokens" WHERE "expiraEm" < clock_timestamp() - interval '7 days'`
  return { cadastrosExpirados, cadastrosApagados, tokensSenhaApagados }
}
