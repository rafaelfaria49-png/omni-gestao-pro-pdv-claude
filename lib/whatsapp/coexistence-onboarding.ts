/**
 * Coexistence via Embedded Signup — conclusão no servidor (GOAL OMNI-WHATSAPP-COEXISTENCE-002).
 *
 * O dono abre o Embedded Signup (featureType `whatsapp_business_app_onboarding`), escolhe o número
 * que já usa no WhatsApp Business do celular e confirma no próprio celular. O navegador recebe
 * `code` + `waba_id` + `phone_number_id`; aqui:
 *
 *   1. troca o `code` pelo token de negócio DESTA loja (no banco só entra cifrado — ADR-0028);
 *   2. confere na Graph que o número está no app Business (`is_on_biz_app`) e pertence à WABA
 *      → número de TESTE da Meta (não está no app) é recusado;
 *   3. mapeia `phone_number_id → loja` em `whatsapp_phone_numbers` e guarda a chave da loja;
 *   4. inscreve o app na WABA (webhooks) e pede a sincronização ÚNICA de contatos e histórico
 *      (a Meta só aceita uma vez, em até 24 h). NÃO chama `/register`: o número já está registrado.
 */
import { prisma } from "@/lib/prisma"
import { isClientStoreId } from "@/lib/store-defaults"
import { chaveDoCofre, guardarToken } from "@/lib/whatsapp/token-cofre"

export type CoexConfig = { appId: string; configId: string; appSecret: string; tokenEnvKey: string; apiVersion: string
  /** Chave que cifra o token da loja antes de gravar. `null` = servidor ainda sem ela. */
  cofre: Buffer | null }

/** Nome da env com o token permanente (System User) da loja, para quem não usa o cofre. Ex.: loja-1 → WHATSAPP_ACCESS_TOKEN_LOJA_1. */
export function defaultTokenEnvKey(storeId: string): string {
  return `WHATSAPP_ACCESS_TOKEN_${storeId.toUpperCase().replace(/[^A-Z0-9]/g, "_")}`
}

export function readCoexConfig(storeId: string, env: Record<string, string | undefined> = process.env): CoexConfig | null {
  const appId = (env.META_APP_ID ?? env.WHATSAPP_APP_ID ?? "").trim()
  const configId = (env.WHATSAPP_ES_CONFIG_ID ?? "").trim()
  const appSecret = (env.WHATSAPP_APP_SECRET ?? "").trim()
  if (!appId || !configId || !appSecret) return null
  return {
    appId,
    configId,
    appSecret,
    // A env fixa é da loja do dono: um cliente nunca pode acabar apontando para a chave dela.
    tokenEnvKey: (isClientStoreId(storeId) ? "" : (env.WHATSAPP_COEX_TOKEN_ENV_KEY ?? "").trim()) || defaultTokenEnvKey(storeId),
    apiVersion: (env.WHATSAPP_API_VERSION ?? "v21.0").trim(),
    cofre: chaveDoCofre(env),
  }
}

export type GraphFetch = (url: string, init?: RequestInit) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>

type Step = { step: string; ok: boolean; detail?: string }

export type CoexResult =
  | { ok: true; phoneNumberId: string; displayPhone: string; steps: Step[] }
  | { ok: false; status: number; code: string; message: string; steps: Step[] }

const ONLY_DIGITS = /^\d{5,25}$/

function graphError(j: unknown): string {
  const e = (j as { error?: { code?: number; message?: string } })?.error
  return e ? `${e.code ?? "?"} ${String(e.message ?? "").slice(0, 160)}` : "resposta inesperada"
}

async function auditOnce(storeId: string, action: string, phoneNumberId: string): Promise<boolean> {
  const label = `store:${storeId} · pnid:${phoneNumberId}`
  const prev = await prisma.logsAuditoria.findFirst({ where: { action, userLabel: label }, select: { id: true } })
  return !prev
}

