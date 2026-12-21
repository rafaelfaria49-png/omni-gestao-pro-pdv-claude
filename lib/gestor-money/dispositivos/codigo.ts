/**
 * GM-CONEXOES-ANDROID-001 — segredos da Central de Conexões (funções puras).
 *
 * - Código de pareamento: 8 caracteres de um alfabeto sem ambiguidade (32 símbolos → 40 bits),
 *   exibido UMA vez na sessão web autenticada; o banco guarda só sha256 com domínio próprio.
 *   Vale 10 min, uso único, um aberto por usuário; tentativa errada não revela nada.
 * - Token do aparelho: 32 bytes aleatórios (base64url) com prefixo `gmd_`; só o hash vai ao banco.
 */
import { createHash, randomBytes, randomInt } from "node:crypto"

export const ALFABETO_CODIGO = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"
export const TAMANHO_CODIGO = 8
export const VALIDADE_PAREAMENTO_MS = 10 * 60_000
export const LIMITE_CODIGOS_HORA = 6
export const PREFIXO_TOKEN = "gmd_"

export function gerarCodigoPareamento(): string {
  let s = ""
  for (let i = 0; i < TAMANHO_CODIGO; i++) s += ALFABETO_CODIGO[randomInt(0, ALFABETO_CODIGO.length)]
  return s
}

/** Exibição amigável: `K7QM-3XPA`. */
export function formatarCodigo(codigo: string): string {
  return `${codigo.slice(0, 4)}-${codigo.slice(4)}`
}

/**
 * Aceita o que o usuário digitar (minúsculas, hífen, espaço) e devolve o código canônico,
 * ou null se não for um código possível. Confusões comuns (O→0 não existe no alfabeto) são recusadas.
 */
export function normalizarCodigo(raw: unknown): string | null {
  if (typeof raw !== "string") return null
  const s = raw.toUpperCase().replace(/[\s-]/g, "")
  if (s.length !== TAMANHO_CODIGO) return null
  for (const ch of s) if (!ALFABETO_CODIGO.includes(ch)) return null
  return s
}

export function hashCodigoPareamento(codigo: string): string {
  return createHash("sha256").update(`gm-dispositivo-pareamento:v1:${codigo}`).digest("hex")
}

/**
 * Identificador de instalação enviado pelo app: sha256 (hex) de um valor que o Android mantém
 * entre reinstalações do mesmo app assinado (ANDROID_ID). O valor bruto nunca sai do celular.
 * O servidor guarda outro hash, amarrado ao usuário: o mesmo celular em contas diferentes não se correlaciona.
 */
export function idAparelhoTemFormato(v: unknown): v is string {
  return typeof v === "string" && /^[0-9a-f]{64}$/.test(v)
}

export function hashAparelho(adminUserId: string, idAparelho: string): string {
  return createHash("sha256").update(`gm-dispositivo-aparelho:v1:${adminUserId}:${idAparelho}`).digest("hex")
}

export function gerarTokenDispositivo(): string {
  return PREFIXO_TOKEN + randomBytes(32).toString("base64url")
}

export function tokenTemFormato(token: unknown): token is string {
  return typeof token === "string" && /^gmd_[A-Za-z0-9_-]{43}$/.test(token)
}

export function hashTokenDispositivo(token: string): string {
  return createHash("sha256").update(`gm-dispositivo-token:v1:${token}`).digest("hex")
}

/** Lê `Authorization: Bearer gmd_…`; qualquer outro formato é tratado como ausente. */
export function extrairTokenBearer(header: string | null | undefined): string | null {
  if (!header) return null
  const m = /^Bearer\s+(\S+)$/i.exec(header.trim())
  return m && tokenTemFormato(m[1]) ? m[1] : null
}

/**
 * Token do aparelho. O app envia em `X-Gm-Dispositivo`, que deixa o `Authorization` livre para a
 * proteção do ambiente (basic auth do staging). `Authorization: Bearer` continua aceito.
 * Cabeçalho próprio presente e malformado = ausente (não cai para o Bearer).
 */
export function extrairTokenDispositivo(headers: { get(nome: string): string | null }): string | null {
  const proprio = headers.get("x-gm-dispositivo")
  if (proprio !== null) {
    const t = proprio.trim()
    return tokenTemFormato(t) ? t : null
  }
  return extrairTokenBearer(headers.get("authorization"))
}

/**
 * Conteúdo do QR Code exibido na web. O app Android lê com a câmera do sistema (deep link)
 * e só aceita o servidor se ele estiver na sua lista fixa de servidores permitidos.
 */
export function urlPareamento(codigo: string, servidor: string): string {
  const u = new URL("omnimoney://parear")
  u.searchParams.set("codigo", codigo)
  u.searchParams.set("servidor", servidor)
  return u.toString()
}
