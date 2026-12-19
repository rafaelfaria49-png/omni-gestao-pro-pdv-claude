/**
 * Omni Loyalty — membro, consentimento e portal (GOAL 003 · C0).
 *
 * Membro é sempre de UMA loja (V1, `storeId`) e aponta para um Cliente existente. Adesão exige aceite
 * do regulamento; mensagem promocional no WhatsApp é um consentimento SEPARADO e opcional.
 * Portal: NUNCA acesso só por CPF, telefone ou posse de recibo (D7; implementação no C9).
 */
import { z } from "zod"

export const memberStatusSchema = z.enum(["ATIVO", "BLOQUEADO", "ENCERRADO"])
export type MemberStatus = z.infer<typeof memberStatusSchema>

export const enrollmentChannelSchema = z.enum(["PDV", "OS", "QR_BALCAO", "INDICACAO"])
export type EnrollmentChannel = z.infer<typeof enrollmentChannelSchema>

export const consentKindSchema = z.enum(["REGULAMENTO", "WHATSAPP_PROMOCIONAL", "AVISOS_SALDO"])
export type ConsentKind = z.infer<typeof consentKindSchema>

export type ConsentRecord = {
  kind: ConsentKind
  granted: boolean
  /** Versão do texto aceito (regulamento muda → novo aceite na próxima interação). */
  textVersion: string
  channel: EnrollmentChannel | "PORTAL"
  at: string
  actorUserId: string | null
}

export type LoyaltyMember = {
  memberId: string
  storeId: string
  programId: string
  clienteId: string
  status: MemberStatus
  tierCode: string
  tierSince: string
  tierExpiresAt: string | null
  /** Funcionário que também é cliente (antifraude: nunca concede benefício a si mesmo). */
  staffUserId: string | null
  enrolledAt: string
  enrolledVia: EnrollmentChannel
  referralCode: string
  consents: ConsentRecord[]
}

/** Entrada da adesão no balcão (PDV/OS). O servidor cria o membro ANTES do commit da venda. */
export const enrollRequestSchema = z.object({
  clienteId: z.string().min(1),
  channel: enrollmentChannelSchema,
  acceptedRegulamentoVersion: z.string().min(1),
  whatsappPromocional: z.boolean(),
  referralCode: z.string().trim().max(16).nullable().optional(),
})
export type EnrollRequest = z.infer<typeof enrollRequestSchema>

/** Preferências editáveis pelo membro no portal (AVISOS_SALDO depende de extensão de CHECK na C1-B). */
export const portalPreferenceKindSchema = z.enum(["WHATSAPP_PROMOCIONAL", "AVISOS_SALDO"])
export type PortalPreferenceKind = z.infer<typeof portalPreferenceKindSchema>

/**
 * Acesso ao portal (C9). Ativação começa no BALCÃO (atendente confirma o cliente) e o cliente
 * confirma com código de uso único enviado ao telefone já verificado. Sessão isolada, só leitura
 * da própria carteira (e preferências próprias). Nunca por CPF, telefone ou recibo.
 */
export const portalAccessMethodSchema = z.enum([
  "ATIVACAO_BALCAO_COM_CODIGO",
  "PIN_DISPOSITIVO",
  "PASSKEY",
])
export type PortalAccessMethod = z.infer<typeof portalAccessMethodSchema>

export const portalActivationRequestSchema = z.object({
  code: z.string().trim().min(6).max(32),
  deviceLabel: z.string().trim().min(1).max(80).optional(),
  pin: z.string().trim().regex(/^\d{6}$/, "PIN deve ter exatamente 6 dígitos").optional(),
})
export type PortalActivationRequest = z.infer<typeof portalActivationRequestSchema>

export const portalPinVerifyRequestSchema = z.object({
  pin: z.string().trim().regex(/^\d{6}$/, "PIN deve ter exatamente 6 dígitos"),
  deviceLabel: z.string().trim().min(1).max(80).optional(),
})
export type PortalPinVerifyRequest = z.infer<typeof portalPinVerifyRequestSchema>

export const portalPasskeyCredentialSchema = z.object({
  credentialId: z.string().min(16).max(512),
  publicKeySpkiBase64: z.string().min(32).max(2048),
  signCount: z.number().int().nonnegative().default(0),
  deviceLabel: z.string().trim().min(1).max(80).optional(),
})
export type PortalPasskeyCredential = z.infer<typeof portalPasskeyCredentialSchema>

export type PortalSession = {
  sessionId?: string
  memberId: string
  storeId: string
  programId?: string
  method: PortalAccessMethod
  deviceLabel?: string | null
  issuedAt: string
  expiresAt: string
  lastSeenAt?: string | null
}