async function audit(storeId: string, action: string, phoneNumberId: string, detail: string) {
  await prisma.logsAuditoria
    .create({ data: { action, userLabel: `store:${storeId} · pnid:${phoneNumberId}`, detail: detail.slice(0, 2000), source: "dashboard" } })
    .catch(() => {})
}

export async function concluirCoexistencia(
  input: { storeId: string; code: string; wabaId: string; phoneNumberId: string; actor: string },
  cfg: CoexConfig,
  fetchImpl: GraphFetch = fetch as unknown as GraphFetch
): Promise<CoexResult> {
  const steps: Step[] = []
  const fail = (status: number, code: string, message: string): CoexResult => ({ ok: false, status, code, message, steps })
  const { storeId, wabaId, phoneNumberId } = input
  const code = input.code.trim()
  if (!code || !ONLY_DIGITS.test(wabaId) || !ONLY_DIGITS.test(phoneNumberId)) return fail(400, "ENTRADA_INVALIDA", "A Meta não devolveu os dados da conexão. Tente de novo.")
  // Loja de cliente só envia com a chave dela: sem onde guardar, a conexão ficaria pela metade.
  if (!cfg.cofre && isClientStoreId(storeId)) return fail(503, "COFRE_AUSENTE", "O sistema ainda não está pronto para guardar a conexão desta loja. Nada foi vinculado.")
  const G = `https://graph.facebook.com/${cfg.apiVersion}`

  // 1) code → token de negócio
  const tq = new URLSearchParams({ client_id: cfg.appId, client_secret: cfg.appSecret, code })
  const tr = await fetchImpl(`${G}/oauth/access_token?${tq}`)
  const tj = (await tr.json().catch(() => ({}))) as { access_token?: string; expires_in?: number }
  if (!tr.ok || !tj.access_token) {
    steps.push({ step: "trocar_code", ok: false, detail: graphError(tj) })
    return fail(502, "CODE_RECUSADO", "A Meta recusou a autorização. Conecte de novo.")
  }
  steps.push({ step: "trocar_code", ok: true })
  const auth = { Authorization: `Bearer ${tj.access_token}` }

  // 2) número precisa estar no app Business e pertencer à WABA informada
  const pr = await fetchImpl(`${G}/${wabaId}/phone_numbers?fields=id,display_phone_number,is_on_biz_app,platform_type`, { headers: auth })
  const pj = (await pr.json().catch(() => ({}))) as { data?: Array<{ id?: string; display_phone_number?: string; is_on_biz_app?: boolean; platform_type?: string }> }
  const num = pj.data?.find((n) => n.id === phoneNumberId)
  if (!pr.ok || !num) {
    steps.push({ step: "conferir_numero", ok: false, detail: pr.ok ? "número não pertence à WABA" : graphError(pj) })
    return fail(409, "NUMERO_FORA_DA_WABA", "O número informado não pertence à conta conectada.")
  }
  if (num.is_on_biz_app !== true) {
    steps.push({ step: "conferir_numero", ok: false, detail: `is_on_biz_app=${String(num.is_on_biz_app)}` })
    return fail(409, "NAO_E_COEXISTENCE", "Este número não está no WhatsApp Business do celular (ex.: número de teste da Meta). Nada foi vinculado.")
  }
  const displayPhone = String(num.display_phone_number ?? "")
  steps.push({ step: "conferir_numero", ok: true, detail: `${displayPhone} · ${num.platform_type ?? "?"}` })

  // 3) mapa número → loja (não rouba número de outra loja)
  const existing = await prisma.whatsAppPhoneNumber.findUnique({ where: { phoneNumberId }, select: { storeId: true } })
  if (existing && existing.storeId !== storeId) {
    steps.push({ step: "vincular_loja", ok: false, detail: "número já vinculado a outra loja" })
    return fail(409, "NUMERO_DE_OUTRA_LOJA", "Este número já está vinculado a outra unidade.")
  }
  const validade = Number(tj.expires_in)
  const chave = cfg.cofre
    ? {
        tokenCifrado: guardarToken(tj.access_token, { storeId, phoneNumberId }, cfg.cofre),
        tokenExpiraEm: Number.isFinite(validade) && validade > 0 ? new Date(Date.now() + validade * 1000) : null,
      }
    : {}
  await prisma.whatsAppPhoneNumber.upsert({
    where: { phoneNumberId },
    create: { storeId, phoneNumberId, wabaId, displayPhone, tokenEnvKey: cfg.tokenEnvKey, active: true, ...chave },
    update: { wabaId, displayPhone, active: true, ...chave },
  })
  steps.push({ step: "vincular_loja", ok: true })
  await audit(storeId, "whatsapp_coexistence_vinculo", phoneNumberId, `${input.actor} vinculou ${displayPhone} (WABA ${wabaId}) à loja`)

  // 4) webhooks da WABA → este app
  const sr = await fetchImpl(`${G}/${wabaId}/subscribed_apps`, { method: "POST", headers: auth })
  const sj = await sr.json().catch(() => ({}))
  steps.push({ step: "inscrever_webhooks", ok: sr.ok, detail: sr.ok ? undefined : graphError(sj) })

  // 5) sincronizações únicas (contatos, depois histórico)
  for (const [sync_type, action] of [
    ["smb_app_state_sync", "whatsapp_coexistence_sync_contatos"],
    ["history", "whatsapp_coexistence_sync_historico"],
  ] as const) {
    if (!(await auditOnce(storeId, action, phoneNumberId))) {
      steps.push({ step: sync_type, ok: true, detail: "já solicitado antes" })
      continue
    }
    const r = await fetchImpl(`${G}/${phoneNumberId}/smb_app_data`, {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json" },
      body: JSON.stringify({ messaging_product: "whatsapp", sync_type }),
    })
    const j = await r.json().catch(() => ({}))
    steps.push({ step: sync_type, ok: r.ok, detail: r.ok ? undefined : graphError(j) })
    if (r.ok) await audit(storeId, action, phoneNumberId, `${sync_type} solicitado por ${input.actor}`)
  }

  return { ok: true, phoneNumberId, displayPhone, steps }
}

