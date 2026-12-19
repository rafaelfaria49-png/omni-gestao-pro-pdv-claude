import { z } from "zod"
import { newPasswordSchema } from "@/lib/auth/password-policy"

/**
 * Contrato do cadastro self-service (SAAS-001B · arquitetura §5.2). Puro (sem I/O), usado pela
 * API e pela tela.
 *
 * Versões de consentimento: os textos DEFINITIVOS de termos de uso, privacidade e aviso fiscal
 * dependem do proprietário (D-15, D-16). As versões abaixo identificam o RASCUNHO exibido no
 * laboratório; cada aceite grava a versão vista. Trocar o texto = trocar a versão.
 */
export const TERMOS_VERSAO = "saas-termos-rascunho-2026-12-13"
export const PRIVACIDADE_VERSAO = "saas-privacidade-rascunho-2026-12-13"
export const AVISO_FISCAL_VERSAO = "saas-aviso-fiscal-rascunho-2026-12-13"
/** Os textos acima ainda NÃO foram aprovados juridicamente (D-15/D-16) — bloqueia SAAS-006. */
export const TEXTOS_JURIDICOS_APROVADOS = false

export const VALIDADE_VERIFICACAO_HORAS = 24
export const VALIDADE_REDEFINICAO_MINUTOS = 60
/** 1 email inicial + até 3 reenvios por cadastro. */
export const MAX_ENVIOS_VERIFICACAO = 4
export const INTERVALO_MIN_REENVIO_SEGUNDOS = 60

/** Domínios de email descartável mais comuns (lista estática; não é exaustiva). */
const DOMINIOS_DESCARTAVEIS = new Set([
  "mailinator.com", "guerrillamail.com", "guerrillamail.net", "sharklasers.com", "10minutemail.com",
  "10minutemail.net", "tempmail.com", "temp-mail.org", "yopmail.com", "yopmail.net", "trashmail.com",
  "getnada.com", "dispostable.com", "maildrop.cc", "throwawaymail.com", "fakeinbox.com", "mintemail.com",
  "mohmal.com", "emailondeck.com", "tempail.com", "moakt.com", "mailnesia.com", "spamgourmet.com",
])

export function normalizarEmail(email: string): string {
  return email.trim().toLowerCase()
}

export function dominioDescartavel(emailNormalizado: string): boolean {
  const d = emailNormalizado.slice(emailNormalizado.lastIndexOf("@") + 1)
  return DOMINIOS_DESCARTAVEIS.has(d)
}

/**
 * Chave do TrialGrant por email: o `+sufixo` é removido em QUALQUER provedor (Gmail, Outlook/Hotmail,
 * iCloud, Proton, Fastmail… entregam `nome+x@` na caixa de `nome@`) e o Gmail também ignora pontos —
 * sem isso, `a.b+1@gmail.com` ou `nome+2@outlook.com` renovariam o teste (F-04, SAAS-002).
 * O email de LOGIN continua como digitado (só minúsculas). Provedores com outro separador (ex.: `-`
 * em domínios próprios) não são normalizados — limite registrado para o SAAS-006.
 */
export function chaveTesteEmail(emailNormalizado: string): string {
  const at = emailNormalizado.lastIndexOf("@")
  let local = emailNormalizado.slice(0, at)
  let dominio = emailNormalizado.slice(at + 1)
  if (dominio === "googlemail.com") dominio = "gmail.com"
  local = local.split("+")[0] || local
  if (dominio === "gmail.com") local = local.replace(/\./g, "")
  return `${local}@${dominio}`
}

/**
 * WhatsApp só dígitos; remove zeros iniciais do DDD (ex.: `011999990000`) e adiciona DDI 55
 * em números nacionais — impede burlar `TrialGrant` com variação de zero à esquerda (F-04).
 */
export function normalizarWhatsapp(bruto: string): string {
  const d = bruto.replace(/\D/g, "").replace(/^0+/, "")
  return d.length === 10 || d.length === 11 ? `55${d}` : d
}

function digitoVerificador(base: string, pesos: number[]): number {
  const soma = base.split("").reduce((acc, c, i) => acc + Number(c) * pesos[i], 0)
  const resto = soma % 11
  return resto < 2 ? 0 : 11 - resto
}

export function cpfValido(cpf: string): boolean {
  if (!/^\d{11}$/.test(cpf) || /^(\d)\1{10}$/.test(cpf)) return false
  const d1 = digitoVerificador(cpf.slice(0, 9), [10, 9, 8, 7, 6, 5, 4, 3, 2])
  const d2 = digitoVerificador(cpf.slice(0, 10), [11, 10, 9, 8, 7, 6, 5, 4, 3, 2])
  return d1 === Number(cpf[9]) && d2 === Number(cpf[10])
}