/**
 * Para de usar o número nesta loja: apaga a chave guardada e deixa de receber. As conversas ficam. O número
 * continua funcionando no celular; lá o dono ainda pode tirar o acesso em Conta → Plataforma comercial.
 */
export async function desligarNumero(
  input: { storeId: string; phoneNumberId: string; actor: string },
  db: Pick<typeof prisma, "whatsAppPhoneNumber"> = prisma
): Promise<boolean> {
  const { count } = await db.whatsAppPhoneNumber.updateMany({
    where: { storeId: input.storeId, phoneNumberId: input.phoneNumberId, active: true },
    data: { active: false, tokenCifrado: null, tokenExpiraEm: null },
  })
  if (!count) return false
  await audit(input.storeId, "whatsapp_coexistence_desligado", input.phoneNumberId, `${input.actor} desligou o número nesta loja`)
  return true
}

/** O dono tirou o acesso pelo celular ou pela Meta: a chave guardada não vale mais. O envio passa a pedir nova conexão. */
export async function registrarDesconexaoDaMeta(wabaId: string, evento: string): Promise<number> {
  const numeros = await prisma.whatsAppPhoneNumber.findMany({
    where: { wabaId, tokenCifrado: { not: null } },
    select: { storeId: true, phoneNumberId: true },
  })
  if (!numeros.length) return 0
  await prisma.whatsAppPhoneNumber.updateMany({ where: { wabaId }, data: { tokenCifrado: null, tokenExpiraEm: null } })
  for (const n of numeros) await audit(n.storeId, "whatsapp_coexistence_desconectado_na_meta", n.phoneNumberId, `Meta avisou: ${evento}`)
  return numeros.length
}