export function cnpjValido(cnpj: string): boolean {
  if (!/^\d{14}$/.test(cnpj) || /^(\d)\1{13}$/.test(cnpj)) return false
  const d1 = digitoVerificador(cnpj.slice(0, 12), [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])
  const d2 = digitoVerificador(cnpj.slice(0, 13), [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2])
  return d1 === Number(cnpj[12]) && d2 === Number(cnpj[13])
}

const aceite = (mensagem: string) => z.unknown().refine((v) => v === true, mensagem)
// `z.literal(x, { message })` ignora a mensagem nesta versão do zod: refine garante o texto.
/**
 * F-08 (revisão independente): nome e nome da loja vão no email de verificação, que pode ser pedido
 * para QUALQUER endereço. Sem links nem domínios ali — o email da plataforma não vira vetor de
 * phishing/spam.
 */
const LINK_OU_DOMINIO = /(?:[a-z][a-z0-9+.-]*:\/\/|www\.|\b[a-z0-9-]+\.(?:com|net|org|br|io|xyz|info|top|site|online|shop|app|dev|me|co|ru|cn|ly|link|click)\b)/i
const semLink = (v: string) => !LINK_OU_DOMINIO.test(v)

const versao = (esperada: string, mensagem: string) => z.string().max(100).refine((v) => v === esperada, mensagem)

/**
 * CPF/CNPJ é OPCIONAL (arquitetura §5.2: o cadastro não exige documento; ele só reforça a regra
 * de um teste por pessoa/empresa). Se informado, precisa ser válido.
 */
export const cadastroSchema = z.object({
  nome: z.string().trim().min(3, "Informe seu nome completo.").max(120).refine(semLink, "Use só o nome, sem endereço de site."),
  nomeLoja: z.string().trim().min(2, "Informe o nome da empresa ou loja.").max(160).refine(semLink, "Use só o nome, sem endereço de site."),
  email: z.string().trim().max(254).email("Informe um email válido."),
  whatsapp: z.string().trim().max(30).transform((v) => v.replace(/\D/g, ""))
    .refine((v) => v.length >= 10 && v.length <= 13, "Informe o WhatsApp com DDD."),
  documento: z.string().trim().max(30).optional().transform((v) => (v ? v.replace(/\D/g, "") : undefined))
    .refine((v) => v === undefined || cpfValido(v) || cnpjValido(v), "CPF ou CNPJ inválido."),
  senha: newPasswordSchema,
  confirmacaoSenha: z.string().max(200),
  aceiteTermos: aceite("É preciso aceitar os termos de uso e a política de privacidade."),
  aceiteAvisoFiscal: aceite("É preciso confirmar que leu o aviso sobre emissão fiscal."),
  termosVersao: versao(TERMOS_VERSAO, "Recarregue a página: os termos mudaram."),
  privacidadeVersao: versao(PRIVACIDADE_VERSAO, "Recarregue a página: a política mudou."),
  avisoFiscalVersao: versao(AVISO_FISCAL_VERSAO, "Recarregue a página: o aviso mudou."),
  turnstileToken: z.string().max(2048).optional(),
  /** SAAS-006A (§9): código de convite assinado quando o rollout público operar em modo `convite`. */
  codigoConvite: z.string().trim().max(512).optional(),
  /** Campo-isca invisível. Pessoa real deixa vazio. */
  site: z.string().max(0).optional(),
}).strict().superRefine((d, ctx) => {
  if (d.senha !== d.confirmacaoSenha) ctx.addIssue({ code: "custom", path: ["confirmacaoSenha"], message: "As senhas não conferem." })
})

export type CadastroInput = z.input<typeof cadastroSchema>
export type CadastroValido = z.output<typeof cadastroSchema>

/** Erros por campo, com mensagem genérica para o campo-isca (não ensina o robô). */
export function errosPorCampo(issues: readonly { path: readonly PropertyKey[]; message: string }[]): Record<string, string> {
  const campos: Record<string, string> = {}
  for (const issue of issues) {
    const k = String(issue.path[0] ?? "form")
    if (!campos[k]) campos[k] = k === "site" ? "Não foi possível enviar." : issue.message
  }
  return campos
}

export const MENSAGEM_CADASTRO_RECEBIDO =
  "Se este email puder ser usado, enviaremos em instantes um link para confirmar o cadastro. O link vale por 24 horas."
export const MENSAGEM_REENVIO =
  "Se houver um cadastro aguardando confirmação para este email, enviaremos um novo link. O link anterior deixa de valer."
export const MENSAGEM_RECUPERACAO =
  "Se este email tiver uma conta que possa usar a recuperação, enviaremos um link para criar uma nova senha. O link vale por 1 hora."
